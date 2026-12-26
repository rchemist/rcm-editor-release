// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AllSelection, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  commands,
  insertImage,
  NoteEditor,
  QUIET_MS,
  splitLine,
  type NoteHandle,
  type NoteMark,
  type NoteMarkChange,
  type NoteOptions,
  type NoteSelectionItem,
} from '../../src/note';
import { after, BODY, copyOf, cursor, exchange, noteDoc, open, typeAfter } from './helpers';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

type Side = ReturnType<typeof open>;

/** The words drawn as `id`, lines apart. */
const drawn = (side: Pick<Side, 'view'>, id = 'a') =>
  [...side.view.dom.querySelectorAll('[data-line], td')]
    .map((line) =>
      [...line.querySelectorAll(`[data-mark="${id}"]`)].map((el) => el.textContent).join(''),
    )
    .filter(Boolean)
    .join('\n');

const select = (side: Side, words: string) =>
  cursor(side.view, after(side.view, words) - words.length, after(side.view, words));

function mark(side: Side, words: string, id = 'a'): NoteMark {
  select(side, words);
  const { from, to } = side.note.selectionRange()!;
  return { id, from, to };
}

/** A note with `words` marked, and what a host has stored of the mark. */
function marked(doc: Y.Doc, words: string, options: NoteOptions = {}) {
  const stored = new Map<string, NoteMarkChange>();
  const side = open(doc, {
    ...options,
    onMarksChange: (changed) => changed.forEach((m) => stored.set(m.id, m)),
  });
  const given = mark(side, words);
  stored.set('a', { ...given, found: true });
  expect(side.note.setMarks([given])).toEqual([{ id: 'a', found: true }]);
  const rest = () => side.clock.advance(QUIET_MS);
  return { ...side, stored, given, rest };
}

/** What another device draws, or this one when it opens the note again. */
const reopened = (doc: Y.Doc, marks: Iterable<NoteMark>) => {
  const side = open(copyOf(doc, 77));
  side.note.setMarks([...marks]);
  const words = drawn(side);
  side.note.destroy();
  return words;
};

describe('the selection as a range', () => {
  it('is null without selected text', () => {
    const side = open(noteDoc(1, '하나', ''));
    expect(side.note.selectionRange()).toBeNull();
    // Only the line break.
    cursor(side.view, after(side.view, '하나'), after(side.view, '하나') + 2);
    expect(side.note.selectionRange()).toBeNull();
    insertImage('x', '')(side.view.state, side.view.dispatch);
    let at = -1;
    side.view.state.doc.forEach((node, pos) => void (node.type.name === 'image' && (at = pos)));
    side.view.dispatch(
      side.view.state.tr.setSelection(NodeSelection.create(side.view.state.doc, at)),
    );
    expect(side.note.selectionRange()).toBeNull();
  });

  it('goes from the first character to the last, also of everything', () => {
    const side = open(noteDoc(1, '', '하나', '둘', ''));
    side.view.dispatch(side.view.state.tr.setSelection(new AllSelection(side.view.state.doc)));
    const { text, ...range } = side.note.selectionRange()!;
    expect(text).toBe('하나\n둘');
    side.note.setMarks([{ id: 'a', ...range }]);
    expect(drawn(side)).toBe('하나\n둘');
  });

  it('can be read by Yjs alone', () => {
    const doc = noteDoc(1, '앞 여기 뒤');
    const { from, to } = mark(open(doc), '여기');
    const index = (bytes: Uint8Array) =>
      Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(bytes), doc)!.index;
    expect([index(from), index(to)]).toEqual([2, 4]);
  });
});

