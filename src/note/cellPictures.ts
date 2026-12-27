// Pictures inside table cells. In the editor a picture is a node of its own beside the text. Stored,
// it is an embed in the cell's one text object: `{ image: { src, alt } }`, one position long. As an
// element between two texts it would split the text, and y-prosemirror, which compares such children
// by their place only, would delete or double what another device typed there.
//
// y-prosemirror knows no embeds. Reading, it hands them to `schema.text`, which makes the node of them
// (`schema.ts`). Writing, the cells with pictures are written here.
import type { Mark, Node as PMNode } from '@tiptap/pm/model';
import * as Y from 'yjs';
import { isCell, nodes } from './schema';

type Attributes = Record<string, unknown>;
interface Unit {
  /** One character, or what identifies a picture. */
  key: string;
  insert: string | object;
  attributes: Attributes;
}
type Delta = { insert: string | object; attributes?: Attributes };

const holdsPicture = (cell: PMNode) => {
  let found = false;
  cell.forEach((child) => void (found ||= child.type === nodes.cell_image));
  return found;
};
const holdsEmbed = (text: Y.XmlText) =>
  (text.toDelta() as Delta[]).some((op) => typeof op.insert !== 'string');

/** By code point: half of one is no character. */
function units(delta: Delta[]): Unit[] {
  return delta.flatMap(({ insert, attributes = {} }): Unit[] =>
    typeof insert === 'string'
      ? Array.from(insert, (char) => ({ key: char, insert: char, attributes }))
      : [{ key: `\0${JSON.stringify(insert)}`, insert, attributes }],
  );
}

const attributesOf = (marks: readonly Mark[]): Attributes =>
  Object.fromEntries(marks.map((mark) => [mark.type.name, mark.attrs]));

function deltaOf(cell: PMNode): Delta[] {
  const delta: Delta[] = [];
  cell.forEach((child) => {
    const { src, alt } = child.attrs as { src: string; alt: string };
    delta.push({
      insert: child.isText ? child.text! : { image: { src, alt } },
      attributes: attributesOf(child.marks),
    });
  });
  return delta;
}

const size = (unit: Unit) => (typeof unit.insert === 'string' ? unit.insert.length : 1);

/** Makes `text` say what `cell` says, touching only what differs. */
function writeText(text: Y.XmlText, cell: PMNode) {
  const was = units(text.toDelta() as Delta[]);
  const now = units(deltaOf(cell));
  const least = Math.min(was.length, now.length);
  let start = 0;
  while (start < least && was[start]!.key === now[start]!.key) start++;
  let end = 0;
  while (end < least - start && was.at(-1 - end)!.key === now.at(-1 - end)!.key) end++;

  const steps: { retain?: number; delete?: number; insert?: unknown; attributes?: Attributes }[] =
    [];
  const keep = (from: Unit, to: Unit) => {
    const change: Attributes = {};
    for (const name of Object.keys(from.attributes))
      if (!(name in to.attributes)) change[name] = null;
    for (const [name, value] of Object.entries(to.attributes))
      if (JSON.stringify(from.attributes[name]) !== JSON.stringify(value)) change[name] = value;
    steps.push({
      retain: size(from),
      ...(Object.keys(change).length ? { attributes: change } : {}),
    });
  };
  for (let i = 0; i < start; i++) keep(was[i]!, now[i]!);
  const gone = was.slice(start, was.length - end).reduce((sum, unit) => sum + size(unit), 0);
  if (gone) steps.push({ delete: gone });
  for (const { insert, attributes } of now.slice(start, now.length - end))
    steps.push({ insert, attributes });
  for (let i = end; i > 0; i--) keep(was.at(-i)!, now.at(-i)!);
  if (steps.some((step) => step.retain === undefined || step.attributes))
    text.applyDelta(steps, { sanitize: false });
}

function writeCell(stored: Y.XmlElement, cell: PMNode) {
  const children = stored.toArray();
  let text = children.find((child): child is Y.XmlText => child instanceof Y.XmlText);
  if (children.length !== 1 || !text) {
    for (let i = children.length - 1; i >= 0; i--) if (children[i] !== text) stored.delete(i, 1);
    if (!text) stored.insert(0, [(text = new Y.XmlText())]);
  }
  writeText(text, cell);
}

/** Each cell of the tables that are not the same as before, beside where it is stored. */
function changedCells(
  body: Y.XmlFragment,
  doc: PMNode,
  before: PMNode,
  visit: (stored: Y.XmlElement, cell: PMNode) => void,
) {
  if (body.length !== doc.childCount) return;
  const same = new Set(before.content.content);
  doc.forEach((table, _pos, i) => {
    if (table.type !== nodes.table || same.has(table)) return;
    const stored = body.get(i);
    if (!(stored instanceof Y.XmlElement) || stored.nodeName !== 'table') return;
    if (stored.length !== table.childCount) return;
    table.forEach((row, _at, r) => {
      const storedRow = stored.get(r);
      if (!(storedRow instanceof Y.XmlElement) || storedRow.length !== row.childCount) return;
      row.forEach((cell, _offset, c) => {
        const storedCell = storedRow.get(c);
        if (storedCell instanceof Y.XmlElement && isCell(cell)) visit(storedCell, cell);
      });
    });
  });
}

const needsCare = (stored: Y.XmlElement, cell: PMNode) =>
  holdsPicture(cell) ||
  stored.toArray().some((child) => !(child instanceof Y.XmlText) || holdsEmbed(child));

/**
 * Around y-prosemirror writing `doc`: cells with pictures are written first, each into its own text,
 * and taken as done (`mapping`). What it wrote itself, for a table that is new or changed its shape, is
 * put right afterwards. Runs in one transaction.
 */
export function writeAround(
  body: Y.XmlFragment,
  mapping: Map<unknown, unknown>,
  before: PMNode,
  doc: PMNode,
  write: () => void,
) {
  changedCells(body, doc, before, (stored, cell) => {
    const was = mapping.get(stored) as PMNode | undefined;
    if (!was || was === cell || !was.hasMarkup(cell.type, cell.attrs) || !needsCare(stored, cell))
      return;
    writeCell(stored, cell);
    mapping.set(stored, cell);
  });
  write();
  changedCells(body, doc, before, (stored, cell) => {
    if (needsCare(stored, cell)) writeCell(stored, cell);
  });
}
