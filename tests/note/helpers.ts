import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import * as Y from 'yjs';
import { nodes, openNote, type Clock, type NoteOptions } from '../../src/note';

export const BODY = 'body';

export function fakeClock() {
  let now = 0;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    set(run: () => void, ms: number) {
      timers.set(++next, { at: now + ms, run });
      return next;
    },
    clear: (handle: unknown) => void timers.delete(handle as number),
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const due = [...timers]
          .filter(([, t]) => t.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
      }
      now = until;
    },
  } satisfies Clock & { advance(ms: number): void };
}

/** A Y.Doc holding body lines, each with its text object, as the editor writes them. */
export function noteDoc(
  clientID: number,
  ...lines: (string | [kind: string, text: string])[]
): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  doc.getXmlFragment(BODY).insert(
    0,
    lines.map((line) => {
      const [kind, text] = typeof line === 'string' ? ['body', line] : line;
      const element = new Y.XmlElement('line');
      element.setAttribute('kind', kind);
      element.setAttribute('indent', 0 as unknown as string);
      element.setAttribute('checked', false as unknown as string);
      element.insert(0, [new Y.XmlText(text)]);
      return element;
    }),
  );
  return doc;
}

export function copyOf(doc: Y.Doc, clientID: number): Y.Doc {
  const copy = new Y.Doc();
  copy.clientID = clientID;
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  return copy;
}

export function open(doc: Y.Doc, options: NoteOptions = {}) {
  const clock = fakeClock();
  const mount = document.body.appendChild(document.createElement('div'));
  const note = openNote(mount, doc.getXmlFragment(BODY), { clock, ...options });
  return { note, view: note.view, doc, clock };
}

export const texts = (view: EditorView) =>
  view.state.doc.content.content.map((node) => node.textContent);

/** Position in the text block holding `needle`, right after it. */
export function after(view: EditorView, needle: string): number {
  let at: number | undefined;
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.text!.includes(needle))
      at = pos + node.text!.indexOf(needle) + needle.length;
  });
  if (at === undefined) throw new Error(`no ${needle}`);
  return at;
}

export const cursor = (view: EditorView, from: number, to = from) =>
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
export const typeAfter = (view: EditorView, needle: string, text: string) =>
  view.dispatch(view.state.tr.insertText(text, after(view, needle)));

export function textblocks(view: EditorView) {
  const found: { pos: number; size: number; line: boolean; index: number }[] = [];
  view.state.doc.descendants((node, pos, parent, index) => {
    if (!node.isTextblock) return true;
    found.push({
      pos,
      size: node.content.size,
      line: node.type === nodes.line,
      index: parent === view.state.doc ? index : -1,
    });
    return false;
  });
  return found;
}

/** Give both sides what the other had, through the path the app uses. */
export function exchange(a: ReturnType<typeof open>, b: ReturnType<typeof open>) {
  const [fromA, fromB] = [Y.encodeStateAsUpdate(a.doc), Y.encodeStateAsUpdate(b.doc)];
  a.note.receive(fromB);
  b.note.receive(fromA);
  a.note.flush();
  b.note.flush();
}
