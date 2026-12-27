// @vitest-environment jsdom
import { DOMSerializer } from '@tiptap/pm/model';
import { CellSelection } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { commands, insertImage, inspect, nodes, schema, viewOnlyDoc } from '../../src/note';
import type { NoteOptions } from '../../src/note';
import { BODY, copyOf, cursor, exchange, noteDoc, open } from './helpers';

afterEach(() => document.body.replaceChildren());

type Side = ReturnType<typeof open>;
/** `#id` is a picture, anything else text. */
type Cell = string[];
const content = (cell: Cell) =>
  cell.map((part) =>
    part.startsWith('#') ? nodes.cell_image.create({ src: part.slice(1) }) : schema.text(part),
  );
/** A note of one line and a table. */
function note(rows: Cell[][], options: NoteOptions = {}): Side {
  const side = open(noteDoc(1, '줄'), options);
  const table = nodes.table.create(
    null,
    rows.map((row) =>
      nodes.table_row.create(
        null,
        row.map((cell) => nodes.table_cell.create(null, content(cell))),
      ),
    ),
  );
  const { view } = side;
  view.dispatch(view.state.tr.insert(view.state.doc.content.size, table));
  return side;
}
const cellsOf = (side: Side) => {
  const found: { pos: number; size: number }[] = [];
  side.view.state.doc.descendants((node, pos) => {
    if (node.type === nodes.table_cell) found.push({ pos, size: node.content.size });
  });
  return found;
};
/** The cursor in cell `i`, before its part `offset`. */
const into = (side: Side, i: number, offset = 0) =>
  cursor(side.view, cellsOf(side)[i]!.pos + 1 + offset);
const show = (side: Side): string[] => {
  const out: string[] = [];
  side.view.state.doc.descendants((node) => {
    if (node.type === nodes.image) out.push(`[${node.attrs.src as string}]`);
    if (!node.isTextblock) return true;
    out.push(
      node.textBetween(0, node.content.size, undefined, (leaf) => `#${leaf.attrs.src as string}`),
    );
    return false;
  });
  return out;
};
/** What is stored of each cell: one text each. */
const stored = (doc: Y.Doc) => {
  const out: unknown[] = [];
  const walk = (parent: Y.XmlFragment) => {
    for (const child of parent.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName !== 'table_cell') walk(child);
      else {
        expect(child.length).toBe(1);
        out.push((child.get(0) as Y.XmlText).toDelta());
      }
    }
  };
  walk(doc.getXmlFragment(BODY));
  return out;
};
const embed = (src: string) => ({ insert: { image: { src, alt: '' } } });
const type = ({ view }: Side, text: string) => view.dispatch(view.state.tr.insertText(text));
const press = ({ view }: Side, key: string) =>
  view.someProp('handleKeyDown', (f) => f(view, new KeyboardEvent('keydown', { key })));
const png = (name: string) => new File(['x'], name, { type: 'image/png' });
/** Uploads that end when told to, by name. */
function uploads() {
  const ends = new Map<string, () => void>();
  return {
    uploadImage: (file: File) =>
      new Promise<string>((resolve) => ends.set(file.name, () => resolve(file.name))),
    async end(name: string) {
      await Promise.resolve();
      ends.get(name)!();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    },
  };
}

