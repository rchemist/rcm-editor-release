// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  commands,
  noteBarItems,
  DEFAULT_NOTE_LABELS,
  NoteEditor,
  PASTE_SETTLE_MS,
  QUIET_MS,
  splitLine,
  type NoteHandle,
} from '../../src/note';
import { findAddresses } from '../../src/note/addresses';
import { after, BODY, copyOf, cursor, noteDoc, open, texts } from './helpers';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('addresses in text', () => {
  const found = (text: string) =>
    findAddresses(text).map(({ from, to, href }) => [text.slice(from, to), href]);

  it.each([
    ['https://example.com에서', 'https://example.com'],
    ['https://example.com/a에서', 'https://example.com/a'],
    ['https://example.com/에서', 'https://example.com/'],
    ['(https://example.com/a_(b)).', 'https://example.com/a_(b)'],
    ['주소:https://example.com/a?b=1&c=2,', 'https://example.com/a?b=1&c=2'],
    ['https://example.com/문서/목록', 'https://example.com/문서/목록'],
    ['“http://localhost:3000/x”', 'http://localhost:3000/x'],
  ])('takes %s without what follows it', (text, address) => {
    expect(found(text)).toEqual([[address, address]]);
  });

  it('takes an address without a scheme, and a mail address', () => {
    expect(found('example.com/a. www.example.co.kr을 a.b@example.com으로')).toEqual([
      ['example.com/a', 'https://example.com/a'],
      ['www.example.co.kr', 'https://www.example.co.kr'],
      ['a.b@example.com', 'mailto:a.b@example.com'],
    ]);
  });

  it.each([
    '3.14',
    'index.ts',
    'a.b.c',
    'https://',
    '끝.그리고',
    'src/a.com',
    'javascript:x',
    '@a',
  ])('leaves %s alone', (text) => expect(found(text)).toEqual([]));

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(document.domain)',
    'data:text/html,<b>x</b>',
    'data:text/html;base64,PGI+eDwvYj4=',
    'vbscript:x',
    'file:///tmp/example.com',
    'ftp://example.com/a',
    'blob:null/1',
  ])('makes no link of %s', (text) => expect(found(text)).toEqual([]));

  it.each([
    'javascript:https://example.com',
    'javascript:example.com/x',
    'javascript:a@example.com',
    'data:text/html,example.com',
  ])('links to http, https and mailto only: %s', (text) => {
    for (const [, href] of found(text)) expect(href).toMatch(/^(https?:\/\/|mailto:)/);
  });
});

const URL = 'https://example.com';
const body = (doc: Y.Doc) => doc.getXmlFragment(BODY).toString();
const LINKED = `<link href="${URL}">${URL}</link>`;

