// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler, StrictMode, createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  commands,
  DEFAULT_NOTE_LABELS,
  insertImage,
  noteBarItems,
  noteBarMenu,
  NoteEditor,
  openNote,
  PASTE_SETTLE_MS,
  QUIET_MS,
  type MemoBarItem,
  type NoteHandle,
} from '../../src/note';
import { CLEANER_DELAY_MS } from '../../src/note/paste';
import { after as at, BODY, copyOf, cursor, noteDoc, open, texts, typeAfter } from './helpers';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const HASH = 'ab'.repeat(32);
const png = () => new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
const paste = (note: NoteHandle, html: string) =>
  note.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
const body = (doc: Y.Doc) => doc.getXmlFragment(BODY).toString();

describe('a remote the host owns', () => {
  it('is peeked, applied and subscribed to, also for what waited before opening', () => {
    const doc = noteDoc(1, '글');
    const theirs = copyOf(doc, 2);
    typeAfter(open(theirs).view, '글', ' 원격');
    let held: Uint8Array | undefined = Y.encodeStateAsUpdate(theirs);
    let listener: (() => void) | undefined;
    const stop = vi.fn();
    const side = open(doc, {
      remote: {
        peek: () => {
          if (!held) return undefined;
          const copy = copyOf(doc, 3);
          Y.applyUpdate(copy, held);
          return copy;
        },
        apply: () => {
          Y.applyUpdate(doc, held!);
          held = undefined;
        },
        subscribe: (run) => {
          listener = run;
          return stop;
        },
      },
    });
    expect(listener).toBeDefined();
    expect(side.note.held).toBe(1);
    side.clock.advance(QUIET_MS);
    expect(texts(side.view)).toEqual(['글 원격']);
    side.note.destroy();
    expect(stop).toHaveBeenCalled();
  });

  it('works on a fragment nested inside another type', () => {
    const doc = new Y.Doc();
    const fragment = new Y.XmlFragment();
    doc.getMap('notes').set('a', fragment);
    const note = openNote(document.body.appendChild(document.createElement('div')), fragment);
    note.view.dispatch(note.view.state.tr.insertText('안'));
    expect(note.readOnly).toBeNull();
    expect(fragment.toString()).toContain('안');
  });
});

describe('links', () => {
  const linked = (doc: Y.Doc) => {
    const side = open(doc, { links: true });
    cursor(side.view, at(side.view, '여기') - 2, at(side.view, '여기'));
    side.note.link!.apply('https://example.com/');
    return side;
  };

  it('are written only when turned on, and read back', () => {
    const { note, doc } = linked(noteDoc(1, '여기 보기'));
    expect(body(doc)).toContain('<link href="https://example.com/">여기</link>');
    expect(open(copyOf(doc, 2), { links: true }).note.readOnly).toBeNull();
    note.link!.remove();
    expect(body(doc)).not.toContain('<link');
  });

  it('turn a note read-only where they are off, without touching it', () => {
    const { doc } = linked(noteDoc(1, '여기 보기'));
    const copy = copyOf(doc, 2);
    const before = Y.encodeStateAsUpdate(copy);
    expect(open(copy).note.readOnly).not.toBeNull();
    expect(Y.encodeStateAsUpdate(copy)).toEqual(before);
  });

  it('lose their address when pasted where they are off', () => {
    const { note, doc } = open(noteDoc(1, ''));
    paste(note, '<p><a href="https://example.com/">주소</a></p>');
    expect(body(doc)).toContain('주소');
    expect(body(doc)).not.toContain('<link');
  });
});

