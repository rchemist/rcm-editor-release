import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { getSchema } from '@tiptap/core';
import type { Editor, EditorOptions, Extensions, JSONContent } from '@tiptap/core';
import type { ResolveAsset } from '../extensions/image';
import type { FetchLinkCard } from '../extensions/linkCard';
import type { RcmUploadError, RcmUploader } from '../upload/types';
import { normalizeDoc } from '../diagnostics/normalize';
import { createMemoExtensions, sanitizeMemoContent } from './kit';
import { resolveMemoLabels } from './labels';
import type { MemoLabels } from './labels';
import { SelectionMenu } from './SelectionMenu';
import type { SelectionMenuItem } from './SelectionMenu';
import { KeyboardBar, defaultMemoBarItems, defaultMemoToolbarItems } from './KeyboardBar';
import { tiptapLink } from './tiptapLink';
import type { MemoBarItem } from './KeyboardBar';
import { MemoToolbar } from './Toolbar';

export type MemoEditorContent = string | JSONContent;

/** `onChange` payload; `json` is serialized lazily on first read. */
export interface MemoEditorChange {
  readonly json: JSONContent;
}

export interface MemoEditorProps {
  /** Controlled content: tiptap JSON (memo schema) or HTML. Unknown content is dropped. */
  value?: MemoEditorContent;
  /** Initial content when uncontrolled. */
  defaultValue?: MemoEditorContent;
  /** Debounced (`changeDebounceMs`) change notification; flushed on blur, unmount and `flush()`. */
  onChange?: (change: MemoEditorChange) => void;
  /** Debounce of `onChange` in ms (default 100, `0` = every transaction). */
  changeDebounceMs?: number;
  readonly?: boolean;
  /** Hint shown while the document is empty. */
  placeholder?: string;
  /** Partial labels (Korean defaults for the rest). */
  labels?: Partial<MemoLabels>;
  /**
   * Display URL for image srcs and link card images that are host ids (`a_7f3k2m9x`,
   * `local_<uuid>`). The document keeps the id. Read at creation, like `extensions`.
   */
  resolveAsset?: ResolveAsset;
  /** Image uploader for pick, paste and drop (default: inline base64). Latest prop is used. */
  uploadImage?: RcmUploader;
  /** Called when an upload fails (`error.cause` is what the uploader threw). */
  onUploadError?: (error: RcmUploadError, file: File) => void;
  /** Number of uploads still shown as placeholders (uploading or failed). */
  onPendingUploadsChange?: (count: number) => void;
  /** Reads a page's metadata for link cards. Without it cards stay URL-only. Latest prop is used. */
  fetchLinkCard?: FetchLinkCard;
  /** Selection format menu (default `true`); an object picks the items. */
  selectionMenu?: boolean | { items: readonly SelectionMenuItem[] };
  /** Button row above the on-screen keyboard (default `'auto'`: coarse pointers only). */
  keyboardBar?: 'auto' | 'always' | false;
  /** Keyboard bar buttons (default: photo, heading, quote, bullet list). */
  keyboardBarItems?: readonly MemoBarItem[];
  /**
   * Inline toolbar above the editing area (default `false`). `'auto'`: fine pointers only, so
   * touch devices keep the keyboard bar. Hidden while `readonly`.
   */
  toolbar?: false | 'auto' | 'always';
  /** Toolbar buttons (default: `defaultMemoToolbarItems(labels)`). */
  toolbarItems?: readonly MemoBarItem[];
  /** Keep the toolbar at the top of the scroll container. */
  toolbarSticky?: boolean;
  /** Text selection became empty / non-empty (also on the root as `data-selection`). */
  onSelectionChange?: (state: { empty: boolean }) => void;
  /**
   * Array: appended to the memo kit. Function: receives the kit, its result is used as-is.
   * Read once at creation; remount with a React `key` to change them.
   */
  extensions?: Extensions | ((defaults: Extensions) => Extensions);
  /** Passed through to tiptap / ProseMirror `EditorProps`. */
  editorProps?: EditorOptions['editorProps'];
  onReady?: (editor: Editor) => void;
  className?: string;
  /** Minimum height of the editing area (number = px). */
  minHeight?: number | string;
  /** Create the editor during the first render (client-only apps). Default `false` (SSR safe). */
  immediatelyRender?: boolean;
}

