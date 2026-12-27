import { baseKeymap, chainCommands, toggleMark } from '@tiptap/pm/commands';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
} from '@tiptap/pm/tables';
import { onWholeTable } from './editor';
import { redo, undo } from 'y-prosemirror';
import { isCell, LIST_KINDS, MAX_INDENT, nodes, schema, type Kind, type LineAttrs } from './schema';

function selectedLines(state: EditorState): { node: PMNode; pos: number }[] {
  const { from, to } = state.selection;
  const lines: { node: PMNode; pos: number }[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type === nodes.line) lines.push({ node, pos });
  });
  return lines;
}

/** Change attributes of the selected lines. The line elements stay, so merges keep their text. */
function patchLines(change: (attrs: LineAttrs) => Partial<LineAttrs>): Command {
  return (state, dispatch) => {
    const lines = selectedLines(state);
    if (lines.length === 0) return false;
    const tr = state.tr;
    for (const { node, pos } of lines) {
      tr.setNodeMarkup(pos, null, { ...node.attrs, ...change(node.attrs as LineAttrs) });
    }
    dispatch?.(tr);
    return true;
  };
}

/** Give the selected lines a kind, or back to body text when they all have it already. */
export function toggleKind(kind: Kind): Command {
  return (state, dispatch) => {
    const all = selectedLines(state).every(({ node }) => node.attrs.kind === kind);
    return patchLines(() => ({ kind: all ? 'body' : kind }))(state, dispatch);
  };
}

/** Title, heading or body text: a paragraph style, which takes the line out of any list. */
export function setStyle(kind: 'title' | 'heading' | 'body'): Command {
  return patchLines(() => ({ kind, indent: 0 }));
}

/** Tick or untick the selected checklist lines; they stay where they are. */
export const toggleChecked: Command = (state, dispatch) => {
  const lines = selectedLines(state).filter(({ node }) => node.attrs.kind === 'check');
  if (lines.length === 0) return false;
  const checked = !lines.every(({ node }) => node.attrs.checked);
  const tr = state.tr;
  for (const { pos } of lines) tr.setNodeAttribute(pos, 'checked', checked);
  dispatch?.(tr);
  return true;
};

export function indentLines(by: number): Command {
  return patchLines(({ indent }) => ({ indent: Math.min(Math.max(indent + by, 0), MAX_INDENT) }));
}