describe('pasted HTML', () => {
  const item = (text: string) =>
    `<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span style="font:7pt Times">&nbsp;&nbsp;</span></span>${text}<o:p></o:p></p>`;
  const WORD_LIST = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>${item('하나')}${item('둘')}</body></html>`;

  it('cleans Word lists and junk into lines', async () => {
    const { note, clock } = open(noteDoc(1, ''));
    clock.advance(CLEANER_DELAY_MS);
    await import('../../src/paste/normalize');
    await act(async () => {});
    paste(note, WORD_LIST);
    expect(note.view.state.doc.content.content.map((n) => [n.attrs.kind, n.textContent])).toEqual([
      ['bullet', '하나'],
      ['bullet', '둘'],
    ]);
  });

  it('cleans a Word paste that comes before the cleaner was fetched', async () => {
    const { note, view } = open(noteDoc(1, ''));
    const event = Object.assign(new Event('paste', { cancelable: true, bubbles: true }), {
      clipboardData: { getData: (kind: string) => (kind === 'text/html' ? WORD_LIST : '하나 둘') },
    });
    view.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(texts(view)).toEqual(['하나', '둘']));
    expect(note.view.state.doc.firstChild!.attrs.kind).toBe('bullet');
  });

  it('keeps a Word table whole', async () => {
    const cell = (text: string) =>
      `<td width=100 valign=top style='border:solid windowtext 1.0pt;mso-border-alt:solid'><p class=MsoNormal><span lang=EN-US>${text}<o:p></o:p></span></p></td>`;
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment--><p class=MsoNormal>앞<br>줄<o:p></o:p></p><table class=MsoTableGrid border=1><tr>${cell('가')}${cell('나')}</tr><tr>${cell('다')}${cell('<o:p>&nbsp;</o:p>')}</tr></table><!--EndFragment--></body></html>`;
    const { note, clock, view } = open(noteDoc(1, ''));
    clock.advance(CLEANER_DELAY_MS);
    await import('../../src/paste/normalize');
    await act(async () => {});
    paste(note, html);
    expect(texts(view).slice(0, 3)).toEqual(['앞', '줄', '가나다']);
    expect(view.dom.querySelectorAll('table')).toHaveLength(1);
    expect(view.dom.querySelectorAll('td')).toHaveLength(4);
  });

  it('keeps host pictures and drops pictures from elsewhere', () => {
    const { note, doc } = open(noteDoc(1, ''));
    paste(
      note,
      `<p>a</p><img src="https://example.com/x.png"><img src="file:///tmp/x.png"><img src="${HASH}">`,
    );
    expect(body(doc)).toContain(HASH);
    expect(body(doc)).not.toContain('example.com');
    expect(body(doc)).not.toContain('file:');
  });
});

