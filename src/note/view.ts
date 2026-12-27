// The look of lines. What depends on neighbouring lines (title, numbering) arrives as decorations.
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin } from '@tiptap/pm/state';
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeViewConstructor,
} from '@tiptap/pm/view';
import { createSourceResolver, type ResolveAsset } from '../extensions/assetSource';
import { LIST_KINDS, lineDataset, nodes, type LineAttrs } from './schema';

interface LineSpec {
  title?: boolean;
  number?: number;
  position?: number;
  size?: number;
}

function lineDecorations(doc: PMNode): DecorationSet {
  const specs: { pos: number; node: PMNode; spec: LineSpec }[] = [];
  // Open lists by indent level: a shallower or unlisted line closes the deeper ones.
  const open: { kind: string; members: LineSpec[] }[] = [];
  const close = (from: number) => {
    for (const list of open.splice(from))
      for (const spec of list?.members ?? []) spec.size = list.members.length;
  };
  doc.forEach((node, pos, index) => {
    const spec: LineSpec = {};
    const { kind, indent } = node.attrs as LineAttrs;
    if (node.type !== nodes.line || !LIST_KINDS.includes(kind)) close(0);
    else {
      close(indent + 1);
      if (open[indent] && open[indent].kind !== kind) close(indent);
      const list = (open[indent] ??= { kind, members: [] });
      list.members.push(spec);
      spec.position = list.members.length;
      if (kind === 'number') spec.number = spec.position;
    }
    if (node.type !== nodes.line) return;
    if (index === 0 || kind === 'title') spec.title = true;
    specs.push({ pos, node, spec });
  });
  close(0);
  return DecorationSet.create(
    doc,
    specs.map(({ pos, node, spec }) => Decoration.node(pos, pos + node.nodeSize, {}, spec)),
  );
}

export const lineLooks = () =>
  new Plugin({
    props: { decorations: (state) => lineDecorations(state.doc) },
  });

export const lineView: NodeViewConstructor = (
  initial,
  view: EditorView,
  getPos,
  initialDecorations,
) => {
  let node = initial;
  const dom = document.createElement('div');
  const contentDOM = document.createElement('div');
  contentDOM.setAttribute('data-content', '');
  dom.append(contentDOM);
  let box: HTMLButtonElement | null = null;

  const toggle = () => {
    const pos = getPos();
    if (pos !== undefined && view.editable)
      view.dispatch(view.state.tr.setNodeAttribute(pos, 'checked', !node.attrs.checked));
  };
  const aria = (name: string, value: string | number | undefined) =>
    value === undefined ? dom.removeAttribute(name) : dom.setAttribute(name, String(value));

  // Attributes are patched in place: replacing the element would end a composition inside it.
  const render = (decorations: readonly Decoration[]) => {
    const spec: LineSpec = Object.assign({}, ...decorations.map((d) => d.spec as LineSpec));
    const attrs = node.attrs as LineAttrs;
    for (const [name, value] of Object.entries(lineDataset(attrs))) dom.setAttribute(name, value);
    dom.toggleAttribute('data-title', Boolean(spec.title));
    aria('data-number', spec.number);
    const listed = LIST_KINDS.includes(attrs.kind);
    const heading = spec.title || attrs.kind === 'heading';
    aria('role', heading ? 'heading' : listed ? 'listitem' : undefined);
    // The first line reads as the title whatever its kind, unless it was given a style of its own.
    aria(
      'aria-level',
      spec.title ? 1 : attrs.kind === 'heading' ? 2 : listed ? attrs.indent + 1 : undefined,
    );
    aria('aria-posinset', heading ? undefined : spec.position);
    aria('aria-setsize', heading ? undefined : spec.size);

    if (attrs.kind !== 'check') {
      box?.remove();
      box = null;
      return;
    }
    if (!box) {
      box = document.createElement('button');
      box.type = 'button';
      box.className = 'task-box';
      box.contentEditable = 'false';
      box.setAttribute('role', 'checkbox');
      // Keep focus (and the on-screen keyboard) where it is while the box is tapped.
      const keepFocus = (event: Event) => event.preventDefault();
      box.addEventListener('pointerdown', keepFocus);
      box.addEventListener('mousedown', keepFocus);
      box.addEventListener('click', (event) => {
        event.preventDefault();
        toggle();
      });
      dom.prepend(box);
    }
    box.setAttribute('aria-checked', String(attrs.checked));
    box.setAttribute('aria-label', node.textContent);
  };
  render(initialDecorations);

  return {
    dom,
    contentDOM,
    update(next, decorations) {
      if (next.type !== node.type) return false;
      node = next;
      render(decorations);
      return true;
    },
    stopEvent: (event) => box !== null && event.target === box,
    ignoreMutation: (mutation) => {
      if (mutation.type === 'selection') return false;
      if (mutation.type === 'attributes') return mutation.target === dom || mutation.target === box;
      // Our own adding and removing of the box.
      const changed = [...mutation.addedNodes, ...mutation.removedNodes];
      return (
        mutation.target === dom &&
        changed.every((n) => (n as Element).classList?.contains('task-box'))
      );
    },
  };
};

