// @vitest-environment jsdom
/// <reference types="node" />
// Two real editors on two Y.Docs that edit apart and then merge.
import { joinBackward } from '@tiptap/pm/commands';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  commands,
  indentLines,
  insertTable,
  KINDS,
  nodes,
  onWholeTable,
  schema,
  splitLine,
  toggleKind,
  viewOnlyDoc,
} from '../../src/note';
import {
  BODY,
  copyOf,
  cursor,
  exchange,
  noteDoc,
  open,
  textblocks,
  texts,
  typeAfter,
  after as at,
} from './helpers';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const pair = (...lines: Parameters<typeof noteDoc>[1][]) => {
  const base = noteDoc(9, ...lines);
  return [open(copyOf(base, 1)), open(copyOf(base, 2))] as const;
};

describe('changes that replaced elements in the first schema', () => {
  it.each(['heading', 'bullet', 'check'] as const)(
    'keeps text typed while another device made the line a %s',
    (kind) => {
      const [a, b] = pair('abc');
      cursor(a.view, at(a.view, 'abc'));
      toggleKind(kind)(a.view.state, a.view.dispatch);
      typeAfter(b.view, 'abc', 'XY');
      exchange(a, b);
      for (const side of [a, b]) {
        expect(texts(side.view)).toEqual(['abcXY']);
        expect(side.view.state.doc.child(0).attrs.kind).toBe(kind);
      }
    },
  );

  it('keeps both texts when two devices typed into the same empty line', () => {
    const [a, b] = pair('');
    a.view.dispatch(a.view.state.tr.insertText('AA', 1));
    b.view.dispatch(b.view.state.tr.insertText('BB', 1));
    exchange(a, b);
    expect(texts(a.view)).toEqual(texts(b.view));
    expect(texts(a.view)[0]).toMatch(/^(AABB|BBAA)$/);
  });

  it('keeps a table, and can still be typed beside, when two devices each deleted one of its two rows', () => {
    const [a, b] = pair('z');
    cursor(a.view, at(a.view, 'z'));
    insertTable(2, 1)(a.view.state, a.view.dispatch);
    exchange(a, b);
    for (const [side, row] of [
      [a, 0],
      [b, 1],
    ] as const) {
      cursor(side.view, textblocks(side.view).filter((block) => !block.line)[row]!.pos + 1);
      deleteRow(side.view.state, side.view.dispatch);
    }
    exchange(a, b);
    expect(a.doc.getXmlFragment(BODY).toString()).toContain('<table');
    typeAfter(a.view, 'z', '!');
    expect(texts(a.view)).toContain('z!');
  });
});

// --- random editing ---

function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, below: (n: number) => Math.floor(next() * n) };
}

/** Every element with its text, keyed by the identity Yjs merges by. */
function elements(doc: Y.Doc) {
  const found = new Map<string, { text: string; around: string[] }>();
  const walk = (parent: Y.XmlFragment, around: string[]) => {
    for (const child of parent.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      const own = child.toArray().filter((c): c is Y.XmlText => c instanceof Y.XmlText);
      const id = `${child._item!.id.client}:${child._item!.id.clock}`;
      const text = own
        .map((t) =>
          t
            .toDelta()
            // A picture in a cell is named by one character, and followed like it.
            .map((d: { insert: string | CellPicture }) =>
              typeof d.insert === 'string' ? d.insert : d.insert.image.src,
            )
            .join(''),
        )
        .join('');
      found.set(id, { text, around });
      walk(child, [id, ...around]);
    }
  };
  walk(doc.getXmlFragment(BODY), []);
  return found;
}
/** Where each character sits: its element and the ones around it. */
const places = (doc: Y.Doc) => {
  const all = elements(doc);
  return new Map(
    [...all].flatMap(([id, { text, around }]) =>
      [...text].map((c) => [c, [id, ...around]] as const),
    ),
  );
};
/** The stored attributes of each file block. */
const filesIn = (doc: Y.Doc) =>
  doc
    .getXmlFragment(BODY)
    .toArray()
    .flatMap((child) =>
      child instanceof Y.XmlElement && child.nodeName === 'file' ? [child.getAttributes()] : [],
    );
/** Everything about a file follows from its src. Neighbours share a type or a size, as real ones do. */
const fileNamed = (src: string) => ({
  src,
  name: `${src}.bin`,
  type: Number(src) % 2 ? 'application/pdf' : 'audio/mp4',
  size: String(100 + (Number(src) % 3)),
});
/**
 * The size of each top-level block, by the identity Yjs merges by. A table that a merge left without
 * a cell counts nothing: the next edit takes it away.
 */
