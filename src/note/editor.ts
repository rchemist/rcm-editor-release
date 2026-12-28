import { baseKeymap } from '@tiptap/pm/commands';
import { gapCursor } from '@tiptap/pm/gapcursor';
import { keymap } from '@tiptap/pm/keymap';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  EditorState,
  NodeSelection,
  Plugin,
  Selection,
  type Command,
  type Transaction,
} from '@tiptap/pm/state';
import { tableEditing, TableMap } from '@tiptap/pm/tables';
import { EditorView, type DirectEditorProps } from '@tiptap/pm/view';
import {
  initProseMirrorDoc,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
} from 'y-prosemirror';
import * as Y from 'yjs';
import { writeAround } from './cellPictures';
import { clipboardSerializer, parseText } from './clipboard';
import { editingKeymap, typingShortcut } from './commands';
import { nodes, schema } from './schema';
import { fastEnter } from './fastEnter';
import {
  fileView,
  imageView,
  lineLooks,
  lineView,
  tableView,
  type FileSource,
  type ImageSource,
  type PictureSource,
} from './view';

const TEXT_HOLDERS = ['line', 'table_cell', 'table_header'];

/**
 * Give every empty line and cell its text object when it is made. Without one, two devices typing
 * into the same empty line each add their own, and y-prosemirror's joining of the two can drop one.
 */
export function ensureTexts(parent: Y.XmlFragment) {
  for (const child of parent.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (!TEXT_HOLDERS.includes(child.nodeName)) ensureTexts(child);
    else if (child.length === 0) child.insert(0, [new Y.XmlText()]);
  }
}

const textsFollowEdits = () =>
  new Plugin({
    view: () => ({
      update(view, previous) {
        if (view.state.doc === previous.doc) return;
        const sync = ySyncPluginKey.getState(view.state) as {
          type: Y.XmlFragment;
          binding: { mux: (f: () => void) => void };
        };
        // The mutex is taken while a remote change is being shown, so this runs for local edits only.
        sync.binding.mux(() =>
          sync.type.doc!.transact(() => ensureTexts(sync.type), ySyncPluginKey),
        );
      },
    }),
  });

/** Marks a transaction that only follows a change from another device. */
export const AFTER_REMOTE = 'afterRemote';

/** What is done next is undone apart from what was done until now. */
export function endUndoStep(state: EditorState): void {
  const undo = yUndoPluginKey.getState(state) as
    { undoManager: { stopCapturing(): void } } | undefined;
  undo?.undoManager.stopCapturing();
}

/** The table that is selected whole, or holds the cursor, and where it starts. */
function tableAt(selection: EditorState['selection']): { table: PMNode; pos: number } | null {
  if (selection instanceof NodeSelection && selection.node.type === nodes.table)
    return { table: selection.node, pos: selection.from };
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type === nodes.table)
      return { table: $from.node(depth), pos: $from.before(depth) };
  }
  return null;
}

/**
 * Merging can leave a table with rows of unequal length, or with no cell at all, which the table
 * commands cannot work on (selecting such a table whole throws). Repairing writes, so it happens only
 * on something done here, never because a remote change arrived: two devices would keep padding each
 * other's padding. Only the table in hand is repaired, and nothing else changes with it: y-prosemirror
 * can rewrite neighbouring blocks when two change at once.
 */
function padding(state: EditorState): Transaction | null {
  const at = tableAt(state.selection);
  if (!at) return null;
  const map = TableMap.get(at.table);
  // Without a cell it holds no text and cannot be seen or entered.
  if (map.width * map.height === 0) return state.tr.delete(at.pos, at.pos + at.table.nodeSize);
  const short = new Map(
    map.problems?.flatMap((p) => (p.type === 'missing' ? [[p.row, p.n] as const] : [])),
  );
  if (short.size === 0) return null;
  const tr = state.tr;
  let end = at.pos + 1;
  at.table.forEach((row, _offset, index) => {
    end += row.nodeSize;
    const missing = short.get(index);
    if (missing)
      tr.insert(
        tr.mapping.map(end - 1),
        Array.from({ length: missing }, () => nodes.table_cell.create()),
      );
  });
  return tr;
}

/** Run a table command (add or delete a row or column) on a table made rectangular first. */
export function onWholeTable(command: Command): Command {
  return (state, dispatch, view) => {
    const fix = padding(state);
    if (!fix) return command(state, dispatch, view);
    if (!dispatch) return command(state.apply(fix), undefined, view);
    const next = state.apply(fix);
    dispatch(fix);
    return command(view ? view.state : next, dispatch, view);
  };
}

function tables() {
  const plugin = tableEditing();
  const repair = plugin.spec.appendTransaction!;
  return new Plugin({
    ...plugin.spec,
    appendTransaction(transactions, before, after) {
      if (transactions.some((tr) => tr.getMeta(ySyncPluginKey) || tr.getMeta(AFTER_REMOTE)))
        return null;
      return padding(after) ?? repair.call(this, transactions, before, after);
    },
  });
}

