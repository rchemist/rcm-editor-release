import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Editor } from '@tiptap/core';
import type { MemoLabels } from './labels';
import { memoBarItems } from './KeyboardBar';
import type { MemoBarItem } from './KeyboardBar';
import { useEditorFocus } from './SelectionMenu';
import { FileChooser, useLinkOpener } from './barHost';
import { useLinkEditing } from './linkEditing';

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

const hasFinePointer = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches;

export interface MemoToolbarProps {
  editor: Editor;
  labels: MemoLabels;
  items?: readonly MemoBarItem[];
  /** `auto`: only on fine-pointer devices. */
  mode: 'auto' | 'always';
  sticky?: boolean;
}

/** Inline toolbar above the editing area, shown with or without focus. */
export function MemoToolbar(props: MemoToolbarProps) {
  const [fine, setFine] = useState(hasFinePointer);

  useEffect(() => {
    const query = window.matchMedia?.('(pointer: fine)');
    const update = () => setFine(hasFinePointer());
    update();
    query?.addEventListener?.('change', update);
    return () => query?.removeEventListener?.('change', update);
  }, []);

  return props.mode === 'always' || fine ? <ToolbarView {...props} /> : null;
}

function ToolbarView({ editor, labels, items, sticky }: MemoToolbarProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  // Re-renders on every transaction, so the item states follow the selection.
  useEditorFocus(editor, rootRef);
  const link = useLinkEditing(editor, labels, 'rcm-toolbar');
  useLinkOpener(editor, link.toggle);
  /** Id of the button that holds the tab stop. */
  const [current, setCurrent] = useState<string | null>(null);

  const states = (items ?? defaultMemoToolbarItems(labels)).map((item) => ({
    item,
    disabled: item.isDisabled?.(editor) ?? false,
  }));
  const enabled = states.filter((state) => !state.disabled).map((state) => state.item.id);
  const tabStop = current !== null && enabled.includes(current) ? current : enabled[0];

  const onArrowKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    );
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    let next: number;
    if (event.key === 'ArrowRight') next = (at + 1) % buttons.length;
    else if (event.key === 'ArrowLeft') next = (at - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <div
      ref={rootRef}
      className={sticky ? 'rcm-memo-toolbar rcm-memo-toolbar--sticky' : 'rcm-memo-toolbar'}
      data-testid="rcm-memo-toolbar"
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        link.close();
      }}
    >
      <div
        className="rcm-memo-toolbar__items"
        role="toolbar"
        aria-label={labels.toolbar}
        onKeyDown={onArrowKey}
      >
        {states.map(({ item, disabled }) => (
          <button
            key={item.id}
            type="button"
            className="rcm-memo-btn"
            data-testid={`rcm-toolbar-${item.id}`}
            aria-label={item.label}
            title={item.label}
            aria-pressed={item.isActive?.(editor)}
            disabled={disabled}
            tabIndex={item.id === tabStop ? 0 : -1}
            onFocus={() => setCurrent(item.id)}
            onClick={() => item.run(editor)}
          >
            {item.icon ?? item.label}
          </button>
        ))}
      </div>
      {link.rows}
      <FileChooser editor={editor} testId="rcm-toolbar-file-input" />
    </div>
  );
}
