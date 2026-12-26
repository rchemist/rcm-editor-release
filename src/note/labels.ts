import { DEFAULT_MEMO_LABELS } from '../memo/labels';
import type { MemoLabels } from '../memo/labels';

/** Every UI string of the note editor: the memo labels it shares, and its own. */
export interface NoteLabels extends MemoLabels {
  /** The menu of line styles and marks. */
  format: string;
  title: string;
  checklist: string;
  indent: string;
  outdent: string;
  table: string;
  addRow: string;
  addColumn: string;
  deleteRow: string;
  deleteColumn: string;
  deleteTable: string;
  undo: string;
  redo: string;
  photoMissing: string;
}

export const DEFAULT_NOTE_LABELS: Readonly<NoteLabels> = {
  ...DEFAULT_MEMO_LABELS,
  editorArea: '노트 본문',
  format: '글 모양',
  title: '제목',
  heading: '소제목',
  checklist: '체크리스트',
  indent: '들여쓰기',
  outdent: '내어쓰기',
  table: '표',
  addRow: '행 추가',
  addColumn: '열 추가',
  deleteRow: '행 삭제',
  deleteColumn: '열 삭제',
  deleteTable: '표 삭제',
  undo: '실행 취소',
  redo: '다시 실행',
  photoMissing: '사진을 아직 받지 못했습니다',
};

/** Defaults with the non-empty injected labels on top. */
export function resolveNoteLabels(labels?: Partial<NoteLabels>): NoteLabels {
  const out: NoteLabels = { ...DEFAULT_NOTE_LABELS };
  for (const key of Object.keys(out) as (keyof NoteLabels)[]) {
    const value = labels?.[key];
    if (typeof value === 'string' && value !== '') out[key] = value;
  }
  return out;
}
