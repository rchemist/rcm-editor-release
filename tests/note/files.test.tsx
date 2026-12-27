// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Fragment, Slice } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import * as Y from 'yjs';
import {
  commands,
  inspect,
  nodes,
  schema,
  viewOnlyDoc,
  type NoteFile,
  type NoteFileLook,
} from '../../src/note';
import { textsOf } from '../../src/note/compat';
import { shapePasted as shapePastedHtml } from '../../src/note/pasteHtml';
import { BODY, cursor, noteDoc, open, after as at } from './helpers';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const file = (over: Partial<NoteFile> = {}): NoteFile => ({
  src: 'f1',
  name: 'report.pdf',
  type: 'application/pdf',
  size: '2048',
  ...over,
});

const kinds = (view: ReturnType<typeof open>['view']) =>
  view.state.doc.content.content.map((n) => n.type.name);

const noEvent = { preventDefault() {} } as ClipboardEvent;
/** A note of a table with one row, the cursor in its first cell, and an empty line. */
function withTable(...cells: string[]) {
  const side = open(noteDoc(1, ''));
  const { view } = side;
  const row = (cells.length ? cells : ['']).map((text) =>
    nodes.table_cell.create(null, text ? schema.text(text) : null),
  );
  view.dispatch(
    view.state.tr.insert(0, nodes.table.create(null, [nodes.table_row.create(null, row)])),
  );
  cursor(view, 3);
  return side;
}
const cellText = (view: ReturnType<typeof open>['view']) =>
  view.state.doc.firstChild!.firstChild!.firstChild!.textContent;
/** A paste or drop of `files` with what came beside them. */
function carry(files: File[], data: Record<string, string> = {}) {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: { files, getData: (type: string) => data[type] ?? '' },
  });
  return event;
}
const pdf = (name = 'a.pdf') => new File(['x'], name, { type: 'application/pdf' });

describe('compat', () => {
  it('accepts a well-formed file and rejects bad ones', () => {
    const doc = noteDoc(1, 'a');
    const body = doc.getXmlFragment(BODY);
    const el = new Y.XmlElement('file');
    el.setAttribute('src', 'f1');
    el.setAttribute('name', 'a.pdf');
    el.setAttribute('type', 'application/pdf');
    el.setAttribute('size', '10');
    body.insert(1, [el]);
    expect(inspect(body)).toEqual([]);
    el.setAttribute('extra', 'x');
    expect(inspect(body).map((p) => p.reason)).toContain('attribute file.extra');
    el.removeAttribute('extra');
    el.setAttribute('size', 10 as unknown as string);
    expect(inspect(body).map((p) => p.reason)).toContain('value of file.size');
    el.setAttribute('size', '10');
    el.removeAttribute('src');
    expect(inspect(body).map((p) => p.reason)).toContain('file without a source');
    el.setAttribute('src', 'f1');
    el.insert(0, [new Y.XmlText('x')]);
    expect(inspect(body).map((p) => p.reason)).toContain('text in a place that holds none');
  });

  it('viewOnlyDoc shows a file with a string src and textsOf gives nothing for it', () => {
    const doc = noteDoc(1, 'a');
    const body = doc.getXmlFragment(BODY);
    const el = new Y.XmlElement('file');
    el.setAttribute('src', 'f1');
    el.setAttribute('name', 'a.pdf');
    body.insert(1, [el]);
    const shown = viewOnlyDoc(body);
    expect(shown.child(1).type).toBe(nodes.file);
    expect(shown.child(1).attrs).toMatchObject({ src: 'f1', name: 'a.pdf', type: '', size: '' });
    expect(textsOf(body).map((t) => t.map((x) => x.toString()).join(''))).toEqual(['a']);
  });
});

