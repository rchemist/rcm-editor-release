// Which stored block each block of the editor belongs to, settled before y-prosemirror writes.
//
// y-prosemirror compares the two lists from both ends by place. When a block moved, or several changed
// at once, it writes one block over another: the element that held a file holds another one afterwards,
// and what a second device did to the first (deleting it, typing in it) hits the wrong block when the
// two merge. So the stored list is first brought into the order of the new one. A block that stays
// keeps its element, one that moved or was replaced is deleted, and an empty element of the right kind
// stands where it goes, which y-prosemirror fills.
import type { Node as PMNode } from '@tiptap/pm/model';
import * as Y from 'yjs';
import { nodes } from './schema';

/** More pairs than this (thousands of changed blocks at once) are taken in order, not compared. */
const MAX_PAIRS = 250_000;

const NOTHING_SHARED = 1;
const SHARED_END = 5;
const SHARED_START = 6;
const SAME = 100;

/** How many cells of `was` are in `now` as they were. */
function sharedCells(was: PMNode, now: PMNode): number {
  const cells = new Set<PMNode>();
  was.forEach((row) => row.forEach((cell) => void cells.add(cell)));
  let shared = 0;
  now.forEach((row) => row.forEach((cell) => void (shared += Number(cells.has(cell)))));
  return shared;
}

/**
 * How well `now` continues `was`; 0 when it must not, because it is another kind of block or another
 * file or picture. The scores only have to order the choices: the same content before a shared start
 * (a line split keeps its first half) before a shared end before a block that was rewritten whole.
 */
function likeness(stored: Y.XmlElement, was: PMNode | undefined, now: PMNode): number {
  if (stored.nodeName !== now.type.name) return 0;
  if (now.type === nodes.file || now.type === nodes.image) {
    const kept = Object.entries(now.attrs).every(
      ([name, value]) =>
        (now.type === nodes.image && name !== 'src') || stored.getAttribute(name) === value,
    );
    return kept ? SAME : 0;
  }
  if (!was) return NOTHING_SHARED;
  if (was.content.eq(now.content)) return SAME;
  if (now.type === nodes.table) return sharedCells(was, now) ? SHARED_START : NOTHING_SHARED;
  const [before, after] = [was.textContent, now.textContent];
  if (!before || !after) return NOTHING_SHARED;
  if (before[0] === after[0]) return SHARED_START;
  return before.at(-1) === after.at(-1) ? SHARED_END : NOTHING_SHARED;
}

/**
 * The pairs [index in was, index in now] of blocks that are still there, by place in `now`. A table
 * counts when a cell of it is: the editor mends one that a merge left uneven along with the next edit,
 * which can be the one that moves a block past it.
 */
function stillThere(was: (PMNode | undefined)[], now: PMNode[]): [number, number][] {
  // A block can stand in the note twice as one node.
  const places = new Map<PMNode, number[]>();
  was.forEach((node, i) => {
    if (!node) return;
    const held = places.get(node);
    if (held) held.push(i);
    else places.set(node, [i]);
  });
  const pairs = new Map<number, number>();
  now.forEach((node, j) => {
    const i = places.get(node)?.shift();
    if (i !== undefined) pairs.set(j, i);
  });
  const tables = new Set([...places.values()].flat().filter((i) => was[i]!.type === nodes.table));
  now.forEach((node, j) => {
    if (node.type !== nodes.table || pairs.has(j)) return;
    let [best, most] = [-1, 0];
    for (const i of tables) {
      const shared = sharedCells(was[i]!, node);
      if (shared > most) [best, most] = [i, shared];
    }
    if (best < 0) return;
    pairs.set(j, best);
    tables.delete(best);
  });
  return [...pairs].map(([j, i]): [number, number] => [i, j]).sort((a, b) => a[1] - b[1]);
}

/** Those of `pairs` that did not cross. */
function inOrder(pairs: [number, number][], was: (PMNode | undefined)[]): [number, number][] {
  if (pairs.every(([i], k) => k === 0 || pairs[k - 1]![0] < i)) return pairs;
  // Of what crossed, the larger part stays: another device is likelier to be writing there.
  const best = pairs.map(([i]) => was[i]!.nodeSize);
  const previous = pairs.map(() => -1);
  let last = 0;
  for (let k = 0; k < pairs.length; k++) {
    const own = best[k]!;
    for (let p = 0; p < k; p++)
      if (pairs[p]![0] < pairs[k]![0] && best[p]! + own > best[k]!) {
        best[k] = best[p]! + own;
        previous[k] = p;
      }
    if (best[k]! > best[last]!) last = k;
  }
  const kept: [number, number][] = [];
  for (let k = last; k >= 0; k = previous[k]!) kept.push(pairs[k]!);
  return kept.reverse();
}

