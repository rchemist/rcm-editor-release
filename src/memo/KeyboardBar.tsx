import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import type {} from '@tiptap/starter-kit';
import type {} from '../extensions/upload';
import type { MemoLabels } from './labels';
import { MEMO_ICONS } from './icons';
import { isCoarsePointer, useEditorFocus } from './SelectionShell';
import { NO_LINK } from './barEditor';
import type { BarEditor, LinkTarget } from './barEditor';
import { FileChooser, chooseFiles, openLinkEditor, runFrom, useLinkOpener } from './barHost';
import { useLinkEditing } from './linkEditing';
import type { OnFiles } from './barHost';
import { describeShortcut } from './shortcut';

/** What a bar hands to an item that draws its own button (`MemoBarItem.render`). */
export interface MemoBarSlot<E extends BarEditor = Editor> {
  editor: E;
  /** Prefix of the bar's test ids. */
  prefix: string;
  /** The bar is at the bottom of the screen: a popup opens upwards. */
  above: boolean;
  /** Props of the button the bar would draw, without `onClick`. */
  button: ButtonHTMLAttributes<HTMLButtonElement>;
}

export interface MemoBarItem<E extends BarEditor = Editor> {
  id: string;
  label: string;
  icon?: ReactNode;
  run(editor: E): void;
  isActive?(editor: E): boolean;
  isDisabled?(editor: E): boolean;
  /** Left out of the bar while true (e.g. table actions outside a table). */
  isHidden?(editor: E): boolean;
  /** Tooltip (default: `label`). */
  title?: string;
  /**
   * The key that does the same, as a ProseMirror key name (`Shift-Mod-t`). Shown in the tooltip the
   * way the platform writes it; it binds nothing.
   */
  shortcut?: string;
  /** Added to the item's button, and to its entry in a menu. */
  className?: string;
  /** Draws the button itself, e.g. one that opens a menu. `run` is then not called by the bar. */
  render?(slot: MemoBarSlot<E>): ReactNode;
  /** What `render` shows: with a bar that re-renders on changes only, a new value re-renders it. */
  state?(editor: E): string;
}

/** The button of an item in a bar. */
export function barButton<E extends BarEditor>(
  item: MemoBarItem<E>,
  editor: E,
  bar: { prefix: string; above: boolean },
  props: ButtonHTMLAttributes<HTMLButtonElement>,
): ReactNode {
  const shortcut = item.shortcut ? describeShortcut(item.shortcut) : undefined;
  const title = item.title ?? item.label;
  const button = {
    type: 'button' as const,
    className: item.className ? `rcm-memo-btn ${item.className}` : 'rcm-memo-btn',
    'data-testid': `${bar.prefix}-${item.id}`,
    'aria-label': item.label,
    'aria-keyshortcuts': shortcut?.aria,
    title: shortcut ? `${title} (${shortcut.text})` : title,
    'aria-pressed': item.isActive?.(editor),
    ...props,
  };
  if (item.render) {
    return <Fragment key={item.id}>{item.render({ editor, ...bar, button })}</Fragment>;
  }
  return (
    <button key={item.id} {...button} onClick={() => runFrom(bar.prefix, () => item.run(editor))}>
      {item.icon ?? item.label}
    </button>
  );
}

/** What the items of a bar show: a bar re-renders only when this changes. */
export function barStates<E extends BarEditor>(
  items: readonly MemoBarItem<E>[],
  editor: E,
): string {
  return items
    .map((item) =>
      item.isHidden?.(editor)
        ? '-'
        : `${item.isActive?.(editor) ? 1 : 0}${item.isDisabled?.(editor) ? 1 : 0}${item.state?.(editor) ?? ''}`,
    )
    .join('');
}

const has = (editor: Editor, command: string) => command in editor.commands;

function mark(
  name: 'bold' | 'italic' | 'underline',
  command: 'toggleBold' | 'toggleItalic' | 'toggleUnderline',
  labels: MemoLabels,
): MemoBarItem {
  return {
    id: name,
    label: labels[name],
    icon: MEMO_ICONS[name],
    run: (editor) => void editor.chain().focus()[command]().run(),
    isActive: (editor) => editor.isActive(name),
    isDisabled: (editor) => !has(editor, command) || !editor.can()[command](),
  };
}