/**
 * A table in a box of its own, which scrolls sideways when the columns do not fit (`note.css`). The
 * element stays the same while the table changes: its scroll position and a composition in it live on.
 */
export const tableView: NodeViewConstructor = (initial) => {
  const dom = document.createElement('div');
  dom.className = 'tableWrapper';
  const table = document.createElement('table');
  const contentDOM = document.createElement('tbody');
  table.append(contentDOM);
  dom.append(table);
  const render = (node: PMNode) => {
    let columns = 0;
    node.forEach((row) => {
      let width = 0;
      row.forEach((cell) => void (width += cell.attrs.colspan as number));
      columns = Math.max(columns, width);
    });
    table.style.setProperty('--rcm-note-columns', String(columns));
  };
  render(initial);
  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== initial.type) return false;
      render(next);
      return true;
    },
    ignoreMutation: (mutation) =>
      mutation.type !== 'selection' && !contentDOM.contains(mutation.target),
  };
};

export interface NoteFile {
  src: string;
  name: string;
  type: string;
  size: string;
}
export interface NoteFileLook {
  icon?: Node | string;
  detail?: string;
  progress?: number;
  state?: 'missing';
}
export interface FileSource {
  describeFile?: (file: NoteFile) => NoteFileLook | null | undefined;
  onOpenFile?: (file: NoteFile) => void;
}

export const fileCards = new WeakMap<EditorView, Set<{ src(): string; refresh(): void }>>();

function formatSize(size: string): string {
  if (!/^\d+$/.test(size)) return '';
  let value = Number(size);
  for (const unit of ['B', 'KB', 'MB', 'GB']) {
    if (value < 1024 || unit === 'GB') {
      const shown = unit === 'B' ? String(Math.trunc(value)) : String(Math.round(value * 10) / 10);
      return `${shown} ${unit}`;
    }
    value /= 1024;
  }
  return '';
}

function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text);
    return [...segments].map((s) => s.segment);
  }
  return Array.from(text);
}

function defaultIcon(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M6 2h8l4 4v16H6z M14 2v4h4 M9 12h6 M9 16h6');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  svg.append(path);
  return svg;
}

