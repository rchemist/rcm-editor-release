// Pictures the host draws itself (`pictureView`).
import { NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { nodes, QUIET_MS, type NoteOptions, type PictureViewContext } from '../../src/note';
import { BODY, copyOf, noteDoc, open, texts, typeAfter } from './helpers';

afterEach(() => document.body.replaceChildren());

function image(doc: Y.Doc, at: number, src: string) {
  const element = new Y.XmlElement('image');
  element.setAttribute('src', src);
  element.setAttribute('alt', '');
  doc.getXmlFragment(BODY).insert(at, [element]);
}

/** A host that draws `strip...`; the part before `/` names the paper. */
function host(draws = (src: string) => src.startsWith('strip')) {
  const log: string[] = [];
  const at: PictureViewContext[] = [];
  let made = 0;
  const pictureView: NoteOptions['pictureView'] = (src, context) => {
    log.push(`ask ${src}${context.readOnly ? ' readOnly' : ''}`);
    if (!draws(src)) return null;
    at.push(context);
    const id = ++made;
    const dom = document.createElement('div');
    dom.dataset.strip = String(id);
    dom.append(document.createElement('input'));
    return {
      dom,
      update(next) {
        log.push(`${id} update ${next}`);
        return next.split('/')[0] === src.split('/')[0];
      },
      open: () => void log.push(`${id} open`),
      setReadOnly: (on) => void log.push(`${id} readOnly ${on}`),
      destroy: () => void log.push(`${id} destroy`),
    };
  };
  return { log, at, pictureView };
}

function start(srcs: string[], options: NoteOptions = {}, draws?: (src: string) => boolean) {
  const doc = noteDoc(1, 'title', 'below');
  srcs.forEach((src, i) => image(doc, 1 + i, src));
  const its = host(draws);
  const opened = open(doc, { pictureView: its.pictureView, ...options });
  return { ...opened, ...its };
}
const strips = (view: EditorView) =>
  [...view.dom.querySelectorAll<HTMLElement>('.picture-view > [data-strip]')].map(
    (el) => el.dataset.strip,
  );
const pointer = (target: EventTarget, type: string, pointerId = 1) =>
  target.dispatchEvent(
    Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true }), { pointerId }),
  );
/** The other device writes at the start of the note. */
function arrives(note: ReturnType<typeof open>['note'], doc: Y.Doc, text: string) {
  const other = copyOf(doc, 9);
  ((other.getXmlFragment(BODY).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, text);
  note.receive(Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)));
}
const setSrc = (view: EditorView, pos: number, src: string) =>
  view.dispatch(view.state.tr.setNodeAttribute(pos, 'src', src));
/** Where the first block after the title stands. */
const FIRST = 7;

describe('what is drawn', () => {
  it('asks for top-level pictures and leaves the rest photos', () => {
    const { view, log } = start(['strip1', 'photo']);
    expect(log).toEqual(['ask strip1', 'ask photo']);
    expect(strips(view)).toEqual(['1']);
    expect(view.dom.querySelectorAll('.photo img')).toHaveLength(1);
  });

  it('does not ask for a picture in a table cell', () => {
    const { view, log } = start([]);
    const cell = nodes.table_cell.create(null, nodes.cell_image.create({ src: 'strip1' }));
    const table = nodes.table.create(null, nodes.table_row.create(null, cell));
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, table));
    expect(view.dom.querySelectorAll('.photo--cell')).toHaveLength(1);
    expect(log).toEqual([]);
  });

  it('writes nothing', () => {
    const doc = noteDoc(1, 'title');
    image(doc, 1, 'strip1');
    let writes = 0;
    doc.on('update', () => writes++);
    const { pictureView } = host();
    const { note } = open(doc, { pictureView });
    note.refreshPictureViews();
    note.destroy();
    expect(writes).toBe(0);
  });

  it('keeps the view while the paper is the same, and else makes the new one first', () => {
    const { view, log } = start(['strip1/a']);
    log.length = 0;
    setSrc(view, FIRST, 'strip1/b');
    expect(log).toEqual(['1 update strip1/b']);
    expect(strips(view)).toEqual(['1']);
    log.length = 0;
    setSrc(view, FIRST, 'strip2/a');
    expect(log).toEqual(['1 update strip2/a', 'ask strip2/a', '1 destroy']);
    expect(strips(view)).toEqual(['2']);
  });

  it('turns a photo into a view and back when the block names another picture', () => {
    const { view } = start(['photo']);
    setSrc(view, FIRST, 'strip1');
    expect(strips(view)).toEqual(['1']);
    setSrc(view, FIRST, 'photo');
    expect(strips(view)).toEqual([]);
    expect(view.dom.querySelector('.photo img')?.getAttribute('src')).toBe('photo');
  });

  it('keeps each view with its block when a block above goes', () => {
    const { view } = start(['strip1', 'strip2']);
    const second = view.dom.querySelector('[data-strip="2"]');
    view.dispatch(view.state.tr.delete(FIRST, FIRST + 1));
    expect(strips(view)).toEqual(['2']);
    expect(view.dom.querySelector('[data-strip]')).toBe(second);
  });
});

