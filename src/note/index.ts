// `@rchemist/editor/note`: the flat, mergeable note editor over a Yjs fragment (docs/note.md).
export { NoteEditor } from './NoteEditor';
export type { NoteEditorProps, NoteSelectionItem } from './NoteEditor';
export { openNote, MAX_HOLD_MS, PASTE_SETTLE_MS, QUIET_MS, REST_MS } from './note';
export type { Clock, NoteHandle, NoteMatch, NoteOptions, Remote } from './note';
export type { NoteFile, NoteFileLook, PictureView, PictureViewContext } from './view';
export type {
  NoteMark,
  NoteMarkChange,
  NoteMarkState,
  NoteRange,
  NoteSelectionRange,
} from './marks';
export {
  commands,
  clearFormat,
  indentLines,
  insertImage,
  insertTable,
  setStyle,
  splitLine,
  toggleChecked,
  toggleKind,
  typingShortcut,
} from './commands';
export { onWholeTable } from './editor';
export {
  isNoteLinkUrl,
  KINDS,
  LIST_KINDS,
  MAX_INDENT,
  nodes,
  schema,
  type Kind,
  type LineAttrs,
} from './schema';
export { inspect, viewOnlyDoc, type Problem } from './compat';
export { clipboardSerializer, flattenLists } from './clipboard';
export { noteBarItems, noteKeyboardItems, noteSelectionItems, noteToolbarItems } from './items';
export { DEFAULT_NOTE_LABELS, resolveNoteLabels, type NoteLabels } from './labels';
export { noteBarMenu, type NoteBarMenuOptions } from './barMenu';
export type { MemoBarItem, MemoBarSlot } from '../memo/KeyboardBar';
export type { ResolveAsset } from '../extensions/assetSource';
export type { RcmUploadContext, RcmUploadResult, RcmUploader } from '../upload/types';
export { RcmUploadError } from '../upload/types';
