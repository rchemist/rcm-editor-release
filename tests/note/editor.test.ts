// @vitest-environment jsdom
import { addColumnAfter, addRowAfter } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import * as Y from 'yjs';
import {
  clipboardSerializer,
  commands,
  flattenLists,
  insertImage,
  MAX_HOLD_MS,
  nodes,
  onWholeTable,
  PASTE_SETTLE_MS,
  QUIET_MS,
  splitLine,
  clearFormat,
  toggleKind,
} from '../../src/note';
import { createPeer } from './peer';
import {
  BODY,
  after as at,
  copyOf,
  cursor,
  exchange,
  noteDoc,
  open,
  textblocks,
  texts,
  typeAfter,
} from './helpers';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

const run = (view: ReturnType<typeof open>['view'], command: typeof splitLine) =>
  command(view.state, view.dispatch, view);
const type = (view: ReturnType<typeof open>['view'], text: string) =>
  view.dispatch(view.state.tr.insertText(text));
const fire = (view: ReturnType<typeof open>['view'], kind: string, data = '') =>
  view.dom.dispatchEvent(new CompositionEvent(kind, { data, bubbles: true }));

describe('lines', () => {
  it('keeps every kind of content through the Y.Doc', () => {
    const { view, doc } = open(noteDoc(1, ['check', '본문']));
    view.dom.querySelector<HTMLButtonElement>('.task-box')!.click();
    cursor(view, at(view, '본문'));
    run(view, commands.table);
    insertImage('data:,x', 'x')(view.state, view.dispatch);
    const reopened = open(copyOf(doc, 2)).view;
    expect(reopened.state.doc.toJSON()).toEqual(view.state.doc.toJSON());
    expect(reopened.state.doc.child(0).attrs.checked).toBe(true);
  });

  it('continues a checklist unchecked on Enter, and leaves it from an empty line', () => {
    const { view } = open(noteDoc(1, ['check', '빵']));
    view.dom.querySelector<HTMLButtonElement>('.task-box')!.click();
    cursor(view, at(view, '빵'));
    run(view, splitLine);
    expect(view.state.doc.content.content.map((n) => [n.attrs.kind, n.attrs.checked])).toEqual([
      ['check', true],
      ['check', false],
    ]);
    run(view, splitLine);
    expect(view.state.doc.child(1).attrs.kind).toBe('body');
  });

  it('removes the format, not the line break, on Backspace at the start of a list line', () => {
    const { view } = open(noteDoc(1, 'a', ['bullet', 'b']));
    cursor(view, at(view, 'b') - 1);
    run(view, clearFormat);
    expect(texts(view)).toEqual(['a', 'b']);
    expect(view.state.doc.child(1).attrs.kind).toBe('body');
  });

  it('tells a screen reader the title, the place in a list and the state of a checkbox', () => {
    const { view } = open(noteDoc(1, '제목', ['number', 'a'], ['number', 'b'], ['check', 'c']));
    const lines = [...view.dom.querySelectorAll('[data-line]')];
    expect(
      lines.map((l) => [
        l.getAttribute('role'),
        l.getAttribute('aria-posinset'),
        l.getAttribute('aria-setsize'),
      ]),
    ).toEqual([
      ['heading', null, null],
      ['listitem', '1', '2'],
      ['listitem', '2', '2'],
      ['listitem', '1', '1'],
    ]);
    const box = lines[3]!.querySelector('[role=checkbox]')!;
    expect([box.getAttribute('aria-checked'), box.getAttribute('aria-label')]).toEqual([
      'false',
      'c',
    ]);
  });
});

