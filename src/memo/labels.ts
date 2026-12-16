/**
 * Memo editor labels. Injected labels override per key; every UI string of the memo components
 * comes from here.
 */
export interface MemoLabels {
  /** Accessible name of the editing area. */
  editorArea: string;
  /** Accessible name of the selection menu. */
  selectionMenu: string;
  bold: string;
  italic: string;
  underline: string;
  link: string;
  linkEdit: string;
  linkRemove: string;
  linkApply: string;
  /** Placeholder of the link address input. */
  linkPlaceholder: string;
  /** Shown when the typed address is not http, https or mailto. */
  linkInvalid: string;
  /** Accessible name of the block switch. */
  blockType: string;
  paragraph: string;
  heading: string;
  quote: string;
  bulletList: string;
  orderedList: string;
  codeBlock: string;
  divider: string;
  /** Accessible name of the inline toolbar. */
  toolbar: string;
  /** Accessible name of the keyboard accessory bar. */
  keyboardBar: string;
  photo: string;
  captionPlaceholder: string;
  linkCardLoading: string;
  uploading: string;
  uploadFailed: string;
  uploadRetry: string;
  uploadDismiss: string;
}

export const DEFAULT_MEMO_LABELS: Readonly<MemoLabels> = {
  editorArea: '메모 편집 영역',
  selectionMenu: '선택 영역 서식',
  bold: '굵게',
  italic: '기울임',
  underline: '밑줄',
  link: '링크',
  linkEdit: '링크 수정',
  linkRemove: '링크 제거',
  linkApply: '적용',
  linkPlaceholder: 'https://',
  linkInvalid: 'http, https, mailto 주소만 넣을 수 있습니다',
  blockType: '문단 형식',
  paragraph: '본문',
  heading: '제목',
  quote: '인용',
  bulletList: '글머리 목록',
  orderedList: '번호 목록',
  codeBlock: '코드 블록',
  divider: '구분선',
  toolbar: '서식 도구 모음',
  keyboardBar: '입력 도구 모음',
  photo: '사진',
  captionPlaceholder: '설명 입력',
  linkCardLoading: '링크 정보를 가져오는 중',
  uploading: '올리는 중',
  uploadFailed: '업로드 실패',
  uploadRetry: '다시 시도',
  uploadDismiss: '닫기',
};

/** Defaults with the non-empty injected labels on top. */
export function resolveMemoLabels(labels?: Partial<MemoLabels>): MemoLabels {
  const out: MemoLabels = { ...DEFAULT_MEMO_LABELS };
  if (!labels) return out;
  for (const key of Object.keys(out) as (keyof MemoLabels)[]) {
    const value = labels[key];
    if (typeof value === 'string' && value !== '') out[key] = value;
  }
  return out;
}
