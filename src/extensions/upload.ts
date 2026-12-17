// Upload pipeline: paste / drop / command → uploader → image (or link) inserted at the
// placeholder's mapped position. Placeholders are decorations, never document nodes.
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode, NodeType } from '@tiptap/pm/model';
import { Transform } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { base64Uploader } from '../upload/uploaders';
import { normalizeUploadResult } from '../upload/uploaders';
import { RcmUploadError } from '../upload/types';
import type { RcmUploadResult, RcmUploader, UploadErrorHandler } from '../upload/types';

/** Texts of the placeholder / error widgets (the React layer fills them from its labels). */
export interface UploadLabels {
  uploading: string;
  failed: string;
  retry: string;
  dismiss: string;
}

export const DEFAULT_UPLOAD_LABELS: UploadLabels = {
  uploading: '업로드 중',
  failed: '업로드 실패',
  retry: '다시 시도',
  dismiss: '닫기',
};

export interface UploadHandlers {
  /** Image uploader (default `base64Uploader()`). */
  uploadImage?: RcmUploader | null;
  /** Uploader of non-image files; without it such files are ignored. */
  uploadFile?: RcmUploader | null;
  onUploadError?: UploadErrorHandler | null;
  /** Called whenever `editor.storage.upload.pendingCount()` changes. */
  onPendingChange?: ((count: number) => void) | null;
  labels?: Partial<UploadLabels>;
}

export interface UploadOptions extends UploadHandlers {
  /**
   * Read at every use; defined fields override the static options above. The React component
   * passes a getter so the latest props are always used.
   */
  handlers: (() => UploadHandlers) | null;
  /** Show the picked image (an object URL) inside its placeholder. Default `true`. */
  preview: boolean;
  /**
   * After a failed upload: `'keep'` (default) leaves an error placeholder with retry / dismiss,
   * `'remove'` drops the placeholder right after `onUploadError`.
   */
  onFailure: 'keep' | 'remove';
}

export interface UploadFilesOptions {
  /**
   * Document position of the result (default: end of the selection). An image whose block lands
   * outside the textblock there is drawn, and inserted, at that landing position.
   */
  at?: number;
}

declare module '@tiptap/core' {
  interface Storage {
    /** Upload pipeline state: `whenSettled()` resolves when every started upload has finished. */
    upload: UploadStorage;
  }

  interface Commands<ReturnType> {
    upload: {
      /**
       * Runs files through the upload pipeline: each gets a placeholder where its result will land,
       * then the uploader's result is inserted at the placeholder (images as `image`, other files
       * as a link with the file name when `uploadFile` exists). Returns false when nothing was
       * accepted (no files the pipeline handles, or the editor is not editable). Failures leave
       * the document unchanged and show an error placeholder.
       */
      uploadFiles: (files: readonly File[] | FileList, options?: UploadFilesOptions) => ReturnType;
    };
  }
}

type Status = 'uploading' | 'error';

interface Entry {
  id: number;
  file: File;
  kind: 'image' | 'file';
  status: Status;
  progress: number;
  error: RcmUploadError | null;
  controller: AbortController;
  el: HTMLElement | null;
  /** Object URL of the preview image; revoked when the entry is discarded. */
  previewUrl: string | null;
  /** Placeholder was moved in front of a later file's result (see `complete`). */
  before: boolean;
  /** Drawn as a block where the result lands, not inline at the cursor (see `blockAnchor`). */
  block: boolean;
}

type Action =
  | { type: 'add'; id: number; pos: number }
  | { type: 'refresh'; id: number }
  | { type: 'move'; id: number; pos: number }
  | { type: 'remove'; id: number };