describe('the shape of pasted HTML', () => {
  const cells = (...text: string[]) => text.map((t) => `<td>${t}</td>`).join('');
  const table = (...rows: string[]) =>
    `<table><tbody>${rows.map((r) => `<tr>${r}</tr>`).join('')}</tbody></table>`;
  /** Lines as text, tables as rows of cells. */
  const shape = (view: NoteHandle['view']) => {
    const out: unknown[] = [];
    view.state.doc.forEach((node) =>
      out.push(
        node.type.name === 'table'
          ? node.content.content.map((row) => row.content.content.map((cell) => cell.textContent))
          : node.textContent,
      ),
    );
    return out;
  };
  const pasted = (html: string) => {
    const side = open(noteDoc(1, ''));
    paste(side.note, html);
    return shape(side.view).filter((block, i, all) => block !== '' || i < all.length - 1);
  };

  it.each([
    ['paragraphs', cells('<p>a</p>', '<p>b</p>'), ['a', 'b']],
    [
      'several blocks',
      cells('<p>a</p><p>b</p>', '<h1>c</h1><ul><li>d</li><li>e</li></ul>'),
      ['a b', 'c d e'],
    ],
    ['breaks', cells('a<br>b', '<div>c<br></div>'), ['a b', 'c']],
    ['nothing', cells('<p><br></p>', '<p></p>'), ['', '']],
  ])('keeps a table whole whose cells hold %s', (_name, row, expected) => {
    expect(pasted(table(row, cells('x', 'y')))).toEqual([[expected, ['x', 'y']]]);
  });

  it('keeps such a table whole when another editor copied it', () => {
    const html = table(cells('<p>a</p>', '<p>b</p>')).replace(
      '<table',
      '<table data-pm-slice="4 4 []"',
    );
    expect(pasted(html)).toEqual([[['a', 'b']]]);
  });

  it('takes a table that lays out a page as lines', () => {
    const inner = table(cells('<p>x</p>', '<p>y</p>'));
    expect(pasted(table(cells(`<p>a</p>${inner}<p>b</p>`)))).toEqual(['a', [['x', 'y']], 'b']);
    expect(pasted(table(cells('<p>a</p><p>b</p>')))).toEqual(['a', 'b']);
    expect(pasted(table(cells('<p>a</p>')))).toEqual([[['a']]]);
  });

  it.each([
    ['<p>x = 1<br>y = 2</p>', ['x = 1', 'y = 2']],
    ['a<br>b', ['a', 'b']],
    ['<div>a<br><br><b>b<br>c</b></div>', ['a', '', 'b', 'c']],
    ['<p>a<br></p><p>b</p>', ['a', 'b']],
    ['<p>a<br><br></p><p>b</p>', ['a', '', 'b']],
    ['<div>a</div><div><br></div><div>b</div>', ['a', '', 'b']],
    ['<b style="font-weight:normal"><p>a</p><br><p>b</p></b>', ['a', '', 'b']],
    ['<p>a</p><br class="Apple-interchange-newline">', ['a']],
    ['<span>a</span><br><span>b</span><p>c</p>', ['a', 'b', 'c']],
  ])('makes lines of the breaks in %s', (html, expected) => {
    expect(pasted(html)).toEqual(expected);
  });

  it.each([
    ['<pre>x = 1\n  y  = 2\n</pre>', ['x = 1', '  y  = 2']],
    ['<pre><code>a\r\n\r\n<span>\tb\nc</span></code></pre>', ['a', '', '\tb', 'c']],
    ['<pre>\n<div>a</div>\n<div>b</div>\n</pre>', ['a', 'b']],
    ['<ul><li><pre>a\n  b</pre></li></ul>', ['a', '  b']],
    ['<span style="white-space: pre-wrap">a\nb</span>', ['a', 'b']],
    ['<p>a\nb</p>', ['a b']],
    ['<pre style="white-space: normal">a\nb</pre>', ['a b']],
  ])('keeps the lines and spaces of %j', (html, expected) => {
    expect(pasted(html)).toEqual(expected);
  });

  it('gives only the first line of a list item its bullet, and a heading stays one', () => {
    const { note, view } = open(noteDoc(1, ''));
    paste(note, '<h1>t<br>u</h1><ul><li>a<br>b</li><li>c</li></ul>');
    expect(view.state.doc.content.content.map((n) => [n.attrs.kind, n.textContent])).toEqual([
      ['title', 't'],
      ['title', 'u'],
      ['bullet', 'a'],
      ['body', 'b'],
      ['bullet', 'c'],
    ]);
  });

  it.each([
    ['<p>a</p><p>b</p>', 'a b'],
    ['a<br>b', 'a b'],
    ['<ul><li>a</li><li>b</li></ul>', 'a b'],
    ['<p data-pm-slice="1 1 []">a</p><p>b</p>', 'a b'],
    [`<p>a</p>${table(cells('b', 'c'))}`, 'a b c'],
  ])('joins %s pasted into a cell and leaves the table whole', (html, text) => {
    const { note, view } = open(noteDoc(1, ''));
    paste(note, table(cells('Q', 'R')));
    cursor(view, at(view, 'Q'));
    paste(note, html);
    expect(shape(view)[0]).toEqual([[`Q${text}`, 'R']]);
  });

  it('keeps the text and marks around a break', () => {
    const { note, doc } = open(noteDoc(1, '앞뒤'));
    cursor(note.view, at(note.view, '앞'));
    paste(note, '<p>a <strong>b<br>c</strong> d</p>');
    expect(texts(note.view)).toEqual(['앞a b', 'c d뒤']);
    expect(body(doc)).toContain('<strong>c</strong>');
  });

  it.runIf(process.env.PERF)('takes a long run of breaks in good time', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `l${i}`);
    expect(pasted(`<div>${lines.join('<br>')}</div>`)).toEqual(lines);
  });
});