describe('a picture put into a cell', () => {
  it('goes where the cursor is, in picked order whichever is uploaded first', async () => {
    const up = uploads();
    const named: string[] = [];
    const side = note([[['앞뒤'], []]], { ...up, onImage: (src) => named.push(src) });
    into(side, 0, 1);
    side.note.addPhotos([png('a'), png('b')]);
    await up.end('b');
    await up.end('a');
    expect(show(side)).toEqual(['줄', '앞#a#b뒤', '']);
    expect(stored(side.doc)[0]).toEqual([
      { insert: '앞' },
      embed('a'),
      embed('b'),
      { insert: '뒤' },
    ]);
    expect(side.note.imageSources()).toEqual(['a', 'b']);
    expect(named.sort()).toEqual(['a', 'b']);
    type(side, '글');
    expect(show(side)[1]).toBe('앞#a#b글뒤');
  });

  it('stands before what is typed while it is uploaded, also with another device in the cell', async () => {
    const up = uploads();
    const side = note([[['앞'], []]], up);
    const other = open(copyOf(side.doc, 2));
    into(side, 0, 1);
    side.note.addPhotos([png('a'), png('b')]);
    type(side, '뒤');
    into(other, 0);
    type(other, '남');
    side.note.receive(Y.encodeStateAsUpdate(other.doc));
    side.note.flush();
    expect(side.note.pendingUploads()).toBe(2);
    await up.end('a');
    await up.end('b');
    expect(show(side)[1]).toBe('남앞#a#b뒤');
  });

  it('is undone alone, and redone', async () => {
    const up = uploads();
    const side = note([[[], []]], up);
    into(side, 0);
    type(side, '앞');
    side.note.addPhotos([png('a')]);
    await up.end('a');
    type(side, '뒤');
    const { view } = side;
    const step = (command: typeof commands.undo) => command(view.state, view.dispatch, view);
    step(commands.undo);
    expect(show(side)[1]).toBe('앞#a');
    step(commands.undo);
    expect(show(side)[1]).toBe('앞');
    step(commands.redo);
    expect(show(side)[1]).toBe('앞#a');
    expect(stored(side.doc)[0]).toEqual([{ insert: '앞' }, embed('a')]);
  });

  it('by the command goes there too', () => {
    const side = note([[['앞뒤']]]);
    into(side, 0, 1);
    insertImage('a', '')(side.view.state, side.view.dispatch);
    type(side, '글');
    expect(show(side)[1]).toBe('앞#a글뒤');
  });
});

describe('a picture in a cell', () => {
  it('goes with Backspace behind it and with Delete before it', () => {
    const side = note([[['앞', '#a', '뒤', '#b']]]);
    into(side, 0, 2);
    press(side, 'Backspace');
    expect(show(side)[1]).toBe('앞뒤#b');
    into(side, 0, 2);
    press(side, 'Delete');
    expect(show(side)[1]).toBe('앞뒤');
    expect(stored(side.doc)[0]).toEqual([{ insert: '앞뒤' }]);
  });

  it('stays, in one text, when rows and columns come and go', () => {
    const side = note([
      [['가', '#a'], ['나']],
      [['#b', '다'], ['#c']],
    ]);
    const run = (command: typeof commands.addRow, cell: number) => {
      into(side, cell);
      command(side.view.state, side.view.dispatch, side.view);
      stored(side.doc);
    };
    run(commands.addColumnBefore, 0);
    run(commands.addRow, 1);
    expect(show(side).join('|')).toBe('줄||가#a|나|||||#b다|#c');
    run(commands.deleteColumn, 0);
    run(commands.deleteRow, 0);
    expect(show(side).join('|')).toBe('줄|||#b다|#c');
    expect(stored(side.doc)).toEqual([[], [], [embed('b'), { insert: '다' }], [embed('c')]]);
  });

  it('can be bold with the text around it', () => {
    const side = note([[['가', '#a', '나']]]);
    const [cell] = cellsOf(side);
    cursor(side.view, cell!.pos + 1, cell!.pos + 4);
    commands.bold(side.view.state, side.view.dispatch);
    const again = open(copyOf(side.doc, 2));
    expect(again.note.readOnly).toBeNull();
    expect(again.view.state.doc.toJSON()).toEqual(side.view.state.doc.toJSON());
    commands.bold(side.view.state, side.view.dispatch);
    expect(stored(side.doc)[0]).toEqual([{ insert: '가' }, embed('a'), { insert: '나' }]);
  });

  it('counts as one place for a search and for marked words behind it', () => {
    const side = note([[['#a', '찾을 말']]]);
    expect(side.note.find(['말'])).toEqual({ at: 1, count: 1 });
    expect(side.view.dom.querySelector('.found')!.textContent).toBe('말');
    side.note.find([]);
    const [cell] = cellsOf(side);
    cursor(side.view, cell!.pos + 2, cell!.pos + 4);
    const range = side.note.selectionRange()!;
    const other = open(copyOf(side.doc, 2));
    expect(other.note.setMarks([{ id: 'm', ...range }])).toMatchObject([{ id: 'm', found: true }]);
    expect(other.view.dom.querySelector('.rcm-note-mark')!.textContent).toBe('찾을');
  });

  it('is asked for again when it was not here, and drawn as other pictures are', () => {
    let here = false;
    const side = note([[['가', '#a']]], { resolveAsset: (src) => (here ? `blob:${src}` : null) });
    expect(side.view.dom.querySelector('td figure.photo img')!.getAttribute('src')).toBeNull();
    here = true;
    side.note.refreshImages('a');
    expect(side.view.dom.querySelector('td figure.photo img')!.getAttribute('src')).toBe('blob:a');
  });

  it('is shown in a note that is read-only', () => {
    const side = note([[['가', '#a', '나']]]);
    expect(viewOnlyDoc(side.doc.getXmlFragment(BODY)).toJSON()).toEqual(
      side.view.state.doc.toJSON(),
    );
  });
});

