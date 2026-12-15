import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import type {} from '@tiptap/starter-kit';
import type {} from '../extensions/upload';
import type { MemoLabels } from './labels';
import { MEMO_ICONS } from './icons';
import { isCoarsePointer, useEditorFocus } from './SelectionMenu';

export interface MemoBarItem {
  id: string;
  label: string;
  icon?: ReactNode;
  run(editor: Editor): void;
  isActive?(editor: Editor): boolean;
  isDisabled?(editor: Editor): boolean;
}

type OnFiles = (files: File[]) => void;

/** The file chooser of the mounted bar, per editor (used by the photo item). */
const choosers = new WeakMap<Editor, (onFiles: OnFiles) => void>();

const has = (editor: Editor, command: string) => command in editor.commands;

/** Builders of the built-in bar items. */
export const memoBarItems = {
  /**
   * Opens the image file chooser of the bar. Picked files go to `onPick`, or to the upload
   * pipeline (`uploadFiles`) when the editor has it.
   */
  photo(labels: MemoLabels, options: { onPick?: OnFiles } = {}): MemoBarItem {
    const { onPick } = options;
    return {
      id: 'photo',
      label: labels.photo,
      icon: MEMO_ICONS.photo,
      run: (editor) =>
        choosers.get(editor)?.((files) => {
          if (onPick) onPick(files);
          else if (has(editor, 'uploadFiles')) editor.chain().focus().uploadFiles(files).run();
        }),
      isDisabled: (editor) => !onPick && !has(editor, 'uploadFiles'),
    };
  },
  heading(labels: MemoLabels): MemoBarItem {
    return {
      id: 'heading',
      label: labels.heading,
      icon: MEMO_ICONS.heading,
      run: (editor) => void editor.chain().focus().toggleHeading({ level: 1 }).run(),
      isActive: (editor) => editor.isActive('heading', { level: 1 }),
      isDisabled: (editor) => !has(editor, 'toggleHeading'),
    };
  },
  quote(labels: MemoLabels): MemoBarItem {
    return {
      id: 'quote',
      label: labels.quote,
      icon: MEMO_ICONS.quote,
      run: (editor) => void editor.chain().focus().toggleBlockquote().run(),
      isActive: (editor) => editor.isActive('blockquote'),
      isDisabled: (editor) => !has(editor, 'toggleBlockquote'),
    };
  },
  bulletList(labels: MemoLabels): MemoBarItem {
    return {
      id: 'bulletList',
      label: labels.bulletList,
      icon: MEMO_ICONS.bulletList,
      run: (editor) => void editor.chain().focus().toggleBulletList().run(),
      isActive: (editor) => editor.isActive('bulletList'),
      isDisabled: (editor) => !has(editor, 'toggleBulletList'),
    };
  },
  orderedList(labels: MemoLabels): MemoBarItem {
    return {
      id: 'orderedList',
      label: labels.orderedList,
      icon: MEMO_ICONS.orderedList,
      run: (editor) => void editor.chain().focus().toggleOrderedList().run(),
      isActive: (editor) => editor.isActive('orderedList'),
      isDisabled: (editor) => !has(editor, 'toggleOrderedList'),
    };
  },
};

export function defaultMemoBarItems(labels: MemoLabels): MemoBarItem[] {
  return [
    memoBarItems.photo(labels),
    memoBarItems.heading(labels),
    memoBarItems.quote(labels),
    memoBarItems.bulletList(labels),
  ];
}

/** Height of what covers the bottom of the layout viewport (the on-screen keyboard). */
function keyboardInset(): number {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  return vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
}

export interface KeyboardBarProps {
  editor: Editor;
  labels: MemoLabels;
  items?: readonly MemoBarItem[];
  /** `auto`: only on coarse-pointer devices. */
  mode?: 'auto' | 'always';
}

/** Accessory bar pinned to the top of the on-screen keyboard while the editor has focus. */
export function KeyboardBar({ editor, labels, items, mode = 'auto' }: KeyboardBarProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { focused, focusProps } = useEditorFocus(editor, rootRef);
  const [coarse, setCoarse] = useState(isCoarsePointer);
  const [bottom, setBottom] = useState(keyboardInset);
  const input = useRef<HTMLInputElement>(null);
  const onFiles = useRef<OnFiles | null>(null);

  useEffect(() => {
    const query = window.matchMedia?.('(pointer: coarse)');
    const update = () => setCoarse(isCoarsePointer());
    update();
    query?.addEventListener?.('change', update);
    return () => query?.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    const update = () => setBottom(keyboardInset());
    const vv = window.visualViewport;
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  useEffect(() => {
    const choose = (next: OnFiles) => {
      onFiles.current = next;
      input.current?.click();
    };
    choosers.set(editor, choose);
    return () => {
      if (choosers.get(editor) === choose) choosers.delete(editor);
    };
  }, [editor]);

  const visible = focused && editor.isEditable && (mode === 'always' || coarse);

  return (
    <>
      {visible && (
        <div
          ref={rootRef}
          className="rcm-keyboard-bar"
          role="toolbar"
          aria-label={labels.keyboardBar}
          data-testid="rcm-keyboard-bar"
          data-keyboard={bottom > 0 ? 'open' : 'closed'}
          style={{ position: 'fixed', left: 0, right: 0, bottom }}
          onMouseDown={(event) => event.preventDefault()}
          {...focusProps}
        >
          {(items ?? defaultMemoBarItems(labels)).map((item) => (
            <button
              key={item.id}
              type="button"
              className="rcm-memo-btn"
              data-testid={`rcm-bar-${item.id}`}
              aria-label={item.label}
              title={item.label}
              aria-pressed={item.isActive?.(editor)}
              disabled={item.isDisabled?.(editor)}
              // Not on pointerdown: WebKit then sends no click for a tap.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => item.run(editor)}
            >
              {item.icon ?? item.label}
            </button>
          ))}
        </div>
      )}
      {/* Outside the bar: opening the chooser may blur the editor and hide the bar. */}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-testid="rcm-bar-file-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // Allow choosing the same file again.
          event.target.value = '';
          if (files.length > 0) onFiles.current?.(files);
        }}
      />
    </>
  );
}
