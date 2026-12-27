// The note is flat, other apps are not: lists leave as real ul/ol and come back as lines.
import {
  DOMSerializer,
  Fragment,
  Slice,
  type Node as PMNode,
  type ResolvedPos,
} from '@tiptap/pm/model';
import { LIST_KINDS, lineDataset, nodes, schema, type LineAttrs } from './schema';

const plain = DOMSerializer.fromSchema(schema);

class ListSerializer extends DOMSerializer {
  override serializeFragment(
    fragment: Fragment,
    options: { document?: Document } = {},
    target?: HTMLElement | DocumentFragment,
  ): HTMLElement | DocumentFragment {
    const page = options.document ?? document;
    const out = target ?? page.createDocumentFragment();
    const open: { list: HTMLElement; kind: string; indent: number }[] = [];
    fragment.forEach((node) => {
      if (node.type !== nodes.line) {
        open.length = 0;
        out.appendChild(plain.serializeNode(node, options));
        return;
      }
      const { kind, indent, checked } = node.attrs as LineAttrs;
      const content = plain.serializeFragment(node.content, options);
      if (!LIST_KINDS.includes(kind)) {
        open.length = 0;
        const block = page.createElement(kind === 'title' ? 'h1' : kind === 'heading' ? 'h2' : 'p');
        if (indent) block.dataset.indent = String(indent);
        block.append(content);
        out.appendChild(block);
        return;
      }
      while (open.length && open.at(-1)!.indent > indent) open.pop();
      if (open.at(-1)?.indent === indent && open.at(-1)!.kind !== kind) open.pop();
      let top = open.at(-1);
      if (!top || top.indent < indent) {
        const list = page.createElement(kind === 'number' ? 'ol' : 'ul');
        if (kind === 'check') list.dataset.checklist = '';
        (top?.list.lastElementChild ?? out).appendChild(list);
        top = { list, kind, indent };
        open.push(top);
      }
      const item = page.createElement('li');
      if (indent) item.dataset.indent = String(indent);
      if (kind === 'check') {
        item.dataset.checked = String(checked);
        const box = page.createElement('input');
        box.type = 'checkbox';
        box.disabled = true;
        if (checked) box.setAttribute('checked', '');
        item.append(box);
      }
      item.append(content);
      top.list.append(item);
    });
    return out;
  }
}

export const clipboardSerializer: DOMSerializer = new ListSerializer(plain.nodes, plain.marks);

const BLOCK = /^(P|DIV|H[1-6]|BLOCKQUOTE|PRE|TABLE)$/;
const isList = (node: Node): boolean => node.nodeName === 'UL' || node.nodeName === 'OL';

/** A file block as `toDOM` writes it, which stays whole. */
export const isFileCard = (node: Node | null | undefined): node is HTMLElement =>
  node?.nodeType === 1 && (node as HTMLElement).hasAttribute('data-note-file');

