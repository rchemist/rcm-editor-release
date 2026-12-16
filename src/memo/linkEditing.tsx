import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import type {} from '@tiptap/starter-kit';
import type { MemoLabels } from './labels';
import { MEMO_ICONS } from './icons';

/** The link address if it is a well-formed http, https or mailto URL, else null. */
function safeHref(value: string): string | null {
  const href = value.trim();
  if (!/^(https?:\/\/|mailto:)\S+$/i.test(href)) return null;
  try {
    new URL(href);
    return href;
  } catch {
    return null;
  }
}

/**
 * Link editing shared by the selection menu and the toolbar: edit/remove actions on a link, else
 * the address input. `rows` renders below the buttons of the owner; test ids start with `testId`.
 */
export function useLinkEditing(editor: Editor, labels: MemoLabels, testId: string) {
  /** Link row: closed, the edit/remove actions, or the address input. */
  const [row, setRow] = useState<'closed' | 'actions' | 'input'>('closed');
  const [url, setUrl] = useState('');
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    const reset = () => setRow('closed');
    editor.on('selectionUpdate', reset);
    return () => void editor.off('selectionUpdate', reset);
  }, [editor]);

  const href = String(editor.getAttributes('link').href ?? '');
  const linked = editor.isActive('link');

  const openInput = () => {
    setUrl(href);
    setInvalid(false);
    setRow('input');
  };
  const close = () => {
    // Focus first: removing the focused input would drop focus to the body.
    editor.view.focus();
    setRow('closed');
  };
  const toggle = () => {
    if (row !== 'closed') close();
    else if (linked) setRow('actions');
    else openInput();
  };
  const apply = () => {
    const next = safeHref(url);
    if (!next) {
      setInvalid(true);
      return;
    }
    close();
    const chain = editor.chain().focus();
    if (linked) chain.extendMarkRange('link').setLink({ href: next });
    else if (editor.state.selection.empty) {
      // Nothing selected: the address becomes the link text, and typing goes on unlinked.
      chain
        .insertContent({
          type: 'text',
          text: next,
          marks: [{ type: 'link', attrs: { href: next } }],
        })
        .unsetMark('link');
    } else chain.setLink({ href: next });
    chain.run();
  };
  const remove = () => {
    close();
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
  };

  const button = (id: string, label: string, icon: ReactNode, onClick: () => void) => (
    <button
      type="button"
      className="rcm-memo-btn"
      data-testid={`${testId}-${id}`}
      aria-label={label}
      title={label}
      // Not on pointerdown: WebKit then sends no click for a tap.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </button>
  );

  const rows = (
    <>
      {row === 'actions' && (
        <div className="rcm-selection-row">
          {button('link-edit', labels.linkEdit, MEMO_ICONS.linkEdit, openInput)}
          {button('link-remove', labels.linkRemove, MEMO_ICONS.linkRemove, remove)}
        </div>
      )}
      {row === 'input' && (
        <div className="rcm-selection-row">
          <input
            type="url"
            className="rcm-selection-input"
            data-testid={`${testId}-link-input`}
            aria-label={labels.link}
            aria-invalid={invalid}
            placeholder={labels.linkPlaceholder}
            autoFocus
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setInvalid(false);
            }}
            onKeyDown={(event) => {
              // Enter that only commits an IME composition must not apply.
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              apply();
            }}
          />
          {button('link-apply', labels.linkApply, MEMO_ICONS.linkApply, apply)}
          {linked && button('link-remove', labels.linkRemove, MEMO_ICONS.linkRemove, remove)}
        </div>
      )}
      {row === 'input' && invalid && (
        <div className="rcm-selection-error" role="alert">
          {labels.linkInvalid}
        </div>
      )}
    </>
  );

  return { open: row !== 'closed', linked, toggle, close, rows };
}