describe('clipboard', () => {
  it('writes lines as real lists and reads them back', () => {
    const { view } = open(noteDoc(1, '머리', ['bullet', 'a'], ['number', 'b'], ['check', 'c']));
    view.dispatch(view.state.tr.setNodeAttribute(view.state.doc.child(0).nodeSize, 'indent', 0));
    const holder = document.createElement('div');
    holder.append(clipboardSerializer.serializeFragment(view.state.doc.content));
    expect([...holder.querySelectorAll('ul > li, ol > li')].map((li) => li.textContent)).toEqual([
      'a',
      'b',
      'c',
    ]);
    view.dispatch(view.state.tr.delete(0, view.state.doc.content.size));
    view.pasteHTML(holder.innerHTML, new Event('paste') as ClipboardEvent);
    expect(view.state.doc.content.content.map((n) => [n.attrs.kind, n.textContent])).toEqual([
      ['body', '머리'],
      ['bullet', 'a'],
      ['number', 'b'],
      ['check', 'c'],
    ]);
  });

  it('reads nested lists, paragraphs inside items and checkboxes from other apps', () => {
    const html =
      '<ul><li><p>one</p><ul><li>two</li></ul></li><li><input type="checkbox" checked> done</li></ul><ol><li>n</li></ol>';
    const { view } = open(noteDoc(1, ''));
    view.pasteHTML(flattenLists(html), new Event('paste') as ClipboardEvent);
    expect(
      view.state.doc.content.content.map((n) => [
        n.attrs.kind,
        n.attrs.indent,
        n.attrs.checked,
        n.textContent.trim(),
      ]),
    ).toEqual([
      ['bullet', 0, false, 'one'],
      ['bullet', 1, false, 'two'],
      ['check', 0, true, 'done'],
      ['number', 0, false, 'n'],
    ]);
  });

  it('ends a composition before pasting, keeping the line breaks', () => {
    // jsdom has no layout to scroll by.
    const { view, clock } = open(noteDoc(1, '가'), {
      android: false,
      props: { handleScrollToSelection: () => true },
    });
    cursor(view, at(view, '가'));
    fire(view, 'compositionstart');
    const paste = Object.assign(new Event('paste', { cancelable: true, bubbles: true }), {
      clipboardData: { getData: (kind: string) => (kind === 'text/plain' ? '첫 줄\n둘째 줄' : '') },
    });
    view.dom.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    // jsdom has no input method to end on blur; say what a browser says.
    fire(view, 'compositionend');
    clock.advance(PASTE_SETTLE_MS);
    expect(texts(view)).toEqual(['가첫 줄', '둘째 줄']);
  });

  it('drops a paste still waiting when the note closes', () => {
    const { view, note, clock, doc } = open(noteDoc(1, '가'));
    fire(view, 'compositionstart');
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? '늦은 글' : ''), files: [] },
    });
    view.dom.dispatchEvent(paste);
    note.destroy();
    clock.advance(PASTE_SETTLE_MS);
    expect(doc.getXmlFragment(BODY).toString()).not.toContain('늦은 글');
  });
});

