import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import type { Content } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { KeyboardBar, memoBarItems } from '../../src/memo/KeyboardBar';
import type { KeyboardBarProps } from '../../src/memo/KeyboardBar';
import { resolveMemoLabels } from '../../src/memo/labels';
import { SelectionMenu } from '../../src/memo/SelectionMenu';

// jsdom has no layout: ProseMirror's scrollIntoView (run by focus()) needs these.
const emptyRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
if (!Range.prototype.getClientRects) Range.prototype.getClientRects = emptyRects;
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
}

const labels = resolveMemoLabels();
const editors: Editor[] = [];

afterEach(() => {
  cleanup();
  editors.splice(0).forEach((editor) => {
    editor.view.dom.remove();
    editor.destroy();
  });
  vi.unstubAllGlobals();
});

function createEditor(content: Content = '<p>hello world</p>') {
  const element = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({
    element,
    content,
    extensions: [StarterKit.configure({ link: { openOnClick: false } })],
  });
  editors.push(editor);
  return editor;
}

const focus = (editor: Editor) => act(() => editor.view.focus());
const select = (editor: Editor, from: number, to: number) =>
  act(() => void editor.commands.setTextSelection({ from, to }));
const click = (el: Element) => act(() => void fireEvent.click(el));

function mountMenu(content?: Content) {
  const editor = createEditor(content);
  const utils = render(<SelectionMenu editor={editor} labels={labels} />);
  const q = (id: string) => utils.queryByTestId(`rcm-selection-${id}`);
  const must = (id: string) => utils.getByTestId(`rcm-selection-${id}`);
  return { editor, q, must };
}

/** Selects "hello" in a focused editor. */
function openMenu(content?: Content) {
  const t = mountMenu(content);
  focus(t.editor);
  select(t.editor, 1, 6);
  return t;
}

function enterLink(t: ReturnType<typeof openMenu>, url: string) {
  const input = t.must('link-input');
  act(() => void fireEvent.change(input, { target: { value: url } }));
  act(() => void fireEvent.keyDown(input, { key: 'Enter' }));
}

const linkHref = (editor: Editor) => editor.getAttributes('link').href as string | undefined;

describe('SelectionMenu visibility', () => {
  it('stays hidden for a collapsed selection', () => {
    const t = mountMenu();
    focus(t.editor);
    select(t.editor, 3, 3);
    expect(t.q('menu')).toBeNull();
  });

  it('shows for a text selection only while the editor has focus', () => {
    const t = mountMenu();
    select(t.editor, 1, 6);
    expect(t.q('menu')).toBeNull();
    focus(t.editor);
    expect(t.q('menu')).not.toBeNull();
    act(() => t.editor.view.dom.blur());
    expect(t.q('menu')).toBeNull();
  });

  it('stays hidden for a node selection', () => {
    const t = mountMenu('<p>a</p><hr><p>b</p>');
    focus(t.editor);
    act(() => void t.editor.commands.setNodeSelection(3));
    expect(t.q('menu')).toBeNull();
  });

  it('stays hidden during IME composition', () => {
    const t = mountMenu();
    focus(t.editor);
    vi.spyOn(t.editor.view, 'composing', 'get').mockReturnValue(true);
    select(t.editor, 1, 6);
    expect(t.q('menu')).toBeNull();
  });

  it('hides while the pointer is down and returns on release', () => {
    const t = openMenu();
    act(() => void fireEvent.pointerDown(t.editor.view.dom));
    expect(t.q('menu')).toBeNull();
    act(() => void fireEvent.pointerUp(document.body));
    expect(t.q('menu')).not.toBeNull();
  });

  it('closes on Escape without changing the selection', () => {
    const t = openMenu();
    act(() => void fireEvent.keyDown(t.editor.view.dom, { key: 'Escape' }));
    expect(t.q('menu')).toBeNull();
    expect(t.editor.state.selection.to).toBe(6);
  });
});