export const fileView =
  (files: FileSource): NodeViewConstructor =>
  (initial, view) => {
    let node = initial;
    const dom = document.createElement('div');
    dom.className = 'file';
    dom.contentEditable = 'false';
    const iconBox = document.createElement('span');
    iconBox.className = 'file__icon';
    const nameBox = document.createElement('span');
    nameBox.className = 'file__name';
    const head = document.createElement('span');
    head.className = 'file__head';
    const tail = document.createElement('span');
    tail.className = 'file__tail';
    nameBox.append(head, tail);
    const detail = document.createElement('span');
    detail.className = 'file__detail';
    const progress = document.createElement('div');
    progress.className = 'file__progress';
    progress.setAttribute('role', 'progressbar');
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', '100');
    const fill = document.createElement('div');
    fill.className = 'file__progress-fill';
    progress.append(fill);
    dom.append(iconBox, nameBox, detail, progress);

    const file = (): NoteFile => ({
      src: node.attrs.src as string,
      name: node.attrs.name as string,
      type: node.attrs.type as string,
      size: node.attrs.size as string,
    });
    let icon: { shown: Node | string | undefined } | undefined;
    const render = () => {
      const look = files.describeFile?.(file()) ?? undefined;
      const name = (node.attrs.name as string).normalize('NFC');
      dom.title = name;
      const parts = graphemes(name);
      if (parts.length > 10) {
        head.textContent = parts.slice(0, -10).join('');
        tail.textContent = parts.slice(-10).join('');
      } else {
        head.textContent = name;
        tail.textContent = '';
      }
      // The same icon stays as it is while the progress moves.
      if (icon === undefined || look?.icon !== icon.shown) {
        icon = { shown: look?.icon };
        // A copy, as the host may give one element for several cards.
        if (look?.icon instanceof Node) iconBox.replaceChildren(look.icon.cloneNode(true));
        else if (typeof look?.icon === 'string') iconBox.textContent = look.icon;
        else iconBox.replaceChildren(defaultIcon());
      }
      detail.textContent = look?.detail ?? formatSize(node.attrs.size as string);
      detail.hidden = detail.textContent === '';
      if (look?.progress !== undefined && Number.isFinite(look.progress)) {
        const pct = Math.round(Math.min(1, Math.max(0, look.progress)) * 100);
        progress.hidden = false;
        progress.setAttribute('aria-valuenow', String(pct));
        fill.style.width = `${pct}%`;
      } else progress.hidden = true;
      if (look?.state === 'missing') dom.dataset.state = 'missing';
      else delete dom.dataset.state;
      if (files.onOpenFile) dom.setAttribute('role', 'button');
      else dom.removeAttribute('role');
      // In a note being written the editor has the focus, and Enter reaches it there.
      if (files.onOpenFile && !view.editable) dom.tabIndex = 0;
      else dom.removeAttribute('tabindex');
    };
    render();
    const card = { src: () => node.attrs.src as string, refresh: render };
    const set = fileCards.get(view) ?? new Set();
    fileCards.set(view, set);
    set.add(card);

    let down: { x: number; y: number } | null = null;
    let touched = false;
    dom.addEventListener('pointerdown', (event) => {
      touched = event.pointerType === 'touch';
      down = { x: event.clientX, y: event.clientY };
    });
    // A tap leaves focus, keyboard and selection where they are. ProseMirror selects on a mouse press.
    dom.addEventListener('mousedown', (event) => {
      if (touched) event.preventDefault();
    });
    dom.addEventListener('click', (event) => {
      event.preventDefault();
      const from = down;
      down = null;
      if (event.shiftKey) return;
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 5) return;
      files.onOpenFile?.(file());
    });
    dom.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || view.editable) return;
      event.preventDefault();
      files.onOpenFile?.(file());
    });
    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        node = next;
        render();
        return true;
      },
      stopEvent: (event) =>
        event.type === 'keydown' || (touched && /^(?:mouse|touch|click)/.test(event.type)),
      ignoreMutation: () => true,
      destroy() {
        set.delete(card);
      },
    };
  };

/** Where the pictures of a note come from; `src` in the document only names one. */
export interface ImageSource {
  /** Every `src` goes through it when given, so nothing is fetched that the host did not name. */
  resolveAsset: ResolveAsset | null;
  /** What to say in place of a picture that is not here yet. */
  missing: string;
}

/** Views still waiting for their picture, to be asked again when something arrives. */
export const waiting = new WeakMap<EditorView, Set<WaitingPicture>>();

interface WaitingPicture {
  src(): string;
  load(): void;
}

const named = (src: unknown): src is string => typeof src === 'string' && src !== '';