describe('undo of a paste', () => {
  const undo = ({ view }: ReturnType<typeof open>) =>
    commands.undo(view.state, view.dispatch, view);
  const type = ({ view }: ReturnType<typeof open>, text: string) =>
    view.dispatch(view.state.tr.insertText(text));

  it.each([
    ['text', '<p>b</p><p>c</p>'],
    ['a table', '<table><tr><td>b</td><td>c</td></tr></table>'],
  ])('takes back %s alone, between typing before and after it', (_name, html) => {
    const side = open(noteDoc(1, ''));
    type(side, '가');
    const typed = side.view.state.doc;
    paste(side.note, html);
    const pasted = side.view.state.doc;
    type(side, '나');
    undo(side);
    expect(side.view.state.doc.eq(pasted)).toBe(true);
    undo(side);
    expect(side.view.state.doc.eq(typed)).toBe(true);
    undo(side);
    expect(texts(side.view)).toEqual(['']);
    commands.redo(side.view.state, side.view.dispatch, side.view);
    expect(side.view.state.doc.eq(typed)).toBe(true);
  });

  it('does so in a cell', () => {
    const side = open(noteDoc(1, ''));
    paste(side.note, '<table><tr><td>Q</td><td>R</td></tr></table>');
    cursor(side.view, at(side.view, 'Q'));
    type(side, '가');
    paste(side.note, '<table><tr><td>b</td></tr></table>');
    expect(side.view.dom.querySelector('td')!.textContent).toBe('b');
    undo(side);
    expect(side.view.dom.querySelector('td')!.textContent).toBe('Q가');
  });
});

describe('find', () => {
  const start = () => open(noteDoc(1, '가 나', '나 가', '가'));
  const current = (view: NoteHandle['view']) =>
    [...view.dom.querySelectorAll('.found')].findIndex((el) => el.matches('.found--current')) + 1;

  it('goes around the matches both ways and leaves the cursor', () => {
    const { note, view } = start();
    const { selection } = view.state;
    expect(note.find(['가'])).toEqual({ at: 1, count: 3 });
    expect([note.findNext(), note.findNext(1), note.findNext(1)].map((m) => m.at)).toEqual([
      2, 3, 1,
    ]);
    expect(note.findNext(-1)).toEqual({ at: 3, count: 3 });
    expect(current(view)).toBe(3);
    expect(view.state.selection.eq(selection)).toBe(true);
    expect(note.find([])).toEqual({ at: 0, count: 0 });
    expect(view.dom.querySelector('.found')).toBeNull();
    expect(note.findNext()).toEqual({ at: 0, count: 0 });
    expect(note.find(['없음'])).toEqual({ at: 0, count: 0 });
    expect(note.findNext(-1)).toEqual({ at: 0, count: 0 });
  });

  it('counts words that start at the same place once', () => {
    const { note } = open(noteDoc(1, '가나 가'));
    expect(note.find(['가', '가나'])).toEqual({ at: 1, count: 2 });
    expect(note.findNext()).toEqual({ at: 2, count: 2 });
  });

  it('stays at its match when another device writes before it or that match goes', () => {
    const { note, view, doc } = start();
    note.find(['가']);
    note.findNext();
    const other = open(copyOf(doc, 2));
    other.view.dispatch(other.view.state.tr.insertText('가 가 ', 1));
    note.receive(Y.encodeStateAsUpdate(other.doc));
    note.flush();
    expect(current(view)).toBe(4);
    const from = at(view, '나 가') - 1;
    view.dispatch(view.state.tr.delete(from, from + 1));
    expect(current(view)).toBe(0);
    expect(note.findNext()).toEqual({ at: 4, count: 4 });
  });

  it('writes nothing', () => {
    const { note, doc } = start();
    const before = Y.encodeStateAsUpdate(doc);
    note.find(['가']);
    note.findNext();
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });
});

describe('a paste that waits for a composition to end', () => {
  const start = (side: ReturnType<typeof open>) => {
    side.view.dom.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    const event = Object.assign(new Event('paste', { cancelable: true, bubbles: true }), {
      clipboardData: { getData: (kind: string) => (kind === 'text/plain' ? '늦음' : '') },
    });
    side.view.dom.dispatchEvent(event);
    side.view.dom.dispatchEvent(new Event('compositionend', { bubbles: true }));
    expect(event.defaultPrevented).toBe(true);
  };

  it('does nothing once the note is closed', () => {
    const side = open(noteDoc(1, '글'), { android: false });
    start(side);
    side.note.destroy();
    side.clock.advance(PASTE_SETTLE_MS);
    expect(body(side.doc)).not.toContain('늦음');
  });

  it('does nothing once the note is read-only', () => {
    let locked = false;
    const side = open(noteDoc(1, '글'), { android: false, isReadOnly: () => locked });
    start(side);
    locked = true;
    side.note.receive(Y.encodeStateAsUpdate(copyOf(side.doc, 2)));
    side.note.flush();
    expect(side.note.readOnly).not.toBeNull();
    side.clock.advance(PASTE_SETTLE_MS);
    expect(texts(side.view)).toEqual(['글']);
  });
});