describe('changes from another device', () => {
  const setup = () => {
    const side = open(noteDoc(1, '가', '다른 줄'));
    const peer = createPeer(side.doc, BODY, (update) => side.note.receive(update));
    cursor(side.view, at(side.view, '가'));
    return { ...side, peer };
  };

  it('wait while composing and typing, and for a quiet moment after it', () => {
    const { view, note, peer, clock } = setup();
    fire(view, 'compositionstart');
    peer.insert([0], 'same-after', '[원격]');
    for (let waited = 0; waited < MAX_HOLD_MS * 3; waited += 500) {
      fire(view, 'compositionupdate', '가');
      clock.advance(500);
    }
    expect([note.held, texts(view)[0]]).toEqual([1, '가']);
    fire(view, 'compositionend', '가');
    clock.advance(QUIET_MS - 1);
    expect(note.held).toBe(1);
    clock.advance(1);
    expect(texts(view)[0]).toBe('가[원격]');
  });

  it('leave the cursor before text appended to its line', () => {
    const { view, peer, clock } = setup();
    peer.insert([0], 'same-after', '[원격]');
    clock.advance(QUIET_MS);
    type(view, '나');
    expect(texts(view)[0]).toBe('가나[원격]');
  });

  it.each([
    [1, 2],
    [3_000_000_000, 700_000_000],
  ])('never split what is typed at the cursor (client %i, other %i)', (here, there) => {
    const base = noteDoc(9, 'ab');
    const side = open(copyOf(base, here));
    const other = open(copyOf(base, there));
    cursor(side.view, at(side.view, 'ab'));
    typeAfter(other.view, 'ab', '[원격]');
    side.note.receive(Y.encodeStateAsUpdate(other.doc));
    type(side.view, 'c');
    type(side.view, 'd');
    side.clock.advance(QUIET_MS);
    expect(texts(side.view)).toEqual(['abcd[원격]']);
    expect(side.doc.clientID).toBe(here);
    type(side.view, 'e');
    other.note.receive(Y.encodeStateAsUpdate(side.doc));
    other.note.flush();
    expect(texts(other.view)).toEqual(['abcde[원격]']);
  });

  it.each([
    ['with no ids left below the other', 7, 'ab'],
    ['when the change is in another line', 700_000_000, 'other line'],
  ])('keep the own client id %s', (_, there, line) => {
    const base = noteDoc(9, 'ab', 'other line');
    const side = open(copyOf(base, 3_000_000_000));
    const other = open(copyOf(base, there));
    cursor(side.view, at(side.view, 'ab'));
    typeAfter(other.view, line, '!');
    side.note.receive(Y.encodeStateAsUpdate(other.doc));
    type(side.view, 'c');
    expect(side.doc.clientID).toBe(3_000_000_000);
  });

  it('are typed before under an id from a range too wide for two devices to meet in', () => {
    const base = noteDoc(9, 'ab');
    const picks = [0, 1 - 2 ** -32].map((random) => {
      const side = open(copyOf(base, 3_000_000_000));
      const other = open(copyOf(base, 700_000_000));
      cursor(side.view, at(side.view, 'ab'));
      typeAfter(other.view, 'ab', '!');
      const spy = vi.spyOn(Math, 'random').mockReturnValue(random);
      side.note.receive(Y.encodeStateAsUpdate(other.doc));
      spy.mockRestore();
      return side.doc.clientID;
    });
    expect(picks[0]).toBe(699_999_999);
    expect(picks[0]! - picks[1]!).toBeGreaterThan(2 ** 26);
  });

  it('leave the document its own client id when the editor closes', () => {
    const base = noteDoc(9, 'ab');
    const side = open(copyOf(base, 3_000_000_000));
    const other = open(copyOf(base, 700_000_000));
    cursor(side.view, at(side.view, 'ab'));
    typeAfter(other.view, 'ab', '!');
    side.note.receive(Y.encodeStateAsUpdate(other.doc));
    expect(side.doc.clientID).toBeLessThan(700_000_000);
    side.note.destroy();
    expect(side.doc.clientID).toBe(3_000_000_000);
  });

  it('show up in a new note that is still empty here', () => {
    const side = open(new Y.Doc());
    const other = open(noteDoc(2, '저쪽'));
    side.note.receive(Y.encodeStateAsUpdate(other.doc));
    side.clock.advance(QUIET_MS);
    expect(texts(side.view)).toEqual(['저쪽']);
  });

  it('do not wait for ever under a typist whose keyboard composes nothing', () => {
    const { view, note, peer, clock } = setup();
    peer.insert([0], 'other', '[원격]');
    for (let waited = 0; waited < MAX_HOLD_MS; waited += 100) {
      view.dom.dispatchEvent(new InputEvent('input', { bubbles: true }));
      clock.advance(100);
    }
    expect(note.held).toBe(0);
  });

  it('leave the cursor on an empty line', () => {
    const side = open(noteDoc(1, '가', '', '끝'));
    const peer = createPeer(side.doc, BODY, (update) => side.note.receive(update));
    cursor(side.view, side.view.state.doc.child(0).nodeSize + 1);
    peer.insert([0], 'same-after', '[원격]');
    side.clock.advance(QUIET_MS);
    type(side.view, '나');
    expect(texts(side.view)).toEqual(['가[원격]', '나', '끝']);
  });

  it('never hold back what was typed here', () => {
    const { view, peer, doc } = setup();
    fire(view, 'compositionstart');
    peer.insert([0], 'same-after', '[원격]');
    type(view, '나');
    expect(doc.getXmlFragment(BODY).toString()).toContain('가나');
  });

  it('leave undo to what was typed here', () => {
    const { view, peer, clock } = setup();
    type(view, '내 글');
    peer.insert([0], 'other', '[원격]');
    clock.advance(QUIET_MS);
    run(view, commands.undo);
    expect(texts(view)).toEqual(['가', '다른 줄[원격]']);
  });
});