export interface UploadStorage {
  entries: Map<number, Entry>;
  nextId: number;
  pending: Set<Promise<void>>;
  /** Resolves when every started upload has finished (success, failure or dismissal). */
  whenSettled: () => Promise<void>;
  /** Placeholders still shown: uploading and failed ones. */
  pendingCount: () => number;
  /** The count last reported to `onPendingChange`. */
  reportedCount: number;
  /** Shared by the command and the plugin (set in `addCommands`). */
  api: {
    widget: (entry: Entry) => HTMLElement;
    handlers: () => Required<UploadHandlers>;
    /** Reports a changed pending count to `onPendingChange`. */
    notify: () => void;
  } | null;
}

export const UPLOAD_PLUGIN_KEY = new PluginKey<DecorationSet>('rcmUpload');

const isImageFile = (file: File) => (file.type || '').toLowerCase().startsWith('image/');

function toUploadError(error: unknown): RcmUploadError {
  if (error instanceof RcmUploadError) return error;
  if (error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError')
    return new RcmUploadError('abort', 'Upload aborted', { cause: error });
  return new RcmUploadError('other', error instanceof Error ? error.message : 'Upload failed', {
    cause: error,
  });
}

function findPos(state: EditorState, id: number): number | null {
  const set = UPLOAD_PLUGIN_KEY.getState(state);
  const found = set?.find(undefined, undefined, (spec) => (spec as { id?: number }).id === id);
  return found && found.length > 0 ? found[0]!.from : null;
}

/**
 * Inserts at `pos` without replacing anything: a block goes before / after the textblock when `pos`
 * is its start / end (this keeps the placeholders of sibling uploads alive) or splits the textblock; inline
 * content at a block boundary gets its own paragraph.
 */
function insertResult(tr: Transform, pos: number, node: PMNode): void {
  const $pos = tr.doc.resolve(pos);
  if (node.isInline) {
    if ($pos.parent.inlineContent) {
      tr.insert(pos, node);
    } else {
      const paragraph = tr.doc.type.schema.nodes.paragraph;
      tr.insert(pos, paragraph ? paragraph.create(null, node) : node);
    }
    return;
  }
  if ($pos.parent.isTextblock && $pos.depth > 0) {
    // Start / end of a textblock (or an empty one): beside it, never splitting off empty paragraphs.
    if ($pos.parentOffset === 0) {
      tr.insert($pos.before(), node);
      return;
    }
    if ($pos.parentOffset === $pos.parent.content.size) {
      tr.insert($pos.after(), node);
      return;
    }
  }
  tr.replaceWith(pos, pos, node);
}

/**
 * Where the placeholder of a block result is drawn: `null` keeps it at `pos`. Only a block that
 * lands outside the parent of the textblock at `pos` gets that landing position instead, read back
 * from a rehearsal of the insert of `complete` so the two cannot disagree. A memo list item holds
 * a single paragraph, so an image uploaded in it lands below the list (between the items when
 * more follow), never in the item: its placeholder is a block there.
 */
function blockAnchor(doc: PMNode, pos: number, node: PMNode): number | null {
  if (node.isInline) return null;
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  const probe = new Transform(doc);
  try {
    insertResult(probe, pos, node);
  } catch {
    return null; // fits nowhere (`complete` fails too): the placeholder stays at the cursor
  }
  let landing = -1;
  probe.mapping.maps.forEach((map) =>
    map.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      if (landing >= 0) return;
      probe.doc.nodesBetween(newFrom, newTo, (child, at) => {
        if (child.type !== node.type) return true;
        landing = at;
        return false;
      });
    }),
  );
  if (landing < 0) return null;
  const $landing = probe.doc.resolve(landing);
  const host = $pos.node($pos.depth - 1);
  // Beside the textblock, inside its parent: the placeholder stays with the cursor.
  if ($landing.depth === $pos.depth - 1 && $landing.parent.type === host.type) return null;
  const anchor = probe.mapping.invert().map(landing, 1);
  // The textblock is split around the result: it has no block position to be drawn at.
  return doc.resolve(anchor).parent.isTextblock ? null : anchor;
}