describe('autoLink', () => {
  const start = (...lines: string[]) => {
    const side = open(noteDoc(1, ...lines), { links: true, autoLink: true });
    const type = (text: string) => side.view.dispatch(side.view.state.tr.insertText(text));
    const enter = () => splitLine(side.view.state, side.view.dispatch, side.view);
    const undo = () => commands.undo(side.view.state, side.view.dispatch, side.view);
    return { ...side, type, enter, undo };
  };

  it('links a typed address at a space or a new line, not before', () => {
    const { doc, type, enter, view } = start('');
    type(`${URL}에서`);
    expect(body(doc)).not.toContain('<link');
    type(' ');
    expect(body(doc)).toContain(`${LINKED}에서 `);
    type('b.co/c');
    enter();
    expect(body(doc)).toContain('<link href="https://b.co/c">b.co/c</link>');
    expect(texts(view)).toEqual([`${URL}에서 b.co/c`, '']);
  });

  it('gives up only the link at the first undo, and does not link that address again', () => {
    const { doc, type, enter, undo, view } = start('');
    type(URL);
    type(' ');
    undo();
    expect(body(doc)).not.toContain('<link');
    expect(texts(view)).toEqual([`${URL} `]);
    view.dispatch(view.state.tr.delete(view.state.selection.from - 1, view.state.selection.from));
    type(' ');
    enter();
    expect(body(doc)).not.toContain('<link');
    // Another one is still linked.
    type(`${URL} `);
    expect(body(doc)).toContain(LINKED);
  });

  it('does not link again what the user unlinked', () => {
    const { doc, note, type, view } = start('');
    type(`${URL} `);
    cursor(view, after(view, URL) - 3);
    note.link!.remove();
    expect(body(doc)).not.toContain('<link');
    cursor(view, after(view, URL));
    type(' ');
    expect(body(doc)).not.toContain('<link');
  });

  it('links pasted addresses in one step that undo takes back', () => {
    const { doc, note, undo, view } = start('앞 ');
    cursor(view, after(view, '앞 '));
    note.view.pasteText(`${URL}, a@b.co`, new Event('paste') as ClipboardEvent);
    expect(body(doc)).toContain(LINKED);
    expect(body(doc)).toContain('<link href="mailto:a@b.co">a@b.co</link>');
    undo();
    expect(body(doc)).not.toContain('<link');
    expect(texts(view)).toEqual([`앞 ${URL}, a@b.co`]);
  });

  it('leaves text copied inside a note as it was', () => {
    const { doc, note } = start('');
    note.view.pasteHTML(
      `<p data-pm-slice="1 1 []">${URL}</p>`,
      new Event('paste') as ClipboardEvent,
    );
    expect(body(doc)).toContain(URL);
    expect(body(doc)).not.toContain('<link');
  });

  it('waits for a composition to end', () => {
    const { doc, type, view, clock } = start('');
    const fire = (name: string) => view.dom.dispatchEvent(new Event(name, { bubbles: true }));
    fire('compositionstart');
    type(`${URL} `);
    expect(body(doc)).not.toContain('<link');
    fire('compositionend');
    clock.advance(PASTE_SETTLE_MS);
    expect(body(doc)).toContain(LINKED);
  });

  it('writes nothing for what was there or came from another device', () => {
    const doc = noteDoc(1, `${URL} 글`);
    const before = Y.encodeStateAsUpdate(doc);
    const side = open(doc, { links: true, autoLink: true });
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    const theirs = copyOf(doc, 2);
    const other = open(theirs, { links: true });
    cursor(other.view, after(other.view, '글'));
    other.view.dispatch(other.view.state.tr.insertText(` ${URL} `));
    side.note.receive(Y.encodeStateAsUpdate(theirs));
    side.clock.advance(QUIET_MS);
    expect(texts(side.view)).toEqual([`${URL} 글 ${URL} `]);
    expect(Y.encodeStateVector(doc)).toEqual(Y.encodeStateVector(theirs));
  });

  it('leaves the pieces of an address broken in two', () => {
    const { doc, view, enter } = start(`${URL}/ab`);
    cursor(view, after(view, URL));
    enter();
    expect(body(doc)).not.toContain('<link');
  });

  it('is off unless asked for', () => {
    const { doc, view } = open(noteDoc(1, ''), { links: true });
    view.dispatch(view.state.tr.insertText(`${URL} `));
    expect(body(doc)).not.toContain('<link');
  });
});

