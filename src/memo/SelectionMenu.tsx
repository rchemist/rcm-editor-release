import type { ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import type {} from '@tiptap/starter-kit';
import type { MemoLabels } from './labels';
import { MEMO_ICONS } from './icons';
import { SelectionShell, selectionButton } from './SelectionShell';
import { tiptapLink } from './tiptapLink';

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

export interface SelectionMenuProps {
  editor: Editor;
  labels: MemoLabels;
  /** Which items to show, in order. Items whose commands the editor lacks are skipped. */
  items?: readonly SelectionMenuItem[];
}

/** Floating format menu for a non-empty text selection. */
export function SelectionMenu({ editor, labels, items = DEFAULT_ITEMS }: SelectionMenuProps) {
  const has = (command: string) => command in editor.commands;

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

  const renderItem = (
    item: SelectionMenuItem,
    link: { toggle: () => void; linked: boolean },
  ): ReactNode => {
    if (item === 'link') {
      if (!has('setLink')) return null;
      return selectionButton('link', labels.link, MEMO_ICONS.link, link.toggle, {
        pressed: link.linked,
      });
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
            selectionButton(type, labels[type], MEMO_ICONS[type], () => switchBlock(type), {
              pressed: active[type],
            }),
          )}
        </div>
      );
    }
    const command = MARKS[item];
    if (!has(command)) return null;
    return selectionButton(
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

  return (
    <SelectionShell editor={editor} labels={labels} target={tiptapLink(editor)}>
      {(link) => items.map((item) => renderItem(item, link))}
    </SelectionShell>
  );
}
