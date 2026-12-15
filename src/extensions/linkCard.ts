import { Extension, Node } from '@tiptap/core';
import type { Attribute, Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { isHistoryTransaction } from '@tiptap/pm/history';
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import type { ResolveAsset } from './image';

/** Metadata a host returns for a URL. Every field is optional. */
export interface LinkCardMeta {
  title?: string | null;
  description?: string | null;
  site?: string | null;
  imageAsset?: string | null;
}

export type FetchLinkCard = (url: string) => Promise<LinkCardMeta | null>;

export interface LinkCardLabels {
  /** Shown while the metadata is being fetched. */
  loading: string;
}

export interface LinkCardOptions {
  /** Reads a page's metadata. Without it cards stay URL-only. */
  fetchLinkCard: FetchLinkCard | null;
  /** Display resolver for `imageAsset` values that are not http(s)/data URLs. */
  resolveAsset: ResolveAsset | null;
  labels: LinkCardLabels;
}

export interface LinkCardAttributes {
  url: string;
  title: string | null;
  description: string | null;
  site: string | null;
  imageAsset: string | null;
  pending: boolean;
}

export interface LinkCardStorage {
  /** Fetch results by URL, so a redone card does not stay pending. */
  results: Map<string, LinkCardMeta | null>;
  /** URLs being fetched, so each one is requested once at a time. */
  inFlight: Set<string>;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    linkCard: {
      /**
       * Inserts a card for `url` (replacing an empty paragraph under the cursor) and fetches its
       * metadata. Returns false for a URL `isAllowedLinkUrl` rejects.
       */
      insertLinkCard: (url: string, attrs?: Partial<LinkCardAttributes>) => ReturnType;
      /** Updates the attributes of every card whose `url` matches. False when none matched. */
      updateLinkCard: (url: string, attrs: Partial<LinkCardAttributes>) => ReturnType;
      /** Replaces the card at `pos` (or the selected card) with a linked paragraph. */
      linkCardToLink: (pos?: number) => ReturnType;
    };
  }
}

