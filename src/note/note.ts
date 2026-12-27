// One open note. Local edits go straight into its Y.Doc. Changes from other devices wait while the
// user types, and are checked before y-prosemirror sees them. They come either through receive(), or
// from a `remote` that already holds them, announced through its subscribe().
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import {
  Decoration,
  DecorationSet,
  type DirectEditorProps,
  type EditorView,
} from '@tiptap/pm/view';
import { ySyncPluginKey } from 'y-prosemirror';
import * as Y from 'yjs';
import { type ResolveAsset } from '../extensions/assetSource';
import type { BarEditor, BarEditorEvent } from '../memo/barEditor';
import {
  createUploadPipeline,
  createUploadStorage,
  destroyUploads,
  type InsertResult,
  type UploadLabels,
  type UploadOptions,
} from '../upload/pipeline';
import type { RcmUploader, UploadErrorHandler } from '../upload/types';
import { noteLink, stripLinks } from './link';
import { CLEANER_DELAY_MS, hasOfficeMarks, loadCleaner, whenIdle, type Cleaner } from './paste';
import { detach, inspect, viewOnlyDoc, type Problem } from './compat';
import { autoLink } from './autoLink';
import { mendCells } from './cellPictures';
import { fileNodes, onlyNames, placeFiles, placeInCell } from './files';
import { shapePasted } from './pasteHtml';
import { outOfCell } from './clipboard';
import { AFTER_REMOTE, createEditor, endUndoStep } from './editor';
import {
  fileCards,
  inPictureView,
  lineLooks,
  pictureBlocks,
  waiting,
  type NoteFile,
  type NoteFileLook,
  type PictureView,
  type PictureSource,
  type PictureViewContext,
} from './view';
import {
  noteMarks,
  type NoteMark,
  type NoteMarkChange,
  type NoteMarkState,
  type NoteSelectionRange,
} from './marks';
import { sortFiles } from './pictures';
import { isCell, nodes, schema } from './schema';