/**
 * A note with no block has nowhere to type. When undo or another device emptied it, the line is only
 * shown until something is typed: it comes in the same update as that change, while the binding does
 * not write.
 */
const neverEmpty = () =>
  new Plugin({
    appendTransaction(transactions, _before, state) {
      if (state.doc.childCount > 0 || !transactions.some((tr) => tr.docChanged)) return null;
      const tr = state.tr.insert(0, nodes.line.create());
      tr.setSelection(Selection.atStart(tr.doc));
      const synced = transactions.find((other) => other.getMeta(ySyncPluginKey));
      return synced ? tr.setMeta(ySyncPluginKey, synced.getMeta(ySyncPluginKey)) : tr;
    },
  });

function editorProps({ images, files = {}, pictures }: EditorParts): Partial<DirectEditorProps> {
  return {
    nodeViews: {
      line: lineView,
      file: fileView(files),
      image: imageView(images, pictures),
      cell_image: imageView(images),
      table: tableView,
    },
    handleTextInput(view, from, to, text) {
      const tr = typingShortcut(view.state, from, to, text);
      if (tr) view.dispatch(tr);
      return tr !== null;
    },
    clipboardSerializer,
    clipboardTextParser: parseText,
    clipboardTextSerializer: (slice) =>
      slice.content.textBetween(0, slice.content.size, '\n', (leaf) =>
        leaf.type === nodes.file ? (leaf.attrs.name as string) : '',
      ),
  };
}

/**
 * The Y.Doc is written only when this editor's own content changed. y-prosemirror also writes on a
 * mere cursor move, filling in whatever the stored note leaves to defaults: opening a note would
 * then count as an edit.
 */
function sync(body: Y.XmlFragment, mapping: Parameters<typeof ySyncPlugin>[1]) {
  const plugin = ySyncPlugin(body, mapping);
  const start = plugin.spec.view!;
  plugin.spec.view = (view: EditorView) => {
    const inner = start(view);
    const { binding } = ySyncPluginKey.getState(view.state) as {
      binding: { mapping: Map<unknown, unknown>; _prosemirrorChanged(doc: PMNode): void };
    };
    let written = view.state.doc;
    const write = binding._prosemirrorChanged.bind(binding);
    binding._prosemirrorChanged = (doc) => {
      body.doc!.transact(
        () => writeAround(body, binding.mapping, written, doc, () => write(doc)),
        ySyncPluginKey,
      );
      written = doc;
    };
    return {
      ...inner,
      update(next: EditorView, previous: EditorState) {
        if (next.state.doc !== previous.doc) inner.update!(next, previous);
      },
    };
  };
  return plugin;
}

interface HeldSelection {
  type: string;
  anchor: Y.RelativePosition | null;
  head: Y.RelativePosition | null;
}

/**
 * y-prosemirror puts a selected block's selection back by its place. With the block gone that place
 * holds the next one, which the next key would then replace, or nothing, where it throws and leaves
 * the editor behind the document. So a block that is gone is handed to it as a cursor position.
 */
function selectOnlyWhatStands(state: EditorState, doc: Y.Doc) {
  const { binding } = ySyncPluginKey.getState(state) as {
    binding: { beforeTransactionSelection: HeldSelection | null };
  };
  const stands = (at: Y.RelativePosition | null) => {
    let item = at?.item ? Y.getItem(doc.store, at.item) : null;
    // Undo brings a block back as a new item, which the old one names.
    while (item instanceof Y.Item && item.redone) item = Y.getItem(doc.store, item.redone);
    return item instanceof Y.Item && !item.deleted;
  };
  let held = binding.beforeTransactionSelection;
  Object.defineProperty(binding, 'beforeTransactionSelection', {
    configurable: true,
    enumerable: true,
    get: () => (held?.type === 'node' && !stands(held.anchor) ? { ...held, type: 'text' } : held),
    set: (next: HeldSelection | null) => void (held = next),
  });
}

export interface EditorParts {
  props?: Partial<DirectEditorProps>;
  plugins?: Plugin[];
  /** Placed after the Y.Doc binding, so their views see it up to date. */
  after?: Plugin[];
  images: ImageSource;
  files?: FileSource;
  pictures?: PictureSource;
}

export function createEditor(
  mount: HTMLElement,
  body: Y.XmlFragment,
  parts: EditorParts,
): EditorView {
  const { doc, mapping } = initProseMirrorDoc(body, schema);
  const state = EditorState.create({
    schema,
    // A note with nothing in it still shows a line to type in; it is stored with the first key.
    doc: doc.childCount ? doc : schema.node('doc', null, [nodes.line.create()]),
    plugins: [
      fastEnter(),
      ...(parts.plugins ?? []),
      sync(body, { mapping }),
      yUndoPlugin(),
      textsFollowEdits(),
      neverEmpty(),
      ...(parts.after ?? []),
      lineLooks(),
      keymap(editingKeymap),
      keymap(baseKeymap),
      gapCursor(),
      tables(),
    ],
  });
  selectOnlyWhatStands(state, body.doc!);
  return new EditorView(mount, {
    ...editorProps(parts),
    ...parts.props,
    state,
  });
}