describe('a selected picture', () => {
  const setup = (...lines: string[]) => {
    const base = noteDoc(9, ...lines);
    const author = open(base);
    cursor(author.view, at(author.view, lines[0]!));
    insertImage('ab12', '')(author.view.state, author.view.dispatch);
    author.view.dispatch(author.view.state.tr.insertText('밑'));
    const side = open(copyOf(base, 1));
    const other = open(copyOf(base, 2));
    const select = (view: EditorView) => {
      let at = -1;
      view.state.doc.forEach((node, pos) => void (node.type === nodes.image && (at = pos)));
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
    };
    select(side.view);
    const arrive = () => {
      side.note.receive(Y.encodeStateAsUpdate(other.doc));
      side.clock.advance(QUIET_MS);
    };
    return { side, other, select, arrive };
  };

  it('stays selected when another device writes elsewhere', () => {
    const { side, other, arrive } = setup('위');
    typeAfter(other.view, '위', '!');
    arrive();
    expect(texts(side.view)).toEqual(['위!', '', '밑']);
    expect((side.view.state.selection as NodeSelection).node?.type).toBe(nodes.image);
  });

  it('leaves a cursor, not the next line selected, when another device deletes it', () => {
    const { side, other, select, arrive } = setup('위');
    select(other.view);
    other.view.dispatch(other.view.state.tr.deleteSelection());
    arrive();
    expect(texts(side.view)).toEqual(['위', '밑']);
    expect(side.view.state.selection).toBeInstanceOf(TextSelection);
    type(side.view, 'x');
    expect(texts(side.view).join('')).toContain('밑');
  });

  it('does not stop the other changes when it was the last block', () => {
    const { side, other, select, arrive } = setup('위');
    const drop = (view: EditorView) => {
      const last = view.state.doc.lastChild!;
      const end = view.state.doc.content.size;
      view.dispatch(view.state.tr.delete(end - last.nodeSize, end));
    };
    drop(other.view);
    arrive();
    select(side.view);
    select(other.view);
    other.view.dispatch(other.view.state.tr.deleteSelection());
    typeAfter(other.view, '위', '!');
    arrive();
    expect(texts(side.view)).toEqual(['위!']);
    type(side.view, 'x');
    expect(side.doc.getXmlFragment(BODY).toString()).toContain('!');
  });
});

describe('a table two devices reshaped', () => {
  it('is rectangular by the time the cursor is in it, so rows can still be added', () => {
    const base = noteDoc(9, 'z');
    const [a, b] = [open(copyOf(base, 1)), open(copyOf(base, 2))];
    cursor(a.view, at(a.view, 'z'));
    run(a.view, commands.table);
    exchange(a, b);
    const firstCell = (side: typeof a) =>
      cursor(side.view, textblocks(side.view).find((block) => !block.line)!.pos + 1);
    firstCell(a);
    run(a.view, addColumnAfter);
    firstCell(b);
    run(b.view, addRowAfter);
    exchange(a, b);
    exchange(a, b);
    // Nothing is written because the other device's change arrived.
    expect(a.doc.getXmlFragment(BODY).toString()).toBe(b.doc.getXmlFragment(BODY).toString());
    firstCell(a);
    run(a.view, onWholeTable(addRowAfter));
    const table = a.view.state.doc.content.content.find((n) => n.type.name === 'table')!;
    expect(new Set(table.content.content.map((row) => row.childCount))).toEqual(new Set([3]));
  });
});

describe('content this version does not know', () => {
  const unknown: [string, (body: Y.XmlFragment) => void][] = [
    ['element', (body) => body.insert(1, [new Y.XmlElement('drawing')])],
    ['attribute', (body) => (body.get(0) as Y.XmlElement).setAttribute('color', 'red')],
    ['value', (body) => (body.get(0) as Y.XmlElement).setAttribute('kind', 'toggle')],
    [
      'mark',
      (body) => ((body.get(0) as Y.XmlElement).get(0) as Y.XmlText).format(0, 1, { underline: {} }),
    ],
    [
      'misplaced element',
      (body) => (body.get(0) as Y.XmlElement).insert(0, [new Y.XmlElement('line')]),
    ],
  ];

  it.each(unknown)(
    '%s on opening: the doc is untouched and the note is read-only',
    (_name, add) => {
      const doc = noteDoc(1, '글');
      add(doc.getXmlFragment(BODY));
      const before = Y.encodeStateAsUpdate(doc);
      const { view, note } = open(doc);
      expect(note.readOnly).not.toBeNull();
      expect(view.editable).toBe(false);
      expect(view.state.doc.textContent).toContain('글');
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    },
  );

  it.each(unknown)(
    '%s arriving from another device: held, and the note turns read-only',
    (_name, add) => {
      const doc = noteDoc(1, '글');
      const { view, note, clock } = open(doc);
      const newer = copyOf(doc, 2);
      add(newer.getXmlFragment(BODY));
      const before = Y.encodeStateAsUpdate(doc);
      note.receive(Y.encodeStateAsUpdate(newer));
      clock.advance(QUIET_MS);
      expect(note.readOnly).not.toBeNull();
      expect(view.editable).toBe(false);
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    },
  );
});

describe('a note that is only looked at', () => {
  const bare = (body: Y.XmlFragment) => {
    const line = new Y.XmlElement('line');
    body.insert(0, [line]);
    line.insert(0, [new Y.XmlText('글')]);
  };

  it.each([
    ['empty', () => {}],
    ['written without the attributes the editor fills in', bare],
  ] as const)('%s: stays byte for byte what it was', (_name, fill) => {
    const doc = new Y.Doc();
    fill(doc.getXmlFragment(BODY));
    const before = Y.encodeStateAsUpdate(doc);
    const { view, note } = open(doc);
    note.find([]);
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });
});

