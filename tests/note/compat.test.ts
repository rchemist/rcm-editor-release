// @vitest-environment jsdom
/// <reference types="node" />
// The fixture was written by the notes app's own editor module, with the edits of `write` below.
import { afterEach, describe, expect, it } from 'vitest';
import { Selection } from '@tiptap/pm/state';
import * as Y from 'yjs';
import { commands, insertImage, openNote, splitLine } from '../../src/note';
import fixture from './fixtures/notes-app.json';

afterEach(() => document.body.replaceChildren());

type View = ReturnType<typeof openNote>['view'];
function write(view: View) {
  const c = commands;
  const split = splitLine;
  const run = (cmd: typeof splitLine) => cmd(view.state, view.dispatch, view);
  const type = (text: string) => view.dispatch(view.state.tr.insertText(text));
  type('장보기 목록');
  run(split);
  run(c.subject);
  type('이번 주');
  run(split);
  run(c.body);
  type('굵게 ');
  run(c.bold);
  type('중요');
  run(c.bold);
  run(c.italic);
  type(' 기울임');
  run(c.italic);
  run(split);
  run(c.bulletList);
  type('우유');
  run(split);
  run(c.indent);
  type('저지방');
  run(split);
  run(c.outdent);
  run(c.orderedList);
  type('계란');
  run(split);
  run(c.taskList);
  type('빵 사기');
  run(c.checked);
  run(split);
  type('잼');
  run(split);
  run(c.body);
  run(c.table);
  type('칸');
  view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
  insertImage('ab'.repeat(32), '')(view.state, view.dispatch);
  type('끝');
}
const mount = () => document.body.appendChild(document.createElement('div'));
const doc = (client: number) => Object.assign(new Y.Doc(), { clientID: client });
const stored = Uint8Array.from(Buffer.from(fixture.update, 'base64'));

describe('files of the notes app', () => {
  it('writes the same bytes for the same edits', () => {
    const mine = doc(11);
    write(openNote(mount(), mine.getXmlFragment('body')).view);
    expect(mine.getXmlFragment('body').toString()).toBe(fixture.xml);
    expect(Buffer.from(Y.encodeStateAsUpdate(mine)).toString('base64')).toBe(fixture.update);
  });

  it.each([false, true])('opens one without writing (links: %s)', (links) => {
    const theirs = doc(12);
    Y.applyUpdate(theirs, stored);
    let updates = 0;
    theirs.on('update', () => updates++);
    const note = openNote(mount(), theirs.getXmlFragment('body'), { links });
    expect(note.readOnly).toBeNull();
    note.view.dispatch(note.view.state.tr.setSelection(Selection.atEnd(note.view.state.doc)));
    note.destroy();
    expect(updates).toBe(0);
    expect(theirs.clientID).toBe(12);
  });
});
