// The buttons of the note editor, for the bars and the selection menu memo mode also uses.
import { isInTable } from '@tiptap/pm/tables';
import type { Command, EditorState } from '@tiptap/pm/state';
import type { ReactNode } from 'react';
import { chooseFiles, openLinkEditor } from '../memo/barHost';
import { MEMO_ICONS } from '../memo/icons';
import type { MemoBarItem } from '../memo/KeyboardBar';
import { noteBarMenu } from './barMenu';
import { commands } from './commands';
import { NOTE_ICONS } from './icons';
import type { NoteLabels } from './labels';
import type { NoteHandle } from './note';
import { schema, type Kind } from './schema';

type Item = MemoBarItem<NoteHandle>;

/** The keys that do the same as a button (`editingKeymap`, and Shift-Mod-A of the editor). */
const SHORTCUTS: Readonly<Record<string, string>> = {
  bold: 'Mod-b',
  italic: 'Mod-i',
  title: 'Shift-Mod-t',
  heading: 'Shift-Mod-h',
  body: 'Shift-Mod-b',
  bulletList: 'Shift-Mod-7',
  orderedList: 'Shift-Mod-9',
  checklist: 'Shift-Mod-l',
  indent: 'Mod-]',
  outdent: 'Mod-[',
  table: 'Alt-Mod-t',
  addRow: 'Alt-Mod-ArrowDown',
  addColumn: 'Alt-Mod-ArrowRight',
  photo: 'Shift-Mod-a',
  undo: 'Mod-z',
  redo: 'Shift-Mod-z',
};

/** How an entry looks in a menu (note.css). */
const LOOKS: Readonly<Record<string, string>> = {
  title: 'rcm-bar-item--title',
  heading: 'rcm-bar-item--heading',
  bold: 'rcm-bar-item--bold',
  italic: 'rcm-bar-item--italic',
  deleteTable: 'rcm-bar-item--danger',
};

const kindOf = (state: EditorState) => state.selection.$from.parent.attrs.kind as Kind | undefined;