const blockSizes = (side: Side) =>
  new Map(
    side.doc
      .getXmlFragment(BODY)
      .toArray()
      .map((child, i) => {
        const { client, clock } = child._item!.id;
        const node = side.view.state.doc.child(i);
        let cells = 0;
        if (node.type === nodes.table) node.forEach((row) => void (cells += row.childCount));
        const empty = node.type === nodes.table && cells === 0;
        return [`${client}:${clock}`, empty ? 0 : node.nodeSize] as const;
      }),
  );
const chars = (doc: Y.Doc) => [...elements(doc).values()].map((e) => e.text).join('');
/** Takes the characters of `text` out of `pool`, if all of them are in it. */
function take(pool: string[], text: Iterable<string>): boolean {
  const rest = [...pool];
  for (const c of text) {
    const at = rest.indexOf(c);
    if (at < 0) return false;
    rest.splice(at, 1);
  }
  pool.splice(0, pool.length, ...rest);
  return true;
}

type CellPicture = { image: { src: string } };
type Side = ReturnType<typeof open>;
type Rng = ReturnType<typeof random>;

/** The identity of the line element holding the cursor, and the character before the cursor. */
function lineElement(side: Side): string {
  const { $from } = side.view.state.selection;
  let element: Y.XmlFragment = side.doc.getXmlFragment(BODY);
  for (let depth = 0; depth < $from.depth; depth++)
    element = element.get($from.index(depth)) as Y.XmlElement;
  const { client, clock } = (element as Y.XmlElement)._item!.id;
  return `${client}:${clock}`;
}
const before = (side: Side) => {
  const { $from } = side.view.state.selection;
  return $from.parent.textBetween(0, $from.parentOffset).slice(-1);
};