export interface Clock {
  now(): number;
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realClock: Clock = {
  now: () => performance.now(),
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** How long after the last input a remote change still waits (iOS may send no composition events). */
export const QUIET_MS = 500;
/** Outside composition, a steady typist gets remote changes after this long at the latest. */
export const MAX_HOLD_MS = 3000;
/**
 * A keyboard may keep a whole word in composition until a space (Gboard does with Korean), so a hand
 * resting mid-word would hide the other device's text for good. After this long without input it is
 * shown anyway: longer than the gaps between the keys of someone composing, short enough to feel live.
 */
export const REST_MS = 2000;
/** Time for the browser and the editor to finish a composition that was ended for a paste. */
export const PASTE_SETTLE_MS = 30;

/** Changes from other devices, held until the editor takes them. */
export interface Remote {
  /** The document as it would be after apply(), detached; undefined when nothing is held. */
  peek(): Y.Doc | undefined;
  apply(): void;
  /** Call `listener` each time a change arrives; returns how to stop. */
  subscribe?(listener: () => void): () => void;
}

export interface NoteOptions {
  remote?: Remote;
  /** Show the note and write nothing into it, ever. */
  readOnly?: boolean;
  /** Asked after other devices' changes are applied: the note may have stopped being writable. */
  isReadOnly?: () => boolean;
  /**
   * Display URL for the `src` of a picture (the host's id). Every src goes through it; return
   * null or undefined while this device does not have it, then call `refreshImages()`.
   */
  resolveAsset?: ResolveAsset;
  /** Stores a picked, pasted or dropped picture and returns its id. Without it files are ignored. */
  uploadImage?: RcmUploader;
  onUploadError?: UploadErrorHandler;
  /**
   * With `uploadImage`: files chosen, pasted or dropped here that are no pictures, so that the user can
   * be told. Pictures that came with them are uploaded. Not called when text is pasted in their place.
   */
  onFilesRejected?: (files: File[]) => void;
  /** Files pasted or dropped that are no pictures (all files when there is no `uploadImage`). */
  onFiles?: (files: File[], insert: (files: NoteFile[]) => boolean) => void;
  /** How a file card looks; called again by `refreshFiles()`. */
  describeFile?: (file: NoteFile) => NoteFileLook | null | undefined;
  /** A file card was pressed. */
  onOpenFile?: (file: NoteFile) => void;
  /**
   * Draw a picture between the lines yourself, such as a strip to write on by hand; null leaves it a
   * photo. Not asked for pictures in table cells. Everything that happens inside is yours, except what is
   * dropped there. Give each block its own `dom`: a copied block names the same `src`. Do not write
   * into the note while a pointer is down in it.
   */
  pictureView?: (src: string, at: PictureViewContext) => PictureView | null;
  /** Number of uploads still shown as placeholders (uploading or failed). */
  onPendingUploadsChange?: (count: number) => void;
  uploadLabels?: Partial<UploadLabels>;
  /** Shown in place of a picture `resolveAsset` cannot give. */
  missingPhotoLabel?: string;
  /**
   * Which pictures of pasted HTML stay (default: host ids, not any address). Others are dropped.
   */
  isImageSrc?: (src: string) => boolean;
  /**
   * A picture that was not in the note came in on this device: uploaded, pasted from another note,
   * or brought back by undo or redo. Can be called again for the same src.
   */
  onImage?: (src: string) => void;
  /**
   * Allow links. Off by default: a reader of the same documents that has no link mark opens a
   * note with one read-only.
   */
  links?: boolean;
  /**
   * With `links`: an address becomes a link when a space or a new line is typed after it, or when
   * it is pasted. Undo right after takes the link away and keeps the text; that address then stays
   * text. Nothing another device wrote is linked, nor what was there when the note was opened.
   */
  autoLink?: boolean;
  /** Marked words (`setMarks`) were tapped or clicked: the ids, innermost first, and where. */
  onMarkPress?: (ids: string[], rect: DOMRect) => void;
  /**
   * Marks whose words went or came back, or that got new positions because an edit made here wrote
   * their words anew (a line split or joined, an undo). Store `from` and `to`: the earlier positions
   * do not find the words on another device or when the note is opened again. Called once typing rests,
   * not while composing, and before the note closes. Words that arrive after their mark count as back.
   */
  onMarksChange?: (changed: NoteMarkChange[]) => void;
  /** Called after every change of the editor's state. */
  onState?: () => void;
  clock?: Clock;
  props?: Partial<DirectEditorProps>;
  /** Android's editor handles a paste during composition itself. */
  android?: boolean;
  /** The text before the cursor, as it was and as it is, around applying remote changes. */
  onApplied?: (before: string, after: string) => void;
  onReadOnly?: (problems: Problem[]) => void;
}

const REMOTE = Symbol('remote');
/** Origin of the repair of a note, which is no edit: undo leaves it. */
const MEND = Symbol('mend');

/**
 * How far below the least waiting id a stand-in id is taken, as a part of that id. Two devices that
 * pick at once cannot see each other's pick, so the range has to keep them apart: for most ids it is
 * some hundred millions wide, and still leaves room to go lower many times.
 */
const ID_SHARE = 8;
/** With less than this to pick from, none is taken. */
const LEAST_RANGE = 2 ** 20;

/**
 * While another device's text waits, it and what is typed here can claim the same place, and Yjs
 * settles that by client id alone: half the time the other text would land inside the word being
 * typed. So until it is applied, what is typed here is written under an id below every waiting one,
 * which keeps the word whole and the other text behind it.
 *
 * Two people typing into one line push each other's ids down. An id shared by two devices would lose
 * text, a split word loses nothing: so with too little room left below, the own id stays.
 */
function typeBefore(doc: Y.Doc) {
  const own = doc.clientID;
  let low: number | undefined;
  return {
    waiting(copy: Y.Doc) {
      const known = Y.decodeStateVector(Y.encodeStateVector(doc));
      const all = Y.decodeStateVector(Y.encodeStateVector(copy));
      const theirs = [...all]
        .filter(([client, clock]) => clock > (known.get(client) ?? 0))
        .map(([client]) => client);
      const least = Math.min(...theirs);
      if (!(doc.clientID >= least)) return;
      if (low === undefined || low >= least) {
        const range = Math.floor(least / ID_SHARE);
        if (range < LEAST_RANGE) return;
        do low = least - 1 - Math.floor(Math.random() * range);
        while (known.has(low) || all.has(low));
      }
      doc.clientID = low;
    },
    /** Back to the document's own id, which outlives the editor. */
    applied() {
      doc.clientID = own;
    },
  };
}

/** A host id, as opposed to any address of a picture somewhere else (a path included). */
const isNoteImageId = (src: string): boolean =>
  src !== '' &&
  !/^(?:(?:https?|data|blob|file|cid|ftp|content|webkit-fake-url):|[./\\])/i.test(src);

/** The same fragment inside a copy of its document. */
function fragmentIn(copy: Y.Doc, body: Y.XmlFragment): Y.XmlFragment {
  if (body._item === null) {
    for (const [name, type] of body.doc!.share)
      if ((type as unknown) === body) return copy.getXmlFragment(name);
  }
  const at = Y.createRelativePositionFromTypeIndex(body, 0);
  return Y.createAbsolutePositionFromRelativePosition(at, copy)!.type as Y.XmlFragment;
}

/**
 * An upload goes after the block the cursor is in, with a line after it to type in. In a table cell it
 * goes where the cursor is.
 */
const placePicture: InsertResult = (tr, pos, node) => {
  const $pos = tr.doc.resolve(pos);
  if (isCell($pos.parent)) {
    tr.insert(pos, nodes.cell_image.create({ src: node.attrs.src, alt: node.attrs.alt }));
    return;
  }
  const at = $pos.depth === 0 ? pos : $pos.after(1);
  tr.insert(at, node);
  const end = at + node.nodeSize;
  if (tr.doc.nodeAt(end)?.type !== nodes.line) tr.insert(end, nodes.line.create());
};

/** Where a transaction first changed its document. */
function changedAt(tr: Transaction): number {
  let at = 0;
  tr.mapping.maps[0]!.forEach((_from, _to, from) => void (at ||= from));
  return at;
}

/** Remote changes handed in one by one as Yjs updates. */
function queued(doc: Y.Doc) {
  let queue: Uint8Array[] = [];
  return {
    push: (update: Uint8Array) => void queue.push(update),
    get length() {
      return queue.length;
    },
    peek: () => (queue.length ? detach(doc, ...queue) : undefined),
    apply() {
      const update = Y.mergeUpdates(queue);
      queue = [];
      Y.applyUpdate(doc, update, REMOTE);
    },
  };
}

interface Search {
  words: readonly string[];
  /** Where the current match starts. */
  at: number;
}

const findKey = new PluginKey<Search>('find');

/** Marks the words of a search. Positions are worked out from the document each time. */
const finder = (start: Search = { words: [], at: 0 }) =>
  new Plugin<Search>({
    key: findKey,
    state: {
      init: () => start,
      apply(tr, search, before) {
        const next = tr.getMeta(findKey) as Search | undefined;
        if (next) return next;
        if (!tr.docChanged || !search.words.length) return search;
        return { ...search, at: moved(before.doc, tr.doc, search.at) };
      },
    },
    props: {
      decorations(state) {
        const { words, at } = findKey.getState(state)!;
        if (!words.length) return null;
        return DecorationSet.create(
          state.doc,
          matches(state.doc, words).map(([from, to]) =>
            Decoration.inline(from, to, { class: from === at ? 'found found--current' : 'found' }),
          ),
        );
      },
    },
  });

/** Where `pos` went. Steps do not tell: another device's change replaces the whole document. */
function moved(before: PMNode, after: PMNode, pos: number): number {
  const start = before.content.findDiffStart(after.content);
  if (start === null || pos < start) return pos;
  const end = before.content.findDiffEnd(after.content)!;
  return pos >= end.a ? pos + end.b - end.a : Math.min(pos, after.content.size);
}

function matches(doc: PMNode, words: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // Lower case can change a string's length (only outside Korean and English); positions come from here.
    const text = node.textBetween(0, node.content.size, undefined, '\ufffc').toLocaleLowerCase();
    for (const word of words) {
      for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length))
        out.push([pos + 1 + at, pos + 1 + at + word.length]);
    }
    return false;
  });
  // Of words that start at the same place the longest counts.
  return out
    .sort((a, b) => a[0] - b[0] || b[1] - a[1])
    .filter(([from], i, all) => from !== all[i - 1]?.[0]);
}