describe('insertFiles', () => {
  it('inserts below the cursor block in order, with a line after, and moves the cursor', () => {
    const { note, view } = open(noteDoc(1, 'one', 'two'));
    cursor(view, at(view, 'one'));
    expect(note.insertFiles([file(), file({ src: 'f2', name: 'b.pdf' })])).toBe(true);
    expect(kinds(view)).toEqual(['line', 'file', 'file', 'line']);
    expect(view.state.doc.child(1).attrs).toMatchObject(file());
    expect(view.state.selection.$from.parent.type).toBe(nodes.line);
    expect(view.state.selection.$from.pos).toBeGreaterThan(0);
  });

  it('adds no line when the next block is already a line, and false for empty or read-only', () => {
    const { note, view } = open(noteDoc(1, 'one', 'two'));
    cursor(view, at(view, 'one'));
    note.insertFiles([file()]);
    expect(kinds(view)).toEqual(['line', 'file', 'line']);
    expect(note.insertFiles([])).toBe(false);
    const ro = open(noteDoc(2, 'x'), { readOnly: true });
    expect(ro.note.insertFiles([file()])).toBe(false);
  });

  it('is one undo step', () => {
    const { note, view } = open(noteDoc(1, 'one'));
    cursor(view, at(view, 'one'));
    note.insertFiles([file(), file({ src: 'f2' })]);
    view.dispatch(view.state.tr.insertText('z', view.state.selection.from));
    // Undo the typing, then one more undo takes both cards away.
    commands.undo(view.state, view.dispatch);
    commands.undo(view.state, view.dispatch);
    expect(kinds(view)).toEqual(['line']);
  });
});

describe('what a host may hand to insertFiles', () => {
  it('stores strings only, so that the note stays writable everywhere', () => {
    const { note, doc } = open(noteDoc(1, 'one'));
    const loose = { src: 7, name: 'a', type: undefined, size: 2048 } as unknown as NoteFile;
    expect(note.insertFiles([loose])).toBe(true);
    const stored = doc.getXmlFragment(BODY).get(1) as Y.XmlElement;
    expect(stored.getAttributes()).toEqual({ src: '7', name: 'a', type: '', size: '2048' });
    expect(inspect(doc.getXmlFragment(BODY))).toEqual([]);
  });

  it('writes nothing when one of them names no file', () => {
    const { note, view } = open(noteDoc(1, 'one'));
    expect(note.insertFiles([file(), file({ src: '' })])).toBe(false);
    expect(kinds(view)).toEqual(['line']);
  });

  it('inserts below a card that is selected at the end of the note', () => {
    const { note, view } = open(noteDoc(1, 'one'));
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, nodes.file.create(file())));
    const last = view.state.doc.content.size - 1;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, last)));
    expect(note.insertFiles([file({ src: 'f2' })])).toBe(true);
    expect(view.state.doc.content.content.map((n) => n.attrs.src as string | undefined)).toEqual([
      undefined,
      'f1',
      'f2',
      undefined,
    ]);
  });
});

describe('insert called late', () => {
  const dropped = (...lines: string[]) => {
    let insert!: (files: NoteFile[]) => boolean;
    const side = open(noteDoc(1, ...lines), { onFiles: (_files, late) => void (insert = late) });
    cursor(side.view, at(side.view, lines[0]!));
    side.view.dom.dispatchEvent(carry([pdf()]));
    return { ...side, insert: () => insert([file()]) };
  };

  it('moves an untouched cursor under the card', () => {
    const { view, insert } = dropped('one', 'two');
    insert();
    expect(view.state.selection.$from.index(0)).toBe(2);
  });

  it('leaves the cursor where the user went on typing', () => {
    const { view, insert } = dropped('one', 'two');
    view.dispatch(view.state.tr.insertText('!'));
    insert();
    expect(kinds(view)).toEqual(['line', 'file', 'line']);
    expect(view.state.selection.head).toBe(at(view, 'one!'));
  });

  it('leaves a cursor that went to another line there', () => {
    const { view, insert } = dropped('one', 'two');
    cursor(view, at(view, 'tw'));
    insert();
    expect(view.state.selection.head).toBe(at(view, 'tw'));
  });

  it('goes where the block was when that is gone, also at the end of the note', () => {
    const { view, insert } = dropped('one');
    view.dispatch(view.state.tr.insert(0, nodes.line.create(null, schema.text('new'))));
    const from = view.state.doc.child(0).nodeSize;
    cursor(view, 1);
    view.dispatch(view.state.tr.delete(from, view.state.doc.content.size));
    expect(insert()).toBe(true);
    expect(kinds(view)).toEqual(['line', 'file', 'line']);
  });
});