function operations(rng: Rng, fresh: () => string, joins: boolean) {
  const pickBlock = (side: Side, want: 'any' | 'line' | 'cell' = 'any') => {
    const blocks = textblocks(side.view).filter(
      (b) => want === 'any' || b.line === (want === 'line'),
    );
    return blocks[rng.below(blocks.length)];
  };
  const place = (side: Side, want: 'any' | 'line' | 'cell' = 'any') => {
    const block = pickBlock(side, want);
    if (block) cursor(side.view, block.pos + 1 + rng.below(block.size + 1));
    return block;
  };
  const run = (side: Side, command: typeof splitLine) =>
    command(side.view.state, side.view.dispatch, side.view);
  const remove = (side: Side, from: number, to: number) =>
    side.view.dispatch(side.view.state.tr.delete(from, to));
  const lineRange = (side: Side) => {
    const lines = textblocks(side.view).filter((b) => b.line);
    if (lines.length < 2) return undefined;
    const i = rng.below(lines.length - 1);
    return [lines[i]!, lines[Math.min(i + 1 + rng.below(2), lines.length - 1)]!] as const;
  };
  let fileCount = 0;
  const newFile = () => nodes.file.create(fileNamed(String(++fileCount)));
  const anyFile = (side: Side) => {
    const at: number[] = [];
    side.view.state.doc.forEach((node, pos) => void (node.type === nodes.file && at.push(pos)));
    return at[rng.below(at.length)];
  };

  const ops: {
    name: string;
    weight: number;
    deletes: boolean;
    moves: boolean;
    /** Returns the size of the block it moved. */
    run: (side: Side) => number | void;
  }[] = [
    {
      name: 'type',
      weight: 10,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s))
          s.view.dispatch(
            s.view.state.tr.insertText(Array.from({ length: 1 + rng.below(3) }, fresh).join('')),
          );
      },
    },
    {
      name: 'insert file',
      weight: 4,
      deletes: false,
      moves: false,
      run: (s) => {
        if (!place(s, 'line')) return;
        s.view.dispatch(s.view.state.tr.insert(s.view.state.selection.$from.after(1), newFile()));
      },
    },
    {
      name: 'delete file',
      weight: 1,
      deletes: true,
      moves: false,
      run: (s) => {
        const pos = anyFile(s);
        if (pos !== undefined) s.view.dispatch(s.view.state.tr.delete(pos, pos + 1));
      },
    },
    {
      name: 'replace file',
      weight: 2,
      deletes: true,
      moves: false,
      run: (s) => {
        const pos = anyFile(s);
        if (pos !== undefined)
          s.view.dispatch(s.view.state.tr.replaceWith(pos, pos + 1, newFile()));
      },
    },
    {
      name: 'move file',
      weight: 3,
      deletes: false,
      moves: true,
      run: (s) => {
        const pos = anyFile(s);
        if (pos === undefined) return;
        const { doc, tr } = s.view.state;
        const file = doc.nodeAt(pos)!;
        const ends: number[] = [0];
        doc.forEach((node, at) => void ends.push(at + node.nodeSize));
        tr.delete(pos, pos + 1);
        s.view.dispatch(tr.insert(tr.mapping.map(ends[rng.below(ends.length)]!), file));
        return file.nodeSize;
      },
    },
    {
      name: 'picture in a cell',
      weight: 4,
      deletes: false,
      moves: false,
      run: (s) => {
        if (!place(s, 'cell')) return;
        const picture = nodes.cell_image.create({ src: fresh() });
        s.view.dispatch(s.view.state.tr.insert(s.view.state.selection.from, picture));
      },
    },
    {
      name: 'bold',
      weight: 2,
      deletes: false,
      moves: false,
      run: (s) => {
        const block = pickBlock(s);
        if (!block || block.size < 2) return;
        cursor(s.view, block.pos + 1, block.pos + 1 + rng.below(block.size) + 1);
        run(s, commands.bold);
      },
    },
    {
      name: 'kind',
      weight: 3,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s, 'line')) run(s, toggleKind(KINDS[rng.below(KINDS.length)]!));
      },
    },
    {
      name: 'indent',
      weight: 2,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s, 'line')) run(s, indentLines(rng.below(2) ? 1 : -1));
      },
    },
    {
      name: 'check',
      weight: 1,
      deletes: false,
      moves: false,
      run: (s) => {
        const block = pickBlock(s, 'line');
        if (block)
          s.view.dispatch(
            s.view.state.tr.setNodeAttribute(block.pos, 'checked', rng.below(2) === 0),
          );
      },
    },
    {
      name: 'split',
      weight: 4,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s, 'line')) run(s, splitLine);
      },
    },
    {
      name: 'delete',
      weight: 4,
      deletes: true,
      moves: false,
      run: (s) => {
        const block = pickBlock(s);
        if (!block || !block.size) return;
        const from = rng.below(block.size);
        remove(s, block.pos + 1 + from, block.pos + 1 + from + 1 + rng.below(block.size - from));
      },
    },
    {
      name: 'delete lines',
      weight: 2,
      deletes: true,
      moves: false,
      run: (s) => {
        const range = lineRange(s);
        // Whole blocks, from the start of one to the start of a later one.
        if (range) remove(s, range[0].pos, range[1].pos);
      },
    },
    {
      name: 'table',
      weight: 1,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s, 'line')) run(s, insertTable(2, 2));
      },
    },
    {
      name: 'add row',
      weight: 1,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s, 'cell')) run(s, onWholeTable(addRowAfter));
      },
    },
    {
      name: 'add column',
      weight: 1,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s, 'cell')) run(s, onWholeTable(addColumnAfter));
      },
    },
    {
      name: 'delete row',
      weight: 1,
      deletes: true,
      moves: false,
      run: (s) => {
        if (place(s, 'cell')) run(s, onWholeTable(deleteRow));
      },
    },
    {
      name: 'delete column',
      weight: 1,
      deletes: true,
      moves: false,
      run: (s) => {
        if (place(s, 'cell')) run(s, onWholeTable(deleteColumn));
      },
    },
    {
      name: 'join',
      weight: joins ? 3 : 0,
      deletes: false,
      moves: true,
      run: (s) => {
        const lines = textblocks(s.view).filter((b) => b.line && b.index > 0);
        const block = lines[rng.below(lines.length)];
        if (!block) return;
        cursor(s.view, block.pos + 1);
        run(s, joinBackward);
      },
    },
    {
      name: 'picture block',
      weight: joins ? 2 : 0,
      deletes: false,
      moves: false,
      run: (s) => {
        if (place(s, 'line'))
          s.view.dispatch(
            s.view.state.tr.insert(
              s.view.state.selection.$from.after(1),
              nodes.image.create({ src: 'block' }),
            ),
          );
      },
    },
    {
      name: 'move a block',
      weight: 3,
      deletes: false,
      moves: true,
      run: (s) => {
        const { doc, tr } = s.view.state;
        const ends = [0];
        doc.forEach((node, at) => void ends.push(at + node.nodeSize));
        const i = rng.below(doc.childCount);
        const block = doc.child(i);
        tr.delete(ends[i]!, ends[i + 1]!);
        s.view.dispatch(tr.insert(tr.mapping.map(ends[rng.below(ends.length)]!), block));
        return block.nodeSize;
      },
    },
    {
      name: 'delete across lines',
      weight: joins ? 2 : 0,
      deletes: true,
      moves: true,
      run: (s) => {
        const range = lineRange(s);
        if (range)
          remove(
            s,
            range[0].pos + 1 + rng.below(range[0].size + 1),
            range[1].pos + 1 + rng.below(range[1].size + 1),
          );
      },
    },
  ];
  const deck = ops.flatMap((op) => Array<typeof op>(op.weight).fill(op));
  return () => deck[rng.below(deck.length)]!;
}

