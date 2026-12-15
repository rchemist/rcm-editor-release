// Memo-mode image: one block node whose own inline content is the caption.
import { Node, mergeAttributes } from '@tiptap/core';
import type { Attribute } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { NodeView } from '@tiptap/pm/view';
import { parsePxInt, readStyle } from './cssLength';
import { createSourceResolver, subscribeAssets } from './image';
import type { AssetState, ResolveAsset } from './image';

/** Attributes of `insertImage` (and of an uploaded image). */
export interface MemoImageAttrs {
  src: string;
  alt?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface MemoImageOptions {
  /**
   * Display resolver for host srcs (`a_7f3k2m9x`, `local_<uuid>`, `asset:…`): the document keeps
   * `src` verbatim, the view shows the URL this returns (sync or promise). `null`/`undefined`
   * shows an empty box with `data-asset-state="missing"`.
   */
  resolveAsset: ResolveAsset | null;
  /**
   * Which srcs go through `resolveAsset`. Default: every non-empty src that is not an
   * `http:`, `https:`, `data:` or `blob:` URL.
   */
  isHostSrc: ((src: string) => boolean) | null;
  /** Marks allowed in the caption (space separated, must exist in the schema). */
  captionMarks: string;
  /** Hint shown in an empty caption while editing (`data-placeholder`). */
  captionPlaceholder: string;
  HTMLAttributes: Record<string, unknown>;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    memoImage: {
      /**
       * Inserts a memo image at the selection (an empty paragraph there is replaced).
       * `caption` is plain text; marks can be added afterwards.
       */
      insertImage: (attrs: MemoImageAttrs & { caption?: string }) => ReturnType;
    };
  }
}

const URL_SRC = /^(?:https?:|data:|blob:)/i;

/** Default host-src test: anything that is not a directly loadable URL. */
export function isHostImageSrc(src: string): boolean {
  return src !== '' && !URL_SRC.test(src);
}

function pxInt(name: 'width' | 'height'): Attribute {
  return {
    default: null,
    parseHTML: (element) => {
      const img = element.tagName === 'IMG' ? element : element.querySelector('img');
      if (!img) return null;
      return parsePxInt(img.getAttribute(name)) ?? parsePxInt(readStyle(img as HTMLElement, name));
    },
  };
}

function imgAttr(name: 'src' | 'alt'): Attribute {
  return {
    default: null,
    parseHTML: (element) => {
      const img = element.tagName === 'IMG' ? element : element.querySelector('img');
      const value = img?.getAttribute(name);
      return value == null || value === '' ? null : value;
    },
    // Rendered on the inner <img> by renderHTML.
    renderHTML: () => ({}),
  };
}

/** The `<img>` attributes of a memo image node. */
function imgAttributes(node: PMNode): Record<string, string> {
  const out: Record<string, string> = {};
  const { src, alt, width, height } = node.attrs as Record<string, unknown>;
  if (typeof src === 'string') out.src = src;
  if (typeof alt === 'string') out.alt = alt;
  if (typeof width === 'number') out.width = String(width);
  if (typeof height === 'number') out.height = String(height);
  return out;
}

/**
 * Memo image (`image`): a block whose inline content is the caption (marks
 * `bold italic underline link` by default). `src` is whatever the host stores — a URL or a host
 * id — and is shown through `resolveAsset`. HTML: `<figure data-type="image"><img…><figcaption>`.
 */