describe('copied and pasted', () => {
  const copy = (side: Side) =>
    side.view.serializeForClipboard(side.view.state.selection.content()).dom.innerHTML;
  const paste = ({ view }: Side, html: string) =>
    view.pasteHTML(html, new Event('paste') as ClipboardEvent);
  const source = () =>
    note([
      [['가', '#a', '나'], ['#b']],
      [['다'], []],
    ]);

  it('text with a picture goes into another cell as it is', () => {
    const side = source();
    const [cell, , , last] = cellsOf(side);
    cursor(side.view, cell!.pos + 1, cell!.pos + 4);
    const html = copy(side);
    cursor(side.view, last!.pos + 1);
    paste(side, html);
    expect(show(side)).toEqual(['줄', '가#a나', '#b', '다', '가#a나']);
    stored(side.doc);
  });

  it.each([
    ['text and a picture', 0, 4, ['줄가', '[a]', '나']],
    ['a picture alone', 1, 2, ['줄', '[a]']],
  ])('into a line: %s', (_, from, to, expected) => {
    const side = source();
    const [cell] = cellsOf(side);
    cursor(side.view, cell!.pos + 1 + from, cell!.pos + Math.max(to, from + 2));
    const html = copy(side);
    const target = open(noteDoc(2, '줄'));
    cursor(target.view, 2);
    paste(target, html);
    expect(show(target).filter(Boolean)).toEqual(expected);
  });

  it('cells go into cells, and make a table elsewhere', () => {
    const side = source();
    const cells = cellsOf(side);
    side.view.dispatch(
      side.view.state.tr.setSelection(
        CellSelection.create(side.view.state.doc, cells[0]!.pos, cells[1]!.pos),
      ),
    );
    const html = copy(side);
    into(side, 2);
    paste(side, html);
    expect(show(side)).toEqual(['줄', '가#a나', '#b', '가#a나', '#b']);
    expect(stored(side.doc)[2]).toEqual([{ insert: '가' }, embed('a'), { insert: '나' }]);
    const target = open(noteDoc(2, ''));
    cursor(target.view, 1);
    paste(target, html);
    expect(show(target).filter(Boolean)).toEqual(['가#a나', '#b']);
    expect(stored(target.doc)).toHaveLength(2);
  });

  it('dragged out of a cell it stands between lines', () => {
    const side = source();
    const { view } = side;
    const [cell] = cellsOf(side);
    cursor(view, cell!.pos + 1, cell!.pos + 4);
    view.dragging = { slice: view.state.selection.content(), move: true } as typeof view.dragging;
    view.posAtCoords = () => ({ pos: 2, inside: 0 });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [], types: [], getData: () => '' },
    });
    view.dom.dispatchEvent(drop);
    expect(show(side)).toEqual(['줄가', '[a]', '나', '', '#b', '다', '']);
  });

  it('a whole note keeps them in their cells', () => {
    const side = source();
    const html = document.createElement('div');
    html.append(DOMSerializer.fromSchema(schema).serializeFragment(side.view.state.doc.content));
    const target = open(noteDoc(2, ''));
    paste(target, html.innerHTML);
    expect(show(target).filter(Boolean)).toEqual(['줄', '가#a나', '#b', '다']);
  });

  it('a picture between lines goes into a cell, a far one does not', () => {
    const side = source();
    into(side, 3);
    paste(side, '<p>글</p><img src="c"><img src="https://x.test/d.png">');
    expect(show(side).at(-1)).toBe('글#c');
  });
});