describe('files that come with something else', () => {
  it.each([
    ['text', { 'text/plain': 'some words' }],
    ['HTML', { 'text/html': '<p>some words</p>' }],
  ])('takes the %s, not the file', (_name, data) => {
    const onFiles = vi.fn();
    const { view } = open(noteDoc(1, 'top'), { onFiles });
    cursor(view, at(view, 'top'));
    view.dom.dispatchEvent(carry([pdf()], data));
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('knows the names of several files in any Unicode form', () => {
    const onFiles = vi.fn();
    const { view } = open(noteDoc(1, 'top'), { onFiles });
    const names = ['보고서.pdf', 'b.pdf'];
    const files = names.map((name) => pdf(name.normalize('NFD')));
    view.dom.dispatchEvent(carry(files, { 'text/plain': names.join('\n') }));
    expect(onFiles).toHaveBeenCalledOnce();
    expect(onFiles.mock.calls[0]![0]).toHaveLength(2);
  });
});

describe('onFiles', () => {
  it('receives non-pictures without an uploader and inserts late after typing above', () => {
    let insert: ((files: NoteFile[]) => boolean) | undefined;
    const seen: File[][] = [];
    const { view } = open(noteDoc(1, 'top', 'bottom'), {
      onFiles: (files, ins) => {
        seen.push(files);
        insert = ins;
      },
    });
    cursor(view, at(view, 'bottom'));
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    const event = new Event('paste', { bubbles: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {
      value: {
        files: [pdf],
        getData: () => '',
      },
    });
    view.dom.dispatchEvent(event);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.map((f) => f.name)).toEqual(['a.pdf']);
    // Type above the drop point before the host inserts.
    view.dispatch(view.state.tr.insertText('X', at(view, 'top')));
    expect(insert!([file()])).toBe(true);
    expect(kinds(view)).toEqual(['line', 'line', 'file', 'line']);
  });

  it('Finder names as text/plain take the files, not the text', () => {
    const seen: File[][] = [];
    const { view } = open(noteDoc(1, 'top'), {
      onFiles: (files) => void seen.push(files),
    });
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    const event = new Event('paste', { bubbles: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [pdf], getData: (t: string) => (t === 'text/plain' ? 'a.pdf\n' : '') },
    });
    view.dom.dispatchEvent(event);
    expect(seen).toHaveLength(1);
    expect(view.state.doc.textContent).not.toContain('a.pdf');
  });
});

describe('file view', () => {
  it('shows name, default size detail, progress and missing state; refreshFiles re-describes', () => {
    let look: NoteFileLook | null | undefined = {
      detail: 'host detail',
      progress: 0.5,
    };
    const { note, view } = open(noteDoc(1, 'top'), {
      describeFile: () => look,
      onOpenFile: () => {},
    });
    note.insertFiles([file()]);
    const card = view.dom.querySelector('.file')!;
    expect(card.getAttribute('role')).toBe('button');
    expect(card.querySelector('.file__detail')!.textContent).toBe('host detail');
    expect(card.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('50');
    look = { state: 'missing' };
    note.refreshFiles();
    expect((card as HTMLElement).dataset.state).toBe('missing');
    expect(card.querySelector('.file__detail')!.textContent).toBe('2 KB');
  });

  it('defaults detail from size and shows the full name as title', () => {
    const { note, view } = open(noteDoc(1, 'top'));
    note.insertFiles([file({ name: 'a'.repeat(20) + '.pdf', size: '1536' })]);
    const card = view.dom.querySelector('.file')!;
    expect(card.querySelector('.file__detail')!.textContent).toBe('1.5 KB');
    expect((card as HTMLElement).title).toBe('a'.repeat(20) + '.pdf');
    expect(card.querySelector('.file__tail')!.textContent).toBe('a'.repeat(6) + '.pdf');
  });

  it('Enter opens a selected card and changes nothing', () => {
    const onOpenFile = vi.fn();
    const { note, view } = open(noteDoc(1, 'top'), { onOpenFile });
    note.insertFiles([file()]);
    const pos = view.state.doc.child(0).nodeSize;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    const before = view.state.doc;
    view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(onOpenFile.mock.calls).toEqual([[file()]]);
    expect(view.state.doc).toBe(before);
  });

  it('is reached by Tab only in a read-only note, where Enter opens it', () => {
    const onOpenFile = vi.fn();
    const { note, view, doc } = open(noteDoc(1, 'top'), { onOpenFile });
    note.insertFiles([file()]);
    expect(view.dom.querySelector('.file')!.hasAttribute('tabindex')).toBe(false);
    const other = open(doc, { onOpenFile, readOnly: true });
    const card = other.view.dom.querySelector<HTMLElement>('.file')!;
    expect(card.tabIndex).toBe(0);
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onOpenFile).toHaveBeenCalledOnce();
  });

  it('click opens the file', () => {
    const opened: NoteFile[] = [];
    const { note, view } = open(noteDoc(1, 'top'), { onOpenFile: (f) => opened.push(f) });
    note.insertFiles([file()]);
    view.dom.querySelector('.file')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject(file());
  });
});

describe('paste of file cards', () => {
  const html = (src: string, name: string) =>
    `<div data-note-file data-src="${src}" data-name="${name}" data-type="application/pdf" data-size="10">${name}</div>`;

  it('keeps a card whose src passes and turns the rest into text', () => {
    const out = shapePastedHtml(
      `<p>hi</p>${html('f1', 'a.pdf')}${html('https://x/a.pdf', 'b.pdf')}`,
      {
        keepsImage: () => false,
        keepsFile: (src) => src === 'f1',
        intoCell: false,
      },
    );
    expect(out).toContain('data-note-file');
    expect(out).toContain('b.pdf');
    expect(out).not.toContain('data-src="https://x/a.pdf"');
  });

  it('keeps no address as a file even when the host keeps such pictures', () => {
    const { view } = open(noteDoc(1, 'top'), { isImageSrc: () => true });
    cursor(view, at(view, 'top'));
    view.pasteHTML(html('https://x/a.pdf', 'a.pdf'), noEvent);
    expect(kinds(view)).toEqual(['line']);
    expect(view.state.doc.textContent).toBe('topa.pdf');
  });

  it('pastes text and cards into a cell in one step: the text stays, the cards go below', () => {
    const { view } = withTable();
    view.pasteHTML(`<p>one</p>${html('f1', 'a.pdf')}<p>two</p>${html('f2', 'b.pdf')}`, noEvent);
    expect(kinds(view)).toEqual(['table', 'file', 'file', 'line']);
    expect(cellText(view)).toBe('one two');
    expect(view.state.selection.$from.parent.type).toBe(nodes.table_cell);
    view.dispatch(view.state.tr.insertText('!'));
    expect(cellText(view)).toBe('one two!');
    commands.undo(view.state, view.dispatch);
    commands.undo(view.state, view.dispatch);
    expect(kinds(view)).toEqual(['table', 'line']);
    expect(cellText(view)).toBe('');
  });

  it('changes nothing when a paste is only looked at', () => {
    const { view } = withTable();
    const before = view.state.doc;
    const slice = view.state.doc.slice(0, 0);
    const cards = new Slice(Fragment.from(nodes.file.create(file())), 0, 0);
    view.someProp('transformPasted', (f) => void f(cards, view, false));
    expect(slice.size).toBe(0);
    expect(view.state.doc).toBe(before);
  });

  it('leaves as plain text with the lines and cells apart and the name of a card', () => {
    const { view, note } = withTable('left', 'right');
    cursor(view, at(view, 'left'));
    note.insertFiles([file({ name: 'a.pdf' })]);
    const all = view.state.doc.slice(0, view.state.doc.content.size);
    const text = view.someProp('clipboardTextSerializer', (f) => f(all, view));
    expect(text).toBe('left\nright\na.pdf\n');
  });
});
