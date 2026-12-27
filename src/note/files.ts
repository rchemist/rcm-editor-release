// File blocks on their way into the note: what the host gives, what the clipboard carries, and cards
// that arrive where only text and pictures can stand.
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { nodes, schema } from './schema';
import type { NoteFile } from './view';

/**
 * The blocks for `files`, or null when one names no file. Every value is stored as a string: another
 * type would make each device open the note read-only.
 */
export function fileNodes(files: readonly NoteFile[]): PMNode[] | null {
  const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
  const made = files.map(({ src, name, type, size }) =>
    nodes.file.create({ src: text(src), name: text(name), type: text(type), size: text(size) }),
  );
  return made.length && made.every((node) => node.attrs.src !== '') ? made : null;
}

/**
 * Puts `files` between the top-level blocks at `at`, with a line under the last one to go on in.
 * Returns where that line starts.
 */
export function placeFiles(tr: Transaction, at: number, files: readonly PMNode[]): number {
  const end = at + files.reduce((sum, node) => sum + node.nodeSize, 0);
  tr.insert(at, files);
  if (tr.doc.nodeAt(end)?.type !== nodes.line) tr.insert(end, nodes.line.create());
  return end;
}

/** `node` without the white space at one end of its text; null when nothing is left. */
function trimmed(node: PMNode, end: 'start' | 'end'): PMNode | null {
  if (!node.isText) return node;
  const text = end === 'start' ? node.text!.trimStart() : node.text!.trimEnd();
  return text ? schema.text(text, node.marks) : null;
}

/** What `slice` holds as text and pictures of one line, and its file blocks. Null without any. */
function apart(slice: Slice): { line: PMNode[]; files: PMNode[] } | null {
  const files: PMNode[] = [];
  const line: PMNode[] = [];
  /** A block or a card ended the text before: one space stands for it. */
  let ended = false;
  const end = () => {
    ended = true;
    const last = line.pop();
    const rest = last && trimmed(last, 'end');
    if (rest) line.push(rest);
  };
  const add = (node: PMNode) => {
    const next = ended ? trimmed(node, 'start') : node;
    if (!next) return;
    if (ended && line.length) line.push(schema.text(' '));
    ended = false;
    line.push(next);
  };
  const walk = (content: Fragment) =>
    content.forEach((node) => {
      if (node.isInline) return add(node);
      end();
      if (node.type === nodes.file) files.push(node);
      else if (node.type === nodes.image) add(nodes.cell_image.create(node.attrs));
      else walk(node.content);
      end();
    });
  walk(slice.content);
  return files.length ? { line, files } : null;
}

/**
 * Pastes or drops `slice` into the table cell at `at` (or over the selection): its file blocks go
 * below the table, the rest into the cell. False when there is no file block in it.
 */
export function placeInCell(tr: Transaction, slice: Slice, at?: number): boolean {
  const parts = apart(slice);
  if (!parts) return false;
  const line = new Slice(Fragment.from(parts.line), 0, 0);
  if (at === undefined) {
    if (line.size) tr.replaceSelection(line);
  } else {
    const pos = tr.mapping.map(at);
    if (line.size) tr.replace(pos, pos, line);
    const $end = tr.doc.resolve(pos + line.size);
    if ($end.parent.isTextblock) tr.setSelection(TextSelection.create(tr.doc, $end.pos));
  }
  const $from = at === undefined ? tr.selection.$from : tr.doc.resolve(tr.mapping.map(at));
  placeFiles(tr, $from.depth ? $from.after(1) : $from.pos, parts.files);
  return true;
}

/** Whether `text` only names `files`, as it does for files copied in a file manager. */
export function onlyNames(text: string, files: readonly File[]): boolean {
  const lines = text.normalize('NFC').split(/\r\n?|\n/);
  if (lines.at(-1) === '') lines.pop();
  return (
    lines.length === files.length &&
    files.every((file, i) => file.name.normalize('NFC') === lines[i])
  );
}
