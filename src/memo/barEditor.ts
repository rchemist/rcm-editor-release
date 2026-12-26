import type { EditorView } from '@tiptap/pm/view';

/**
 * What the shared bars and menus need of an editor. A tiptap `Editor` satisfies it, and so does
 * the note editor, which has no tiptap layer.
 */
export interface BarEditor {
  readonly view: EditorView;
  readonly isEditable: boolean;
  on(event: BarEditorEvent, listener: () => void): unknown;
  off(event: BarEditorEvent, listener: () => void): unknown;
}

export type BarEditorEvent = 'transaction' | 'update' | 'mount' | 'unmount' | 'selectionUpdate';

/** Link editing of the current selection. */
export interface LinkTarget {
  isLinked(): boolean;
  /** Address of the link at the selection, or `''`. */
  href(): string;
  /** The full address of what was typed, or null. Without it only full addresses are taken. */
  parse?(typed: string): string | null;
  /** Sets or changes the link; with nothing selected what was typed becomes the link text. */
  apply(href: string, typed?: string): void;
  remove(): void;
}

export const NO_LINK: LinkTarget = {
  isLinked: () => false,
  href: () => '',
  apply: () => {},
  remove: () => {},
};