/** What the host draws in place of a picture. */
export interface PictureView {
  /** Put inside an element of the editor's, which shows the selection. */
  dom: HTMLElement;
  /**
   * The block names another picture. True only when it is still the same thing to the host: the editor
   * also offers the pictures of neighbouring blocks when blocks come and go.
   */
  update(src: string): boolean;
  /** Enter on the selected block. */
  open?(): void;
  /** The note stopped being writable, or is writable again. */
  setReadOnly(on: boolean): void;
  /** Can come after another view was asked for, which may have been given the same `dom`. */
  destroy(): void;
}

export interface PictureViewContext {
  readOnly: boolean;
  /** Select the block, as a press on a photo does. */
  select(): void;
  /** Delete the block, as one undo step. Nothing in a note that cannot be written. */
  remove(): void;
}

export interface PictureSource {
  pictureView?: (src: string, at: PictureViewContext) => PictureView | null;
  /** A pointer went down inside a view of the host's. */
  onPointerDown?: (id: number) => void;
  /** What these pointers were down in is gone, and their end may not be told. */
  onPointersLost?: (ids: Iterable<number>) => void;
  /** Delete the block at `pos`. */
  remove?: (pos: number) => void;
}

interface PictureBlock {
  readonly dom: HTMLElement;
  src(): string;
  refresh(): void;
  /** False when the host does not draw it, or has nothing to open. */
  open(): boolean;
  followEditable(): void;
}

/** The top-level pictures on screen, when the host may draw them. */
export const pictureBlocks = new WeakMap<EditorView, Set<PictureBlock>>();

/** Whether an event or a focus belongs to what the host draws. */
export const inPictureView = (target: EventTarget | null): boolean =>
  Boolean((target as Element | null)?.closest?.('.picture-view'));

/**
 * Keeps the text in view where it is when `dom` grows or shrinks above it. Only when all of it is above:
 * one that is seen may be under a pen. Browsers with scroll anchoring do this themselves.
 */
function holdScroll(dom: HTMLElement): { measure(): void; stop(): void } | null {
  const page = dom.ownerDocument;
  if (typeof ResizeObserver === 'undefined' || 'overflowAnchor' in page.documentElement.style)
    return null;
  let height: number | null = null;
  const observer = new ResizeObserver(() => {
    const box = dom.getBoundingClientRect();
    const before = height;
    height = box.height;
    if (before === null || before === height || !dom.isConnected) return;
    let scroller = dom.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement;
    // What scrolls the page is measured against the window.
    const whole = !scroller || scroller === page.body || scroller === page.documentElement;
    const top = whole ? 0 : scroller!.getBoundingClientRect().top;
    if (box.top + before > top) return;
    const scrolled = whole ? page.scrollingElement : scroller;
    if (scrolled) scrolled.scrollTop += height - before;
  });
  observer.observe(dom);
  return {
    // ProseMirror holds the scroll itself for a change of the document.
    measure: () => void (height = dom.getBoundingClientRect().height),
    stop: () => observer.disconnect(),
  };
}