describe('the address row of the keyboard bar', () => {
  const mount = (toolbar: 'always' | false = false) => {
    const doc = noteDoc(1, '여기 보기');
    const ref = createRef<NoteHandle>();
    render(
      <NoteEditor
        ref={ref}
        body={doc.getXmlFragment(BODY)}
        links
        toolbar={toolbar}
        toolbarItems={[noteBarItems.link(DEFAULT_NOTE_LABELS)]}
        keyboardBar="always"
      />,
    );
    const note = ref.current!;
    act(() => {
      note.view.dom.focus();
      cursor(note.view, after(note.view, '여기') - 2, after(note.view, '여기'));
    });
    return { doc, note };
  };
  const input = () => screen.queryByTestId<HTMLInputElement>('rcm-bar-link-input');
  const press = (id: string) => fireEvent.click(screen.getByTestId(id));

  it('sets, changes and removes a link, and returns to the same selection', () => {
    const { doc, note } = mount();
    const { from, to } = note.view.state.selection;
    press('rcm-bar-link');
    expect(document.activeElement).toBe(input());
    // The bar stays while its input has the focus.
    expect(screen.getByTestId('rcm-keyboard-bar')).toBeTruthy();
    fireEvent.change(input()!, { target: { value: URL } });
    press('rcm-bar-link-apply');
    expect(input()).toBeNull();
    expect(document.activeElement).toBe(note.view.dom);
    expect([note.view.state.selection.from, note.view.state.selection.to]).toEqual([from, to]);
    expect(body(doc)).toContain(`<link href="${URL}">여기</link>`);

    act(() => cursor(note.view, from + 1));
    press('rcm-bar-link');
    press('rcm-bar-link-edit');
    expect(input()!.value).toBe(URL);
    fireEvent.change(input()!, { target: { value: `${URL}/b` } });
    fireEvent.keyDown(input()!, { key: 'Enter' });
    expect(body(doc)).toContain(`<link href="${URL}/b">여기</link>`);
    expect(note.view.state.selection.from).toBe(from + 1);
    press('rcm-bar-link');
    press('rcm-bar-link-remove');
    expect(body(doc)).not.toContain('<link');
  });

  it.each([
    ['example.org', 'https://example.org'],
    [' a.b@example.com ', 'mailto:a.b@example.com'],
    ['example.org/a?b=1', 'https://example.org/a?b=1'],
    ['http://localhost:3000', 'http://localhost:3000'],
  ])('takes %s as it is typed in the text', (typed, href) => {
    const { doc, note } = mount();
    act(() => cursor(note.view, after(note.view, '보기')));
    press('rcm-bar-link');
    fireEvent.change(input()!, { target: { value: typed } });
    press('rcm-bar-link-apply');
    expect(body(doc)).toContain(`<link href="${href}">${typed.trim()}</link>`);
  });

  it.each([
    'javascript:alert(1)',
    'javascript:example.com/x',
    'data:text/html,example.com',
    '보기',
  ])('refuses %s', (typed) => {
    const { doc } = mount();
    press('rcm-bar-link');
    fireEvent.change(input()!, { target: { value: typed } });
    press('rcm-bar-link-apply');
    expect(input()!.getAttribute('aria-invalid')).toBe('true');
    expect(body(doc)).not.toContain('<link');
  });

  it("keeps the address being typed when another device's text arrives", () => {
    const { doc, note } = mount();
    press('rcm-bar-link');
    fireEvent.change(input()!, { target: { value: URL } });
    const theirs = copyOf(doc, 2);
    const other = open(theirs, { links: true });
    other.view.dispatch(other.view.state.tr.insertText('먼저 ', 1));
    act(() => {
      note.receive(Y.encodeStateAsUpdate(theirs));
      note.flush();
    });
    expect(note.view.state.doc.textContent).toBe('먼저 여기 보기');
    expect(input()!.value).toBe(URL);
    press('rcm-bar-link-apply');
    expect(body(doc)).toContain(`<link href="${URL}">여기</link>`);
  });

  it('opens in the bar whose button was pressed', () => {
    mount('always');
    press('rcm-toolbar-link');
    expect(screen.queryByTestId('rcm-toolbar-link-input')).not.toBeNull();
    expect(input()).toBeNull();
  });

  it('closes on Escape and does not come back by itself', () => {
    const { note } = mount();
    press('rcm-bar-link');
    fireEvent.keyDown(input()!, { key: 'Escape' });
    expect(input()).toBeNull();
    expect(document.activeElement).toBe(note.view.dom);
    press('rcm-bar-link');
    act(() => input()!.blur());
    expect(screen.queryByTestId('rcm-keyboard-bar')).toBeNull();
    act(() => note.view.dom.focus());
    expect(input()).toBeNull();
  });
});