export const MemoImage = Node.create<MemoImageOptions>({
  name: 'image',
  group: 'block',
  content: 'text*',
  marks() {
    return this.options.captionMarks;
  },
  draggable: true,
  isolating: true,
  defining: true,
  selectable: true,

  addOptions() {
    return {
      resolveAsset: null,
      isHostSrc: null,
      captionMarks: 'bold italic underline link',
      captionPlaceholder: '',
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      src: imgAttr('src'),
      alt: imgAttr('alt'),
      width: pxInt('width'),
      height: pxInt('height'),
    };
  },

  parseHTML() {
    return [
      {
        tag: 'figure',
        getAttrs: (element) => (element.querySelector('img[src]') ? null : false),
        contentElement: (element) =>
          element.querySelector('figcaption') ?? element.ownerDocument.createElement('figcaption'),
      },
      { tag: 'img[src]' },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'figure',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { 'data-type': 'image' }),
      ['img', imgAttributes(node)],
      ['figcaption', 0],
    ];
  },

  addCommands() {
    return {
      insertImage:
        ({ caption, ...attrs }) =>
        ({ state, tr, dispatch }) => {
          const type = state.schema.nodes[this.name];
          if (!type || typeof attrs.src !== 'string' || attrs.src === '') return false;
          const node = type.create(attrs, caption ? state.schema.text(caption) : null);
          const { $from, empty } = state.selection;
          if (dispatch) {
            if (empty && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0)
              tr.replaceWith($from.before(), $from.after(), node);
            else tr.replaceSelectionWith(node);
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    const inCaption = () => {
      const { selection } = this.editor.state;
      return selection instanceof TextSelection && selection.$from.parent.type.name === this.name
        ? selection
        : null;
    };
    return {
      // Enter in a caption leaves it for a new paragraph below the image.
      Enter: () => {
        const sel = inCaption();
        if (!sel) return false;
        const after = sel.$from.after();
        return this.editor
          .chain()
          .insertContentAt(after, { type: 'paragraph' })
          .setTextSelection(after + 1)
          .scrollIntoView()
          .run();
      },
      // Backspace at the start of a caption selects the image instead of joining blocks.
      Backspace: () => {
        const sel = inCaption();
        if (!sel || !sel.empty || sel.$from.parentOffset > 0) return false;
        const pos = sel.$from.before();
        const { tr } = this.editor.state;
        this.editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
        return true;
      },
    };
  },

  addNodeView() {
    if (typeof document === 'undefined') return null;
    const options = this.options;
    const isHost = (src: unknown): src is string =>
      typeof src === 'string' && (options.isHostSrc ?? isHostImageSrc)(src);

    return ({ node: initial, getPos, editor }) => {
      let node = initial;
      const dom = document.createElement('figure');
      dom.className = 'rcm-memo-image';
      dom.setAttribute('data-type', 'image');
      const frame = document.createElement('div');
      frame.className = 'rcm-memo-image__frame';
      frame.contentEditable = 'false';
      const img = document.createElement('img');
      img.draggable = false;
      frame.appendChild(img);
      const caption = document.createElement('figcaption');
      caption.className = 'rcm-memo-image__caption';
      dom.append(frame, caption);

      const resolve = createSourceResolver(() => options.resolveAsset, isHost);
      let lastSrc: unknown;
      let lastState: AssetState = 'none';
      let retriedFor: unknown;
      const syncSource = (src: unknown, force = false) => {
        if (!force && src === lastSrc) return;
        if (!force) retriedFor = undefined;
        lastSrc = src;
        resolve(src, (url, state) => {
          lastState = state;
          if (url) {
            if (img.getAttribute('src') !== url) img.src = url;
          } else if (img.hasAttribute('src')) img.removeAttribute('src');
          dom.setAttribute('data-asset-state', state);
        });
      };
      img.addEventListener('error', () => {
        if (lastState !== 'resolved' || retriedFor === lastSrc) return;
        retriedFor = lastSrc;
        syncSource(lastSrc, true);
      });
      const unsubscribe = subscribeAssets(options.resolveAsset, () => {
        if (lastState === 'missing' && lastSrc !== undefined) syncSource(lastSrc, true);
      });

      // A click on the picture selects the whole image node.
      frame.addEventListener('mousedown', (event) => {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        event.preventDefault();
        const { tr } = editor.state;
        editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
        editor.view.focus();
      });

      const render = () => {
        const { alt, width, height } = node.attrs as Record<string, unknown>;
        if (typeof alt === 'string') img.alt = alt;
        else img.removeAttribute('alt');
        for (const [key, value] of [
          ['width', width],
          ['height', height],
        ] as const) {
          if (typeof value === 'number') img.setAttribute(key, String(value));
          else img.removeAttribute(key);
        }
        syncSource(node.attrs.src);
        const empty = node.content.size === 0;
        caption.classList.toggle('is-empty', empty);
        if (empty && options.captionPlaceholder)
          caption.setAttribute('data-placeholder', options.captionPlaceholder);
        else caption.removeAttribute('data-placeholder');
      };
      render();

      const view: NodeView = {
        dom,
        contentDOM: caption,
        update(next) {
          if (next.type !== node.type) return false;
          node = next;
          render();
          return true;
        },
        selectNode() {
          dom.classList.add('ProseMirror-selectednode');
        },
        deselectNode() {
          dom.classList.remove('ProseMirror-selectednode');
        },
        // Our own attribute writes on the picture are not document changes.
        ignoreMutation(mutation) {
          if (mutation.type === 'selection') return false;
          return !caption.contains(mutation.target);
        },
        stopEvent(event) {
          return event.type === 'mousedown' && frame.contains(event.target as globalThis.Node);
        },
        destroy() {
          unsubscribe();
        },
      };
      return view;
    };
  },
});
