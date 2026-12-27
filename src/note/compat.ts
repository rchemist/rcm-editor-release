// y-prosemirror deletes, from the Y.Doc, whatever it cannot turn into a node, and drops attributes
// it does not know on the next edit. So a document is looked at before it gets there.
import { Fragment, type Mark, type Node as PMNode } from '@tiptap/pm/model';
import * as Y from 'yjs';
import {
  isCellPicture,
  isNoteLinkUrl,
  KINDS,
  MAX_INDENT,
  nodes,
  schema,
  type Kind,
} from './schema';

export interface Problem {
  where: string;
  reason: string;
}

const int = (min: number, max: number) => (v: unknown) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const text = (v: unknown) => typeof v === 'string';
const cellAttrs = {
  colspan: int(1, 1000),
  rowspan: int(1, 1000),
  colwidth: (v: unknown) =>
    v === null || (Array.isArray(v) && v.every((n) => typeof n === 'number')),
};

/**
 * For each element this version knows: its attributes, and which elements it may hold ('#' is text,
 * '@' a picture in it).
 */
const KNOWN: Record<string, { attrs: Record<string, (v: unknown) => boolean>; holds: string[] }> = {
  line: {
    attrs: {
      kind: (v) => KINDS.includes(v as Kind),
      indent: int(0, MAX_INDENT),
      checked: (v) => typeof v === 'boolean',
    },
    holds: ['#'],
  },
  image: { attrs: { src: text, alt: text }, holds: [] },
  file: { attrs: { src: text, name: text, type: text, size: text }, holds: [] },
  table: { attrs: {}, holds: ['table_row'] },
  table_row: { attrs: {}, holds: ['table_cell', 'table_header'] },
  table_cell: { attrs: cellAttrs, holds: ['#', '@', 'cell_image'] },
  table_header: { attrs: cellAttrs, holds: ['#', '@', 'cell_image'] },
  // As 0.11.0 could store a picture in a cell. Opening the note puts it right (`mendCells`).
  cell_image: { attrs: { src: text, alt: text }, holds: [] },
};
const TOP = ['line', 'image', 'file', 'table'];

const markName = (key: string) => /^(.*)--[a-zA-Z0-9+/=]{8}$/.exec(key)?.[1] ?? key;
type Delta = { insert: unknown; attributes?: Record<string, unknown> };

/** `links`: whether the link mark is content this reader knows. */
export function inspect(body: Y.XmlFragment, links = false): Problem[] {
  const problems: Problem[] = [];
  const walk = (parent: Y.XmlFragment, allowed: string[], path: string) => {
    parent.toArray().forEach((child: unknown, i) => {
      const where = `${path}/${i}`;
      const reject = (reason: string): void => void problems.push({ where, reason });
      if (child instanceof Y.XmlText) {
        if (!allowed.includes('#')) return reject('text in a place that holds none');
        for (const op of child.toDelta() as Delta[]) {
          if (typeof op.insert !== 'string' && !(allowed.includes('@') && isCellPicture(op.insert)))
            reject('embedded object in text');
          for (const [key, value] of Object.entries(op.attributes ?? {})) {
            const name = markName(key);
            if (!Object.hasOwn(schema.marks, name) || (name === 'link' && !links))
              reject(`mark ${name}`);
            else if (name === 'link') {
              const attrs = (value ?? {}) as Record<string, unknown>;
              if (Object.keys(attrs).join() !== 'href' || !isNoteLinkUrl(attrs.href))
                reject('value of mark link');
            } else if (value && Object.keys(value as object).length > 0)
              reject(`attributes on mark ${name}`);
          }
        }
        return;
      }
      if (!(child instanceof Y.XmlElement)) return reject('unknown shared type');
      const known = Object.hasOwn(KNOWN, child.nodeName) ? KNOWN[child.nodeName]! : undefined;
      if (!known) return reject(`element ${child.nodeName}`);
      if (!allowed.includes(child.nodeName))
        return reject(`element ${child.nodeName} out of place`);
      for (const [name, value] of Object.entries(child.getAttributes())) {
        if (!Object.hasOwn(known.attrs, name)) reject(`attribute ${child.nodeName}.${name}`);
        else if (!known.attrs[name]!(value)) reject(`value of ${child.nodeName}.${name}`);
      }
      if (/^(cell_)?image$/.test(child.nodeName) && typeof child.getAttribute('src') !== 'string')
        reject('image without a source');
      if (child.nodeName === 'file' && typeof child.getAttribute('src') !== 'string')
        reject('file without a source');
      walk(child, known.holds, where);
    });
  };
  walk(body, TOP, '');
  return problems;
}

