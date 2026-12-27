// The note document. Its element, attribute and mark names and value types are stored data: other
// readers of the same Yjs documents depend on them, so they never change.
//
// One flat list of blocks. A line's look (heading, list, checkbox) is data on the line, never a
// wrapper element: y-prosemirror replaces an element whose type changes or that the schema rejects,
// and whatever another device typed into it meanwhile goes with it.
import { Schema, type DOMOutputSpec, type Node as PMNode, type NodeType } from '@tiptap/pm/model';
import { tableNodes } from '@tiptap/pm/tables';

export const KINDS = ['body', 'title', 'heading', 'bullet', 'number', 'check'] as const;
export type Kind = (typeof KINDS)[number];
export const LIST_KINDS: readonly Kind[] = ['bullet', 'number', 'check'];
export const MAX_INDENT = 8;

/** `http:`, `https:` and `mailto:` only. */
export const isNoteLinkUrl = (url: unknown): url is string =>
  typeof url === 'string' && /^(?:https?:\/\/\S+|mailto:\S+)$/i.test(url);

export interface LineAttrs {
  kind: Kind;
  indent: number;
  checked: boolean;
}

const attrsFrom = (dom: HTMLElement, fallback: Kind): LineAttrs => {
  const kind = dom.getAttribute('data-kind') as Kind;
  const indent = Math.trunc(Number(dom.getAttribute('data-indent'))) || 0;
  return {
    kind: KINDS.includes(kind) ? kind : fallback,
    indent: Math.min(Math.max(indent, 0), MAX_INDENT),
    checked: dom.getAttribute('data-checked') === 'true',
  };
};
const parseLine = (tag: string, fallback: Kind) => ({
  tag,
  getAttrs: (dom: HTMLElement) => attrsFrom(dom, fallback),
});

export const lineDataset = (attrs: LineAttrs) => ({
  'data-line': '',
  'data-kind': attrs.kind,
  'data-indent': String(attrs.indent),
  'data-checked': String(attrs.checked),
});

// Every content rule allows "none": two devices can each remove part of a table, and the merged
// remains must still be something the schema accepts.
const table = tableNodes({
  tableGroup: 'block',
  cellContent: '(text | cell_image)*',
  cellAttributes: {},
});

export const schema = new Schema({
  nodes: {
    doc: { content: 'block*' },
    line: {
      group: 'block',
      content: 'text*',
      defining: true,
      attrs: { kind: { default: 'body' }, indent: { default: 0 }, checked: { default: false } },
      parseDOM: [
        {
          ...parseLine('div[data-line]', 'body'),
          contentElement: (dom: Node) =>
            (dom as HTMLElement).querySelector(':scope > [data-content]') ?? (dom as HTMLElement),
        },
        parseLine('p', 'body'),
        parseLine('h1', 'title'),
        ...['h2', 'h3', 'h4', 'h5', 'h6'].map((tag) => parseLine(tag, 'heading')),
        parseLine('li', 'bullet'),
        { tag: 'button.task-box', ignore: true },
      ],
      toDOM: (node): DOMOutputSpec => [
        'div',
        lineDataset(node.attrs as LineAttrs),
        ['div', { 'data-content': '' }, 0],
      ],
    },
    file: {
      group: 'block',
      atom: true,
      draggable: true,
      selectable: true,
      attrs: {
        src: {},
        name: { default: '' },
        type: { default: '' },
        size: { default: '' },
      },
      parseDOM: [
        {
          tag: 'div[data-note-file][data-src]',
          getAttrs: (dom) => ({
            src: dom.getAttribute('data-src'),
            name: dom.getAttribute('data-name') ?? '',
            type: dom.getAttribute('data-type') ?? '',
            size: dom.getAttribute('data-size') ?? '',
          }),
        },
      ],
      toDOM: (node) => [
        'div',
        {
          'data-note-file': '',
          'data-src': node.attrs.src as string,
          'data-name': node.attrs.name as string,
          'data-type': node.attrs.type as string,
          'data-size': node.attrs.size as string,
        },
        node.attrs.name as string,
      ],
    },
    image: {
      group: 'block',
      atom: true,
      draggable: true,
      attrs: { src: {}, alt: { default: '' } },
      parseDOM: [
        {
          tag: 'img[src]',
          getAttrs: (dom) => ({ src: dom.getAttribute('src'), alt: dom.getAttribute('alt') ?? '' }),
        },
      ],
      toDOM: (node) => ['img', { src: node.attrs.src as string, alt: node.attrs.alt as string }],
    },
    /** A picture in a table cell, stored as an embed in the cell's text (`cellPictures.ts`). */
    cell_image: {
      inline: true,
      atom: true,
      // Selected by an arrow key, it would be replaced by what is typed next.
      selectable: false,
      attrs: { src: {}, alt: { default: '' } },
      parseDOM: [
        {
          tag: 'img[src]',
          context: 'table_cell/|table_header/',
          priority: 60,
          getAttrs: (dom) => ({ src: dom.getAttribute('src'), alt: dom.getAttribute('alt') ?? '' }),
        },
      ],
      toDOM: (node) => ['img', { src: node.attrs.src as string, alt: node.attrs.alt as string }],
    },
    table: { ...table.table, content: 'table_row*' },
    table_row: {
      ...table.table_row,
      content: '(table_cell | table_header)*',
      // A cell holds text itself, so what is typed at a cursor between two cells would make a new cell.
      allowGapCursor: false,
    },
    table_cell: table.table_cell,
    table_header: table.table_header,
    text: { group: 'inline' },
  },
  marks: {
    strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
    em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
    // Only written when the host turns links on: a reader without this mark opens such a note
    // read-only (see `inspect`).
    link: {
      attrs: { href: {} },
      inclusive: false,
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs: (dom) => {
            const href = dom.getAttribute('href') ?? '';
            return isNoteLinkUrl(href) ? { href } : false;
          },
        },
      ],
      toDOM: (mark) => ['a', { href: mark.attrs.href as string }, 0],
    },
  },
});

export interface CellPicture {
  image: { src: string; alt: string };
}
/** What stands for a picture in a cell's text. */
export const isCellPicture = (embed: unknown): embed is CellPicture => {
  const only = (value: unknown, ...keys: string[]) =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).sort().join() === keys.sort().join();
  if (!only(embed, 'image')) return false;
  const { image } = embed as CellPicture;
  return only(image, 'src', 'alt') && [image.src, image.alt].every((v) => typeof v === 'string');
};

// y-prosemirror makes every part of a stored text through this, the pictures too.
const plainText = schema.text.bind(schema);
schema.text = (text: unknown, marks) =>
  isCellPicture(text)
    ? schema.nodes.cell_image!.create(text.image, null, marks ?? undefined)
    : plainText(text as string, marks);

export const isCell = (node: PMNode) =>
  node.type === schema.nodes.table_cell || node.type === schema.nodes.table_header;

export const nodes = schema.nodes as Record<
  'line' | 'file' | 'image' | 'cell_image' | 'table' | 'table_row' | 'table_cell' | 'table_header',
  NodeType
>;
