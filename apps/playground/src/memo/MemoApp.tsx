import { useCallback, useEffect, useRef, useState } from 'react';
import { MemoEditor } from '@rchemist/editor/memo';
import type {
  MemoEditorHandle,
  MemoEditorProps,
  MemoLabels,
  RcmUploadError,
} from '@rchemist/editor/memo';
import { fakeControls, fetchLinkCard, putLocalAsset, resolveAsset, uploadImage } from './fakeHost';

type Editor = NonNullable<MemoEditorHandle['editor']>;

declare global {
  interface Window {
    /** Memo playground test hook (e2e). */
    __rcmMemo?: {
      editor: Editor;
      getJSON: () => ReturnType<Editor['getJSON']>;
      pendingUploads: () => number;
      /** Makes later uploads fail. */
      failUploads: (fail: boolean) => void;
      putLocalAsset: (file: Blob) => string;
      /** `onUploadError` calls so far (file names). */
      uploadErrors: string[];
    };
  }
}

const LABELS: Partial<MemoLabels> = {
  editorArea: '메모 본문',
  selectionMenu: '글자 서식',
  bold: '굵게',
  italic: '기울임',
  underline: '밑줄',
  link: '링크',
  photo: '사진 넣기',
  captionPlaceholder: '사진 설명',
};

const barParam = new URLSearchParams(window.location.search).get('keyboardBar');
const keyboardBar: MemoEditorProps['keyboardBar'] =
  barParam === 'always' ? 'always' : barParam === 'false' ? false : 'auto';

export function MemoApp() {
  const ref = useRef<MemoEditorHandle>(null);
  const [json, setJson] = useState('');
  const errors = useRef<string[]>([]);

  const onReady = useCallback((editor: Editor) => {
    window.__rcmMemo = {
      editor,
      getJSON: () => editor.getJSON(),
      pendingUploads: () => ref.current?.pendingUploads() ?? 0,
      failUploads: (fail) => {
        fakeControls.failUploads = fail;
      },
      putLocalAsset,
      uploadErrors: errors.current,
    };
    setJson(JSON.stringify(editor.getJSON(), null, 2));
  }, []);

  useEffect(() => () => void delete window.__rcmMemo, []);

  const onUploadError = useCallback((_error: RcmUploadError, file: File) => {
    errors.current.push(file.name);
  }, []);

  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: 12 }}>
      <MemoEditor
        ref={ref}
        labels={LABELS}
        placeholder="메모를 입력하세요"
        keyboardBar={keyboardBar}
        minHeight={240}
        uploadImage={uploadImage}
        onUploadError={onUploadError}
        resolveAsset={resolveAsset}
        fetchLinkCard={fetchLinkCard}
        onReady={onReady}
        onChange={({ json: next }) => setJson(JSON.stringify(next, null, 2))}
      />
      {/* Developer aid only: the live document. */}
      <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{json}</pre>
    </main>
  );
}