/** True only for absolute `http:`, `https:` and `mailto:` URLs without whitespace. */
export function isAllowedLinkUrl(url: unknown): url is string {
  if (typeof url !== 'string' || /\s/.test(url)) return false;
  if (!/^(?:https?:\/\/|mailto:.)/i.test(url)) return false;
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

const isWebUrl = (url: string): boolean => isAllowedLinkUrl(url) && /^https?:/i.test(url);

function hostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const META_KEYS = ['title', 'description', 'site', 'imageAsset'] as const;

/** Writes a fetch result into every pending card of `url`; true when a card changed. */
function fillCards(tr: Transaction, url: string, meta: LinkCardMeta | null): boolean {
  let changed = false;
  // `setNodeAttribute` keeps positions stable, so history entries map cleanly over the fill.
  tr.doc.descendants((node, pos) => {
    if (node.type.name !== 'linkCard' || node.attrs.url !== url || !node.attrs.pending) return;
    for (const key of META_KEYS) {
      const value = meta?.[key];
      if (typeof value === 'string' && value !== '') tr.setNodeAttribute(pos, key, value);
    }
    if (!meta?.site && !node.attrs.site) tr.setNodeAttribute(pos, 'site', hostname(url));
    tr.setNodeAttribute(pos, 'pending', false);
    changed = true;
  });
  return changed;
}

function fetchCard(
  editor: Editor,
  options: LinkCardOptions,
  storage: LinkCardStorage,
  url: string,
): void {
  if (storage.inFlight.has(url)) return;
  storage.inFlight.add(url);
  // A loaded document can hold any `url`; only allowed ones reach the host.
  const fetcher = isAllowedLinkUrl(url) ? options.fetchLinkCard : null;
  const settle = (meta: LinkCardMeta | null): void => {
    storage.inFlight.delete(url);
    storage.results.set(url, meta);
    if (editor.isDestroyed) return;
    const tr = editor.state.tr;
    // The fill is not an undo step of its own: undo removes the whole card.
    if (fillCards(tr, url, meta)) editor.view.dispatch(tr.setMeta('addToHistory', false));
  };
  // The executor turns a synchronous throw of the host function into a rejection.
  new Promise<LinkCardMeta | null>((resolve) => resolve(fetcher ? fetcher(url) : null)).then(
    settle,
    () => settle(null),
  );
}

/**
 * After a card was inserted: keeps a text block after it (a selected card would be replaced by the
 * next keystroke) and moves the cursor there.
 */
function selectAfterCard(tr: Transaction, card: PMNode): void {
  let end = -1;
  tr.doc.descendants((node, pos) => {
    if (node === card) end = pos + node.nodeSize;
    return end < 0;
  });
  if (end < 0) return;
  const $end = tr.doc.resolve(end);
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  if (
    paragraph &&
    !$end.nodeAfter &&
    $end.parent.canReplaceWith($end.index(), $end.index(), paragraph)
  ) {
    tr.insert(end, paragraph.create());
  }
  const next = Selection.findFrom(tr.doc.resolve(end), 1, true);
  if (next) tr.setSelection(next);
}

/** Replaces the empty paragraph under the cursor with `card`; false when that is not possible. */
function replaceEmptyParagraph(tr: Transaction, card: PMNode): boolean {
  const { selection } = tr;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const { $from } = selection;
  if ($from.parent.type.name !== 'paragraph' || $from.parent.content.size > 0) return false;
  const index = $from.index(-1);
  if (!$from.node(-1).canReplaceWith(index, index + 1, card.type)) return false;
  tr.replaceWith($from.before(), $from.after(), card);
  return true;
}

/** Fetches every pending card, however it got into the document. */
function fetchPendingCards(
  editor: Editor,
  options: LinkCardOptions,
  storage: LinkCardStorage,
): void {
  const urls = new Set<string>();
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'linkCard' && node.attrs.pending) urls.add(String(node.attrs.url));
  });
  for (const url of urls) fetchCard(editor, options, storage, url);
}