/** The current match of a search, counted from 1 (0: none), and how many there are. */
export interface NoteMatch {
  at: number;
  count: number;
}

export interface NoteHandle extends BarEditor {
  readonly view: EditorView;
  /** Why the note is shown read-only from a copy, or null. */
  readonly readOnly: Problem[] | null;
  /** How many arrivals are waiting. */
  readonly held: number;
  /** A change from another device, as a Yjs update (without a `remote`). */
  receive(update: Uint8Array): void;
  remoteArrived(): void;
  /**
   * Apply what is held now, e.g. before the note is closed. Not while composing, nor while a pointer is
   * down in a `pictureView`.
   */
  flush(): void;
  /** Mark the words of a search and bring the first into view. No words end the search. */
  find(words: readonly string[]): NoteMatch;
  /**
   * Go to the next (`1`) or previous (`-1`) match, around the ends of the note. The cursor and the
   * focus stay where they are.
   */
  findNext(dir?: 1 | -1): NoteMatch;
  /**
   * The selected words as positions that outlive edits, or null when no text is selected. A syllable
   * being composed is included.
   */
  selectionRange(): NoteSelectionRange | null;
  /**
   * Mark these passages, in place of those marked before. They follow every edit; nothing is written
   * into the note. A mark that keeps its id and positions stays where it is.
   */
  setMarks(marks: readonly NoteMark[]): NoteMarkState[];
  /**
   * Bring a mark into view and give it the class `rcm-note-mark-current`; `null` ends that. The cursor
   * and the focus stay where they are. False when there is nothing to show.
   */
  showMark(id: string | null): boolean;
  /**
   * Something arrived on this device: ask again for the pictures that are not shown yet, or only for
   * the one named `src`. Pictures that are shown stay as they are.
   */
  refreshImages(src?: string): void;
  /**
   * Ask again which pictures the host draws, or only for those named `src`: a view is offered its
   * picture (`update`), a photo goes to `pictureView`.
   */
  refreshPictureViews(src?: string): void;
  /**
   * Inserts file cards below the top-level block holding the cursor, as one undo step. False, with
   * nothing written, for an empty list, a file without a `src` or a note that cannot be written.
   */
  insertFiles(files: readonly NoteFile[]): boolean;
  /** Ask `describeFile` again for file cards, or only those with `src`. */
  refreshFiles(src?: string): void;
  /**
   * Uploads pictures; false when none was accepted. A file without a type counts by the ending of its
   * name. The others go to `onFilesRejected`.
   */
  addPhotos(files: readonly File[] | FileList): boolean;
  pendingUploads(): number;
  whenUploadsSettled(): Promise<void>;
  /** Start writing where the note ends. */
  focusEnd(): void;
  /** The `src` of each picture of the note. */
  imageSources(): string[];
  /** Null unless `links` is on. */
  readonly link: ReturnType<typeof noteLink> | null;
  destroy(): void;
}

/**
 * Opens a note kept in `body`, an XML fragment of the host's Y.Doc. Writes nothing until the
 * user does, and nothing at all into a note it cannot fully show.
 */