/** Imperative handle (`ref`). */
export interface MemoEditorHandle {
  /** The tiptap editor (null before it is created on the client). */
  readonly editor: Editor | null;
  /** Emits a pending debounced `onChange` now. */
  flush(): void;
  /** Uploads still shown as placeholders (uploading or failed). */
  pendingUploads(): number;
  /** Resolves when every started upload has finished. */
  whenUploadsSettled(): Promise<void>;
}

const ECHO_LIMIT = 8;

function toContent(editor: Editor, value: MemoEditorContent): MemoEditorContent {
  return typeof value === 'string' ? value : sanitizeMemoContent(value, editor.schema).toJSON();
}

function sameContent(editor: Editor, value: MemoEditorContent): boolean {
  if (typeof value === 'string') return editor.getHTML() === value;
  try {
    const next = sanitizeMemoContent(value, editor.schema);
    return (
      JSON.stringify(normalizeDoc(editor.getJSON())) === JSON.stringify(normalizeDoc(next.toJSON()))
    );
  } catch {
    return false;
  }
}

/**
 * Memo-style editor (`@rchemist/editor/memo`): an opt-in toolbar, Markdown shortcuts, a selection menu,
 * a keyboard accessory bar on phones, photos with captions, link cards. Emits tiptap JSON in the
 * memo schema (docs/memo.md).
 */
