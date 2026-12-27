// Pictures inside table cells. In the editor a picture is a node of its own beside the text. Stored,
// it is an embed in the cell's one text object: `{ image: { src, alt } }`, one position long. As an
// element between two texts it would split the text, and y-prosemirror, which compares such children
// by their place only, would delete or double what another device typed there.
//
// y-prosemirror knows no embeds. Reading, it hands them to `schema.text`, which makes the node of them
// (`schema.ts`). Writing, the cells with pictures are written here.
import type { Mark, Node as PMNode } from '@tiptap/pm/model';
import * as Y from 'yjs';
import { alignBlocks } from './alignBlocks';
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

/** Makes `text` say what `content` says, touching only what differs. */
function writeText(text: Y.XmlText, content: Delta[]) {
  const was = units(text.toDelta() as Delta[]);
  const now = units(content);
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

function writeCell(stored: Y.XmlElement, content: Delta[]) {
  const children = stored.toArray();
  let text = children.find((child): child is Y.XmlText => child instanceof Y.XmlText);
  if (children.length !== 1 || !text) {
    for (let i = children.length - 1; i >= 0; i--) if (children[i] !== text) stored.delete(i, 1);
    if (!text) stored.insert(0, [(text = new Y.XmlText())]);
  }
  writeText(text, content);
}

/** Each cell of the tables that are not `done`, beside where it is stored. */
function cellsOf(
  body: Y.XmlFragment,
  doc: PMNode,
  done: (stored: Y.XmlElement, table: PMNode) => boolean,
  visit: (stored: Y.XmlElement, cell: PMNode) => void,
) {
  if (body.length !== doc.childCount) return;
  doc.forEach((table, _pos, i) => {
    if (table.type !== nodes.table) return;
    const stored = body.get(i);
    if (!(stored instanceof Y.XmlElement) || stored.nodeName !== 'table') return;
    if (done(stored, table)) return;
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
 * Around y-prosemirror writing `doc`: each block gets its element (`alignBlocks`), then cells with pictures are written first, each into its own text,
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
  alignBlocks(body, mapping, doc);
  const same = new Set(before.content.content);
  const unchanged = (_stored: Y.XmlElement, table: PMNode) => same.has(table);
  cellsOf(body, doc, unchanged, (stored, cell) => {
    const was = mapping.get(stored) as PMNode | undefined;
    if (!was || was === cell || !was.hasMarkup(cell.type, cell.attrs) || !needsCare(stored, cell))
      return;
    writeCell(stored, deltaOf(cell));
    mapping.set(stored, cell);
  });
  // A table that is new here, moved or changed its shape is written by y-prosemirror, which counts no
  // picture when it replaces a cell's text, and leaves some of it behind. So every cell it wrote is made to say what the editor shows.
  const kept = new Map<unknown, unknown>();
  body.toArray().forEach((stored) => {
    if (!(stored instanceof Y.XmlElement) || stored.nodeName !== 'table') return;
    kept.set(stored, mapping.get(stored));
    for (const row of stored.toArray())
      if (row instanceof Y.XmlElement)
        for (const cell of row.toArray()) kept.set(cell, mapping.get(cell));
  });
  write();
  const untouched = (stored: Y.XmlElement, table: PMNode) => kept.get(stored) === table;
  cellsOf(body, doc, untouched, (stored, cell) => {
    if (kept.get(stored) !== cell) writeCell(stored, deltaOf(cell));
  });
}

/** A picture as 0.11.0 could store it in a cell: an element (`inspect` has seen its attributes). */
const isStray = (child: unknown): child is Y.XmlElement =>
  child instanceof Y.XmlElement && child.nodeName === 'cell_image';

/** Where the cells with such pictures are: table, row, cell. */
function strayCells(body: Y.XmlFragment): number[][] {
  const found: number[][] = [];
  const walk = (parent: Y.XmlFragment, path: number[]) =>
    parent.toArray().forEach((child, i) => {
      if (!(child instanceof Y.XmlElement)) return;
      const held = child.toArray();
      const known = held.every((inner) => inner instanceof Y.XmlText || isStray(inner));
      if (path.length === 2 && known && held.some(isStray)) found.push([...path, i]);
      else if (path.length < 2 && ['table', 'table_row'].includes(child.nodeName))
        walk(child, [...path, i]);
    });
  walk(body, []);
  return found;
}

/** FNV-1a, in the range of Yjs's client ids. */
const hash = (bytes: Uint8Array) =>
  bytes.reduce((sum, byte) => Math.imul(sum ^ byte, 0x01000193) >>> 0, 0x811c9dc5);

/**
 * Puts pictures that 0.11.0 stored as elements in a cell into the cell's text, where they belong.
 *
 * Several devices can find the same note and each do this before they hear of each other. So the change
 * is written under a client id that follows from the change itself: devices that found the same cell
 * write the very same items, which merge into one. When the cells differ so do the ids, and the merge
 * can show a picture twice, but never loses it.
 */
export function mendCells(
  body: Y.XmlFragment,
  /** `body` in a copy of its document. */
  copied: () => Y.XmlFragment,
  origin: unknown,
): boolean {
  const cells = strayCells(body);
  for (const path of cells) {
    const change = (clientID: number) => {
      const copy = copied();
      let update!: Uint8Array;
      copy.doc!.clientID = clientID;
      copy.doc!.once('update', (made: Uint8Array) => void (update = made));
      const cell = path.reduce<Y.XmlFragment>((at, i) => at.get(i) as Y.XmlElement, copy);
      const content = cell.toArray().flatMap((child): Delta[] => {
        if (child instanceof Y.XmlText) return child.toDelta() as Delta[];
        if (!isStray(child)) return [];
        const src = child.getAttribute('src')!;
        return [{ insert: { image: { src, alt: child.getAttribute('alt') ?? '' } } }];
      });
      copy.doc!.transact(() => writeCell(cell as Y.XmlElement, content));
      return update;
    };
    const known = Y.decodeStateVector(Y.encodeStateVector(body.doc!));
    const id = hash(change(0));
    const update = change(known.has(id) ? new Y.Doc().clientID : id);
    body.doc!.transact((transaction) => {
      Y.applyUpdate(body.doc!, update);
      // Done on this device: a host may pass on nothing else.
      transaction.local = true;
    }, origin);
  }
  return cells.length > 0;
}