interface Tally {
  typed: number;
  /** Gone because the other device deleted the whole line or cell holding it. */
  covered: number;
  /** Gone because the other device joined away or moved the block it was typed into. */
  joinedAway: number;
  /** Older text that one device moved (split or join) and the other then deleted where it moved to or from. */
  movedAndDeleted: number;
  duplicated: number;
  restored: number;
}

function play(seed: number, joins: boolean, tally: Tally) {
  const rng = random(seed);
  let code = 0x4e00;
  // One code point per character typed, so each can be followed.
  const fresh = () => String.fromCharCode(code++);
  const next = operations(rng, fresh, joins);
  const [a, b] = pair(
    fresh() + fresh() + fresh(),
    fresh() + fresh(),
    fresh() + fresh() + fresh() + fresh(),
  );
  const where = (message: string) => `seed ${seed}: ${message}`;

  for (let round = 0; round < 3; round++) {
    const base = places(a.doc);
    const sides = [a, b].map((side) => {
      const deleted = new Set<string>();
      const covered = new Set<string>();
      const moved = new Set<string>();
      const filesGone = new Set<string>();
      const typedFrom = code;
      for (let i = 0; i < 8; i++) {
        const op = next();
        const [before, elementsBefore] = [chars(side.doc), elements(side.doc)];
        const filesBefore = filesIn(side.doc);
        const blocks = blockSizes(side);
        const movedSize = op.run(side);
        if (typeof movedSize === 'number') {
          // One side of what crossed is stored anew, never the larger one, and nothing beside it.
          const left = blockSizes(side);
          const anew = [...blocks].reduce((sum, [id, size]) => sum + (left.has(id) ? 0 : size), 0);
          expect(anew, where(`${op.name} replaced too much`)).toBeLessThanOrEqual(movedSize);
        }
        // Counted: when both devices moved a card it is there twice, and one of the two can go.
        const lost = filesBefore.map((file) => file.src!);
        for (const { src } of filesIn(side.doc)) take(lost, [src!]);
        lost.forEach((src) => filesGone.add(src));
        // Backspace right behind a card takes the card, as it does a picture.
        if (!op.deletes && op.name !== 'join')
          expect(lost, where(`${op.name} removed a file`)).toEqual([]);
        // Counted, not just looked up: an earlier merge can have left a character in two places.
        const gone = [...before];
        for (const c of chars(side.doc)) {
          const at = gone.indexOf(c);
          if (at >= 0) gone.splice(at, 1);
        }
        if (!op.deletes) expect(gone, where(`${op.name} removed text`)).toEqual([]);
        gone.forEach((c) => deleted.add(c));
        const elementsNow = elements(side.doc);
        for (const [id, { text }] of elementsBefore) {
          if (elementsNow.has(id)) continue;
          // Table repair may also drop a table left without a single cell, which holds no text.
          expect(
            op.deletes || op.moves || text === '',
            where(`${op.name} replaced an element`),
          ).toBe(true);
          const whole = take(gone, text);
          // Without joins only a block that was moved takes along what another device typed in it.
          if (!joins && !op.moves) expect(whole, where(`${op.name} moved text away`)).toBe(true);
          (whole ? covered : moved).add(id);
        }
      }
      const typed = Array.from({ length: code - typedFrom }, (_, i) =>
        String.fromCharCode(typedFrom + i),
      );
      tally.typed += typed.length;
      return {
        deleted,
        covered,
        moved,
        typed: new Set(typed),
        places: places(side.doc),
        files: filesIn(side.doc).map((file) => file.src!),
        filesGone,
        state: Y.encodeStateAsUpdate(side.doc),
      };
    });
    const [sa, sb] = [sides[0]!, sides[1]!];

    // The same merge in plain Yjs: if an editor's binding deleted or rewrote anything, they differ.
    const plain = new Y.Doc();
    Y.applyUpdate(plain, sa.state);
    Y.applyUpdate(plain, sb.state);
    // Each cursor is left at some place in a line: the merge has to leave it there.
    const cursors = [a, b].map((side) => {
      const lines = textblocks(side.view).filter((block) => block.line);
      const block = lines[rng.below(lines.length)];
      // The line of a note that a merge emptied is only shown.
      if (!block || side.doc.getXmlFragment(BODY).length === 0) return undefined;
      cursor(side.view, block.pos + 1 + rng.below(block.size + 1));
      return { element: lineElement(side), previous: before(side) };
    });
    exchange(a, b);
    [a, b].forEach((side, i) => {
      const was = cursors[i];
      if (!was || !elements(side.doc).has(was.element)) return;
      expect(lineElement(side), where('cursor left its line')).toBe(was.element);
      // A join or split can leave a copy of the character while the one the cursor followed is gone.
      if (
        !joins &&
        was.previous &&
        elements(side.doc).get(was.element)!.text.includes(was.previous)
      ) {
        expect(before(side), where('cursor left its character')).toBe(was.previous);
      }
    });

    // A merge can empty the note; each device then shows a line to type in without storing one.
    const emptied = plain.getXmlFragment(BODY).length === 0;
    if (!emptied)
      expect(a.doc.getXmlFragment(BODY).toString(), where('binding changed the merge')).toBe(
        plain.getXmlFragment(BODY).toString(),
      );

    expect(a.doc.getXmlFragment(BODY).toString(), where('Y.Docs differ')).toBe(
      b.doc.getXmlFragment(BODY).toString(),
    );
    // A file block is one file, never a mix of two, and none goes that nobody took away.
    const files = filesIn(a.doc);
    for (const file of files) expect(file, where('mixed file')).toEqual(fileNamed(file.src!));
    const kept = new Set(files.map((file) => file.src!));
    for (const src of [...sa.files, ...sb.files])
      if (!sa.filesGone.has(src) && !sb.filesGone.has(src))
        expect(kept.has(src), where(`file ${src} vanished without cause`)).toBe(true);
    expect(a.view.state.doc.toJSON(), where('editors differ')).toEqual(b.view.state.doc.toJSON());
    const stored = viewOnlyDoc(a.doc.getXmlFragment(BODY));
    const expected = stored.childCount ? stored : schema.node('doc', null, [nodes.line.create()]);
    expect(a.view.state.doc.toJSON(), where('editor differs from its doc')).toEqual(
      expected.toJSON(),
    );
    expect([a.note.readOnly, b.note.readOnly]).toEqual([null, null]);
    expect(a.doc.getXmlFragment(BODY).toString(), where('stored wrongly')).not.toContain(
      '<cell_image',
    );

    const merged = chars(a.doc);
    const present = new Set(merged);
    tally.duplicated += merged.length - present.size;
    tally.restored += [...present].filter((c) => sa.deleted.has(c) || sb.deleted.has(c)).length;
    for (const c of new Set([...base.keys(), ...sa.typed, ...sb.typed])) {
      if (present.has(c) || sa.deleted.has(c) || sb.deleted.has(c)) continue;
      const author = sa.typed.has(c) ? [sa, sb] : sb.typed.has(c) ? [sb, sa] : undefined;
      if (author) {
        const around = author[0]!.places.get(c)!;
        if (around.some((id) => author[1]!.covered.has(id))) tally.covered++;
        else if (around.some((id) => author[1]!.moved.has(id))) tally.joinedAway++;
        else expect.fail(where(`typed U+${c.charCodeAt(0).toString(16)} vanished without cause`));
      } else {
        const moved = sides.some((s) => s.places.get(c)?.[0] !== base.get(c)![0]);
        expect(moved, where(`old U+${c.charCodeAt(0).toString(16)} vanished without cause`)).toBe(
          true,
        );
        tally.movedAndDeleted++;
      }
    }
  }
  a.note.destroy();
  b.note.destroy();
  document.body.replaceChildren();
}