function handleLinkPaste(
  options: LinkCardOptions,
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  const data = event.clipboardData;
  if (!data || data.files.length > 0) return false;
  const url = data.getData('text/plain').trim();
  if (!isAllowedLinkUrl(url)) return false;
  const { state } = view;
  const { selection, schema } = state;

  if (!selection.empty) {
    const link = schema.marks.link;
    if (!(selection instanceof TextSelection) || !link) return false;
    const tr = state.tr.addMark(selection.from, selection.to, link.create({ href: url }));
    // No step: nothing in the selection can carry a link (e.g. a code block).
    if (!tr.docChanged) return false;
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  const type = schema.nodes.linkCard;
  if (!type || !isWebUrl(url)) return false;
  const card = type.create({ url, site: hostname(url), pending: !!options.fetchLinkCard });
  const tr = state.tr;
  if (!replaceEmptyParagraph(tr, card)) return false;
  selectAfterCard(tr, card);
  view.dispatch(tr.scrollIntoView());
  return true;
}

function textAttribute(name: string, data: string): Attribute {
  return {
    default: name === 'url' ? '' : null,
    parseHTML: (element) => element.getAttribute(data) ?? (name === 'url' ? '' : null),
    renderHTML: (attrs) => {
      const value: unknown = attrs[name];
      return typeof value === 'string' && value !== '' ? { [data]: value } : {};
    },
  };
}

/** The visible parts of a card as `[class, text]`, shared by the HTML output and the node view. */
function cardParts(attrs: Record<string, unknown>): [string, string][] {
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const parts: [string, string][] = [
    ['rcm-link-card-site', text(attrs.site)],
    ['rcm-link-card-title', text(attrs.title) || text(attrs.url)],
    ['rcm-link-card-description', text(attrs.description)],
  ];
  return parts.filter(([, value]) => value !== '');
}

const isDirectImageUrl = (value: string): boolean => /^(?:https?:|data:)/i.test(value);

function createCardView(initial: PMNode, options: LinkCardOptions): NodeView {
  const dom = document.createElement('div');
  dom.className = 'rcm-link-card';
  dom.dataset.testid = 'rcm-link-card';
  const body = document.createElement('div');
  body.className = 'rcm-link-card-body';
  dom.append(body);
  let image: HTMLImageElement | null = null;
  let imageAsset: string | null = null;

  const showImage = (src: string | null | undefined): void => {
    image?.remove();
    image = null;
    if (!src) return;
    image = document.createElement('img');
    image.className = 'rcm-link-card-image';
    image.alt = '';
    image.draggable = false;
    image.src = src;
    dom.append(image);
  };

  const loadImage = (asset: string | null): void => {
    if (asset === imageAsset) return;
    imageAsset = asset;
    showImage(null);
    if (!asset) return;
    if (isDirectImageUrl(asset)) {
      showImage(asset);
      return;
    }
    const apply = (src: string | null | undefined): void => {
      // A later update may have changed the asset while this one was resolving.
      if (imageAsset === asset) showImage(src);
    };
    const resolved = options.resolveAsset?.(asset);
    if (typeof resolved === 'string') apply(resolved);
    else if (resolved) resolved.then(apply, () => apply(null));
  };

  const render = (node: PMNode): void => {
    const spans = cardParts(node.attrs).map(([className, value]) => {
      const span = document.createElement('span');
      span.className = className;
      span.textContent = value;
      return span;
    });
    if (node.attrs.pending) {
      dom.setAttribute('data-pending', '1');
      const loading = document.createElement('span');
      loading.className = 'rcm-link-card-loading';
      loading.setAttribute('role', 'status');
      loading.textContent = options.labels.loading;
      spans.push(loading);
    } else {
      dom.removeAttribute('data-pending');
    }
    body.replaceChildren(...spans);
    loadImage((node.attrs.imageAsset as string | null) || null);
  };

  render(initial);
  return {
    dom,
    update(node) {
      if (node.type !== initial.type) return false;
      render(node);
      return true;
    },
  };
}

/**
 * The paste handler, pending-card fetching and redo fill of `linkCard`. A separate extension because only the plugin
 * needs a high priority: on the node it would make `linkCard` the schema's default block.
 */
const LinkCardPlugin = Extension.create({
  name: 'linkCardPaste',
  // Above `@tiptap/extension-link` (1000) so this paste handler runs before `linkOnPaste`.
  priority: 1100,

  addProseMirrorPlugins() {
    const { editor } = this;
    const card = editor.extensionManager.extensions.find((item) => item.name === 'linkCard');
    if (!card) return [];
    const options = card.options as LinkCardOptions;
    const storage = (editor.storage as unknown as { linkCard: LinkCardStorage }).linkCard;
    return [
      new Plugin({
        key: new PluginKey('rcmLinkCard'),
        props: {
          handlePaste: (view, event) => handleLinkPaste(options, view, event),
        },
        // Runs on mount (initial content) and after every document change. Deferred because the
        // fill dispatches, which is not allowed while the view is still updating.
        view() {
          let scheduled = false;
          const schedule = (): void => {
            if (scheduled) return;
            scheduled = true;
            queueMicrotask(() => {
              scheduled = false;
              if (!editor.isDestroyed) fetchPendingCards(editor, options, storage);
            });
          };
          schedule();
          return {
            update(view, previous) {
              if (view.state.doc !== previous.doc) schedule();
            },
          };
        },
        // Redo re-inserts the card as it was first inserted (pending) after its fetch already ran.
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => isHistoryTransaction(tr))) return null;
          const tr = newState.tr;
          let changed = false;
          for (const [url, meta] of storage.results) {
            if (fillCards(tr, url, meta)) changed = true;
          }
          return changed ? tr.setMeta('addToHistory', false) : null;
        },
      }),
    ];
  },
});

