import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Editor } from '@tiptap/core';
import type { BarEditor, LinkTarget } from './barEditor';
import type { MemoLabels } from './labels';
import { barButton, barStates } from './KeyboardBar';
import type { MemoBarItem } from './KeyboardBar';
import { useEditorFocus } from './SelectionShell';
import { FileChooser, useLinkOpener } from './barHost';
import { useLinkEditing } from './linkEditing';

const hasFinePointer = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches;

export interface MemoToolbarProps<E extends BarEditor = Editor> {
  editor: E;
  labels: MemoLabels;
  items: readonly MemoBarItem<E>[];
  link: LinkTarget;
  /** Re-render only when an item's state changes, not on every transaction. */
  lazy?: boolean;
  /** `auto`: only on fine-pointer devices. */
  mode: 'auto' | 'always';
  sticky?: boolean;
}

/** Inline toolbar above the editing area, shown with or without focus. */
export function MemoToolbar<E extends BarEditor = Editor>(props: MemoToolbarProps<E>) {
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

function ToolbarView<E extends BarEditor>(props: MemoToolbarProps<E>) {
  const { editor, labels, items, sticky, lazy } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  // Re-renders on every transaction, so the item states follow the selection.
  useEditorFocus(editor, rootRef, lazy ? () => barStates(items, editor) : undefined);
  const link = useLinkEditing(editor, props.link, labels, 'rcm-toolbar');
  useLinkOpener(editor, 'rcm-toolbar', link.toggle);
  /** Id of the button that holds the tab stop. */
  const [current, setCurrent] = useState<string | null>(null);

  const states = items
    .filter((item) => !item.isHidden?.(editor))
    .map((item) => ({
      item,
      disabled: item.isDisabled?.(editor) ?? false,
    }));
  const enabled = states.filter((state) => !state.disabled).map((state) => state.item.id);
  const tabStop = current !== null && enabled.includes(current) ? current : enabled[0];

  const onArrowKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('.rcm-memo-btn:not(:disabled)'),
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
        {states.map(({ item, disabled }) =>
          barButton(
            item,
            editor,
            { prefix: 'rcm-toolbar', above: false },
            {
              disabled,
              tabIndex: item.id === tabStop ? 0 : -1,
              onFocus: () => setCurrent(item.id),
            },
          ),
        )}
      </div>
      {link.rows}
      <FileChooser editor={editor} testId="rcm-toolbar-file-input" />
    </div>
  );
}
