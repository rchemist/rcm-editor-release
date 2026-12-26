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
  /** Sets or changes the link; with nothing selected the address becomes the link text. */
  apply(href: string): void;
  remove(): void;
}
