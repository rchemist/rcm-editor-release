// Note mode playground and e2e host. A second Y.Doc in the page stands in for another device.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Y from 'yjs';
import { NoteEditor } from '@rchemist/editor/note';
import {
  noteSelectionItems,
  resolveNoteLabels,
  type NoteHandle,
  type NoteMark,
  type NoteSelectionItem,
  type PictureView,
  type PictureViewContext,
} from '@rchemist/editor/note';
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
      /** `?comments`: the ids of the last press on a mark. */
      pressed?: string[];
      /** `?files`: what the uploader got, and the names of the files that were not taken. */
      uploaded: { name: string; type: string }[];
      rejected: string[];
      /** `&slow`: ends the last upload. */
      finish?: () => void;
      /** `?blocks`: files handed to `onFiles`, and the last `insert` callback. */
      blockFiles?: { name: string; type: string }[];
      blockInsert?: (files: { src: string; name: string; type: string; size: string }[]) => boolean;
      /** `?blocks`: srcs passed to `onOpenFile`. */
      opened?: string[];
      /** `?pictures`: what the views of the host's were told, and the last context given. */
      strips?: string[];
      strip?: PictureViewContext;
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
    uploaded: [],
    rejected: [],
    blockFiles: [],
    opened: [],
  };
};

const query = new URLSearchParams(location.search);
/** `?links`: links on, made of what is typed. */
const links = query.has('links') ? { links: true, autoLink: true } : {};

/** `?comments`: marks made from the selection menu, `&readonly` in a note that cannot be written. */
function WithComments() {
  const [marks, setMarks] = useState<NoteMark[]>([]);
  const comment: NoteSelectionItem = {
    id: 'comment',
    label: '댓글',
    readOnly: true,
    run(note) {
      const range = note.selectionRange();
      if (range) setMarks((all) => [...all, { id: `c${all.length + 1}`, ...range }]);
    },
  };
  return (
    <NoteEditor
      body={body}
      onNote={hook}
      readOnly={query.has('readonly')}
      marks={marks}
      onMarksChange={(changed) =>
        setMarks((all) => all.map((mark) => changed.find(({ id }) => id === mark.id) ?? mark))
      }
      onMarkPress={(ids) => void (window.__rcmNote!.pressed = ids)}
      selectionMenuItems={[...noteSelectionItems(resolveNoteLabels()), comment]}
    />
  );
}

const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="teal"/></svg>',
)}`;
/** `?files`: an uploader that stores nothing, and a host that is told what is no
 * picture. `&shown`: pictures are 800 by 400. */
const WithFiles = () => (
  <NoteEditor
    body={body}
    onNote={hook}
    uploadImage={async ({ name, type }) => {
      const { uploaded } = window.__rcmNote!;
      uploaded.push({ name, type });
      const id = `picture${uploaded.length}`;
      if (query.has('slow')) await new Promise<void>((end) => (window.__rcmNote!.finish = end));
      return id;
    }}
    resolveAsset={() => (query.has('shown') ? PICTURE : null)}
    onFilesRejected={(files) => void window.__rcmNote!.rejected.push(...files.map((f) => f.name))}
  />
);

/** `?blocks`: file cards handed to the host, described and opened by it. */
const WithBlocks = () => (
  <NoteEditor
    body={body}
    onNote={hook}
    onFiles={(files, insert) => {
      const hook = window.__rcmNote!;
      hook.blockFiles = files.map((f) => ({ name: f.name, type: f.type }));
      hook.blockInsert = insert;
    }}
    describeFile={(file) =>
      file.src === 'missing1'
        ? { state: 'missing' }
        : { detail: `host ${file.name}`, progress: 0.5 }
    }
    onOpenFile={(file) => void window.__rcmNote!.opened!.push(file.src)}
  />
);

/** `?pictures`: the host draws every picture named `strip...`: a sheet to write on, and a field. */
function strip(src: string, at: PictureViewContext): PictureView | null {
  if (!src.startsWith('strip')) return null;
  const { strips = [] } = window.__rcmNote ?? {};
  if (window.__rcmNote) window.__rcmNote.strip = at;
  const dom = document.createElement('div');
  const sheet = document.createElement('canvas');
  sheet.dataset.testid = 'sheet';
  sheet.tabIndex = -1;
  sheet.style.cssText = 'display:block;width:100%;height:120px;touch-action:none;background:#eee';
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
    sheet.addEventListener(type, () => strips.push(type));
  sheet.addEventListener('pointerdown', () => sheet.focus({ preventScroll: true }));
  const field = document.createElement('input');
  field.dataset.testid = 'field';
  dom.append(sheet, field);
  const paper = src.split('/')[0];
  return {
    dom,
    update: (next) => next.split('/')[0] === paper,
    open: () => void strips.push(`open ${src}`),
    setReadOnly: (on) => void strips.push(`readOnly ${on}`),
    destroy: () => void strips.push('destroy'),
  };
}
const WithPictures = () => (
  <NoteEditor
    body={body}
    onNote={(note) => {
      hook(note);
      if (note) window.__rcmNote!.strips = [];
    }}
    pictureView={strip}
    uploadImage={async () => 'photo1'}
    resolveAsset={() => PICTURE}
  />
);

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

if (query.has('readonly')) {
  body.insert(
    0,
    Array.from({ length: 60 }, (_, i) => {
      const line = new Y.XmlElement('line');
      line.insert(0, [new Y.XmlText(`여기 ${i}`)]);
      return line;
    }),
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {query.has('pictures') ? (
      <WithPictures />
    ) : query.has('blocks') ? (
      <WithBlocks />
    ) : query.has('comments') ? (
      <WithComments />
    ) : query.has('files') ? (
      <WithFiles />
    ) : query.has('header') ? (
      <WithHeader />
    ) : (
      <NoteEditor body={body} onNote={hook} {...links} />
    )}
  </StrictMode>,
);