describe('SelectionMenu actions', () => {
  it('toggles bold and reflects it in aria-pressed', () => {
    const t = openMenu();
    click(t.must('bold'));
    expect(t.editor.isActive('bold')).toBe(true);
    expect(t.must('bold').getAttribute('aria-pressed')).toBe('true');
  });

  it('adds a link for an http URL and keeps the menu open', () => {
    const t = openMenu();
    click(t.must('link'));
    expect(document.activeElement).toBe(t.must('link-input'));
    expect(t.q('menu')).not.toBeNull();
    enterLink(t, 'https://example.com/a');
    expect(linkHref(t.editor)).toBe('https://example.com/a');
    expect(t.q('menu')).not.toBeNull();
  });

  it('rejects a javascript: URL', () => {
    const t = openMenu();
    click(t.must('link'));
    enterLink(t, 'javascript:alert(1)');
    expect(t.editor.isActive('link')).toBe(false);
    expect(t.must('link-input').getAttribute('aria-invalid')).toBe('true');
  });

  it('edits the whole link from a partial selection', () => {
    const t = openMenu('<p><a href="https://example.com/old">hello world</a></p>');
    click(t.must('link'));
    click(t.must('link-edit'));
    enterLink(t, 'mailto:a@example.com');
    expect(t.editor.getHTML()).not.toContain('example.com/old');
    expect(linkHref(t.editor)).toBe('mailto:a@example.com');
  });

  it('removes a link', () => {
    const t = openMenu('<p><a href="https://example.com">hello</a> world</p>');
    click(t.must('link'));
    click(t.must('link-remove'));
    expect(t.editor.getHTML()).not.toContain('<a ');
  });

  it('cancels the link input with Escape and returns focus to the editor', () => {
    const t = openMenu();
    click(t.must('link'));
    act(() => void fireEvent.keyDown(t.must('link-input'), { key: 'Escape' }));
    expect(t.q('link-input')).toBeNull();
    expect(document.activeElement).toBe(t.editor.view.dom);
    expect(t.q('menu')).not.toBeNull();
  });

  it('switches the block to a level 1 heading', () => {
    const t = openMenu();
    click(t.must('heading'));
    expect(t.editor.getJSON().content?.[0]).toMatchObject({
      type: 'heading',
      attrs: { level: 1 },
    });
  });

  it('leaves a list when switching to body text', () => {
    const t = mountMenu('<ul><li><p>hello</p></li></ul>');
    focus(t.editor);
    select(t.editor, 3, 8);
    click(t.must('paragraph'));
    expect(t.editor.getJSON().content?.[0]?.type).toBe('paragraph');
  });
});