describe('photos', () => {
  const sources = (note: NoteHandle) => note.imageSources();

  it('go through the uploader and store its id, in file order, after the line', async () => {
    let n = 0;
    const named: string[] = [];
    const { note, doc, view } = open(noteDoc(1, '글'), {
      uploadImage: async () => `id${++n}`,
      onImage: (src) => named.push(src),
    });
    cursor(view, at(view, '글'));
    expect(note.addPhotos([png(), png()])).toBe(true);
    await note.whenUploadsSettled();
    expect(sources(note)).toEqual(['id1', 'id2']);
    expect(texts(view)[0]).toBe('글');
    expect(named).toEqual(['id1', 'id2']);
    expect(body(doc)).toContain('<image alt="" src="id1">');
    expect(view.state.selection.$from.index(0)).toBeGreaterThan(0);
  });

  it.each([
    ['stays with what is typed meanwhile', '더', 0],
    ['goes to the line under the picture when nothing was typed', '', 2],
  ])('the cursor %s', async (_, typed, line) => {
    let done!: (id: string) => void;
    const { note, view } = open(noteDoc(1, '글'), {
      uploadImage: () => new Promise<string>((resolve) => (done = resolve)),
    });
    cursor(view, at(view, '글'));
    note.addPhotos([png()]);
    await Promise.resolve();
    if (typed) view.dispatch(view.state.tr.insertText(typed));
    done(HASH);
    await note.whenUploadsSettled();
    expect(sources(note)).toEqual([HASH]);
    expect(view.state.selection.$from.index(0)).toBe(line);
  });

  it('of another device are not reported as added here', () => {
    const named: string[] = [];
    const doc = noteDoc(1, '글');
    const theirs = open(copyOf(doc, 2));
    insertImage('theirs', '')(theirs.view.state, theirs.view.dispatch);
    const side = open(doc, { onImage: (src) => named.push(src) });
    side.note.receive(Y.encodeStateAsUpdate(theirs.doc));
    side.clock.advance(QUIET_MS);
    expect(sources(side.note)).toEqual(['theirs']);
    insertImage('mine', '')(side.view.state, side.view.dispatch);
    expect(named).toEqual(['mine']);
  });

  it('are reported when pasted from another note and when undo or redo brings them back', () => {
    const named: string[] = [];
    const { note, view } = open(noteDoc(1, '글'), { onImage: (src) => named.push(src) });
    cursor(view, at(view, '글'));
    paste(note, `<img src="${HASH}">`);
    expect(named).toEqual([HASH]);
    commands.undo(view.state, view.dispatch, view);
    expect(sources(note)).toEqual([]);
    commands.redo(view.state, view.dispatch, view);
    expect(sources(note)).toEqual([HASH]);
    expect(named).toEqual([HASH, HASH]);
  });

  it('are refused without an uploader, so no data address gets into a note', () => {
    const { note, doc } = open(noteDoc(1, '글'));
    expect(note.addPhotos([png()])).toBe(false);
    expect(body(doc)).not.toContain('image');
  });

  describe('by files', () => {
    const file = (name: string, type = '') =>
      new File([new Uint8Array([1, 2])], name, { type, lastModified: 5 });
    const send = (kind: 'paste' | 'drop', files: File[], data: Record<string, string> = {}) => {
      const event = new Event(kind, { bubbles: true, cancelable: true });
      Object.defineProperty(event, kind === 'paste' ? 'clipboardData' : 'dataTransfer', {
        value: { files, types: ['Files'], getData: (type: string) => data[type] ?? '' },
      });
      return event;
    };
    const setup = (told = true) => {
      const uploaded: File[] = [];
      const rejected: string[][] = [];
      const side = open(noteDoc(1, '글'), {
        uploadImage: async (f) => {
          uploaded.push(f);
          return `id${uploaded.length}`;
        },
        ...(told
          ? { onFilesRejected: (files: File[]) => void rejected.push(files.map((f) => f.name)) }
          : {}),
      });
      cursor(side.view, at(side.view, '글'));
      side.view.posAtCoords = () => ({ pos: 1, inside: 0 });
      return { ...side, uploaded, rejected };
    };
    const ways = {
      addPhotos: (note: NoteHandle, files: File[]) => void note.addPhotos(files),
      paste: (note: NoteHandle, files: File[]) =>
        void note.view.dom.dispatchEvent(send('paste', files)),
      drop: (note: NoteHandle, files: File[]) =>
        void note.view.dom.dispatchEvent(send('drop', files)),
    };

    it.each(Object.entries(ways))(
      '%s takes a picture without a type and tells what it did not take',
      async (_, give) => {
        const { note, uploaded, rejected } = setup();
        give(note, [
          file('IMG_1.HEIC'),
          file('b.jpg', 'application/octet-stream'),
          file('c.pdf'),
          file('d.png', 'text/plain'),
          file('constructor'),
          file('x.constructor'),
          png(),
        ]);
        await note.whenUploadsSettled();
        expect(uploaded.map((f) => [f.name, f.type])).toEqual([
          ['IMG_1.HEIC', 'image/heic'],
          ['b.jpg', 'image/jpeg'],
          ['a.png', 'image/png'],
        ]);
        expect([uploaded[0]!.size, uploaded[0]!.lastModified]).toEqual([2, 5]);
        expect(rejected).toEqual([['c.pdf', 'd.png', 'constructor', 'x.constructor']]);
        expect(sources(note)).toHaveLength(3);
      },
    );

    it.each(Object.entries(ways))('%s tells when there is no picture at all', (_, give) => {
      const { note, uploaded, rejected, doc } = setup();
      const before = body(doc);
      give(note, [file('c.pdf', 'application/pdf')]);
      expect(rejected).toEqual([['c.pdf']]);
      expect(uploaded).toEqual([]);
      expect(body(doc)).toBe(before);
    });

    it('a rejected drop is kept from the browser only when the host is told', () => {
      for (const told of [true, false]) {
        const event = send('drop', [file('c.pdf', 'application/pdf')]);
        setup(told).view.dom.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(told);
      }
    });

    it('text pasted with a file goes in alone', () => {
      const { view, uploaded, rejected } = setup();
      for (const name of ['a.heic', 'c.pdf'])
        view.dom.dispatchEvent(send('paste', [file(name)], { 'text/plain': '자' }));
      expect(texts(view)).toEqual(['글자자']);
      expect([uploaded, rejected]).toEqual([[], []]);
    });
  });

  it('keep their place while another device changes the note', async () => {
    let done!: (id: string) => void;
    const doc = noteDoc(1, '첫 줄', '둘째 줄');
    const theirs = open(copyOf(doc, 2));
    const side = open(doc, {
      uploadImage: () => new Promise<string>((resolve) => (done = resolve)),
    });
    cursor(side.view, at(side.view, '첫 줄'));
    side.note.addPhotos([png()]);
    await Promise.resolve();
    typeAfter(theirs.view, '둘째 줄', ' 원격');
    side.note.receive(Y.encodeStateAsUpdate(theirs.doc));
    side.clock.advance(QUIET_MS);
    expect(side.note.pendingUploads()).toBe(1);
    done(HASH);
    await side.note.whenUploadsSettled();
    expect(side.view.state.doc.content.content.map((n) => n.type.name)).toEqual([
      'line',
      'image',
      'line',
    ]);
    expect(texts(side.view)[2]).toBe('둘째 줄 원격');
  });

  it('show what resolveAsset gives for the id', () => {
    const { view } = open(noteDoc(1, '글'), { resolveAsset: (src) => `blob:${src}` });
    insertImage('ab12', '')(view.state, view.dispatch);
    expect(view.dom.querySelector('img')!.getAttribute('src')).toBe('blob:ab12');
  });
});