describe('refreshPictureViews', () => {
  it('asks again for the pictures named, both ways', () => {
    const known = new Set<string>();
    const { note, view, log } = start(['one', 'two'], {}, (src) => known.has(src));
    known.add('one').add('two');
    log.length = 0;
    note.refreshPictureViews('two');
    expect(log).toEqual(['ask two']);
    note.refreshPictureViews();
    expect(strips(view)).toEqual(['2', '1']);
    log.length = 0;
    note.refreshPictureViews();
    expect(log).toEqual(['2 update one', '1 update two']);
  });

  it('keeps a selected block selected', () => {
    let known = false;
    const { note, view } = start(['one'], {}, () => known);
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, FIRST)));
    known = true;
    note.refreshPictureViews();
    expect(view.dom.querySelector('.picture-view.ProseMirror-selectednode')).not.toBeNull();
  });
});

describe('the block', () => {
  it('is selected and removed for the host, removal being one step of undo', () => {
    const { note, view, at } = start(['strip1']);
    at[0]!.select();
    expect((view.state.selection as NodeSelection).node?.attrs.src).toBe('strip1');
    typeAfter(view, 'below', '!');
    at[0]!.remove();
    expect(strips(view)).toEqual([]);
    typeAfter(view, 'below!', '?');
    view.someProp('handleKeyDown', (f) =>
      f(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })),
    );
    expect(texts(view).at(-1)).toBe('below!');
    expect(view.dom.querySelector('.picture-view')).toBeNull();
    view.someProp('handleKeyDown', (f) =>
      f(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })),
    );
    expect(view.dom.querySelector('.picture-view')).not.toBeNull();
    expect(texts(view).at(-1)).toBe('below!');
    // The view it was made for is gone.
    at[0]!.remove();
    expect(view.dom.querySelector('.picture-view')).not.toBeNull();
    note.destroy();
    at.at(-1)!.remove();
  });

  it('opens on Enter', () => {
    const { view, log, at } = start(['strip1']);
    at[0]!.select();
    const enter = new KeyboardEvent('keydown', { key: 'Enter' });
    expect(view.someProp('handleKeyDown', (f) => f(view, enter))).toBe(true);
    expect(log.at(-1)).toBe('1 open');
    expect(texts(view)).toHaveLength(3);
  });
});

describe('a note that cannot be written', () => {
  it('says so to a view made in it, and removes nothing', () => {
    const { view, log, at } = start(['strip1'], { readOnly: true });
    expect(log).toEqual(['ask strip1 readOnly']);
    at[0]!.remove();
    expect(strips(view)).toEqual(['1']);
  });

  it('tells the views when another device locks it', () => {
    const { note, view, doc, clock, log } = start(['strip1']);
    const other = copyOf(doc, 9);
    other.getXmlFragment(BODY).push([new Y.XmlElement('later')]);
    log.length = 0;
    note.receive(Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)));
    clock.advance(QUIET_MS);
    expect(note.readOnly).not.toBeNull();
    expect(log).toEqual(['1 readOnly true']);
    expect(strips(view)).toEqual(['1']);
  });
});

describe('a pointer down in a view', () => {
  it('holds what other devices write until it is lifted', () => {
    const { note, view, doc, clock } = start(['strip1']);
    const dom = view.dom.querySelector('[data-strip]')!;
    pointer(dom, 'pointerdown', 1);
    pointer(dom, 'pointerdown', 2);
    arrives(note, doc, 'new ');
    clock.advance(60_000);
    note.flush();
    expect(texts(view)[0]).toBe('title');
    pointer(dom, 'pointerup', 1);
    clock.advance(60_000);
    expect(texts(view)[0]).toBe('title');
    pointer(document.body, 'pointercancel', 2);
    clock.advance(QUIET_MS);
    expect(texts(view)[0]).toBe('new title');
  });

  it('stops what was already on its way', () => {
    const { note, view, doc, clock } = start(['strip1']);
    typeAfter(view, 'below', '!');
    view.dom.dispatchEvent(new Event('input'));
    arrives(note, doc, 'new ');
    clock.advance(QUIET_MS - 1);
    pointer(view.dom.querySelector('[data-strip]')!, 'pointerdown');
    clock.advance(60_000);
    expect(texts(view)[0]).toBe('title');
  });

  it('holds nothing any more once its block is gone', () => {
    const { note, view, doc, clock, at } = start(['strip1']);
    pointer(view.dom.querySelector('[data-strip]')!, 'pointerdown');
    arrives(note, doc, 'new ');
    at[0]!.remove();
    clock.advance(QUIET_MS);
    expect(texts(view)[0]).toBe('new title');
  });

  it('holds a locked note as well', () => {
    const { note, view, doc, clock } = start(['strip1'], { readOnly: true });
    const dom = view.dom.querySelector('[data-strip]')!;
    pointer(dom, 'pointerdown');
    arrives(note, doc, 'new ');
    clock.advance(60_000);
    expect(texts(view)[0]).toBe('title');
    pointer(dom, 'pointerup');
    clock.advance(1);
    expect(texts(view)[0]).toBe('new title');
  });

  it('holds nothing on a photo', () => {
    const { note, view, doc, clock } = start(['photo']);
    pointer(view.dom.querySelector('.photo')!, 'pointerdown');
    arrives(note, doc, 'new ');
    clock.advance(QUIET_MS);
    expect(texts(view)[0]).toBe('new title');
  });
});

it('a word composed in a field of the host is no composition of the note', () => {
  const { note, view, doc, clock } = start(['strip1']);
  view.dom
    .querySelector('input')!
    .dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  arrives(note, doc, 'new ');
  clock.advance(0);
  expect(texts(view)[0]).toBe('new title');
});