/** A copy that nothing is bound to, optionally with updates applied. */
export function detach(doc: Y.Doc, ...updates: Uint8Array[]): Y.Doc {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  for (const update of updates) Y.applyUpdate(copy, update);
  return copy;
}

/** As much of an unreadable document as this version can show. For looking at only: it loses things. */
export function viewOnlyDoc(body: Y.XmlFragment): PMNode {
  const inline = (element: Y.XmlElement): PMNode[] =>
    element.toArray().flatMap((child) => {
      if (child instanceof Y.XmlElement) {
        const src = child.getAttribute('src');
        if (child.nodeName !== 'cell_image' || typeof src !== 'string') return inline(child);
        return element.nodeName === 'line' ? [] : [nodes.cell_image.create({ src })];
      }
      if (!(child instanceof Y.XmlText)) return [];
      return (child.toDelta() as Delta[]).flatMap((op) => {
        const picture = isCellPicture(op.insert) && element.nodeName !== 'line';
        if (!picture && (typeof op.insert !== 'string' || !op.insert)) return [];
        const marks: Mark[] = Object.entries(op.attributes ?? {}).flatMap(([key, value]) => {
          const name = markName(key);
          if (!Object.hasOwn(schema.marks, name)) return [];
          if (name !== 'link') return [schema.mark(name)];
          const href = (value as { href?: unknown } | null)?.href;
          return isNoteLinkUrl(href) ? [schema.mark(name, { href })] : [];
        });
        return [schema.text(op.insert as string, marks)];
      });
    });
  const sound = (element: Y.XmlElement, name: string) => element.getAttribute(name) as unknown;

  const blocks = (parent: Y.XmlFragment): PMNode[] =>
    parent.toArray().flatMap((child): PMNode[] => {
      if (!(child instanceof Y.XmlElement)) return [];
      if (child.nodeName === 'table') {
        const rows = child.toArray().flatMap((row) => {
          if (!(row instanceof Y.XmlElement)) return [];
          const cells = row
            .toArray()
            .flatMap((cell) =>
              cell instanceof Y.XmlElement ? [nodes.table_cell.create(null, inline(cell))] : [],
            );
          return [nodes.table_row.create(null, cells)];
        });
        return [nodes.table.create(null, rows)];
      }
      const src = sound(child, 'src');
      if (child.nodeName === 'image' && typeof src === 'string')
        return [nodes.image.create({ src })];
      if (child.nodeName === 'file' && typeof src === 'string')
        return [
          nodes.file.create({
            src,
            name: typeof sound(child, 'name') === 'string' ? sound(child, 'name') : '',
            type: typeof sound(child, 'type') === 'string' ? sound(child, 'type') : '',
            size: typeof sound(child, 'size') === 'string' ? sound(child, 'size') : '',
          }),
        ];
      const holdsElements = child.toArray().some((inner) => inner instanceof Y.XmlElement);
      if (child.nodeName !== 'line' && holdsElements) return blocks(child);
      const kind = sound(child, 'kind') as Kind;
      const indent = sound(child, 'indent');
      const attrs = {
        kind: KINDS.includes(kind) ? kind : 'body',
        indent: int(0, MAX_INDENT)(indent) ? indent : 0,
        checked: sound(child, 'checked') === true,
      };
      return [nodes.line.create(attrs, inline(child))];
    });
  return schema.topNodeType.create(null, Fragment.from(blocks(body)));
}

/** The texts of each text block of a note, in the order `viewOnlyDoc` and the editor show them. */
export function textsOf(parent: Y.XmlFragment): Y.XmlText[][] {
  const elements = (of: Y.XmlFragment) =>
    of.toArray().filter((child): child is Y.XmlElement => child instanceof Y.XmlElement);
  const texts = (of: Y.XmlFragment): Y.XmlText[] =>
    of.toArray().flatMap((child) => {
      if (child instanceof Y.XmlText) return [child];
      return child instanceof Y.XmlElement ? texts(child) : [];
    });
  return elements(parent).flatMap((child) => {
    if (child.nodeName === 'table')
      return elements(child).flatMap((row) => elements(row).map((cell) => texts(cell)));
    if (child.nodeName === 'image' && typeof child.getAttribute('src') === 'string') return [];
    if (child.nodeName === 'file' && typeof child.getAttribute('src') === 'string') return [];
    if (child.nodeName !== 'line' && elements(child).length) return textsOf(child);
    return [texts(child)];
  });
}