describe('<NoteEditor>', () => {
  it('re-renders nothing while typing, and shows table buttons only in a table', async () => {
    const doc = noteDoc(1, '글');
    const ref = createRef<NoteHandle>();
    let renders = 0;
    render(
      <Profiler id="note" onRender={() => renders++}>
        <NoteEditor
          ref={ref}
          body={doc.getXmlFragment(BODY)}
          toolbar="always"
          keyboardBar={false}
        />
      </Profiler>,
    );
    const note = ref.current!;
    const type = (text: string) =>
      act(() => note.view.dispatch(note.view.state.tr.insertText(text)));
    await type('a');
    const settled = renders;
    for (const c of 'bcdefg') await type(c);
    expect(renders).toBe(settled);
    expect(screen.queryByTestId('rcm-toolbar-tableMenu')).toBeNull();
    fireEvent.click(screen.getByTestId('rcm-toolbar-table'));
    fireEvent.click(screen.getByTestId('rcm-toolbar-tableMenu'));
    expect(screen.getByTestId('rcm-toolbar-addRow')).toBeTruthy();
    expect(screen.queryByTestId('rcm-toolbar-table')).toBeNull();
  });

  it('toggles a style from the toolbar and undoes it', async () => {
    const doc = noteDoc(1, '글');
    render(<NoteEditor body={doc.getXmlFragment(BODY)} toolbar="always" keyboardBar={false} />);
    await act(async () => void fireEvent.click(screen.getByTestId('rcm-toolbar-checklist')));
    expect(body(doc)).toContain('kind="check"');
    expect(screen.getByTestId('rcm-toolbar-checklist').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('rcm-toolbar-undo'));
    expect(body(doc)).not.toContain('kind="check"');
    expect(screen.queryByTestId('rcm-toolbar-link')).toBeNull();
  });

  it('opens once under StrictMode and takes the latest uploader', async () => {
    const doc = noteDoc(1, '글');
    const ref = createRef<NoteHandle>();
    const view = (id: string) => (
      <StrictMode>
        <NoteEditor ref={ref} body={doc.getXmlFragment(BODY)} uploadImage={async () => id} />
      </StrictMode>
    );
    const { container, rerender } = render(view('old'));
    rerender(view('new'));
    expect(container.querySelectorAll('.ProseMirror')).toHaveLength(1);
    await act(async () => {
      ref.current!.addPhotos([png()]);
      await ref.current!.whenUploadsSettled();
    });
    expect(ref.current!.imageSources()).toEqual(['new']);
  });

  it('writes nothing into a read-only note and shows no bar', () => {
    const doc = noteDoc(1, '글');
    const before = Y.encodeStateAsUpdate(doc);
    render(<NoteEditor body={doc.getXmlFragment(BODY)} toolbar="always" readOnly />);
    expect(screen.queryByTestId('rcm-memo-toolbar')).toBeNull();
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });
});