describe('a note 0.11.0 stored with pictures as elements in cells', () => {
  type Part = string | [picture: string];
  const cellWith = (...parts: Part[]) => {
    const cell = new Y.XmlElement('table_cell');
    cell.insert(
      0,
      parts.map((part) => {
        if (typeof part === 'string') return new Y.XmlText(part);
        const element = new Y.XmlElement('cell_image');
        element.setAttribute('src', part[0]);
        element.setAttribute('alt', '');
        return element;
      }),
    );
    return cell;
  };
  const damaged = (...cells: Part[][]) => {
    const doc = noteDoc(9, '줄');
    const [table, row] = [new Y.XmlElement('table'), new Y.XmlElement('table_row')];
    row.insert(
      0,
      cells.map((parts) => cellWith(...parts)),
    );
    table.insert(0, [row]);
    doc.getXmlFragment(BODY).insert(1, [table]);
    return doc;
  };
  const cellIn = (doc: Y.Doc, i: number) =>
    ((doc.getXmlFragment(BODY).get(1) as Y.XmlElement).get(0) as Y.XmlElement).get(
      i,
    ) as Y.XmlElement;
  const text = (insert: string) => ({ insert });

  it('is put right when it is opened, and can be written', () => {
    const doc = damaged(
      ['가', ['p'], '나'],
      [['q'], '다'],
      [['r']],
      ['라', ['s'], ['t'], '마'],
      ['바'],
    );
    const origins: boolean[] = [];
    doc.on('update', (_update, _origin, _doc, transaction: Y.Transaction) =>
      origins.push(transaction.local),
    );
    const side = open(doc);
    expect(side.note.readOnly).toBeNull();
    expect(stored(doc)).toEqual([
      [text('가'), embed('p'), text('나')],
      [embed('q'), text('다')],
      [embed('r')],
      [text('라'), embed('s'), embed('t'), text('마')],
      [text('바')],
    ]);
    // A host that passes on only what was done on this device passes these on.
    expect(origins).toEqual([true, true, true, true]);
    expect(show(side)).toEqual(['줄', '가#p나', '#q다', '#r', '라#s#t마', '바']);
    commands.undo(side.view.state, side.view.dispatch, side.view);
    expect(show(side)[1]).toBe('가#p나');
    // Nothing is left to do the next time.
    const before = Y.encodeStateAsUpdate(doc);
    side.note.destroy();
    open(doc);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });

  it('has each picture and text once when two devices put it right apart', () => {
    const base = damaged(['가', ['p'], '나'], [['q']]);
    const [a, b] = [open(copyOf(base, 1)), open(copyOf(base, 2))];
    expect(Y.encodeStateAsUpdate(a.doc)).toEqual(Y.encodeStateAsUpdate(b.doc));
    into(a, 0, 3);
    type(a, '다');
    into(b, 1, 0);
    type(b, '라');
    exchange(a, b);
    for (const side of [a, b]) expect(show(side)).toEqual(['줄', '가#p나다', '라#q']);
  });

  it('loses nothing when the cell was not the same on both devices', () => {
    for (let place = 0; place < 4; place++) {
      const base = damaged(['가', ['p'], '나']);
      const [x, y] = [copyOf(base, 1), copyOf(base, 2)];
      const cell = cellIn(x, 0);
      if (place < 2) (cell.get(0) as Y.XmlText).insert(place, '새');
      else (cell.get(2) as Y.XmlText).insert(place - 2, '새');
      const [a, b] = [open(x), open(y)];
      exchange(a, b);
      expect(show(a)).toEqual(show(b));
      for (const part of ['가', '#p', '나', '새']) expect(show(a)[1]).toContain(part);
      expect(inspect(a.doc.getXmlFragment(BODY))).toEqual([]);
      expect(a.doc.getXmlFragment(BODY).toString()).not.toContain('<cell_image');
    }
  });

  it('is put right when it arrives, as often as it comes', () => {
    const doc = damaged(['가', ['p'], '나']);
    const side = open(copyOf(doc, 1));
    const far = copyOf(side.doc, 2);
    for (let i = 0; i < 3; i++) {
      const known = Y.encodeStateVector(far);
      const row = (far.getXmlFragment(BODY).get(1) as Y.XmlElement).get(0) as Y.XmlElement;
      row.delete(0, 1);
      row.insert(0, [cellWith('가', ['p'], '나')]);
      side.note.receive(Y.encodeStateAsUpdate(far, known));
      side.clock.advance(5000);
      expect(side.note.readOnly).toBeNull();
      expect(stored(side.doc)).toEqual([[text('가'), embed('p'), text('나')]]);
      expect(show(side)).toEqual(['줄', '가#p나']);
      Y.applyUpdate(far, Y.encodeStateAsUpdate(side.doc));
    }
  });

  it('is only shown when it cannot be written', () => {
    const locked: [NoteOptions, (doc: Y.Doc) => void][] = [
      [{ readOnly: true }, () => {}],
      [{ isReadOnly: () => true }, () => {}],
      [{}, (doc) => doc.getXmlFragment(BODY).insert(0, [new Y.XmlElement('unheard')])],
      [{}, (doc) => cellIn(doc, 1).insert(0, [new Y.XmlElement('unheard')])],
    ];
    for (const [options, change] of locked) {
      const doc = damaged(['가', ['p'], '나'], ['다', ['q']]);
      change(doc);
      const before = Y.encodeStateAsUpdate(doc);
      const side = open(doc, options);
      expect(side.view.editable).toBe(false);
      expect(show(side)).toEqual(expect.arrayContaining(['가#p나', '다#q']));
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    }
  });
});

