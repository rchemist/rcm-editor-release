// The look of lines. What depends on neighbouring lines (title, numbering) arrives as decorations.
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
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

/** Where the pictures of a note come from; `src` in the document only names one. */
export interface ImageSource {
  /** Every `src` goes through it when given, so nothing is fetched that the host did not name. */
  resolveAsset: ResolveAsset | null;
  /** What to say in place of a picture that is not here yet. */
  missing: string;
}

/** Views still waiting for their picture, to be asked again when something arrives. */
export const waiting = new WeakMap<EditorView, Set<() => void>>();

const named = (src: unknown): src is string => typeof src === 'string' && src !== '';

export const imageView =
  (images: ImageSource): NodeViewConstructor =>
  (initial, view) => {
    let node = initial;
    const dom = document.createElement('figure');
    dom.className = 'photo';
    const img = document.createElement('img');
    img.draggable = false;
    const note = document.createElement('figcaption');
    dom.append(img, note);
    const set = waiting.get(view) ?? new Set();
    waiting.set(view, set);
    const resolve = createSourceResolver(() => images.resolveAsset, named);

    const load = () => {
      img.alt = node.attrs.alt as string;
      const src = node.attrs.src as string;
      // Without a resolver the address is the picture itself.
      if (!images.resolveAsset) {
        img.src = src;
        img.hidden = false;
        note.hidden = true;
        return;
      }
      resolve(src, (url, state) => {
        img.hidden = !url;
        note.hidden = Boolean(url);
        note.textContent = state === 'missing' ? images.missing : '';
        if (url) {
          if (img.getAttribute('src') !== url) img.src = url;
          set.delete(load);
        } else set.add(load);
      });
    };
    load();

    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        const changed = next.attrs.src !== node.attrs.src;
        node = next;
        if (changed) load();
        return true;
      },
      ignoreMutation: () => true,
      destroy() {
        set.delete(load);
      },
    };
  };