export function openNote(
  mount: HTMLElement,
  body: Y.XmlFragment,
  options: NoteOptions = {},
): NoteHandle {
  const doc = body.doc!;
  const links = options.links ?? false;
  const isImageSrc = options.isImageSrc ?? isNoteImageId;
  const clock = options.clock ?? realClock;
  const android = options.android ?? /android/i.test(navigator.userAgent);
  const queue = queued(doc);
  const remote: Remote = options.remote ?? queue;
  const order = typeBefore(doc);
  let held = 0;
  /** True while a change of another device is being shown. */
  let applying = false;
  let readOnly: Problem[] | null = null;
  let composition = false;
  let lastInput = -Infinity;
  let heldSince = 0;
  /** Pointers down in what the host draws: nothing may move under them. */
  const pressed = new Set<number>();
  /** A locked note has changed under such a pointer. */
  let stale = false;
  let timer: unknown;
  let view: EditorView;
  let cleaner: Cleaner | undefined;
  let linkTimer: unknown;
  const cleanerTimer = clock.set(
    () =>
      whenIdle(() => {
        if (cleaner || view.isDestroyed || !view.editable) return;
        void loadCleaner().then(
          (loaded) => (cleaner = loaded),
          () => {},
        );
      }),
    CLEANER_DELAY_MS,
  );

  /** What is on screen: the note, or a copy of it once it is locked. */
  let shownBody = body;
  let markTimer: unknown;
  const marks = noteMarks({
    doc,
    view: () => view,
    body: () => shownBody,
    applying: () => applying,
    onPress: options.onMarkPress,
    onChange: options.onMarksChange,
    later(run) {
      clock.clear(markTimer);
      const rested = () => {
        if (composing()) markTimer = clock.set(rested, QUIET_MS);
        else run();
      };
      markTimer = clock.set(rested, QUIET_MS);
    },
  });

  const listeners = new Map<BarEditorEvent, Set<() => void>>();
  const emit = (event: BarEditorEvent) => listeners.get(event)?.forEach((run) => run());
  const events = () =>
    new Plugin({
      view: () => ({
        update(next, previous) {
          emit('transaction');
          // Moved along with another device's text it is still the same selection.
          if (!applying && !next.state.selection.eq(previous.selection)) emit('selectionUpdate');
          options.onState?.();
        },
      }),
    });

  const sources = () => {
    const out: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.type === nodes.image || node.type === nodes.cell_image)
        out.push(node.attrs.src as string);
      return node.type !== nodes.line;
    });
    return out;
  };
  /** The pictures in the note before the change at hand. */
  let shown = new Set<string>();
  const pictureWatch = () =>
    new Plugin({
      view: () => ({
        update(next, previous) {
          if (!options.onImage || next.state.doc === previous.doc) return;
          const before = shown;
          shown = new Set(sources());
          if (!applying) for (const src of shown) if (!before.has(src)) options.onImage(src);
        },
      }),
    });

  const storage = createUploadStorage();
  /** The line the cursor was in when pictures were last asked for, as it was then. */
  let askedIn: PMNode | undefined;
  const uploadOptions: UploadOptions = {
    handlers: null,
    preview: true,
    onFailure: 'keep',
    uploadImage: options.uploadImage ?? null,
    onUploadError: options.onUploadError ?? null,
    onPendingChange: options.onPendingUploadsChange ?? null,
    ...(options.uploadLabels ? { labels: options.uploadLabels } : {}),
  };
  const uploads = createUploadPipeline(storage, {
    options: () => uploadOptions,
    insert: placePicture,
    leads: ($pos) => isCell($pos.parent),
    // y-prosemirror rewrites the whole document for a remote change: placeholders are tied.
    remap: {
      isRewrite: (tr) =>
        Boolean((tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean })?.isChangeOrigin),
      tie(pos) {
        const $pos = view.state.doc.resolve(pos);
        if ($pos.parent.isTextblock) return { at: tie(pos), after: false };
        const before = TextSelection.findFrom($pos, -1, true);
        return before && { at: tie(before.head), after: true };
      },
      find(doc, tied) {
        const held = tied as { at: Y.RelativePosition | null; after: boolean } | null | undefined;
        const pos = held?.at ? find(held.at, doc) : null;
        if (pos === null) return null;
        return held!.after ? doc.resolve(pos).after(1) : pos;
      },
    },
    host: {
      state: () => view.state,
      schema: () => schema,
      isDestroyed: () => view.isDestroyed,
      isEditable: () => view.editable,
      dispatch: (tr) => view.dispatch(tr),
      commit(build) {
        const tr = view.state.tr;
        const { selection } = view.state;
        build(tr);
        // In a cell the picture stands among what was typed: one undo takes it away alone.
        if (tr.docChanged && isCell(tr.doc.resolve(changedAt(tr)).parent)) {
          endUndoStep(view.state);
          view.dispatch(tr);
          endUndoStep(view.state);
          return;
        }
        // A cursor still where the picture was asked for moves to the line under it. Not when the
        // line was typed in since: that would tear the cursor from the text being written.
        if (
          tr.docChanged &&
          selection.empty &&
          !composing() &&
          askedIn?.eq(selection.$from.parent) &&
          selection.$from.parent.type === nodes.line
        ) {
          const block = tr.doc.resolve(selection.from).index(0);
          let end = 0;
          for (let i = 0; i <= block; i++) end += tr.doc.child(i).nodeSize;
          const added = tr.doc.nodeAt(end)?.type === nodes.image;
          if (added && selection.from === selection.$from.end()) {
            const next = TextSelection.findFrom(
              tr.doc.resolve(end + tr.doc.nodeAt(end)!.nodeSize),
              1,
              true,
            );
            if (next) tr.setSelection(next);
          }
        }
        view.dispatch(tr);
      },
      upload: (files, at) => addPhotos(files, at),
    },
  });

  function addPhotos(files: readonly File[] | FileList, at?: number): boolean {
    if (!options.uploadImage || !view.editable) return false;
    const { pictures, others } = sortFiles(files);
    const tr = view.state.tr;
    const added = uploads.add(tr, view.state, pictures, at === undefined ? undefined : { at });
    if (added) {
      askedIn = view.state.selection.$from.parent;
      view.dispatch(tr);
    }
    if (others.length) options.onFilesRejected?.(others);
    return added;
  }

  /** The top-level block holding `pos`, or right before it, and where that ends. */
  function blockAt(pos: number): { node: PMNode | null; index: number; end: number } {
    const $pos = view.state.doc.resolve(pos);
    return $pos.depth
      ? { node: $pos.node(1), index: $pos.index(0), end: $pos.after(1) }
      : { node: $pos.nodeBefore, index: $pos.index(0) - 1, end: pos };
  }

  /** Below the block holding `pos`, wherever that block is when the place is asked for. */
  function rememberPlace(pos: number): () => { node: PMNode | null; end: number } | null {
    const { node, index } = blockAt(pos);
    // The line of an empty note is only shown: there is nothing to hold on to yet.
    if (index < 0 || index >= body.length) return () => null;
    const tied = Y.createRelativePositionFromTypeIndex(body, index + 1, -1);
    return () => {
      const at = Y.createAbsolutePositionFromRelativePosition(tied, doc);
      if (!at || at.type !== body) return null;
      let end = 0;
      const count = Math.min(at.index, view.state.doc.childCount);
      for (let i = 0; i < count; i++) end += view.state.doc.child(i).nodeSize;
      // Null when the block changed since, or is gone.
      const now = count > 0 ? view.state.doc.child(count - 1) : null;
      return { node: now && node?.eq(now) ? now : null, end };
    };
  }

  function insertFiles(files: readonly NoteFile[], place?: ReturnType<typeof rememberPlace>) {
    if (view.isDestroyed || !view.editable) return false;
    const made = fileNodes(files);
    if (!made) return false;
    const { selection } = view.state;
    const here = blockAt(selection.head);
    const there = place?.();
    // A late one leaves the cursor alone once it left that block, or something was typed there.
    const waited = place && !there ? here.node?.content.size === 0 : true;
    const follows =
      !composing() && (there ? there.node !== null && there.end === here.end : waited);
    endUndoStep(view.state);
    const tr = view.state.tr;
    const line = placeFiles(tr, (there ?? here).end, made);
    if (follows) tr.setSelection(TextSelection.create(tr.doc, line + 1));
    view.dispatch(tr);
    endUndoStep(view.state);
    return true;
  }

  /** Where something is being dropped, which is not where the cursor is. */
  let droppedAt: number | null = null;

  /** Pasted HTML as a note takes it: Office and Hangul junk cleaned, lists flat, no far pictures. */
  function cleanPasted(html: string): string {
    let out = html;
    if (cleaner && !out.includes('data-pm-slice') && hasOfficeMarks(out)) {
      out = cleaner.normalizePastedHtml(out, { schema, policy: 'sanitize' }).html;
    }
    return shapePasted(out, {
      keepsImage: isImageSrc,
      keepsFile: isNoteImageId,
      intoCell: intoCell(),
    });
  }
  /** Whether what is being pasted or dropped goes into a table. */
  function intoCell(): boolean {
    const { doc, selection } = view.state;
    const $at = droppedAt === null ? selection.$from : doc.resolve(droppedAt);
    return $at.depth > 0 && $at.node(1).type === nodes.table;
  }

  const composing = () => composition || view.composing;

  /** A paste that had to wait: the note may have been closed or locked meanwhile. */
  function pasteLate(html: string, text: string, event: ClipboardEvent) {
    if (view.isDestroyed || !view.editable) return;
    if (html) view.pasteHTML(html, event);
    else view.pasteText(text, event);
  }

  const mend = () => mendCells(body, () => fragmentIn(detach(doc), body), MEND);

  function lock(problems: Problem[], copy: Y.Doc) {
    readOnly = problems;
    order.applied();
    destroyUploads(storage);
    marks.check();
    const selected = view.state.selection instanceof TextSelection ? marks.selected() : null;
    shownBody = fragmentIn(copy, body);
    mendCells(shownBody, () => fragmentIn(detach(copy), body), MEND);
    const shown = viewOnlyDoc(shownBody);
    const range = selected && marks.locate(selected, shown);
    const state = EditorState.create({
      schema,
      doc: shown,
      ...(range ? { selection: TextSelection.create(shown, range.from, range.to) } : {}),
      plugins: [finder(findKey.getState(view.state)), marks.plugin, lineLooks(), events()],
    });
    view.setProps({ editable: () => false });
    view.updateState(state);
    followEditable();
    marks.settle(false);
    options.onState?.();
    options.onReadOnly?.(problems);
  }

  /** The views of the host's are not told by ProseMirror. */
  function followEditable() {
    for (const block of pictureBlocks.get(view) ?? []) block.followEditable();
  }

  /** End a composition the way a tap elsewhere would, keeping focus and keyboard. */
  function endComposition(editor: EditorView) {
    editor.dom.blur();
    editor.focus();
  }

  /**
   * Files of a paste or drop to take in place of what else it carries: when there is a picture among
   * them, or when there is nothing else and the host wants them, or to know what it cannot have.
   */
  const filesOf = (data: DataTransfer | null): File[] => {
    if (!data?.files?.length || !(options.uploadImage || options.onFiles)) return [];
    const files = [...data.files];
    const text = data.getData('text/plain');
    const html = data.getData('text/html');
    // Copied in a file manager, files come with their names as text.
    if (options.onFiles && !html && text && onlyNames(text, files)) return files;
    if (sortFiles(files).pictures.length) return files;
    const wanted = options.onFiles || options.onFilesRejected;
    return !html && !text && view.editable && wanted ? files : [];
  };

  /** Pictures are uploaded; the rest, or everything without an uploader, goes to `onFiles`. */
  function takeFiles(files: File[], at?: number) {
    if (!options.onFiles) return void addPhotos(files, at);
    if (!view.editable) return;
    const { pictures, others } = sortFiles(files);
    const rest = options.uploadImage ? others : files;
    const place = rememberPlace(at ?? view.state.selection.head);
    if (options.uploadImage && pictures.length) addPhotos(pictures, at);
    if (rest.length) options.onFiles(rest, (made) => insertFiles(made, place));
  }

  /** A paste or drop is on its way into the note. */
  let transferring = false;
  const startTransfer = (editor: EditorView) => {
    endUndoStep(editor.state);
    transferring = true;
  };
  /** The block being dragged, when it is not the selection. */
  let dragged: NodeSelection | undefined;
  /** Undo takes back a paste alone: not what was typed right before it or after it. */
  const transferSteps = () =>
    new Plugin({
      view: () => ({
        update(next, previous) {
          if (!transferring || next.state.doc === previous.doc) return;
          transferring = false;
          endUndoStep(next.state);
        },
      }),
    });

  const transfers = new Plugin({
    props: {
      handlePaste(editor, _event, slice) {
        droppedAt = null;
        startTransfer(editor);
        if (!intoCell()) return false;
        const { tr } = editor.state;
        if (!placeInCell(tr, slice)) return false;
        editor.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
        return true;
      },
      handleDrop(editor, _event, slice, moved) {
        const at = droppedAt;
        const cell = intoCell();
        droppedAt = null;
        startTransfer(editor);
        if (at === null || !cell) return false;
        const { tr } = editor.state;
        if (moved) {
          if (dragged) dragged.replace(tr);
          else tr.deleteSelection();
        }
        if (!placeInCell(tr, slice, at)) return false;
        editor.focus();
        editor.dispatch(tr.setMeta('uiEvent', 'drop'));
        return true;
      },
      handleKeyDown(editor, event) {
        const { selection } = editor.state;
        if (event.key !== 'Enter' || event.isComposing) return false;
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
        if (!(selection instanceof NodeSelection)) return false;
        if (selection.node.type === nodes.image) {
          const dom = editor.nodeDOM(selection.from);
          return [...(pictureBlocks.get(editor) ?? [])].some((b) => b.dom === dom && b.open());
        }
        if (selection.node.type !== nodes.file || !options.onOpenFile) return false;
        options.onOpenFile({ ...(selection.node.attrs as NoteFile) });
        return true;
      },
      handleDOMEvents: {
        paste(editor, event) {
          droppedAt = null;
          const data = event.clipboardData;
          if (!data) return false;
          const html = data.getData('text/html');
          const text = data.getData('text/plain');
          const found = filesOf(data);
          // Pictures that come with text stay behind, unless the text only names what is copied.
          const named = options.onFiles && !html && onlyNames(text, found);
          const files = text && !named ? [] : found;
          if (!files.length && !cleaner && html && hasOfficeMarks(html)) {
            // The cleaner is still loading: paste once it is here.
            event.preventDefault();
            if (editor.composing) endComposition(editor);
            const paste = (loaded?: Cleaner) => {
              cleaner = loaded;
              pasteLate(html, text, event);
            };
            void loadCleaner().then(paste, () => paste());
            return true;
          }
          if (!files.length && (android || !editor.composing || (!html && !text))) return false;
          // ProseMirror would leave this to the browser. Ending the composition lets it go the usual way.
          event.preventDefault();
          if (editor.composing) endComposition(editor);
          if (files.length) takeFiles(files);
          else clock.set(() => pasteLate(html, text, event), PASTE_SETTLE_MS);
          return true;
        },
        drop(editor, event) {
          dragged = (editor.dragging as { node?: NodeSelection } | null)?.node;
          const files = filesOf(event.dataTransfer);
          const at = editor.posAtCoords({ left: event.clientX, top: event.clientY });
          // Below what the host draws, wherever on it.
          if (at && at.inside >= 0 && inPictureView(event.target))
            at.pos = at.inside + editor.state.doc.nodeAt(at.inside)!.nodeSize;
          droppedAt = files.length ? null : (at?.pos ?? null);
          if (!files.length) return false;
          event.preventDefault();
          if (at)
            editor.dispatch(
              editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(at.pos))),
            );
          takeFiles(files, at?.pos);
          return true;
        },
      },
    },
  });

  /** First characters of addresses that are or were links, which are not to be linked again. */
  const linked: Y.RelativePosition[] = [];
  const isLinkedStart = (from: number) => {
    const at = tie(from + 1);
    return at !== null && linked.some((other) => Y.compareRelativePositions(at, other));
  };
  const rememberLink = (from: number) => {
    const at = tie(from + 1);
    if (at && !isLinkedStart(from)) linked.push(at);
  };
  const auto =
    links && options.autoLink
      ? autoLink({ composing: () => composing(), known: isLinkedStart, remember: rememberLink })
      : null;

  const images = {
    resolveAsset: options.resolveAsset ?? null,
    missing: options.missingPhotoLabel ?? '',
  };
  const host = options.props ?? {};
  const props: Partial<DirectEditorProps> = {
    ...host,
    transformPastedHTML: (html, editor) =>
      cleanPasted(
        host.transformPastedHTML ? host.transformPastedHTML.call(undefined, html, editor) : html,
      ),
    transformPasted(slice, editor, plain) {
      const own = links
        ? (host.transformPasted?.call(undefined, slice, editor, plain) ?? slice)
        : stripLinks(slice);
      return intoCell() ? own : outOfCell(own);
    },
  };
  const parts = {
    images,
    props,
    files: {
      ...(options.describeFile ? { describeFile: options.describeFile } : {}),
      ...(options.onOpenFile ? { onOpenFile: options.onOpenFile } : {}),
    },
  };
  const pictures: PictureSource = {
    ...(options.pictureView ? { pictureView: options.pictureView } : {}),
    onPointerDown(id) {
      pressed.add(id);
      schedule();
    },
    onPointersLost: (ids) => lift(ids),
    remove(pos) {
      endUndoStep(view.state);
      view.dispatch(view.state.tr.delete(pos, pos + view.state.doc.nodeAt(pos)!.nodeSize));
      endUndoStep(view.state);
    },
  };
  const start = detach(doc);
  const unreadable = inspect(fragmentIn(start, body), links);
  if (!options.readOnly && unreadable.length === 0 && !options.isReadOnly?.()) {
    mend();
    view = createEditor(mount, body, {
      ...parts,
      pictures,
      plugins: [transfers, finder()],
      after: [
        marks.plugin,
        transferSteps(),
        uploads.plugin(),
        pictureWatch(),
        events(),
        ...(auto ? [auto.plugin] : []),
      ],
    });
    shown = new Set(sources());
  } else {
    // Bound to a throwaway document first, then locked: the real one is never handed over.
    view = createEditor(mount, new Y.Doc().getXmlFragment('body'), { ...parts, pictures });
    lock(unreadable, start);
  }

  function goTo(words: readonly string[], index: number): NoteMatch {
    const all = matches(view.state.doc, words);
    const search: Search = { words, at: all[index]?.[0] ?? 0 };
    view.dispatch(view.state.tr.setMeta(findKey, search));
    if (!all.length) return { at: 0, count: 0 };
    view.dom.querySelector('.found--current')?.scrollIntoView?.({ block: 'center' });
    return { at: index + 1, count: all.length };
  }

  function textBeforeCursor() {
    const { $from } = view.state.selection;
    return $from.parent.textBetween(0, $from.parentOffset);
  }

  /**
   * A cursor position as "after this character of this line's text", which a remote append does not
   * move. y-prosemirror's own mapping is not used: it ties an empty line's cursor to a neighbour.
   */
  function tie(pos: number, assoc = -1): Y.RelativePosition | null {
    const $pos = view.state.doc.resolve(pos);
    if (!$pos.parent.isTextblock) return null;
    let element: Y.XmlFragment = body;
    // The line of an empty note is only shown, not in the document yet.
    for (let depth = 0; element && depth < $pos.depth; depth++) {
      element = element.get($pos.index(depth)) as Y.XmlElement;
    }
    const text = element?.length > 0 ? (element.get(0) as Y.XmlElement | Y.XmlText) : null;
    return text instanceof Y.XmlText
      ? Y.createRelativePositionFromTypeIndex(text, $pos.parentOffset, assoc)
      : null;
  }

  /** The editor position of a tied cursor, or null when its line is gone. */
  function find(tied: Y.RelativePosition, within: PMNode = view.state.doc): number | null {
    const at = Y.createAbsolutePositionFromRelativePosition(tied, doc);
    if (!(at?.type instanceof Y.XmlText) || !(at.type.parent instanceof Y.XmlElement)) return null;
    const indices: number[] = [];
    for (
      let child: Y.XmlElement = at.type.parent;
      (child as unknown) !== body;
      child = child.parent as Y.XmlElement
    ) {
      const index = (child.parent as Y.XmlFragment | null)?.toArray().indexOf(child) ?? -1;
      if (index < 0) return null;
      indices.unshift(index);
    }
    let node = within;
    let start = 0;
    for (const index of indices) {
      for (let i = 0; i < index; i++) start += node.child(i).nodeSize;
      node = node.child(index);
      start += 1;
    }
    return start + Math.min(at.index, node.content.size);
  }

  function holdSelection() {
    const { selection } = view.state;
    if (!(selection instanceof TextSelection)) return null;
    // The start of a range goes with the character after it: text that comes in before is not selected.
    const { $from, empty } = selection;
    const edge = (pos: number) =>
      tie(pos, !empty && pos === $from.pos && $from.pos < $from.end() ? 0 : -1);
    const anchor = edge(selection.anchor);
    const head = edge(selection.head);
    return anchor && head ? { anchor, head } : null;
  }

  function restoreSelection(held: ReturnType<typeof holdSelection>) {
    if (!held) return;
    const anchor = find(held.anchor);
    const head = find(held.head);
    // Gone with its line: y-prosemirror's choice stands.
    if (anchor === null || head === null) return;
    const next = TextSelection.between(
      view.state.doc.resolve(anchor),
      view.state.doc.resolve(head),
    );
    if (!next.eq(view.state.selection))
      view.dispatch(view.state.tr.setSelection(next).setMeta(AFTER_REMOTE, true));
  }

  function apply() {
    clock.clear(timer);
    timer = undefined;
    if (!held || readOnly) return;
    const copy = remote.peek();
    if (!copy) return void (held = 0);
    const problems = inspect(fragmentIn(copy, body), links);
    if (problems.length > 0) return lock(problems, copy);
    held = 0;
    const selection = holdSelection();
    const before = textBeforeCursor();
    applying = true;
    try {
      remote.apply();
      order.applied();
      if (options.isReadOnly?.()) return lock([], detach(doc));
      mend();
      restoreSelection(selection);
    } finally {
      applying = false;
    }
    options.onApplied?.(before, textBeforeCursor());
  }

  /** Whether what is held rewrites the line the cursor is in. */
  function touchesCursorLine(copy: Y.Doc): boolean {
    const tied = tie(view.state.selection.head);
    const here = tied && Y.createAbsolutePositionFromRelativePosition(tied, doc)?.type;
    if (!(here instanceof Y.XmlText)) return true;
    const there = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromTypeIndex(here, 0),
      copy,
    )?.type;
    if (!(there instanceof Y.XmlText) || there._item?.deleted) return true;
    const look = (text: Y.XmlText) =>
      JSON.stringify([text.toDelta(), (text.parent as Y.XmlElement).getAttributes()]);
    return look(here) !== look(there);
  }

  /** Read in what the keyboard last put on screen. */
  function readKeyboard() {
    const { domObserver } = view as unknown as {
      domObserver?: { forceFlush(): void; flush(): void };
    };
    domObserver?.forceFlush();
    return domObserver;
  }

  /** Input has rested with a composition still open. */
  function applyUnderComposition() {
    readKeyboard();
    const copy = remote.peek();
    if (!copy) return void (held = 0);
    // Elsewhere in the note: the composing line's DOM stays as it is and the composition lives on.
    if (!touchesCursorLine(copy) && inspect(fragmentIn(copy, body), links).length === 0)
      return apply();
    endComposition(view);
    composition = false;
    timer = clock.set(apply, PASTE_SETTLE_MS);
  }

  function schedule() {
    clock.clear(timer);
    timer = undefined;
    if (!held || readOnly || pressed.size) return;
    if (composition) {
      timer = clock.set(applyUnderComposition, Math.max(lastInput + REST_MS - clock.now(), 0));
      return;
    }
    const due = Math.min(lastInput + QUIET_MS, heldSince + MAX_HOLD_MS);
    // view.composing lags behind the event by one listener, so it is asked only when the time has come.
    timer = clock.set(
      () => {
        if (!view.composing) apply();
        else timer = clock.set(schedule, QUIET_MS);
      },
      Math.max(due - clock.now(), 0),
    );
  }

  function remoteArrived() {
    if (!held) heldSince = clock.now();
    held += 1;
    const copy = remote.peek();
    if (!copy) return;
    if (readOnly) return pressed.size ? void (stale = true) : lock(readOnly, copy);
    if (touchesCursorLine(copy)) order.waiting(copy);
    schedule();
  }

  const watch = (event: Event) => {
    if (inPictureView(event.target)) return;
    if (event.type === 'blur') composition = false;
    else {
      lastInput = clock.now();
      if (event.type === 'compositionstart' || event.type === 'compositionupdate')
        composition = true;
      if (event.type === 'compositionend') {
        composition = false;
        // The time limit counts time outside composition only.
        heldSince = lastInput;
      }
    }
    if (held) schedule();
    if (auto && (event.type === 'compositionend' || event.type === 'blur')) {
      clock.clear(linkTimer);
      linkTimer = clock.set(() => auto.settle(view), PASTE_SETTLE_MS);
    }
  };
  const watched = [
    'compositionstart',
    'compositionupdate',
    'compositionend',
    'beforeinput',
    'input',
    'keydown',
    'blur',
  ];
  for (const type of watched) view.dom.addEventListener(type, watch, true);

  /**
   * Another screen over the page (a file picker) takes the keyboard without ending the composition,
   * and on Android the next key then replaces the syllable.
   */
  const page = view.dom.ownerDocument;
  const covered = () => {
    if (page.visibilityState !== 'hidden' || !view.hasFocus() || !composing()) return;
    readKeyboard();
    endComposition(view);
  };
  page.addEventListener('visibilitychange', covered);

  function lift(ids: Iterable<number>) {
    const before = pressed.size;
    for (const id of [...ids]) pressed.delete(id);
    if (!before || pressed.size) return;
    lastInput = clock.now();
    if (stale && readOnly) {
      stale = false;
      const copy = remote.peek();
      // Not at once: this can come while the view is being updated.
      if (copy) timer = clock.set(() => readOnly && lock(readOnly, copy), 0);
    } else schedule();
  }
  const released = (event: PointerEvent) => lift([event.pointerId]);
  // Under another screen a pointer can be lifted unseen.
  const hidden = () => page.visibilityState === 'hidden' && lift(pressed);
  const screen = page.defaultView!;
  if (options.pictureView) {
    screen.addEventListener('pointerup', released, true);
    screen.addEventListener('pointercancel', released, true);
    page.addEventListener('visibilitychange', hidden);
  }

  const unsubscribe = options.remote?.subscribe?.(remoteArrived);
  // Something may have arrived before the note was opened.
  if (options.remote?.peek()) remoteArrived();

  return {
    view,
    get isEditable() {
      return view.editable;
    },
    on(event, listener) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(listener);
    },
    off: (event, listener) => void listeners.get(event)?.delete(listener),
    get readOnly() {
      return readOnly;
    },
    get held() {
      return held;
    },
    receive(update: Uint8Array) {
      queue.push(update);
      remoteArrived();
    },
    remoteArrived,
    flush() {
      if (!composing() && !pressed.size) apply();
    },
    find(words: readonly string[]) {
      const lower = words.map((w) => w.toLocaleLowerCase()).filter(Boolean);
      return goTo(lower, 0);
    },
    findNext(dir = 1) {
      const { words, at } = findKey.getState(view.state)!;
      const all = matches(view.state.doc, words);
      const before = all.filter(([from]) => from < at).length;
      const here = all[before]?.[0] === at ? 1 : 0;
      const next = dir === 1 ? before + here : before - 1;
      return goTo(words, (next + all.length) % (all.length || 1));
    },
    selectionRange() {
      // The browser tells of a new selection a little later: read that in too.
      readKeyboard()?.flush();
      return marks.selected();
    },
    setMarks: marks.set,
    showMark: marks.show,
    refreshImages(src) {
      for (const picture of [...(waiting.get(view) ?? [])])
        if (src === undefined || picture.src() === src) picture.load();
    },
    refreshPictureViews(src) {
      for (const block of [...(pictureBlocks.get(view) ?? [])])
        if (src === undefined || block.src() === src) block.refresh();
    },
    addPhotos: (files) => addPhotos(files),
    insertFiles: (files) => insertFiles(files),
    refreshFiles(src) {
      for (const card of [...(fileCards.get(view) ?? [])])
        if (src === undefined || card.src() === src) card.refresh();
    },
    pendingUploads: () => storage.pendingCount(),
    whenUploadsSettled: () => storage.whenSettled(),
    focusEnd() {
      view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)).scrollIntoView());
      view.focus();
    },
    imageSources: sources,
    link: links ? noteLink(() => view, rememberLink) : null,
    destroy() {
      clock.clear(timer);
      clock.clear(markTimer);
      marks.destroy();
      unsubscribe?.();
      // The document is the host's: it keeps its own client id.
      order.applied();
      for (const type of watched) view.dom.removeEventListener(type, watch, true);
      page.removeEventListener('visibilitychange', covered);
      screen.removeEventListener('pointerup', released, true);
      screen.removeEventListener('pointercancel', released, true);
      page.removeEventListener('visibilitychange', hidden);
      destroyUploads(storage);
      clock.clear(cleanerTimer);
      clock.clear(linkTimer);
      view.destroy();
    },
  };
}