describe('what is stored', () => {
  const problems = (cell: unknown, where = 'table_cell') => {
    const side = note([[['가']]]);
    const body = side.doc.getXmlFragment(BODY);
    const copy = copyOf(side.doc, 5);
    side.note.destroy();
    const table = copy.getXmlFragment(BODY).get(body.length - 1) as Y.XmlElement;
    const holder =
      where === 'line'
        ? (copy.getXmlFragment(BODY).get(0) as Y.XmlElement)
        : ((table.get(0) as Y.XmlElement).get(0) as Y.XmlElement);
    (holder.get(0) as Y.XmlText).insertEmbed(0, cell as object);
    return inspect(copy.getXmlFragment(BODY)).length;
  };
  it('stays the same when a block is moved past the table', () => {
    const blocks = [
      () => nodes.image.create({ src: 'big' }),
      () => nodes.line.create(null, schema.text('다른 줄')),
    ];
    for (const block of blocks)
      for (const from of [0, 1, 2])
        for (const to of [0, 1, 2]) {
          const side = note([[['가', '#p', '나'], ['#q']]]);
          const { view, doc } = side;
          const start = (index: number, tr = view.state.tr) => {
            let at = 0;
            for (let i = 0; i < index; i++) at += tr.doc.child(i).nodeSize;
            return at;
          };
          const node = block();
          view.dispatch(view.state.tr.insert(start(from), node));
          const tr = view.state.tr.delete(start(from), start(from) + node.nodeSize);
          view.dispatch(tr.insert(start(to, tr), node));
          expect(view.state.doc.child(to).eq(node)).toBe(true);
          expect(inspect(doc.getXmlFragment(BODY))).toEqual([]);
          expect(stored(doc)).toEqual([
            [{ insert: '가' }, embed('p'), { insert: '나' }],
            [embed('q')],
          ]);
          expect(viewOnlyDoc(doc.getXmlFragment(BODY)).toJSON()).toEqual(view.state.doc.toJSON());
          side.note.destroy();
        }
  });

  it('is what the editor shows when a line is moved under two tables', () => {
    const side = note([[['#p', '가나다'], ['라']]]);
    const { view, doc } = side;
    const second = nodes.table.create(null, [
      nodes.table_row.create(null, [
        nodes.table_cell.create(null, schema.text('마')),
        nodes.table_cell.create(),
      ]),
    ]);
    const end = () => view.state.doc.content.size;
    view.dispatch(view.state.tr.insert(end(), [second, nodes.image.create({ src: 'big' })]));
    const line = view.state.doc.child(0);
    const tr = view.state.tr.delete(0, line.nodeSize);
    view.dispatch(tr.insert(tr.doc.content.size, line));
    expect(stored(doc)).toEqual([
      [embed('p'), { insert: '가나다' }],
      [{ insert: '라' }],
      [{ insert: '마' }],
      [],
    ]);
  });

  it('stays the same when the table is cut, pasted, deleted, undone and redone', () => {
    const side = note([[['가', '#p', '나'], ['#q']]]);
    const { view, doc } = side;
    const wanted = [[{ insert: '가' }, embed('p'), { insert: '나' }], [embed('q')]];
    const step = (command: typeof commands.undo) => command(view.state, view.dispatch, view);
    const check = (tables: number) => {
      expect(inspect(doc.getXmlFragment(BODY))).toEqual([]);
      expect(doc.getXmlFragment(BODY).toString()).not.toContain('<cell_image');
      expect(stored(doc)).toEqual(Array.from({ length: tables }, () => wanted).flat());
    };
    const at = view.state.doc.child(0).nodeSize;
    const table = view.state.doc.child(1);
    const pause = () => side.clock.advance(5000);
    view.dispatch(view.state.tr.delete(at, at + table.nodeSize));
    check(0);
    pause();
    view.dispatch(view.state.tr.insert(0, table));
    check(1);
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, table));
    check(2);
    while (step(commands.undo))
      expect(doc.getXmlFragment(BODY).toString()).not.toContain('<cell_image');
    while (step(commands.redo))
      expect(doc.getXmlFragment(BODY).toString()).not.toContain('<cell_image');
    check(2);
  });

  it('is known only in its exact form, and only in cells', () => {
    const image = { src: 'a', alt: '' };
    expect(problems({ image })).toBe(0);
    expect(problems({ image }, 'line')).toBe(1);
    for (const other of [
      { image: { src: 'a' } },
      { image: { ...image, width: 3 } },
      { image, other: 1 },
      { image: { src: 1, alt: '' } },
      { formula: 'x' },
    ])
      expect(problems(other)).toBe(1);
  });

  // As elements between texts the first three lost what the other device typed.
  it.each<[string, Cell, Cell, Cell, string[]]>([
    ['a picture and text into an empty cell', [], ['#p'], ['글'], ['#p글', '글#p']],
    [
      'picture deleted, text behind it',
      ['가', '#p', '나'],
      ['가나'],
      ['가', '#p', '나다'],
      ['가나다'],
    ],
    ['text deleted, more typed there', ['가', '#p'], ['#p'], ['가나', '#p'], ['나#p']],
    [
      'two pictures in one text',
      ['가나'],
      ['가', '#p', '나'],
      ['가', '#q', '나'],
      ['가#p#q나', '가#q#p나'],
    ],
  ])('merges %s', (_, base, x, y, expected) => {
    const start = note([[base]]);
    const [a, b] = [open(copyOf(start.doc, 10)), open(copyOf(start.doc, 11))];
    for (const [side, cell] of [
      [a, x],
      [b, y],
    ] as const) {
      const [{ pos, size }] = cellsOf(side) as [{ pos: number; size: number }];
      side.view.dispatch(side.view.state.tr.replaceWith(pos + 1, pos + 1 + size, content(cell)));
    }
    exchange(a, b);
    expect(expected).toContain(show(a)[1]);
    expect(show(b)).toEqual(show(a));
  });
});