export const imageView =
  (images: ImageSource, pictures?: PictureSource): NodeViewConstructor =>
  (initial, view, getPos) => {
    let node = initial;
    // In a table cell it stands in the text.
    const dom = document.createElement('figure');
    dom.className = initial.isInline ? 'photo photo--cell' : 'photo';
    const img = document.createElement('img');
    img.draggable = false;
    const note = document.createElement('figcaption');
    dom.append(img, note);
    const set = waiting.get(view) ?? new Set<WaitingPicture>();
    waiting.set(view, set);
    const resolve = createSourceResolver(() => images.resolveAsset, named);
    const source = () => node.attrs.src as string;

    /** What the host draws here; null for a photo. */
    let drawn: PictureView | null = null;
    /** The address was there, the picture was not. */
    let failed = false;
    const load = () => {
      if (drawn) return;
      img.alt = node.attrs.alt as string;
      const src = source();
      // Without a resolver the address is the picture itself.
      if (!images.resolveAsset) {
        img.src = src;
        img.hidden = false;
        note.hidden = true;
        return;
      }
      resolve(src, (url, state) => {
        if (drawn) return;
        img.hidden = !url;
        note.hidden = Boolean(url);
        note.textContent = state === 'missing' ? images.missing : '';
        if (url) {
          if (failed || img.getAttribute('src') !== url) img.src = url;
          failed = false;
          set.delete(picture);
        } else set.add(picture);
      });
    };
    const picture: WaitingPicture = { src: source, load };
    img.addEventListener('error', () => {
      if (drawn) return;
      failed = true;
      set.add(picture);
    });

    const pointers = new Set<number>();
    const lose = () => {
      if (pointers.size) pictures?.onPointersLost?.(pointers);
      pointers.clear();
    };

    let told = false;
    let scroll: ReturnType<typeof holdScroll> = null;
    const ask = () => {
      told = !view.editable;
      const here = () => (view.isDestroyed ? undefined : getPos());
      return (
        pictures?.pictureView?.(source(), {
          readOnly: told,
          select() {
            const pos = here();
            if (pos === undefined) return;
            view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
            if (view.editable) view.focus();
          },
          remove() {
            const pos = here();
            if (pos !== undefined && view.editable) pictures.remove?.(pos);
          },
        }) ?? null
      );
    };
    const show = (next: PictureView | null) => {
      const old = drawn;
      drawn = next;
      dom.classList.toggle('photo', !next);
      dom.classList.toggle('picture-view', Boolean(next));
      scroll?.stop();
      scroll = null;
      // ProseMirror makes the element draggable once this view is made. A stroke must not drag the block.
      delete (dom as Partial<HTMLElement>).draggable;
      if (next) {
        set.delete(picture);
        dom.draggable = false;
        Object.defineProperty(dom, 'draggable', {
          configurable: true,
          get: () => false,
          set: () => {},
        });
        dom.replaceChildren(next.dom);
        scroll = holdScroll(dom);
      } else {
        dom.draggable = true;
        dom.replaceChildren(img, note);
        load();
      }
      if (old) lose();
      old?.destroy();
    };
    const blocks = pictureBlocks.get(view) ?? new Set<PictureBlock>();
    const block: PictureBlock = {
      dom,
      src: source,
      refresh() {
        if (drawn?.update(source())) return;
        const next = ask();
        if (next || drawn) show(next);
      },
      open() {
        if (!drawn?.open) return false;
        drawn.open();
        return true;
      },
      followEditable() {
        if (!drawn || told === !view.editable) return;
        told = !view.editable;
        drawn.setReadOnly(told);
      },
    };
    if (pictures?.pictureView) {
      pictureBlocks.set(view, blocks.add(block));
      dom.addEventListener(
        'pointerdown',
        ({ pointerId }) => {
          if (!drawn) return;
          pointers.add(pointerId);
          pictures.onPointerDown?.(pointerId);
        },
        true,
      );
      // Something inside that can be dragged by itself, such as a link, stays where it is.
      dom.addEventListener('dragstart', (event) => void (drawn && event.preventDefault()));
    }
    const first = ask();
    if (first) show(first);
    else load();

    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        if (next.attrs.src === node.attrs.src) {
          node = next;
          return true;
        }
        if (drawn) {
          if (!drawn.update(next.attrs.src as string)) return false;
          node = next;
          scroll?.measure();
          return true;
        }
        node = next;
        const now = ask();
        if (now) show(now);
        else load();
        return true;
      },
      // Files and blocks dropped on it are the editor's; all else that happens inside is the host's.
      stopEvent: (event) =>
        drawn !== null && !/^(?:drag(?:enter|over|leave|end)|drop)$/.test(event.type),
      ignoreMutation: () => true,
      destroy() {
        set.delete(picture);
        blocks.delete(block);
        scroll?.stop();
        lose();
        drawn?.destroy();
      },
    };
  };