/**
 * A block card for a link (memo-mode §5). Pasting a bare URL into an empty paragraph creates one;
 * pasting over selected text links the text instead. The card never navigates while editing.
 */
export const LinkCard = Node.create<LinkCardOptions, LinkCardStorage>({
  name: 'linkCard',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return {
      fetchLinkCard: null,
      resolveAsset: null,
      labels: { loading: '불러오는 중…' },
    };
  },

  addStorage() {
    return { results: new Map(), inFlight: new Set() };
  },

  addAttributes() {
    return {
      url: textAttribute('url', 'data-url'),
      title: textAttribute('title', 'data-title'),
      description: textAttribute('description', 'data-description'),
      site: textAttribute('site', 'data-site'),
      imageAsset: textAttribute('imageAsset', 'data-image-asset'),
      pending: {
        default: false,
        // Mello's legacy form writes `1`.
        parseHTML: (element) => ['1', 'true'].includes(element.getAttribute('data-pending') ?? ''),
        renderHTML: (attrs) => (attrs.pending ? { 'data-pending': '1' } : {}),
      },
    };
  },

  parseHTML() {
    // The legacy Mello element uses the same `data-*` attribute names.
    return [{ tag: 'div[data-rcm-link-card]' }, { tag: 'div[data-mello-linkcard]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      { ...HTMLAttributes, 'data-rcm-link-card': '', class: 'rcm-link-card' },
      [
        'div',
        { class: 'rcm-link-card-body' },
        ...cardParts(node.attrs).map(([className, value]) => ['span', { class: className }, value]),
      ],
    ];
  },

  renderText({ node }) {
    return String(node.attrs.url);
  },

  addNodeView() {
    return ({ node }) => createCardView(node, this.options);
  },

  addCommands() {
    return {
      insertLinkCard:
        (url, attrs) =>
        ({ tr, dispatch }) => {
          if (!isAllowedLinkUrl(url)) return false;
          if (!dispatch) return true;
          const card = this.type.create({
            site: hostname(url),
            pending: !!this.options.fetchLinkCard,
            ...attrs,
            url,
          });
          if (!replaceEmptyParagraph(tr, card)) tr.replaceSelectionWith(card);
          selectAfterCard(tr, card);
          tr.scrollIntoView();
          return true;
        },

      updateLinkCard:
        (url, attrs) =>
        ({ tr, dispatch }) => {
          if (attrs.url !== undefined && !isAllowedLinkUrl(attrs.url)) return false;
          const positions: number[] = [];
          tr.doc.descendants((node, pos) => {
            if (node.type === this.type && node.attrs.url === url) positions.push(pos);
          });
          if (dispatch) {
            for (const pos of positions) {
              for (const [key, value] of Object.entries(attrs)) {
                if (value !== undefined) tr.setNodeAttribute(pos, key, value);
              }
            }
          }
          return positions.length > 0;
        },

      linkCardToLink:
        (pos) =>
        ({ tr, state, dispatch }) => {
          const { selection } = tr;
          const at = pos ?? (selection instanceof NodeSelection ? selection.from : -1);
          if (at < 0 || at > tr.doc.content.size) return false;
          const card = tr.doc.nodeAt(at);
          const link = state.schema.marks.link;
          const paragraph = state.schema.nodes.paragraph;
          if (!card || card.type !== this.type || !link || !paragraph) return false;
          const { url, title } = card.attrs as LinkCardAttributes;
          if (!isAllowedLinkUrl(url)) return false;
          if (dispatch) {
            const text = state.schema.text(title || url, [link.create({ href: url })]);
            tr.replaceWith(at, at + card.nodeSize, paragraph.create(null, text));
            tr.setSelection(TextSelection.create(tr.doc, at + 1 + text.nodeSize)).scrollIntoView();
          }
          return true;
        },
    };
  },

  addExtensions() {
    return [LinkCardPlugin];
  },
});