describe('a picture', () => {
  it('has a placeholder until it is on this device, and nothing but its name in the document', async () => {
    let here = undefined as string | undefined;
    const { view, note, doc } = open(noteDoc(1, '글'), {
      resolveAsset: async () => here,
      missingPhotoLabel: '아직 없음',
    });
    insertImage('ab12', '')(view.state, view.dispatch);
    const figure = () => view.dom.querySelector('figure')!;
    await Promise.resolve();
    expect(figure().querySelector('figcaption')!.textContent).toBe('아직 없음');
    here = 'blob:x';
    note.refreshImages();
    await vi.waitFor(() =>
      expect(figure().querySelector('img')!.getAttribute('src')).toBe('blob:x'),
    );
    expect(doc.getXmlFragment(BODY).toString()).toContain('ab12');
    expect(doc.getXmlFragment(BODY).toString()).not.toContain('blob:');
  });
});

describe('pictures that arrive late', () => {
  it('are asked for by name, and those shown are left alone', async () => {
    const here = new Map<string, string>([['c', 'blob:c']]);
    const asked: string[] = [];
    const { view, note, doc } = open(noteDoc(1, '글'), {
      resolveAsset: (src) => (asked.push(src), here.get(src)),
    });
    for (const src of ['a', 'b', 'c']) insertImage(src, '')(view.state, view.dispatch);
    const shown = () =>
      [...view.dom.querySelectorAll('img')].map((img) => img.getAttribute('src')).sort();
    await vi.waitFor(() => expect(shown()).toEqual(['blob:c', null, null]));
    here.set('a', 'blob:a').set('b', 'blob:b');
    const before = Y.encodeStateAsUpdate(doc);
    const { selection } = view.state;
    asked.length = 0;
    note.refreshImages('a');
    await vi.waitFor(() => expect(shown()).toEqual(['blob:a', 'blob:c', null]));
    note.refreshImages('c');
    expect(asked).toEqual(['a']);
    expect(view.state.selection.eq(selection)).toBe(true);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    // One whose address led nowhere is asked for again too.
    const img = view.dom.querySelector<HTMLImageElement>('img[src="blob:c"]')!;
    const set = vi.spyOn(img, 'src', 'set');
    img.dispatchEvent(new Event('error'));
    note.refreshImages('c');
    await vi.waitFor(() => expect(set).toHaveBeenCalledWith('blob:c'));
  });
});

describe('a note that undo or redo empties', () => {
  const undone = () => {
    const side = open(new Y.Doc());
    type(side.view, '가');
    const updates = vi.fn();
    side.doc.on('update', updates);
    commands.undo(side.view.state, side.view.dispatch, side.view);
    return { ...side, updates, body: side.doc.getXmlFragment(BODY) };
  };

  it('shows a line that is not written until something is done in it', () => {
    const { view, updates, body } = undone();
    expect(body.length).toBe(0);
    expect(updates).toHaveBeenCalledTimes(1); // the undo itself
    expect(texts(view)).toEqual(['']);
    expect(view.state.selection).toBeInstanceOf(TextSelection);
    type(view, '나');
    expect(texts(view)).toEqual(['나']);
    expect(body.length).toBe(1);
  });

  it('takes Enter and a list button there, and redo brings the text back', () => {
    const enter = undone();
    splitLine(enter.view.state, enter.view.dispatch, enter.view);
    expect(texts(enter.view)).toEqual(['', '']);
    const list = undone();
    toggleKind('check')(list.view.state, list.view.dispatch, list.view);
    expect(list.view.state.doc.child(0).attrs.kind).toBe('check');
    const redo = undone();
    commands.redo(redo.view.state, redo.view.dispatch, redo.view);
    expect(texts(redo.view)).toEqual(['가']);
  });

  it('does so for redo after another device removed the other lines', () => {
    const { view, note, doc } = open(noteDoc(1, '가', '끝'));
    const body = doc.getXmlFragment(BODY);
    view.dispatch(view.state.tr.delete(0, view.state.doc.child(0).nodeSize));
    commands.undo(view.state, view.dispatch, view);
    const theirs = copyOf(doc, 2);
    theirs.getXmlFragment(BODY).delete(1, 1);
    note.receive(Y.encodeStateAsUpdate(theirs));
    note.flush();
    expect(texts(view)).toEqual(['가']);
    commands.redo(view.state, view.dispatch, view);
    expect(body.length).toBe(0);
    expect(texts(view)).toEqual(['']);
  });
});