export const MemoEditor = forwardRef<MemoEditorHandle, MemoEditorProps>(function MemoEditor(
  {
    value,
    defaultValue,
    onChange,
    changeDebounceMs = 100,
    readonly = false,
    placeholder,
    labels,
    resolveAsset,
    uploadImage,
    onUploadError,
    onPendingUploadsChange,
    fetchLinkCard,
    selectionMenu = true,
    keyboardBar = 'auto',
    keyboardBarItems,
    toolbar = false,
    toolbarItems,
    toolbarSticky = false,
    onSelectionChange,
    extensions,
    editorProps,
    onReady,
    className,
    minHeight,
    immediatelyRender = false,
  },
  ref,
) {
  const resolved = resolveMemoLabels(labels);
  const latest = useRef({
    onChange,
    onReady,
    onSelectionChange,
    uploadImage,
    onUploadError,
    onPendingUploadsChange,
    fetchLinkCard,
    changeDebounceMs,
    labels: resolved,
  });
  latest.current = {
    onChange,
    onReady,
    onSelectionChange,
    uploadImage,
    onUploadError,
    onPendingUploadsChange,
    fetchLinkCard,
    changeDebounceMs,
    labels: resolved,
  };

  const [kit] = useState(() => {
    const defaults = createMemoExtensions({
      resolveAsset: resolveAsset ?? null,
      placeholder: placeholder ?? '',
      captionPlaceholder: resolved.captionPlaceholder,
      linkCardLoading: resolved.linkCardLoading,
      fetchLinkCard: (url) => latest.current.fetchLinkCard?.(url) ?? Promise.resolve(null),
      upload: {
        handlers: () => {
          const l = latest.current;
          return {
            ...(l.uploadImage ? { uploadImage: l.uploadImage } : {}),
            onUploadError: l.onUploadError ?? null,
            onPendingChange: l.onPendingUploadsChange ?? null,
            labels: {
              uploading: l.labels.uploading,
              failed: l.labels.uploadFailed,
              retry: l.labels.uploadRetry,
              dismiss: l.labels.uploadDismiss,
            },
          };
        },
      },
    });
    if (typeof extensions === 'function') return extensions(defaults);
    return extensions ? [...defaults, ...extensions] : defaults;
  });
  const [initial] = useState<MemoEditorContent>(() => {
    const first = value ?? defaultValue ?? '';
    return typeof first === 'string' ? first : sanitizeMemoContent(first, getSchema(kit)).toJSON();
  });

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const emittedRef = useRef<unknown[]>([]);
  const [selectionEmpty, setSelectionEmpty] = useState(true);

  const emit = useCallback((editor: Editor) => {
    const handler = latest.current.onChange;
    if (!handler) return;
    const doc = editor.state.doc;
    let json: JSONContent | undefined;
    handler({
      get json() {
        if (json === undefined) {
          json = doc.toJSON() as JSONContent;
          const list = emittedRef.current;
          list.push(json);
          if (list.length > ECHO_LIMIT) list.shift();
        }
        return json;
      },
    });
  }, []);

  const flush = useCallback(() => {
    if (timerRef.current === null) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    if (editorRef.current) emit(editorRef.current);
  }, [emit]);

  const editor = useEditor({
    immediatelyRender,
    extensions: kit,
    // Unknown JSON content was dropped above; HTML goes through the schema parser.
    content: initial,
    editable: !readonly,
    editorProps: {
      ...editorProps,
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': resolved.editorArea,
        ...(typeof editorProps?.attributes === 'object' ? editorProps.attributes : {}),
      },
    },
    onCreate: ({ editor: e }) => {
      latest.current.onReady?.(e);
    },
    onUpdate: ({ editor: e }) => {
      if (!latest.current.onChange) return;
      const wait = latest.current.changeDebounceMs;
      if (wait <= 0) {
        emit(e);
        return;
      }
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        emit(e);
      }, wait);
    },
    onSelectionUpdate: ({ editor: e }) => {
      const empty = e.state.selection.empty;
      setSelectionEmpty((prev) => {
        if (prev !== empty) latest.current.onSelectionChange?.({ empty });
        return empty;
      });
    },
    onBlur: () => flush(),
  });

  useEffect(() => {
    editorRef.current = editor;
    return () => flush();
  }, [editor, flush]);

  useEffect(() => {
    if (editor && editor.isEditable === readonly) editor.setEditable(!readonly, false);
  }, [editor, readonly]);

  useEffect(() => {
    if (!editor || value === undefined) return;
    if (emittedRef.current.includes(value) || sameContent(editor, value)) return;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
    emittedRef.current = [];
    editor.commands.setContent(toContent(editor, value), { emitUpdate: false });
  }, [editor, value]);

  useImperativeHandle(
    ref,
    () => ({
      get editor() {
        return editor;
      },
      flush,
      pendingUploads: () => editor?.storage.upload?.pendingCount() ?? 0,
      whenUploadsSettled: () => editor?.storage.upload?.whenSettled() ?? Promise.resolve(),
    }),
    [editor, flush],
  );

  const classes = ['rcm-editor', 'rcm-memo'];
  if (readonly) classes.push('rcm-editor--readonly');
  if (className) classes.push(className);
  const height = typeof minHeight === 'number' ? `${minHeight}px` : minHeight;
  const style = height ? ({ '--rcm-editor-min-height': height } as CSSProperties) : undefined;
  const menuItems = typeof selectionMenu === 'object' ? selectionMenu.items : undefined;

  return (
    <div
      className={classes.join(' ')}
      data-rcm-memo=""
      data-readonly={readonly ? '' : undefined}
      data-selection={selectionEmpty ? '0' : '1'}
      style={style}
    >
      {editor && !readonly && toolbar !== false && (
        <MemoToolbar
          editor={editor}
          labels={resolved}
          mode={toolbar}
          items={toolbarItems ?? defaultMemoToolbarItems(resolved)}
          link={tiptapLink(editor)}
          sticky={toolbarSticky}
        />
      )}
      <EditorContent editor={editor} />
      {editor && !readonly && selectionMenu !== false && (
        <SelectionMenu editor={editor} labels={resolved} items={menuItems} />
      )}
      {editor && !readonly && keyboardBar !== false && (
        <KeyboardBar
          editor={editor}
          labels={resolved}
          mode={keyboardBar}
          items={keyboardBarItems ?? defaultMemoBarItems(resolved)}
        />
      )}
    </div>
  );
});