/** Builders of the built-in bar items. */
export const memoBarItems = {
  bold: (labels: MemoLabels): MemoBarItem => mark('bold', 'toggleBold', labels),
  italic: (labels: MemoLabels): MemoBarItem => mark('italic', 'toggleItalic', labels),
  underline: (labels: MemoLabels): MemoBarItem => mark('underline', 'toggleUnderline', labels),
  /** Opens the link row of the toolbar (`toolbar` prop); it does nothing without one. */
  link(labels: MemoLabels): MemoBarItem {
    return {
      id: 'link',
      label: labels.link,
      icon: MEMO_ICONS.link,
      run: openLinkEditor,
      isActive: (editor) => editor.isActive('link'),
      isDisabled: (editor) =>
        !has(editor, 'setLink') || !editor.can().setLink({ href: 'https://example.com' }),
    };
  },
  codeBlock(labels: MemoLabels): MemoBarItem {
    return {
      id: 'codeBlock',
      label: labels.codeBlock,
      icon: MEMO_ICONS.codeBlock,
      run: (editor) => void editor.chain().focus().toggleCodeBlock().run(),
      isActive: (editor) => editor.isActive('codeBlock'),
      isDisabled: (editor) => !has(editor, 'toggleCodeBlock') || !editor.can().toggleCodeBlock(),
    };
  },
  divider(labels: MemoLabels): MemoBarItem {
    return {
      id: 'divider',
      label: labels.divider,
      icon: MEMO_ICONS.divider,
      run: (editor) => void editor.chain().focus().setHorizontalRule().run(),
      isDisabled: (editor) =>
        !has(editor, 'setHorizontalRule') || !editor.can().setHorizontalRule(),
    };
  },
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
        chooseFiles(editor, (files) => {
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

export function defaultMemoToolbarItems(labels: MemoLabels): MemoBarItem[] {
  return [
    memoBarItems.bold(labels),
    memoBarItems.italic(labels),
    memoBarItems.underline(labels),
    memoBarItems.link(labels),
    memoBarItems.heading(labels),
    memoBarItems.quote(labels),
    memoBarItems.bulletList(labels),
    memoBarItems.orderedList(labels),
    memoBarItems.codeBlock(labels),
    memoBarItems.divider(labels),
    memoBarItems.photo(labels),
  ];
}

/** Height of what covers the bottom of the layout viewport (the on-screen keyboard). */
function keyboardInset(): number {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  return vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
}

export interface KeyboardBarProps<E extends BarEditor = Editor> {
  editor: E;
  labels: MemoLabels;
  items?: readonly MemoBarItem<E>[];
  /** `auto`: only on coarse-pointer devices. */
  mode?: 'auto' | 'always';
  /** Re-render only when an item's state changes, not on every transaction. */
  lazy?: boolean;
  /** Link editing: a `link` item then opens an address row in this bar. */
  link?: LinkTarget;
}

/** Accessory bar pinned to the top of the on-screen keyboard while the editor has focus. */
export function KeyboardBar<E extends BarEditor = Editor>({
  editor,
  labels,
  items,
  mode = 'auto',
  lazy = false,
  link: target,
}: KeyboardBarProps<E>) {
  const rootRef = useRef<HTMLDivElement>(null);
  // The memo buttons are the default of a tiptap editor.
  const shown = items ?? (defaultMemoBarItems(labels) as unknown as readonly MemoBarItem<E>[]);
  const { focused, focusProps } = useEditorFocus(
    editor,
    rootRef,
    lazy ? () => barStates(shown, editor) : undefined,
  );
  const [coarse, setCoarse] = useState(isCoarsePointer);
  const [bottom, setBottom] = useState(keyboardInset);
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

  const visible = focused && editor.isEditable && (mode === 'always' || coarse);

  const link = useLinkEditing(editor, target ?? NO_LINK, labels, 'rcm-bar');
  useLinkOpener(editor, 'rcm-bar', link.toggle, visible && !!target);
  const { reset } = link;
  useEffect(() => {
    // A bar that comes back must not take the focus for an address given up earlier.
    if (!visible) reset();
  }, [visible]);

  // The layout viewport can change without a `resize` event: measure when the bar appears, and
  // whenever an element pinned to the viewport's edges changes size.
  const probe = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!visible) return;
    const update = () => setBottom(keyboardInset());
    update();
    if (typeof ResizeObserver === 'undefined' || !probe.current) return;
    const observer = new ResizeObserver(update);
    observer.observe(probe.current);
    return () => observer.disconnect();
  }, [visible]);

  const buttons = shown
    .filter((item) => !item.isHidden?.(editor))
    .map((item) =>
      barButton(
        item,
        editor,
        { prefix: 'rcm-bar', above: true },
        {
          disabled: item.isDisabled?.(editor),
          // Not on pointerdown: WebKit then sends no click for a tap.
          onMouseDown: (event) => event.preventDefault(),
        },
      ),
    );

  return (
    <>
      {visible && (
        <div
          ref={probe}
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: 0,
            bottom: 0,
            width: 0,
            visibility: 'hidden',
            pointerEvents: 'none',
          }}
        />
      )}
      {visible && (
        <div
          ref={rootRef}
          className={target ? 'rcm-keyboard-bar rcm-keyboard-bar--rows' : 'rcm-keyboard-bar'}
          role="toolbar"
          aria-label={labels.keyboardBar}
          data-testid="rcm-keyboard-bar"
          data-keyboard={bottom > 0 ? 'open' : 'closed'}
          style={{ position: 'fixed', left: 0, right: 0, bottom }}
          onMouseDown={(event) => {
            if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !link.open) return;
            event.preventDefault();
            event.stopPropagation();
            link.close();
          }}
          {...focusProps}
        >
          {target ? (
            <>
              {link.rows}
              <div className="rcm-keyboard-bar__items">{buttons}</div>
            </>
          ) : (
            buttons
          )}
        </div>
      )}
      {/* Outside the bar: opening the chooser may blur the editor and hide the bar. */}
      <FileChooser editor={editor} testId="rcm-bar-file-input" />
    </>
  );
}
