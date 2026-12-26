// Note mode playground and e2e host. A second Y.Doc in the page stands in for another device.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Y from 'yjs';
import { NoteEditor } from '@rchemist/editor/note';
import type { NoteHandle } from '@rchemist/editor/note';
import '../../../../src/styles/tokens.css';
import '../../../../src/styles/upload.css';
import '../../../../src/styles/memo.css';
import '../../../../src/styles/note.css';

declare global {
  interface Window {
    /** Note playground test hook (e2e). */
    __rcmNote?: {
      note: NoteHandle;
      /** The other device appends to a line, or writes before its text. */
      remote(line: number, text: string, atStart?: boolean): void;
      xml(): string;
    };
  }
}

const doc = new Y.Doc();
const body = doc.getXmlFragment('body');
const other = new Y.Doc();
let opened: NoteHandle | null = null;
const RELAY = Symbol('relay');
doc.on('update', (update: Uint8Array) => Y.applyUpdate(other, update, RELAY));
other.on('update', (update: Uint8Array, origin: unknown) => {
  if (origin !== RELAY) opened?.receive(update);
});

const hook = (note: NoteHandle | null) => {
  opened = note;
  if (!note) return void delete window.__rcmNote;
  window.__rcmNote = {
    note,
    remote(line, text, atStart = false) {
      const element = other.getXmlFragment('body').get(line) as Y.XmlElement;
      const ytext = element.get(0) as Y.XmlText;
      ytext.insert(atStart ? 0 : ytext.length, text);
    },
    xml: () => body.toString(),
  };
};

const query = new URLSearchParams(location.search);
/** `?links`: links on, made of what is typed. */
const links = query.has('links') ? { links: true, autoLink: true } : {};

/** `?header`: the toolbar in the app's own header, whose blur moves the origin of fixed boxes. */
function WithHeader() {
  const [header, setHeader] = useState<HTMLElement | null>(null);
  return (
    <>
      <header
        ref={setHeader}
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          margin: '0 40px',
          backdropFilter: 'blur(8px)',
        }}
      />
      <NoteEditor body={body} onNote={hook} toolbarContainer={header} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {query.has('header') ? <WithHeader /> : <NoteEditor body={body} onNote={hook} {...links} />}
  </StrictMode>,
);