/** Pairs of changed blocks between two that stayed, in order, as alike as possible. */
function matchChanged(
  was: number[],
  now: number[],
  like: (i: number, j: number) => number,
): [number, number][] {
  if (!was.length || !now.length) return [];
  if (was.length === now.length) {
    const straight = was.map((i, k): [number, number] => [i, now[k]!]);
    const shares = was.length === 1 ? NOTHING_SHARED : SHARED_END;
    if (straight.every(([i, j]) => like(i, j) >= shares)) return straight;
  }
  const out: [number, number][] = [];
  if (was.length * now.length > MAX_PAIRS) {
    let k = 0;
    for (const j of now) {
      if (k === was.length) break;
      if (like(was[k]!, j)) out.push([was[k++]!, j]);
    }
    return out;
  }
  const width = now.length + 1;
  const score = was.map((i) => now.map((j) => like(i, j)));
  const total = new Int32Array((was.length + 1) * width);
  const paired = (a: number, b: number) =>
    score[a]![b]! ? score[a]![b]! + total[(a + 1) * width + b + 1]! : -1;
  for (let a = was.length - 1; a >= 0; a--)
    for (let b = now.length - 1; b >= 0; b--)
      total[a * width + b] = Math.max(
        paired(a, b),
        total[(a + 1) * width + b]!,
        total[a * width + b + 1]!,
      );
  for (let a = 0, b = 0; a < was.length && b < now.length;) {
    if (paired(a, b) === total[a * width + b]) out.push([was[a++]!, now[b++]!]);
    else if (total[a * width + b + 1] === total[a * width + b]) b++;
    else a++;
  }
  return out;
}

/** Brings the blocks of `body` into the order of `doc`. `mapping` says what each held until now. */
export function alignBlocks(body: Y.XmlFragment, mapping: Map<unknown, unknown>, doc: PMNode) {
  const stored = body.toArray();
  if (!stored.every((child): child is Y.XmlElement => child instanceof Y.XmlElement)) return;
  const was = stored.map((element) => mapping.get(element) as PMNode | undefined);
  const now = doc.content.content;
  const least = Math.min(was.length, now.length);
  let start = 0;
  while (start < least && was[start] === now[start]) start++;
  let end = 0;
  while (end < least - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  const wasLeft = was.slice(start, was.length - end);
  const nowLeft = now.slice(start, now.length - end);
  if (!nowLeft.length && !wasLeft.length) return;

  const like = (i: number, j: number) => likeness(stored[start + i]!, wasLeft[i], nowLeft[j]!);
  const pairs = stillThere(wasLeft, nowLeft);
  const wanted = new Set(pairs.map(([i]) => i));
  const known = new Set(pairs.map(([, j]) => j));
  /** By place in `nowLeft`, the place in `wasLeft` it keeps the element of. */
  const from = new Map<number, number>();
  let [i, j] = [0, 0];
  for (const [nextI, nextJ] of [
    ...inOrder(pairs, wasLeft),
    [wasLeft.length, nowLeft.length] as const,
  ]) {
    const [changed, fresh]: [number[], number[]] = [[], []];
    // What moved away gives nothing to what stands there now, and what moved here takes nothing.
    for (; i < nextI; i++) if (!wanted.has(i)) changed.push(i);
    for (; j < nextJ; j++) if (!known.has(j)) fresh.push(j);
    for (const [a, b] of matchChanged(changed, fresh, like)) from.set(b, a);
    if (nextJ < nowLeft.length) from.set(nextJ, nextI);
    i = nextI + 1;
    j = nextJ + 1;
  }

  const kept = new Set(from.values());
  for (let k = wasLeft.length - 1; k >= 0; k--) {
    if (kept.has(k)) continue;
    mapping.delete(stored[start + k]);
    body.delete(start + k, 1);
  }
  // With no old block among them, y-prosemirror makes the new ones itself, and all of them right.
  if (kept.size === 0) return;
  for (let k = 0; k < nowLeft.length;) {
    const added: Y.XmlElement[] = [];
    while (k + added.length < nowLeft.length && !from.has(k + added.length))
      added.push(new Y.XmlElement(nowLeft[k + added.length]!.type.name));
    if (added.length) body.insert(start + k, added);
    k += added.length + 1;
  }
}