const SEEDS = Number(process.env.SEEDS ?? 40);
/** `PART=2/4` plays every fourth seed from the second on, to run the parts side by side. */
const [PART, PARTS] = (process.env.PART ?? '1/1').split('/').map(Number) as [number, number];

describe('blocks that were moved or replaced', () => {
  const table = (...cells: string[]) =>
    nodes.table.create(null, [
      nodes.table_row.create(
        null,
        cells.map((text) => nodes.table_cell.create(null, schema.text(text))),
      ),
    ]);
  const file = (src: string) => nodes.file.create({ ...fileNamed(src), src });
  /** Two devices with a note of these blocks. */
  const pairOf = (...blocks: Parameters<typeof schema.node>[2][]) => {
    const [first] = pair('');
    const { state, dispatch } = first.view;
    dispatch.call(first.view, state.tr.replaceWith(0, state.doc.content.size, blocks as never));
    return [open(copyOf(first.doc, 3)), open(copyOf(first.doc, 4))] as const;
  };
  const move = (side: Side, index: number, before: number) => {
    const { doc, tr } = side.view.state;
    const ends = [0];
    doc.forEach((node, at) => void ends.push(at + node.nodeSize));
    tr.delete(ends[index]!, ends[index + 1]!);
    side.view.dispatch(tr.insert(tr.mapping.map(ends[before]!), doc.child(index)));
  };

  it('keeps text typed into a table while a line and a small table move past it', () => {
    const [a, b] = pairOf(
      nodes.line.create(null, schema.text('ab')),
      table('one', 'two', 'three'),
      table('x'),
      nodes.line.create(),
    );
    move(a, 0, 2);
    move(a, 2, 0);
    typeAfter(b.view, 'two', 'NEW');
    exchange(a, b);
    for (const side of [a, b]) {
      expect(texts(side.view)).toEqual(['x', 'onetwoNEWthree', 'ab', '']);
    }
  });

  it('keeps the file put in the place of one that another device deleted', () => {
    const [a, b] = pairOf(file('1'), nodes.line.create());
    a.view.dispatch(a.view.state.tr.replaceWith(0, 1, file('2')));
    b.view.dispatch(b.view.state.tr.delete(0, 1));
    exchange(a, b);
    for (const side of [a, b]) expect(filesIn(side.doc)).toEqual([fileNamed('2')]);
  });

  it('writes each of several distant changes into the block that changed', () => {
    const [a, b] = pair('one', 'two', 'three', 'four');
    const { tr } = a.view.state;
    tr.insertText('!', at(a.view, 'four'));
    tr.insert(at(a.view, 'two') + 1, nodes.line.create(null, schema.text('added')));
    tr.insertText('!', at(a.view, 'one'));
    a.view.dispatch(tr);
    typeAfter(b.view, 'three', 'NEW');
    exchange(a, b);
    for (const side of [a, b])
      expect(texts(side.view)).toEqual(['one!', 'two', 'added', 'threeNEW', 'four!']);
  });
});