/** Forgets the entry and frees its preview URL. */
function discard(storage: UploadStorage, entry: Entry): void {
  if (storage.entries.get(entry.id) === entry) storage.entries.delete(entry.id);
  if (entry.previewUrl !== null) {
    URL.revokeObjectURL?.(entry.previewUrl);
    entry.previewUrl = null;
  }
}

/** Image attributes of the result that the schema's image node declares. */
function imageAttrs(type: NodeType, result: RcmUploadResult): Record<string, unknown> {
  const attrs: Record<string, unknown> = { src: result.src };
  for (const key of ['width', 'height', 'alt'] as const) {
    if (result[key] !== undefined && type.spec.attrs && key in type.spec.attrs)
      attrs[key] = result[key];
  }
  return attrs;
}

function button(
  className: string,
  testId: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `rcm-upload-btn ${className}`;
  el.setAttribute('data-testid', testId);
  el.setAttribute('aria-label', label);
  el.title = label;
  el.textContent = className.includes('retry') ? '↻' : '×';
  el.addEventListener('mousedown', (event) => event.preventDefault());
  el.addEventListener('click', (event) => {
    event.preventDefault();
    onClick();
  });
  return el;
}

export const Upload = Extension.create<UploadOptions, UploadStorage>({
  name: 'upload',

  addOptions() {
    return { handlers: null, preview: true, onFailure: 'keep' };
  },

  addStorage() {
    const storage: UploadStorage = {
      entries: new Map(),
      nextId: 1,
      pending: new Set(),
      api: null,
      reportedCount: 0,
      pendingCount: () => storage.entries.size,
      whenSettled: async () => {
        while (storage.pending.size > 0) await Promise.all([...storage.pending]);
      },
    };
    return storage;
  },

  onDestroy() {
    for (const entry of [...this.storage.entries.values()]) {
      entry.controller.abort();
      discard(this.storage, entry);
    }
    this.storage.api?.notify();
  },

  addCommands() {
    const storage = this.storage;
    const getOptions = () => this.options;

    const current = (): Required<UploadHandlers> => {
      const live = getOptions().handlers?.() ?? {};
      const pick = <K extends keyof UploadHandlers>(key: K): UploadHandlers[K] =>
        live[key] !== undefined ? live[key] : getOptions()[key];
      return {
        uploadImage: pick('uploadImage') ?? null,
        uploadFile: pick('uploadFile') ?? null,
        onUploadError: pick('onUploadError') ?? null,
        onPendingChange: pick('onPendingChange') ?? null,
        labels: { ...DEFAULT_UPLOAD_LABELS, ...getOptions().labels, ...live.labels },
      };
    };
    let fallbackImage: RcmUploader | null = null;
    const imageUploader = (h: Required<UploadHandlers>): RcmUploader =>
      h.uploadImage ?? (fallbackImage ??= base64Uploader());

    const dispatchActions = (editor: Editor, actions: Action[]) => {
      if (editor.isDestroyed) return;
      editor.view.dispatch(editor.state.tr.setMeta(UPLOAD_PLUGIN_KEY, actions));
    };

    const notify = () => {
      const count = storage.entries.size;
      if (count === storage.reportedCount) return;
      storage.reportedCount = count;
      try {
        current().onPendingChange?.(count);
      } catch {
        // A throwing consumer callback must not break the pipeline.
      }
    };

    const removeEntry = (editor: Editor, entry: Entry) => {
      if (storage.entries.get(entry.id) !== entry) return;
      discard(storage, entry);
      entry.controller.abort();
      dispatchActions(editor, [{ type: 'remove', id: entry.id }]);
      notify();
    };

    const fail = (editor: Editor, entry: Entry, error: RcmUploadError) => {
      if (storage.entries.get(entry.id) !== entry || editor.isDestroyed) return;
      entry.status = 'error';
      entry.error = error;
      const remove = getOptions().onFailure === 'remove';
      if (!remove) dispatchActions(editor, [{ type: 'refresh', id: entry.id }]);
      try {
        current().onUploadError?.(error, entry.file);
      } catch {
        // A throwing consumer callback must not break the pipeline.
      }
      if (remove) removeEntry(editor, entry);
    };

    const complete = (editor: Editor, entry: Entry, result: RcmUploadResult) => {
      const pos = findPos(editor.state, entry.id);
      if (pos === null) {
        // The placeholder's surroundings were deleted (document replaced): nothing to insert.
        discard(storage, entry);
        notify();
        return;
      }
      const { schema } = editor;
      let node: PMNode;
      if (entry.kind === 'image') {
        if (!schema.nodes.image) {
          fail(editor, entry, new RcmUploadError('other', 'The image node is not available'));
          return;
        }
        node = schema.nodes.image.create(imageAttrs(schema.nodes.image, result));
      } else {
        if (!schema.marks.link) {
          fail(editor, entry, new RcmUploadError('other', 'The link mark is not available'));
          return;
        }
        node = schema.text(result.name || entry.file.name, [
          schema.marks.link.create({ href: result.src }),
        ]);
      }
      const before = editor.state.doc;
      // Placeholders sharing this anchor are ordered by id (= file order). Keep it that way:
      // earlier files stay in front of the inserted result, later ones go behind it.
      const siblings = [...storage.entries.values()].filter(
        (other) => other !== entry && findPos(editor.state, other.id) === pos,
      );
      editor
        .chain()
        .command(({ tr }) => {
          const first = tr.steps.length;
          insertResult(tr, pos, node);
          if (tr.steps.length === first) return true; // nothing fitted: keep the placeholder
          const mapping = tr.mapping.slice(first);
          let from = Infinity;
          let to = -Infinity;
          mapping.maps.forEach((map) =>
            map.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
              from = Math.min(from, newFrom);
              to = Math.max(to, newTo);
            }),
          );
          const mapped = mapping.map(pos, 1);
          const actions: Action[] = [{ type: 'remove', id: entry.id }];
          for (const other of siblings) {
            other.before = other.id < entry.id;
            const target = other.before ? Math.min(mapped, from) : Math.max(mapped, to);
            actions.push({ type: 'move', id: other.id, pos: target });
          }
          tr.setMeta(UPLOAD_PLUGIN_KEY, actions);
          return true;
        })
        .run();
      if (editor.state.doc.eq(before)) {
        // Refused (read-only lock, schema): keep the document, show the failure.
        fail(editor, entry, new RcmUploadError('other', 'The result could not be inserted'));
        return;
      }
      discard(storage, entry);
      // A filtered transaction would have kept the decoration; make sure it is gone.
      if (findPos(editor.state, entry.id) !== null)
        dispatchActions(editor, [{ type: 'remove', id: entry.id }]);
      notify();
    };

    const run = (editor: Editor, entry: Entry) => {
      const { controller } = entry;
      const task = (async () => {
        await Promise.resolve();
        const handlers = current();
        const uploader = entry.kind === 'image' ? imageUploader(handlers) : handlers.uploadFile;
        let result: RcmUploadResult;
        try {
          if (!uploader) throw new RcmUploadError('other', 'No uploader is configured');
          const raw = await uploader(entry.file, {
            signal: controller.signal,
            onProgress: (fraction) => {
              if (storage.entries.get(entry.id) !== entry || controller.signal.aborted) return;
              const value = Math.min(1, Math.max(0, Number(fraction) || 0));
              if (value <= entry.progress) return;
              entry.progress = value;
              entry.el?.setAttribute('data-progress', String(value));
              const bar = entry.el?.querySelector<HTMLElement>('.rcm-upload-bar');
              if (bar) bar.style.width = `${Math.round(value * 100)}%`;
            },
          });
          result = normalizeUploadResult(raw);
        } catch (error) {
          if (storage.entries.get(entry.id) !== entry || controller.signal.aborted) return;
          fail(editor, entry, toUploadError(error));
          return;
        }
        if (storage.entries.get(entry.id) !== entry || controller.signal.aborted) return;
        if (editor.isDestroyed) return;
        complete(editor, entry, result);
      })();
      storage.pending.add(task);
      void task.finally(() => storage.pending.delete(task));
    };

    const retry = (editor: Editor, entry: Entry) => {
      if (storage.entries.get(entry.id) !== entry || entry.status !== 'error') return;
      entry.status = 'uploading';
      entry.progress = 0;
      entry.error = null;
      entry.controller = new AbortController();
      dispatchActions(editor, [{ type: 'refresh', id: entry.id }]);
      run(editor, entry);
    };

    const widget = (entry: Entry): HTMLElement => {
      const labels = current().labels;
      const root = document.createElement('span');
      root.className = 'rcm-upload-widget';
      root.setAttribute('contenteditable', 'false');
      if (entry.block) root.classList.add('rcm-upload-widget--block');
      const name = document.createElement('span');
      name.className = 'rcm-upload-name';
      name.textContent = entry.file.name;
      // The picked image itself, when it can be shown; the progress bar is laid over it.
      let thumb: HTMLElement | null = null;
      if (
        getOptions().preview &&
        entry.kind === 'image' &&
        typeof URL.createObjectURL === 'function'
      ) {
        entry.previewUrl ??= URL.createObjectURL(entry.file);
        const img = document.createElement('img');
        img.className = 'rcm-upload-preview';
        img.setAttribute('data-testid', 'rcm-upload-preview');
        img.alt = '';
        img.draggable = false;
        img.src = entry.previewUrl;
        thumb = document.createElement('span');
        thumb.className = 'rcm-upload-thumb';
        thumb.append(img);
        root.classList.add('rcm-upload-widget--preview');
        root.append(thumb);
      }
      if (entry.status === 'uploading') {
        root.classList.add('rcm-upload-widget--busy');
        root.setAttribute('data-testid', 'rcm-upload-placeholder');
        root.setAttribute('role', 'status');
        root.setAttribute('aria-busy', 'true');
        root.setAttribute('aria-label', labels.uploading ?? DEFAULT_UPLOAD_LABELS.uploading);
        root.setAttribute('data-progress', String(entry.progress));
        const track = document.createElement('span');
        track.className = 'rcm-upload-track';
        const bar = document.createElement('span');
        bar.className = 'rcm-upload-bar';
        bar.style.width = `${Math.round(entry.progress * 100)}%`;
        track.append(bar);
        root.append(name);
        (thumb ?? root).append(track);
      } else {
        root.classList.add('rcm-upload-widget--error');
        root.setAttribute('data-testid', 'rcm-upload-error');
        root.setAttribute('role', 'alert');
        root.setAttribute('aria-label', labels.failed ?? DEFAULT_UPLOAD_LABELS.failed);
        root.setAttribute('data-error-code', entry.error?.code ?? 'other');
        const message = document.createElement('span');
        message.className = 'rcm-upload-message';
        message.textContent = labels.failed ?? DEFAULT_UPLOAD_LABELS.failed;
        root.append(name, message);
        root.append(
          button('rcm-upload-retry', 'rcm-upload-retry', labels.retry ?? '', () =>
            retry(editorRef, entry),
          ),
        );
      }
      root.append(
        button('rcm-upload-dismiss', 'rcm-upload-dismiss', labels.dismiss ?? '', () =>
          removeEntry(editorRef, entry),
        ),
      );
      entry.el = root;
      return root;
    };

    storage.api = { widget, handlers: current, notify };
    const editorRef = this.editor;

    return {
      uploadFiles:
        (files, options) =>
        ({ editor, tr, state, dispatch }) => {
          if (!editor.isEditable) return false;
          const handlers = current();
          const list = Array.from(files).filter(
            (file) => isImageFile(file) || handlers.uploadFile !== null,
          );
          if (list.length === 0) return false;
          if (!dispatch) return true;
          const size = tr.doc.content.size;
          const at = Math.max(0, Math.min(options?.at ?? state.selection.to, size));
          const actions: Action[] = [];
          const started: Entry[] = [];
          const image = state.schema.nodes.image;
          for (const file of list) {
            const kind = isImageFile(file) ? 'image' : 'file';
            const anchor =
              kind === 'image' && image ? blockAnchor(tr.doc, at, image.create()) : null;
            const entry: Entry = {
              id: storage.nextId++,
              file,
              kind,
              status: 'uploading',
              progress: 0,
              error: null,
              controller: new AbortController(),
              el: null,
              previewUrl: null,
              before: false,
              block: anchor !== null,
            };
            storage.entries.set(entry.id, entry);
            actions.push({ type: 'add', id: entry.id, pos: anchor ?? at });
            started.push(entry);
          }
          tr.setMeta(UPLOAD_PLUGIN_KEY, actions);
          // Uploaders start after this transaction is applied (run awaits a microtask first).
          for (const entry of started) run(editor, entry);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const storage = this.storage;

    const eligible = (files: File[]): File[] => {
      const canFile = storage.api!.handlers().uploadFile !== null;
      return files.filter((file) => isImageFile(file) || canFile);
    };

    const deco = (entry: Entry, pos: number) =>
      Decoration.widget(pos, () => storage.api!.widget(entry), {
        id: entry.id,
        key: `rcm-upload:${entry.id}:${entry.status}`,
        // Orders placeholders at one anchor by file; a negative side also keeps a moved-ahead
        // placeholder alive when the result behind it is deleted.
        side: entry.before ? entry.id - 1e9 : entry.id,
        stopEvent: () => true,
        ignoreSelection: true,
      });

    return [
      new Plugin<DecorationSet>({
        key: UPLOAD_PLUGIN_KEY,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set, _old, newState) {
            let next = set.map(tr.mapping, tr.doc);
            const actions = tr.getMeta(UPLOAD_PLUGIN_KEY) as Action[] | undefined;
            for (const action of actions ?? []) {
              const existing = next.find(
                undefined,
                undefined,
                (spec) => (spec as { id?: number }).id === action.id,
              );
              const entry = storage.entries.get(action.id);
              if (action.type === 'remove') {
                next = next.remove(existing);
              } else if (entry && action.type === 'add') {
                next = next.add(newState.doc, [deco(entry, action.pos)]);
              } else if (entry && existing.length > 0) {
                const at = action.type === 'move' ? action.pos : existing[0]!.from;
                next = next.remove(existing).add(newState.doc, [deco(entry, at)]);
              }
            }
            return next;
          },
        },
        view: () => ({
          update(view) {
            // Placeholders whose position was deleted with the content around them are cancelled.
            for (const entry of [...storage.entries.values()]) {
              if (findPos(view.state, entry.id) === null) {
                discard(storage, entry);
                entry.controller.abort();
              }
            }
            // Also reports added placeholders, once their transaction is applied.
            storage.api?.notify();
          },
        }),
        props: {
          decorations: (state) => UPLOAD_PLUGIN_KEY.getState(state),
          handlePaste(_view, event) {
            const data = event.clipboardData;
            if (!data || data.files.length === 0) return false;
            // Office / spreadsheet copies carry a picture next to real text: paste the text.
            if (data.getData('text/plain').trim() !== '') return false;
            const html = data.getData('text/html');
            if (html.replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '') !== '') return false;
            const files = eligible(Array.from(data.files));
            if (files.length === 0) return false;
            event.preventDefault();
            return editor.commands.uploadFiles(files);
          },
          handleDrop(view, event, _slice, moved) {
            const data = event.dataTransfer;
            if (moved || !data || data.files.length === 0) return false;
            if (data.types.includes('application/x-prosemirror-slice')) return false;
            const files = eligible(Array.from(data.files));
            if (files.length === 0) return false;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            event.preventDefault();
            return editor.commands.uploadFiles(files, at === undefined ? undefined : { at });
          },
        },
      }),
    ];
  },
});
