import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, ReactNode, RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type {} from '@tiptap/starter-kit';
import type { MemoLabels } from './labels';
import { MEMO_ICONS } from './icons';
import { useLinkEditing } from './linkEditing';

export type SelectionMenuItem = 'bold' | 'italic' | 'underline' | 'link' | 'block';

const DEFAULT_ITEMS: readonly SelectionMenuItem[] = [
  'bold',
  'italic',
  'underline',
  'link',
  'block',
];

const MARKS = {
  bold: 'toggleBold',
  italic: 'toggleItalic',
  underline: 'toggleUnderline',
} as const;

type BlockType = 'paragraph' | 'heading' | 'quote' | 'bulletList' | 'orderedList';

const BLOCKS: readonly { type: BlockType; command: string }[] = [
  { type: 'paragraph', command: 'setParagraph' },
  { type: 'heading', command: 'toggleHeading' },
  { type: 'quote', command: 'toggleBlockquote' },
  { type: 'bulletList', command: 'toggleBulletList' },
  { type: 'orderedList', command: 'toggleOrderedList' },
];

/** Gap to the selection, and the larger one that clears the native touch selection handles. */
const GAP = 8;
const HANDLE_CLEARANCE = 32;
const EDGE = 4;

const keepSelection = (event: { preventDefault: () => void }) => event.preventDefault();

/**
 * Re-renders on editor transactions and tracks whether focus is in the editing area or in the
 * element behind `rootRef` (spread `focusProps` on that element).
 */
export function useEditorFocus(editor: Editor, rootRef: RefObject<HTMLElement | null>) {
  const [, setTick] = useState(0);
  const [dom, setDom] = useState<HTMLElement | null>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    // `editor.view.dom` throws while the editor is not mounted.
    const sync = () => {
      try {
        setDom(editor.view.dom);
      } catch {
        setDom(null);
      }
    };
    sync();
    editor.on('transaction', bump);
    editor.on('update', bump);
    editor.on('mount', sync);
    editor.on('unmount', sync);
    return () => {
      editor.off('transaction', bump);
      editor.off('update', bump);
      editor.off('mount', sync);
      editor.off('unmount', sync);
    };
  }, [editor]);

  const inside = (node: EventTarget | null) =>
    node instanceof Node && !!(dom?.contains(node) || rootRef.current?.contains(node));

  useEffect(() => {
    if (!dom) return;
    const within = (node: EventTarget | null) =>
      node instanceof Node && !!(dom.contains(node) || rootRef.current?.contains(node));
    const onIn = () => setFocused(true);
    const onOut = (event: globalThis.FocusEvent) => setFocused(within(event.relatedTarget));
    setFocused(within(dom.ownerDocument.activeElement));
    dom.addEventListener('focusin', onIn);
    dom.addEventListener('focusout', onOut);
    return () => {
      dom.removeEventListener('focusin', onIn);
      dom.removeEventListener('focusout', onOut);
    };
  }, [dom, rootRef]);

  const focusProps = {
    onFocus: () => setFocused(true),
    onBlur: (event: FocusEvent) => setFocused(inside(event.relatedTarget)),
  };

  return { dom, focused, focusProps };
}

export function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}

/** Places the menu next to the selection, inside the visual viewport. */
function place(editor: Editor, menu: HTMLElement, touch: boolean) {
  let from: { left: number; top: number; bottom: number };
  let to: { left: number; top: number; bottom: number };
  try {
    from = editor.view.coordsAtPos(editor.state.selection.from);
    to = editor.view.coordsAtPos(editor.state.selection.to);
  } catch {
    return; // no layout (jsdom, detached view)
  }
  const vv = window.visualViewport;
  const minX = (vv?.offsetLeft ?? 0) + EDGE;
  const minY = (vv?.offsetTop ?? 0) + EDGE;
  const maxX = minX + (vv?.width ?? window.innerWidth) - 2 * EDGE;
  const maxY = minY + (vv?.height ?? window.innerHeight) - 2 * EDGE;
  const { offsetWidth: width, offsetHeight: height } = menu;

  let top: number;
  if (touch) {
    top = to.bottom + HANDLE_CLEARANCE;
    if (top + height > maxY) top = from.top - height - GAP;
  } else {
    top = from.top - height - GAP;
    if (top < minY) top = to.bottom + GAP;
  }
  const left = (touch ? to.left : from.left) - width / 2;
  menu.style.left = `${Math.max(minX, Math.min(left, maxX - width))}px`;
  menu.style.top = `${Math.max(minY, Math.min(top, maxY - height))}px`;
}

export interface SelectionMenuProps {
  editor: Editor;
  labels: MemoLabels;
  /** Which items to show, in order. Items whose commands the editor lacks are skipped. */
  items?: readonly SelectionMenuItem[];
}