describe('marks', () => {
  it('write nothing, leave the cursor and add no undo step', () => {
    const doc = noteDoc(1, '앞 여기 뒤');
    const side = open(doc);
    typeAfter(side.view, '뒤', '!');
    const given = mark(side, '여기');
    const [before, selection] = [Y.encodeStateAsUpdate(doc), side.view.state.selection];
    side.note.setMarks([given]);
    side.note.showMark('a');
    side.note.showMark(null);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    expect(side.view.state.selection.eq(selection)).toBe(true);
    commands.undo(side.view.state, side.view.dispatch);
    expect(side.view.state.doc.textContent).toBe('앞 여기 뒤');
  });

  it('do not grow by what is typed at their edges, but take in what is typed inside', () => {
    const side = marked(noteDoc(1, 'aaba'), 'aba');
    typeAfter(side.view, 'aaba', 'a');
    side.view.dispatch(side.view.state.tr.insertText('a', after(side.view, 'aaba') - 3));
    typeAfter(side.view, 'aab', '+');
    expect(drawn(side)).toBe('ab+a');
    side.rest();
    expect(reopened(side.doc, side.stored.values())).toBe('ab+a');
  });

  it('keep a last syllable the keyboard writes anew', () => {
    const side = marked(noteDoc(1, '나는 했다 그래'), '했다');
    const end = after(side.view, '했다');
    side.view.dispatch(side.view.state.tr.insertText('닫', end - 1, end));
    expect(drawn(side)).toBe('했닫');
    side.view.dispatch(side.view.state.tr.insertText('다다', end - 1, end));
    expect(drawn(side)).toBe('했다');
    side.rest();
    expect(reopened(side.doc, side.stored.values())).toBe('했다');
  });

  it('are found again when an undo or an arrival comes before typing rests', () => {
    const side = marked(noteDoc(1, 'aab x'), 'ab');
    const b = open(copyOf(side.doc, 2));
    typeAfter(b.view, 'x', '!');
    // For Yjs this can be another "a" than the one typed.
    side.view.dispatch(side.view.state.tr.insertText('a', after(side.view, 'aab') - 2));
    exchange(side, b);
    expect(drawn(side)).toBe('ab');
    side.view.dispatch(side.view.state.tr.insertText('b', after(side.view, 'aab')));
    commands.undo(side.view.state, side.view.dispatch);
    expect(drawn(side)).toBe('ab');
    side.rest();
    expect(reopened(side.doc, side.stored.values())).toBe('ab');
  });

  it('overlap', () => {
    const side = open(noteDoc(1, '하나 둘 셋'));
    side.note.setMarks([mark(side, '하나 둘', 'a'), mark(side, '둘 셋', 'b')]);
    expect([drawn(side, 'a'), drawn(side, 'b')]).toEqual(['하나 둘', '둘 셋']);
  });

  it('follow a split, a join, a new kind and undo, and tell the new positions', () => {
    const side = marked(noteDoc(1, '첫 줄', '앞 여기 뒤'), '여기');
    const check = (words: string) => {
      side.rest();
      expect(drawn(side)).toBe(words);
      expect(reopened(side.doc, side.stored.values())).toBe(words);
    };
    const enter = (needle: string) => {
      cursor(side.view, after(side.view, needle));
      splitLine(side.view.state, side.view.dispatch);
    };
    enter('앞');
    check('여기');
    expect(side.stored.get('a')!.from).not.toEqual(side.given.from);
    side.clock.advance(5000);
    enter('여');
    check('여\n기');
    commands.taskList(side.view.state, side.view.dispatch);
    check('여\n기');
    // Join both lines to the one before.
    for (const start of ['기', ' 여']) {
      const at = after(side.view, start) - start.length;
      side.view.dispatch(side.view.state.tr.join(at - 1));
    }
    check('여기');
    let steps = 0;
    while (commands.undo(side.view.state, side.view.dispatch) && steps++ < 10) check(drawn(side));
    expect(side.view.state.doc.textContent).toBe('첫 줄앞 여기 뒤');
    check('여기');
    while (commands.redo(side.view.state, side.view.dispatch) && steps++ < 20) check(drawn(side));
    check('여기');
  });

  it('are gone with their words and back with an undo', () => {
    const side = marked(noteDoc(1, '앞 여기 뒤'), '여기');
    select(side, '여기');
    side.view.dispatch(side.view.state.tr.deleteSelection());
    side.rest();
    expect(side.stored.get('a')!.found).toBe(false);
    expect(side.note.setMarks([side.given])).toEqual([{ id: 'a', found: false }]);
    commands.undo(side.view.state, side.view.dispatch);
    side.rest();
    expect(side.stored.get('a')!.found).toBe(true);
    expect(drawn(side)).toBe('여기');
    expect(reopened(side.doc, side.stored.values())).toBe('여기');
  });

  it('stay when the host gives the positions it had before', () => {
    const side = marked(noteDoc(1, '앞 여기 뒤'), '여기');
    cursor(side.view, after(side.view, '앞'));
    splitLine(side.view.state, side.view.dispatch);
    expect(side.note.setMarks([side.given])).toEqual([{ id: 'a', found: true }]);
    expect(drawn(side)).toBe('여기');
  });

  it("follow another device's edits, and are found once its text arrives", () => {
    const a = marked(noteDoc(1, '앞 여기 뒤'), '여기');
    const b = open(copyOf(a.doc, 2));
    typeAfter(b.view, '앞', ' 원격');
    typeAfter(b.view, '여', '!');
    typeAfter(b.view, '뒤', ' 새 글');
    const theirs = mark(b, '새 글', 'b');
    expect(a.note.setMarks([a.given, theirs])).toEqual([
      { id: 'a', found: true },
      { id: 'b', found: false },
    ]);
    exchange(a, b);
    a.rest();
    expect([drawn(a, 'a'), drawn(a, 'b')]).toEqual(['여!기', '새 글']);
    // Only the device that made the edit gives new positions.
    expect(a.stored.get('a')!.from).toEqual(a.given.from);
  });

  it.each([0, QUIET_MS * 2])('tell of words that arrive %i ms after their mark', (gap) => {
    const doc = noteDoc(1, '글');
    const b = open(copyOf(doc, 2));
    typeAfter(b.view, '글', ' 여기');
    const given = mark(b, '여기');
    const onMarksChange = vi.fn();
    const a = open(doc, { onMarksChange });
    expect(a.note.setMarks([given])).toEqual([{ id: 'a', found: false }]);
    a.clock.advance(gap);
    a.note.receive(Y.encodeStateAsUpdate(b.doc));
    a.note.flush();
    a.clock.advance(QUIET_MS);
    expect(onMarksChange).toHaveBeenLastCalledWith([{ ...given, found: true }]);
    const calls = onMarksChange.mock.calls.length;
    a.note.setMarks([given]);
    a.clock.advance(QUIET_MS);
    expect(onMarksChange).toHaveBeenCalledTimes(calls);
  });

  it('tell nothing while a syllable is composing', () => {
    const side = marked(noteDoc(1, '앞 여기 뒤'), '여기');
    select(side, '여기');
    side.view.dispatch(side.view.state.tr.deleteSelection());
    side.view.dom.dispatchEvent(new CompositionEvent('compositionstart'));
    side.clock.advance(QUIET_MS * 5);
    expect(side.stored.get('a')!.found).toBe(true);
    side.view.dom.dispatchEvent(new CompositionEvent('compositionend'));
    side.clock.advance(QUIET_MS * 2);
    expect(side.stored.get('a')!.found).toBe(false);
  });

  it('are not found for bytes that are no positions', () => {
    const side = open(noteDoc(1, '글'));
    const bytes = new Uint8Array([9, 9, 9]);
    expect(side.note.setMarks([{ id: 'a', from: bytes, to: bytes }])).toEqual([
      { id: 'a', found: false },
    ]);
  });

  it('can be shown', () => {
    const side = marked(noteDoc(1, '앞 여기 뒤'), '여기');
    const current = () => side.view.dom.querySelectorAll('.rcm-note-mark-current').length;
    expect(side.note.showMark('a')).toBe(true);
    expect(current()).toBe(1);
    expect(side.note.showMark('none')).toBe(false);
    side.note.showMark('a');
    side.note.showMark(null);
    expect(current()).toBe(0);
  });
});

