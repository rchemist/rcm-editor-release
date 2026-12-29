import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, ReactNode, RefObject } from 'react';
import { TextSelection } from '@tiptap/pm/state';
import type { BarEditor, LinkTarget } from './barEditor';
import type { MemoLabels } from './labels';
import { useLinkEditing } from './linkEditing';

const keepSelection = (event: { preventDefault: () => void }) => event.preventDefault();

/** Gap to the selection, and the larger one that clears the native touch selection handles. */
const GAP = 8;
const HANDLE_CLEARANCE = 32;
const EDGE = 4;
/** iOS shows its cut/copy/paste callout 15 to 59 px below the selected line, or above it. */
const CALLOUT_CLEARANCE = 68;

/**
 * Re-renders on editor transactions and tracks whether focus is in the editing area or in the
 * element behind `rootRef` (spread `focusProps` on that element).
 */
export function useEditorFocus(
  editor: BarEditor,
  rootRef: RefObject<HTMLElement | null>,
  watch?: () => string,
) {
  const [, setTick] = useState(0);
  const [dom, setDom] = useState<HTMLElement | null>(null);
  const [focused, setFocused] = useState(false);
  const latest = useRef(watch);
  latest.current = watch;

  useEffect(() => {
    // With `watch`, only a transaction that changes what it returns re-renders.
    let seen = latest.current?.();
    const bump = () => {
      const next = latest.current?.();
      if (next !== undefined && next === seen) return;
      seen = next;
      setTick((n) => n + 1);
    };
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
    // What a note's host draws in it has a focus of its own.
    const within = (node: EventTarget | null) =>
      node instanceof Node &&
      !!(dom.contains(node) || rootRef.current?.contains(node)) &&
      !(node instanceof Element && node.closest('.picture-view'));
    const onIn = (event: globalThis.FocusEvent) => setFocused(within(event.target));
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

/** iPhone or iPad; an iPad may say it is a Mac. */
function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const { userAgent, platform, maxTouchPoints } = navigator;
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

/** Places the menu next to the selection, inside the visual viewport. */
function place(editor: BarEditor, menu: HTMLElement, touch: boolean) {
  let from: { left: number; top: number; bottom: number };
  let to: { left: number; top: number; bottom: number };
  try {
    from = editor.view.coordsAtPos(editor.view.state.selection.from);
    to = editor.view.coordsAtPos(editor.view.state.selection.to);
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
    if (isIOS()) {
      // Which side the callout takes cannot be told, so it is cleared on both.
      const below = to.bottom + CALLOUT_CLEARANCE;
      const above = from.top - height - CALLOUT_CLEARANCE;
      if (below + height <= maxY) top = below;
      else if (above >= minY) top = above;
    }
  } else {
    top = from.top - height - GAP;
    if (top < minY) top = to.bottom + GAP;
  }
  const left = (touch ? to.left : from.left) - width / 2;
  menu.style.left = `${Math.max(minX, Math.min(left, maxX - width))}px`;
  menu.style.top = `${Math.max(minY, Math.min(top, maxY - height))}px`;
}

/** A button of the selection menu. */
export function selectionButton(
  id: string,
  label: string,
  icon: ReactNode,
  onClick: () => void,
  extra: { pressed?: boolean; disabled?: boolean } = {},
) {
  return (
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
}

export interface SelectionShellProps {
  editor: BarEditor;
  labels: MemoLabels;
  target: LinkTarget;
  /** States the buttons show; when given, the menu re-renders only when it changes. */
  watch?: (() => string) | undefined;
  /** For a view that cannot be edited, which may show a selection without having the focus. */
  readOnly?: boolean;
  children: (link: ReturnType<typeof useLinkEditing>) => ReactNode;
}

/** The floating menu of a non-empty text selection: when it shows, where, and its link row. */
export function SelectionShell({
  editor,
  labels,
  target,
  watch,
  readOnly = false,
  children,
}: SelectionShellProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { dom, focused, focusProps } = useEditorFocus(
    editor,
    rootRef,
    // Nothing shows for a cursor, so typing re-renders nothing.
    watch && (() => (editor.view.state.selection.empty ? '' : watch())),
  );
  const [pointerDown, setPointerDown] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [, setLayout] = useState(0);
  const touched = useRef(false);
  const link = useLinkEditing(editor, target, labels, 'rcm-selection');

  const { selection } = editor.view.state;
  const selectedIn = () => {
    const shown = dom?.ownerDocument.getSelection();
    return !!shown && !shown.isCollapsed && !!dom?.contains(shown.anchorNode);
  };
  const visible =
    !!dom &&
    (readOnly ? selectedIn() : focused && editor.isEditable) &&
    !dismissed &&
    !pointerDown &&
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
    if (readOnly) doc.addEventListener('selectionchange', rerender);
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
      doc.removeEventListener('selectionchange', rerender);
    };
  }, [dom, readOnly]);

  useLayoutEffect(() => {
    if (visible && rootRef.current) {
      place(editor, rootRef.current, touched.current || isCoarsePointer());
    }
  });

  if (!visible) return null;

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
      <div className="rcm-selection-row">{children(link)}</div>
      {link.rows}
    </div>
  );
}