/** Floating format menu for a non-empty text selection. */
export function SelectionMenu({ editor, labels, items = DEFAULT_ITEMS }: SelectionMenuProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { dom, focused, focusProps } = useEditorFocus(editor, rootRef);
  const [pointerDown, setPointerDown] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [, setLayout] = useState(0);
  const touched = useRef(false);
  const link = useLinkEditing(editor, labels, 'rcm-selection');

  const { selection } = editor.state;
  const visible =
    !!dom &&
    focused &&
    !dismissed &&
    !pointerDown &&
    editor.isEditable &&
    selection instanceof TextSelection &&
    !selection.empty &&
    !editor.view.composing;

  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    const reset = () => setDismissed(false);
    editor.on('selectionUpdate', reset);
    return () => void editor.off('selectionUpdate', reset);
  }, [editor]);

  useEffect(() => {
    if (!dom) return;
    const doc = dom.ownerDocument;
    const rerender = () => setLayout((n) => n + 1);
    const onPointer = (event: PointerEvent) => {
      touched.current = event.pointerType === 'touch';
    };
    const onDown = () => setPointerDown(true);
    const onUp = () => setPointerDown(false);
    // Capture phase + preventDefault: the editor keymap must not also handle this Escape.
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !visibleRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
    };
    const vv = window.visualViewport;
    doc.addEventListener('pointerdown', onPointer, true);
    doc.addEventListener('pointerup', onUp, true);
    doc.addEventListener('pointercancel', onUp, true);
    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('keydown', onEscape, true);
    dom.addEventListener('compositionstart', rerender);
    dom.addEventListener('compositionend', rerender);
    window.addEventListener('scroll', rerender, true);
    window.addEventListener('resize', rerender);
    vv?.addEventListener('resize', rerender);
    vv?.addEventListener('scroll', rerender);
    return () => {
      doc.removeEventListener('pointerdown', onPointer, true);
      doc.removeEventListener('pointerup', onUp, true);
      doc.removeEventListener('pointercancel', onUp, true);
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('keydown', onEscape, true);
      dom.removeEventListener('compositionstart', rerender);
      dom.removeEventListener('compositionend', rerender);
      window.removeEventListener('scroll', rerender, true);
      window.removeEventListener('resize', rerender);
      vv?.removeEventListener('resize', rerender);
      vv?.removeEventListener('scroll', rerender);
    };
  }, [dom]);

  useLayoutEffect(() => {
    if (visible && rootRef.current) {
      place(editor, rootRef.current, touched.current || isCoarsePointer());
    }
  });

  if (!visible) return null;

  const has = (command: string) => command in editor.commands;

  const button = (
    id: string,
    label: string,
    icon: ReactNode,
    onClick: () => void,
    extra: { pressed?: boolean; disabled?: boolean } = {},
  ) => (
    <button
      key={id}
      type="button"
      className="rcm-memo-btn"
      data-testid={`rcm-selection-${id}`}
      aria-label={label}
      title={label}
      aria-pressed={extra.pressed}
      disabled={extra.disabled}
      // Not on pointerdown: WebKit then sends no click for a tap.
      onMouseDown={keepSelection}
      onClick={onClick}
    >
      {icon}
    </button>
  );

  const listKind = editor.isActive('bulletList')
    ? 'bulletList'
    : editor.isActive('orderedList')
      ? 'orderedList'
      : null;
  const quoted = editor.isActive('blockquote');
  const active: Record<BlockType, boolean> = {
    paragraph: editor.isActive('paragraph') && !listKind && !quoted,
    heading: editor.isActive('heading', { level: 1 }),
    quote: quoted,
    bulletList: listKind === 'bulletList',
    orderedList: listKind === 'orderedList',
  };

  const switchBlock = (type: BlockType) => {
    const chain = editor.chain().focus();
    if (type === 'heading') chain.toggleHeading({ level: 1 });
    else if (type === 'quote') chain.toggleBlockquote();
    else if (type === 'bulletList') chain.toggleBulletList();
    else if (type === 'orderedList') chain.toggleOrderedList();
    else {
      // Body text also leaves the list or quote around the selection.
      if (listKind === 'bulletList') chain.toggleBulletList();
      if (listKind === 'orderedList') chain.toggleOrderedList();
      if (quoted) chain.toggleBlockquote();
      chain.setParagraph();
    }
    chain.run();
  };

  const renderItem = (item: SelectionMenuItem): ReactNode => {
    if (item === 'link') {
      if (!has('setLink')) return null;
      return button('link', labels.link, MEMO_ICONS.link, link.toggle, { pressed: link.linked });
    }
    if (item === 'block') {
      const blocks = BLOCKS.filter((block) => has(block.command));
      return (
        <div
          key="block"
          className="rcm-selection-blocks"
          role="group"
          aria-label={labels.blockType}
          data-testid="rcm-selection-block"
        >
          {blocks.map(({ type }) =>
            button(type, labels[type], MEMO_ICONS[type], () => switchBlock(type), {
              pressed: active[type],
            }),
          )}
        </div>
      );
    }
    const command = MARKS[item];
    if (!has(command)) return null;
    return button(
      item,
      labels[item],
      MEMO_ICONS[item],
      () => editor.chain().focus()[command]().run(),
      {
        pressed: editor.isActive(item),
        disabled: !editor.can()[command](),
      },
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (link.open) link.close();
    else {
      editor.view.focus();
      setDismissed(true);
    }
  };

  return (
    <div
      ref={rootRef}
      className="rcm-selection-menu"
      role="toolbar"
      aria-label={labels.selectionMenu}
      data-testid="rcm-selection-menu"
      onKeyDown={onKeyDown}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
      {...focusProps}
    >
      <div className="rcm-selection-row">{items.map(renderItem)}</div>
      {link.rows}
    </div>
  );
}
