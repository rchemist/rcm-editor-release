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