export const splitLine: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type !== nodes.line) return false;
  const tr = state.tr.deleteSelection();
  const { $from } = tr.selection;
  const line = $from.parent;
  if (line.type !== nodes.line) return false;
  const { kind, indent } = line.attrs as LineAttrs;
  // Enter on an empty list line leaves the list, one level at a time.
  if (line.content.size === 0 && (LIST_KINDS.includes(kind) || indent > 0)) {
    tr.setNodeMarkup($from.before(), null, {
      ...line.attrs,
      ...(indent > 0 ? { indent: indent - 1 } : { kind: 'body' }),
    });
  } else {
    const next: LineAttrs = {
      kind: kind === 'heading' || kind === 'title' ? 'body' : kind,
      indent,
      checked: false,
    };
    // At the start of a line the new empty one goes above, so the text stays in its element.
    if ($from.parentOffset === 0 && line.content.size > 0)
      tr.insert($from.before(), nodes.line.create(next));
    else tr.split($from.pos, 1, [{ type: nodes.line, attrs: next }]);
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** Backspace at the start of a formatted line removes the marker or style, not the line break. */
export const clearFormat: Command = (state, dispatch) => {
  const { empty, $from } = state.selection;
  if (!empty || $from.parentOffset !== 0 || $from.parent.type !== nodes.line) return false;
  const { kind, indent } = $from.parent.attrs as LineAttrs;
  if (kind !== 'body') return patchLines(() => ({ kind: 'body' }))(state, dispatch);
  return indent > 0 ? indentLines(-1)(state, dispatch) : false;
};

/** Insert a block after the top-level block holding the cursor, with a line after it to type in. */
function insertBlock(block: PMNode): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const pos = $from.depth === 0 ? $from.pos : $from.after(1);
    const tr = state.tr.insert(pos, [block, nodes.line.create()]);
    const cursor = block.isAtom ? pos + block.nodeSize + 1 : pos + 1;
    tr.setSelection(TextSelection.near(tr.doc.resolve(cursor)));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

export function insertTable(rows = 3, columns = 2): Command {
  const row = () =>
    nodes.table_row.create(
      null,
      Array.from({ length: columns }, () => nodes.table_cell.create()),
    );
  return insertBlock(nodes.table.create(null, Array.from({ length: rows }, row)));
}

/** Below the line the cursor is in, or in a table cell where the cursor is. */
export function insertImage(src: string, alt: string): Command {
  return (state, dispatch, view) => {
    const { $to } = state.selection;
    if (!isCell($to.parent))
      return insertBlock(nodes.image.create({ src, alt }))(state, dispatch, view);
    const tr = state.tr.insert($to.pos, nodes.cell_image.create({ src, alt }));
    tr.setSelection(TextSelection.create(tr.doc, $to.pos + 1));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Takes away the picture beside the cursor in a cell. Browsers differ on what they would delete. */
const deletePicture =
  (side: 'nodeBefore' | 'nodeAfter'): Command =>
  (state, dispatch) => {
    const { empty, $from } = state.selection;
    if (!empty || $from[side]?.type !== nodes.cell_image) return false;
    const from = side === 'nodeBefore' ? $from.pos - 1 : $from.pos;
    dispatch?.(state.tr.delete(from, from + 1).scrollIntoView());
    return true;
  };

/** What typing at the start of a line turns into a list. */
const SHORTCUTS: [RegExp, Kind][] = [
  [/^[-*]$/, 'bullet'],
  [/^1\.$/, 'number'],
  [/^\[ ?\]$/, 'check'],
];

/** A space after "-", "1." or "[]" at the start of a plain line makes it a list line. */
export function typingShortcut(
  state: EditorState,
  from: number,
  to: number,
  text: string,
): Transaction | null {
  const $from = state.doc.resolve(from);
  const line = $from.parent;
  if (text !== ' ' || from !== to || line.type !== nodes.line || line.attrs.kind !== 'body')
    return null;
  const before = line.textBetween(0, $from.parentOffset);
  const kind = SHORTCUTS.find(([marker]) => marker.test(before))?.[1];
  if (!kind) return null;
  return state.tr
    .delete($from.start(), from)
    .setNodeMarkup($from.before(), null, { ...line.attrs, kind });
}

const table = (command: Command) => onWholeTable(command);

export const commands = {
  undo: undo as Command,
  redo: redo as Command,
  bold: toggleMark(schema.marks.strong!),
  italic: toggleMark(schema.marks.em!),
  heading: toggleKind('heading'),
  bulletList: toggleKind('bullet'),
  orderedList: toggleKind('number'),
  taskList: toggleKind('check'),
  indent: indentLines(1),
  outdent: indentLines(-1),
  table: insertTable(),
  title: setStyle('title'),
  subject: setStyle('heading'),
  body: setStyle('body'),
  checked: toggleChecked,
  addRow: table(addRowAfter),
  addRowBefore: table(addRowBefore),
  addColumn: table(addColumnAfter),
  addColumnBefore: table(addColumnBefore),
  deleteRow: table(deleteRow),
  deleteColumn: table(deleteColumn),
  deleteTable: deleteTable as Command,
} satisfies Record<string, Command>;

/** The system notes app's shortcuts on the Mac; Ctrl takes the place of Command elsewhere. */
export const editingKeymap: Record<string, Command> = {
  'Mod-z': commands.undo,
  'Shift-Mod-z': commands.redo,
  'Mod-y': commands.redo,
  'Mod-b': commands.bold,
  'Mod-i': commands.italic,
  'Shift-Mod-t': commands.title,
  'Shift-Mod-h': commands.subject,
  'Shift-Mod-b': commands.body,
  'Shift-Mod-7': commands.bulletList,
  'Shift-Mod-9': commands.orderedList,
  'Shift-Mod-l': commands.taskList,
  'Shift-Mod-u': commands.checked,
  'Alt-Mod-t': commands.table,
  'Alt-Mod-ArrowUp': commands.addRowBefore,
  'Alt-Mod-ArrowDown': commands.addRow,
  'Alt-Mod-ArrowLeft': commands.addColumnBefore,
  'Alt-Mod-ArrowRight': commands.addColumn,
  'Mod-]': commands.indent,
  'Mod-[': commands.outdent,
  Enter: splitLine,
  Backspace: chainCommands(clearFormat, deletePicture('nodeBefore'), baseKeymap.Backspace!),
  Delete: chainCommands(deletePicture('nodeAfter'), baseKeymap.Delete!),
  Tab: chainCommands(goToNextCell(1), commands.indent),
  'Shift-Tab': chainCommands(goToNextCell(-1), commands.outdent),
};