function stubPointer(coarse: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query === '(pointer: coarse)',
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function mountBar(props: Partial<KeyboardBarProps> = {}) {
  const editor = createEditor();
  const utils = render(<KeyboardBar editor={editor} labels={labels} {...props} />);
  focus(editor);
  return { editor, ...utils };
}

describe('KeyboardBar', () => {
  it('in always mode renders the default items and runs their commands', () => {
    stubPointer(false);
    const t = mountBar({ mode: 'always' });
    for (const id of ['photo', 'heading', 'quote', 'bulletList']) {
      expect(t.queryByTestId(`rcm-bar-${id}`)).not.toBeNull();
    }
    click(t.getByTestId('rcm-bar-quote'));
    expect(t.editor.isActive('blockquote')).toBe(true);
    expect(t.getByTestId('rcm-bar-quote').getAttribute('aria-pressed')).toBe('true');
  });

  it('in auto mode is hidden with a fine pointer', () => {
    stubPointer(false);
    expect(mountBar().queryByTestId('rcm-keyboard-bar')).toBeNull();
  });

  it('in auto mode shows with a coarse pointer', () => {
    stubPointer(true);
    expect(mountBar().queryByTestId('rcm-keyboard-bar')).not.toBeNull();
  });

  it('hands picked photos to onPick, even after the editor lost focus', () => {
    const onPick = vi.fn();
    const t = mountBar({ mode: 'always', items: [memoBarItems.photo(labels, { onPick })] });
    const input = t.getByTestId('rcm-bar-file-input') as HTMLInputElement;
    const opened = vi.spyOn(input, 'click');
    click(t.getByTestId('rcm-bar-photo'));
    expect(opened).toHaveBeenCalled();
    act(() => t.editor.view.dom.blur());
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    act(() => void fireEvent.change(input, { target: { files: [file] } }));
    expect(onPick).toHaveBeenCalledWith([file]);
  });

  it('follows the on-screen keyboard through visualViewport resize', () => {
    const viewport = Object.assign(new EventTarget(), {
      offsetTop: 0,
      offsetLeft: 0,
      width: 400,
      height: window.innerHeight,
    });
    vi.stubGlobal('visualViewport', viewport);
    const t = mountBar({ mode: 'always' });
    expect(t.getByTestId('rcm-keyboard-bar').style.bottom).toBe('0px');
    viewport.height = window.innerHeight - 300;
    act(() => void viewport.dispatchEvent(new Event('resize')));
    expect(t.getByTestId('rcm-keyboard-bar').style.bottom).toBe('300px');
  });
});

describe('SelectionMenu placement', () => {
  const IPHONE = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15',
    platform: 'iPhone',
    maxTouchPoints: 5,
  };
  const IPAD_AS_MAC = {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5,
  };
  const ANDROID = {
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Mobile',
    platform: 'Linux armv81',
    maxTouchPoints: 5,
  };
  const MAC = { ...IPAD_AS_MAC, maxTouchPoints: 0 };
  const sizes = { offsetWidth: 100, offsetHeight: 40 };
  const originals = Object.keys(sizes).map(
    (key) => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const,
  );

  afterEach(() => {
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(HTMLElement.prototype, key, original);
      else Reflect.deleteProperty(HTMLElement.prototype, key);
    }
  });

  /** Opens a 100 x 40 menu for a selection on a line at `lineTop`, 20 px high. */
  function placed(
    device: typeof IPHONE,
    lineTop: number,
    { coarse = true, viewHeight = 800 } = {},
  ) {
    for (const [key, value] of Object.entries(sizes)) {
      Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
    }
    stubPointer(coarse);
    vi.stubGlobal('navigator', device);
    vi.stubGlobal('visualViewport', undefined);
    vi.stubGlobal('innerWidth', 400);
    vi.stubGlobal('innerHeight', viewHeight);
    const t = mountMenu();
    vi.spyOn(t.editor.view, 'coordsAtPos').mockImplementation((pos) => {
      const left = pos === 1 ? 100 : 200;
      return { left, right: left, top: lineTop, bottom: lineTop + 20 };
    });
    focus(t.editor);
    select(t.editor, 1, 6);
    const { left, top } = t.must('menu').style;
    return { left, top };
  }

  it('leaves room for the iOS callout below the selection', () => {
    expect(placed(IPHONE, 200)).toEqual({ left: '150px', top: '288px' });
  });

  it('moves above on iOS, with the same room, when it does not fit below', () => {
    expect(placed(IPHONE, 700)).toEqual({ left: '150px', top: '592px' });
  });

  it('falls back to the plain touch place when iOS has room on neither side', () => {
    expect(placed(IPHONE, 90, { viewHeight: 200 })).toEqual({ left: '150px', top: '142px' });
  });

  it('treats an iPad that says it is a Mac as iOS', () => {
    expect(placed(IPAD_AS_MAC, 200)).toEqual({ left: '150px', top: '288px' });
  });

  it('keeps the Android place below the selection', () => {
    expect(placed(ANDROID, 200)).toEqual({ left: '150px', top: '252px' });
  });

  it('keeps the Android place above the selection', () => {
    expect(placed(ANDROID, 720)).toEqual({ left: '150px', top: '672px' });
  });

  it('keeps the mouse place above the selection', () => {
    expect(placed(MAC, 200, { coarse: false })).toEqual({ left: '50px', top: '152px' });
  });
});