describe('a toolbar in an element of the host', () => {
  const view = (doc: Y.Doc, container: HTMLElement | null, readOnly = false) => (
    <NoteEditor
      body={doc.getXmlFragment(BODY)}
      toolbar="always"
      keyboardBar={false}
      toolbarContainer={container}
      readOnly={readOnly}
    />
  );

  it('is drawn there, works, and goes away for a read-only note', async () => {
    const doc = noteDoc(1, '글');
    const header = document.body.appendChild(document.createElement('header'));
    const { container, rerender } = render(view(doc, null));
    expect(screen.queryByTestId('rcm-memo-toolbar')).toBeNull();
    rerender(view(doc, header));
    const bar = screen.getByTestId('rcm-memo-toolbar');
    expect(header.contains(bar)).toBe(true);
    expect(container.contains(bar)).toBe(false);
    const button = screen.getByTestId('rcm-toolbar-format');
    button.focus();
    fireEvent.keyDown(button, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByTestId('rcm-toolbar-checklist'));
    await act(async () => void fireEvent.click(document.activeElement!));
    expect(body(doc)).toContain('kind="check"');
    fireEvent.click(button);
    expect(header.contains(screen.getByTestId('rcm-toolbar-format-menu'))).toBe(true);
    rerender(view(doc, header, true));
    expect(screen.queryByTestId('rcm-memo-toolbar')).toBeNull();
  });
});