describe(`random edits apart, then merged (seeds 1-${SEEDS}, 3 rounds, 8 operations a side)`, () => {
  it.each([
    ['without joins', false],
    ['with joins and deletions across lines', true],
  ] as const)(
    '%s',
    (_name, joins) => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      const tally: Tally = {
        typed: 0,
        covered: 0,
        joinedAway: 0,
        movedAndDeleted: 0,
        duplicated: 0,
        restored: 0,
      };
      for (let seed = PART; seed <= SEEDS; seed += PARTS) play(seed, joins, tally);
      process.stdout.write(`TALLY joins=${joins} seeds=${SEEDS} ${JSON.stringify(tally)}\n`);
      expect([...errors.mock.calls, ...warnings.mock.calls]).toEqual([]);
    },
    600_000,
  );
});

describe('seeds that once failed', () => {
  // 3602: a merge left a table without a cell; Backspace after it selected the table whole and threw.
  // 755: a table the last merge left uneven was mended by the edit that moved a line past it, and stored anew.
  // 86: the same, and the table was what moved: what counts is the size it was stored with.
  // 1133: a table without a cell went along with the edit that moved a card.
  // 2178: a card that was there twice; each device deleted one of the two.
  it.each([
    [3602, true],
    [755, false],
    [86, false],
    [2178, true],
    [1133, false],
  ] as const)('seed %i', (seed, joins) => {
    play(seed, joins, {
      typed: 0,
      covered: 0,
      joinedAway: 0,
      movedAndDeleted: 0,
      duplicated: 0,
      restored: 0,
    });
  });
});