describe('in a read-only note', () => {
  it('are drawn and made, also where the note holds what is not known', () => {
    const doc = noteDoc(1, '첫 줄', '앞 여기 뒤');
    const text = (doc.getXmlFragment(BODY).get(1) as Y.XmlElement).get(0) as Y.XmlText;
    text.insertEmbed(0, { later: true });
    const later = new Y.XmlElement('later');
    const inner = new Y.XmlElement('line');
    inner.insert(0, [new Y.XmlText('안쪽 글')]);
    later.insert(0, [inner]);
    doc.getXmlFragment(BODY).insert(1, [later]);
    const before = Y.encodeStateAsUpdate(doc);
    const side = open(doc);
    expect(side.note.readOnly).not.toHaveLength(0);
    side.note.setMarks([mark(side, '여기', 'a'), mark(side, '안쪽', 'b')]);
    expect([drawn(side, 'a'), drawn(side, 'b')]).toEqual(['여기', '안쪽']);
    expect(text.toString().length).toBeGreaterThan(0);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });

  it('stay, as the selection does, when something arrives', () => {
    const doc = noteDoc(1, '앞 여기 뒤');
    const other = open(copyOf(doc, 2));
    const side = marked(doc, '여기', { readOnly: true });
    typeAfter(other.view, '앞', ' 원격');
    side.note.receive(Y.encodeStateAsUpdate(other.doc));
    expect(side.view.state.doc.textContent).toBe('앞 원격 여기 뒤');
    expect(drawn(side)).toBe('여기');
    expect(side.note.selectionRange()!.text).toBe('여기');
    expect(side.view.state.selection).toBeInstanceOf(TextSelection);
  });
});