describe('a menu of bar items', () => {
  const mount = (
    items: (note: typeof noteBarItems) => MemoBarItem<NoteHandle>[],
    keyboard = false,
  ) => {
    const doc = noteDoc(1, '글');
    const ref = createRef<NoteHandle>();
    const list = items(noteBarItems);
    render(
      <NoteEditor
        ref={ref}
        body={doc.getXmlFragment(BODY)}
        toolbar={keyboard ? false : 'always'}
        toolbarItems={list}
        keyboardBar={keyboard ? 'always' : false}
        keyboardBarItems={list}
      />,
    );
    return { doc, note: ref.current! };
  };
  const labels = DEFAULT_NOTE_LABELS;
  const get = (id: string) => screen.getByTestId(id);
  const menu = (id: string) => screen.queryByTestId(id);

  it('runs an entry, closes, and marks what is active', () => {
    const { doc } = mount((b) => [b.format(labels)]);
    const button = get('rcm-toolbar-format');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(get('rcm-toolbar-heading'));
    expect(body(doc)).toContain('kind="heading"');
    expect(menu('rcm-toolbar-format-menu')).toBeNull();
    fireEvent.click(button);
    expect(get('rcm-toolbar-heading').getAttribute('aria-checked')).toBe('true');
    expect(get('rcm-toolbar-title').getAttribute('aria-checked')).toBe('false');
  });

  it('opens, moves and closes from the keyboard, and gives the focus back', () => {
    mount((b) => [b.format(labels), b.undo(labels)]);
    const button = get('rcm-toolbar-format');
    button.focus();
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    // The active entry first: the line is body text.
    expect(document.activeElement).toBe(get('rcm-toolbar-body'));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(get('rcm-toolbar-title'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(get('rcm-toolbar-orderedList'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(menu('rcm-toolbar-format-menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('leaves the focus in the note when pressed, also above the keyboard', () => {
    const { note } = mount((b) => [b.format(labels)], true);
    act(() => note.view.dom.focus());
    const button = get('rcm-bar-format');
    // Prevented: the press does not move the focus, so the on-screen keyboard stays.
    expect(fireEvent.mouseDown(button)).toBe(false);
    fireEvent.click(button);
    expect(fireEvent.mouseDown(get('rcm-bar-title'))).toBe(false);
    expect(document.activeElement).toBe(note.view.dom);
  });

  it('closes on a press elsewhere and on typing, not on Escape of a composition', () => {
    const { note } = mount((b) => [b.format(labels)]);
    const button = get('rcm-toolbar-format');
    fireEvent.click(button);
    fireEvent.keyDown(note.view.dom, { key: 'Escape', isComposing: true });
    expect(menu('rcm-toolbar-format-menu')).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(menu('rcm-toolbar-format-menu')).toBeNull();
    fireEvent.click(button);
    act(() => void note.view.dom.dispatchEvent(new Event('beforeinput')));
    expect(menu('rcm-toolbar-format-menu')).toBeNull();
  });

  it('follows the current value, and hides with its entries', async () => {
    const { note } = mount((b) => [
      noteBarMenu({
        id: 'mine',
        label: 'L',
        items: [b.heading(labels)],
        value: (n) => n.view.state.selection.$from.parent.attrs.kind as string,
      }),
      b.tableMenu(labels),
    ]);
    expect(get('rcm-toolbar-mine').textContent).toContain('body');
    expect(menu('rcm-toolbar-tableMenu')).toBeNull();
    await act(async () => void commands.title(note.view.state, note.view.dispatch));
    expect(get('rcm-toolbar-mine').textContent).toContain('title');
  });

  it('puts the class of an item on its button and on its entry', () => {
    const mine = { className: 'mine' };
    mount((b) => [
      { ...b.undo(labels), ...mine },
      noteBarMenu({ id: 'm', label: 'L', items: [{ ...b.heading(labels), ...mine }] }),
    ]);
    fireEvent.click(get('rcm-toolbar-m'));
    expect(get('rcm-toolbar-undo').classList).toContain('mine');
    expect(get('rcm-toolbar-heading').classList).toContain('mine');
  });

  it('shows a given tooltip and shortcut', () => {
    mount((b) => [{ ...b.undo(labels), title: 'T', shortcut: 'Shift-Mod-z' }]);
    const button = get('rcm-toolbar-undo');
    // jsdom is no Apple platform.
    expect(button.title).toBe('T (Ctrl+Shift+Z)');
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+Shift+Z');
  });
});