function marked(state: EditorState, name: 'strong' | 'em'): boolean {
  const { $from, from, to, empty } = state.selection;
  const type = schema.marks[name]!;
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

function item(
  id: string,
  label: string,
  icon: ReactNode,
  command: Command,
  extra: Pick<Item, 'isActive' | 'isDisabled' | 'isHidden'> = {},
): Item {
  return {
    id,
    label,
    icon,
    shortcut: SHORTCUTS[id],
    className: LOOKS[id],
    run: (note) => {
      note.view.focus();
      command(note.view.state, note.view.dispatch, note.view);
    },
    ...extra,
  };
}

const style = (id: string, label: string, icon: ReactNode, command: Command, kind: Kind): Item =>
  item(id, label, icon, command, { isActive: (note) => kindOf(note.view.state) === kind });

const mark = (
  id: string,
  label: string,
  icon: ReactNode,
  command: Command,
  name: 'strong' | 'em',
) => item(id, label, icon, command, { isActive: (note) => marked(note.view.state, name) });

const inTable = (id: string, label: string, icon: ReactNode, command: Command): Item =>
  item(id, label, icon, command, { isHidden: (note) => !isInTable(note.view.state) });

/** Builders of the built-in note items. */
export const noteBarItems = {
  bold: (l: NoteLabels) => mark('bold', l.bold, MEMO_ICONS.bold, commands.bold, 'strong'),
  italic: (l: NoteLabels) => mark('italic', l.italic, MEMO_ICONS.italic, commands.italic, 'em'),
  /** Shown only with `links`. */
  link: (l: NoteLabels): Item => ({
    id: 'link',
    label: l.link,
    icon: MEMO_ICONS.link,
    run: openLinkEditor,
    isActive: (note) => note.link?.isLinked() ?? false,
    isHidden: (note) => !note.link,
  }),
  title: (l: NoteLabels) => style('title', l.title, NOTE_ICONS.title, commands.title, 'title'),
  heading: (l: NoteLabels) =>
    style('heading', l.heading, MEMO_ICONS.heading, commands.subject, 'heading'),
  body: (l: NoteLabels) => style('body', l.paragraph, MEMO_ICONS.paragraph, commands.body, 'body'),
  bulletList: (l: NoteLabels) =>
    style('bulletList', l.bulletList, MEMO_ICONS.bulletList, commands.bulletList, 'bullet'),
  orderedList: (l: NoteLabels) =>
    style('orderedList', l.orderedList, MEMO_ICONS.orderedList, commands.orderedList, 'number'),
  checklist: (l: NoteLabels) =>
    style('checklist', l.checklist, NOTE_ICONS.checklist, commands.taskList, 'check'),
  indent: (l: NoteLabels) => item('indent', l.indent, NOTE_ICONS.indent, commands.indent),
  outdent: (l: NoteLabels) => item('outdent', l.outdent, NOTE_ICONS.outdent, commands.outdent),
  table: (l: NoteLabels) =>
    item('table', l.table, NOTE_ICONS.table, commands.table, {
      isHidden: (note) => isInTable(note.view.state),
    }),
  addRow: (l: NoteLabels) => inTable('addRow', l.addRow, NOTE_ICONS.addRow, commands.addRow),
  addColumn: (l: NoteLabels) =>
    inTable('addColumn', l.addColumn, NOTE_ICONS.addColumn, commands.addColumn),
  deleteRow: (l: NoteLabels) =>
    inTable('deleteRow', l.deleteRow, NOTE_ICONS.deleteRow, commands.deleteRow),
  deleteColumn: (l: NoteLabels) =>
    inTable('deleteColumn', l.deleteColumn, NOTE_ICONS.deleteColumn, commands.deleteColumn),
  deleteTable: (l: NoteLabels) =>
    inTable('deleteTable', l.deleteTable, NOTE_ICONS.deleteTable, commands.deleteTable),
  photo: (l: NoteLabels): Item => ({
    id: 'photo',
    label: l.photo,
    icon: MEMO_ICONS.photo,
    shortcut: SHORTCUTS.photo,
    run: (note) => chooseFiles(note, (files) => void note.addPhotos(files)),
  }),
  /** A menu of the line styles and marks. */
  format: (l: NoteLabels): Item =>
    noteBarMenu({
      id: 'format',
      label: l.format,
      icon: NOTE_ICONS.format,
      items: build(l, ['title', 'heading', 'body', 'bold', 'italic', 'bulletList', 'orderedList']),
    }),
  /** A menu of the row and column actions, shown inside a table. */
  tableMenu: (l: NoteLabels): Item =>
    noteBarMenu({
      id: 'tableMenu',
      label: l.table,
      icon: NOTE_ICONS.table,
      items: build(l, ['addRow', 'addColumn', 'deleteRow', 'deleteColumn', 'deleteTable']),
    }),
  undo: (l: NoteLabels) => item('undo', l.undo, NOTE_ICONS.undo, commands.undo),
  redo: (l: NoteLabels) => item('redo', l.redo, NOTE_ICONS.redo, commands.redo),
};

type BuiltIn = keyof typeof noteBarItems;

function build(labels: NoteLabels, ids: BuiltIn[]): Item[] {
  return ids.map((id) => noteBarItems[id](labels));
}

/** Above the on-screen keyboard. */
export const noteKeyboardItems = (labels: NoteLabels): Item[] =>
  build(labels, [
    'format',
    'checklist',
    'table',
    'tableMenu',
    'photo',
    'outdent',
    'indent',
    'link',
    'undo',
    'redo',
  ]);

export const noteToolbarItems = noteKeyboardItems;

export const noteSelectionItems = (labels: NoteLabels): Item[] =>
  build(labels, ['bold', 'italic', 'link', 'heading', 'bulletList', 'orderedList', 'checklist']);