function flattenList(list: HTMLElement, depth: number, out: HTMLElement[]) {
  const page = list.ownerDocument;
  for (const item of [...list.children] as HTMLElement[]) {
    if (isList(item)) {
      flattenList(item, depth + 1, out);
      continue;
    }
    const box = item.querySelector<HTMLInputElement>(
      ':scope > input[type=checkbox], :scope > p > input[type=checkbox]',
    );
    const check =
      item.hasAttribute('data-checked') || Boolean(box) || list.hasAttribute('data-checklist');
    const indent = Number(
      item.getAttribute('data-indent') ?? Number(item.getAttribute('aria-level') ?? depth + 1) - 1,
    );
    const attrs: LineAttrs = {
      kind: check ? 'check' : list.nodeName === 'OL' ? 'number' : 'bullet',
      indent,
      checked:
        item.getAttribute('data-checked') === 'true' || Boolean(box?.hasAttribute('checked')),
    };
    box?.remove();

    // An item may hold several blocks and further lists; each block becomes a line.
    const groups: Node[][] = [];
    const spaced = new Set<Node[]>();
    const nested: HTMLElement[] = [];
    let inline: Node[] | null = null;
    for (const child of [...item.childNodes]) {
      if (isFileCard(child)) {
        groups.push([child]);
        inline = null;
        continue;
      }
      if (isList(child)) nested.push(child as HTMLElement);
      else if (BLOCK.test(child.nodeName)) {
        const group = [...child.childNodes];
        groups.push(group);
        if (child.nodeName === 'PRE') spaced.add(group);
      } else if (inline) inline.push(child);
      else if (child.textContent?.trim() || child.nodeType === 1) groups.push((inline = [child]));
      if (isList(child) || BLOCK.test(child.nodeName)) inline = null;
    }
    if (groups.length === 0) groups.push([]);
    const first = groups.findIndex(([node]) => !isFileCard(node));
    groups.forEach((group, i) => {
      if (isFileCard(group[0])) {
        out.push(group[0]);
        return;
      }
      const line = page.createElement('div');
      const own = i === first ? attrs : { ...attrs, kind: 'body' as const, checked: false };
      for (const [name, value] of Object.entries(lineDataset(own))) line.setAttribute(name, value);
      if (spaced.has(group)) line.style.whiteSpace = 'pre';
      line.append(...group);
      out.push(line);
    });
    for (const inner of nested) flattenList(inner, depth + 1, out);
  }
}

export function flattenLists(html: string): string {
  // Left alone without lists: reparsing would drop bare table rows.
  if (!/<(ul|ol)\b/i.test(html)) return html;
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  flattenListsIn(body);
  return body.innerHTML;
}

export function flattenListsIn(body: HTMLElement): void {
  const lists = [...body.querySelectorAll<HTMLElement>('ul, ol')].filter(
    (l) => !l.parentElement!.closest('ul, ol'),
  );
  for (const list of lists) {
    // ProseMirror's note on how open the copied slice was has to survive the rewrite.
    const marked = list.closest('[data-pm-slice]') ?? list.querySelector('[data-pm-slice]');
    const slice = marked?.getAttribute('data-pm-slice');
    const out: HTMLElement[] = [];
    flattenList(list, 0, out);
    if (slice) out[0]?.setAttribute('data-pm-slice', slice);
    list.replaceWith(...out);
  }
}

/**
 * Text cut out of a cell, on its way to somewhere else in the note: a line holds no pictures, and
 * ProseMirror would drop them. They become pictures between lines.
 */
export function outOfCell(slice: Slice): Slice {
  let { content, openStart, openEnd } = slice;
  while (openStart > 0 && openEnd > 0 && content.childCount === 1 && !content.firstChild!.isLeaf) {
    content = content.firstChild!.content;
    openStart--;
    openEnd--;
  }
  const inline = content.content;
  if (!inline.some((node) => node.type === nodes.cell_image)) return slice;
  const blocks: PMNode[] = [];
  let text: PMNode[] = [];
  const endLine = () => {
    if (text.length) blocks.push(nodes.line.create(null, text));
    text = [];
  };
  for (const node of inline) {
    if (node.type !== nodes.cell_image) {
      text.push(node);
      continue;
    }
    endLine();
    blocks.push(nodes.image.create(node.attrs));
  }
  endLine();
  const open = (node: PMNode) => (node.type === nodes.line ? 1 : 0);
  return new Slice(Fragment.from(blocks), open(blocks[0]!), open(blocks.at(-1)!));
}

/** Plain text keeps its line breaks, empty lines included. */
export function parseText(text: string, $context: ResolvedPos): Slice {
  const lines = text.split(/\r\n?|\n/);
  if ($context.parent.type !== nodes.line) {
    const joined = lines.join(' ');
    return new Slice(joined ? Fragment.from(schema.text(joined)) : Fragment.empty, 0, 0);
  }
  return new Slice(
    Fragment.from(lines.map((line) => nodes.line.create(null, line ? schema.text(line) : null))),
    1,
    1,
  );
}