/** Random edits, undo and arrivals: a host that stores what it is told finds the same words again. */
it('finds the same words when the note is opened again', () => {
  const [first, seeds] = [Number(process.env.SEED ?? 1), Number(process.env.SEEDS ?? 150)];
  for (let seed = first; seed < first + seeds; seed++) {
    let state = seed * 2654435761;
    const random = (n: number) => {
      state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) | 0;
      return (state >>> 8) % n;
    };
    const a = marked(noteDoc(1, 'aab', 'abcaab', 'baa'), 'caa');
    const b = open(copyOf(a.doc, 2));
    const log: string[] = [];
    const edit = (side: Side) => {
      const { view } = side;
      const size = view.state.doc.content.size;
      const spot = () => TextSelection.near(view.state.doc.resolve(random(size + 1))).from;
      const [x, y] = [spot(), spot()].sort((p, q) => p - q) as [number, number];
      const what = random(7);
      log.push(`${side === b ? 'b' : 'a'}${what}:${x},${y}`);
      cursor(view, x, what === 1 ? Math.min(y, x + 3) : x);
      if (what === 0) view.dispatch(view.state.tr.insertText('ab'[random(2)]!));
      else if (what === 1) view.dispatch(view.state.tr.deleteSelection());
      else if (what === 2) splitLine(view.state, view.dispatch);
      else if (what === 3) {
        const $x = view.state.doc.resolve(x);
        if ($x.index(0) > 0) view.dispatch(view.state.tr.join($x.before(1)));
      } else if (what === 4) commands.undo(view.state, view.dispatch);
      else if (what === 5) commands.redo(view.state, view.dispatch);
      else commands.taskList(view.state, view.dispatch);
      if (random(2)) side.clock.advance(1000);
    };
    for (let i = 0; i < 14; i++) {
      edit(a);
      if (random(4) === 0) edit(b);
      if (random(5) === 0) exchange(a, b);
      // Not after each edit: undo and arrivals also come before typing rests.
      if (random(3) === 0) continue;
      const live = drawn(a);
      a.rest();
      expect(reopened(a.doc, a.stored.values()), `seed ${seed}: ${log.join(' ')}`).toBe(live);
      expect(a.stored.get('a')!.found, `seed ${seed}: ${log.join(' ')}`).toBe(live !== '');
    }
    a.note.destroy();
    b.note.destroy();
  }
});

describe('the editor component', () => {
  const setup = (props: Partial<Parameters<typeof NoteEditor>[0]> = {}) => {
    const doc = noteDoc(1, '앞 여기 뒤');
    let note!: NoteHandle;
    const given = mark(open(copyOf(doc, 9)), '여기');
    const view = render(
      <NoteEditor
        body={doc.getXmlFragment(BODY)}
        marks={[given]}
        onNote={(opened) => opened && (note = opened)}
        {...props}
      />,
    );
    return { doc, note, given, ...view };
  };

  it('draws the marks given and tells a press with the ids', () => {
    const onMarkPress = vi.fn();
    const { container } = setup({ onMarkPress });
    fireEvent.click(container.querySelector('[data-mark="a"]')!);
    expect(onMarkPress).toHaveBeenCalledWith(['a'], expect.anything());
    fireEvent.click(container.querySelector('[data-content]')!);
    expect(onMarkPress).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('offers the item of the host (read-only: %s)', (readOnly) => {
    const run = vi.fn((note: NoteHandle) => note.selectionRange()?.text);
    const items: NoteSelectionItem[] = [
      { id: 'comment', label: 'c', readOnly: true, run },
      { id: 'write', label: 'w', run: () => {} },
    ];
    const { note } = setup({ readOnly, selectionMenuItems: items });
    expect(screen.queryByTestId('rcm-selection-comment')).toBeNull();
    act(() => {
      note.view.focus();
      const at = after(note.view, '여기');
      cursor(note.view, at - 2, at);
      const text = note.view.dom.querySelector('[data-mark="a"]')!.firstChild!;
      document.getSelection()!.setBaseAndExtent(text, 0, text, 2);
      document.dispatchEvent(new Event('selectionchange'));
    });
    fireEvent.click(screen.getByTestId('rcm-selection-comment'));
    expect(run).toHaveReturnedWith('여기');
    expect(screen.queryByTestId('rcm-selection-write') === null).toBe(readOnly);
  });
});
