// Memo-mode schema kit (docs/memo.md): framework-free, no Word features.
import { Extension } from '@tiptap/core';
import type { Extensions, JSONContent } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import type { Mark, Node as PMNode, NodeType, Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import type { StarterKitOptions } from '@tiptap/starter-kit';
import { ListItem } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { MemoImage } from '../extensions/memoImage';
import type { MemoImageOptions } from '../extensions/memoImage';
import { ReplaceImageSrc } from '../extensions/replaceImageSrc';
import { LinkCard } from '../extensions/linkCard';
import type { FetchLinkCard } from '../extensions/linkCard';
import { Upload } from '../extensions/upload';
import type { UploadOptions } from '../extensions/upload';
import type { ResolveAsset } from '../extensions/image';
import { normalizePastedHtml } from '../paste/normalize';
import { closeExternalTextblockEdges } from '../paste/edges';

/** `http:`, `https:` and `mailto:` only (absolute, no whitespace). */
export function isMemoLinkUrl(url: string): boolean {
  return /^(?:https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(url.trim());
}

/** List item without nesting: one paragraph per item (memo lists are flat). */
export const MemoListItem = ListItem.extend({ content: 'paragraph' });

export interface CreateMemoExtensionsOptions {
  /** Display resolver for image srcs that are host ids (see `MemoImageOptions.resolveAsset`). */
  resolveAsset?: ResolveAsset | null;
  /** Which image srcs are host ids (default: everything but http/https/data/blob URLs). */
  isHostSrc?: (src: string) => boolean;
  /** Hint shown in the empty editor. */
  placeholder?: string;
  /** Hint shown in an empty image caption. */
  captionPlaceholder?: string;
  /**
   * Reads a page's metadata for link cards (`linkCard` node). Without it cards stay URL-only.
   * `false` removes the `linkCard` node.
   */
  fetchLinkCard?: FetchLinkCard | false | null;
  /** Shown on a link card while its metadata is being fetched. */
  linkCardLoading?: string;
  /** Upload pipeline options (`false` removes it: pasted/dropped files are ignored). */
  upload?: Partial<UploadOptions> | false;
  /** Paste normalization (Word/HWP junk removal) before the schema parse (default true). */
  paste?: boolean;
  /** Merged onto the memo StarterKit configuration (one level deep). */
  starterKit?: Partial<StarterKitOptions>;
  /** Merged onto the memo image options. */
  image?: Partial<MemoImageOptions>;
}

const MEMO_PASTE_KEY = new PluginKey('rcmMemoPaste');

/** Paste normalizer for the memo schema: no content report, no guard. */
export const MemoPaste = Extension.create({
  name: 'rcmMemoPaste',
  priority: 101,
  addProseMirrorPlugins() {
    const editor = this.editor;
    let external = false;
    return [
      new Plugin({
        key: MEMO_PASTE_KEY,
        props: {
          transformPastedHTML(html: string): string {
            external = !html.includes('data-pm-slice');
            if (editor.isDestroyed) return html;
            try {
              return normalizePastedHtml(html, { schema: editor.schema, policy: 'sanitize' }).html;
            } catch {
              return html;
            }
          },
          transformPasted(slice: Slice, view: EditorView): Slice {
            const wasExternal = external;
            external = false;
            if (!wasExternal) return slice;
            const hostEmpty = view.state.selection.$from.parent.content.size === 0;
            if (slice.content.childCount < 2 && !hostEmpty) return slice;
            return closeExternalTextblockEdges(slice);
          },
        },
      }),
    ];
  },
});

function merge<T extends object>(base: T, over: Partial<T> | undefined): T {
  if (!over) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(over)) {
    const prev = out[key];
    out[key] =
      prev &&
      value &&
      typeof prev === 'object' &&
      typeof value === 'object' &&
      !Array.isArray(value)
        ? { ...(prev as object), ...(value as object) }
        : value;
  }
  return out as T;
}

/** StarterKit as the memo schema wants it (§2). */
export const MEMO_STARTER_KIT: Partial<StarterKitOptions> = {
  heading: { levels: [1] },
  strike: false,
  listItem: false,
  link: {
    openOnClick: false,
    autolink: true,
    defaultProtocol: 'https',
    HTMLAttributes: { target: null, rel: null, class: null },
    isAllowedUri: (url: string) => isMemoLinkUrl(url),
  },
};

/**
 * The memo kit: paragraph, heading (level 1), blockquote, codeBlock, flat bullet/ordered lists,
 * horizontal rule, hard break, `image` with caption content, marks bold/italic/underline/code/link,
 * Markdown input rules (StarterKit), the upload pipeline, the empty-editor hint and paste
 * normalization, and the `linkCard` block (link cards from pasted URLs).
 */
export function createMemoExtensions(options: CreateMemoExtensionsOptions = {}): Extensions {
  const list: Extensions = [
    StarterKit.configure(merge(MEMO_STARTER_KIT, options.starterKit)),
    MemoListItem,
    MemoImage.configure({
      resolveAsset: options.resolveAsset ?? null,
      isHostSrc: options.isHostSrc ?? null,
      captionPlaceholder: options.captionPlaceholder ?? '',
      ...options.image,
    }),
    ReplaceImageSrc,
    Placeholder.configure({ placeholder: options.placeholder ?? '' }),
  ];
  if (options.fetchLinkCard !== false)
    list.push(
      LinkCard.configure({
        fetchLinkCard: options.fetchLinkCard ?? null,
        resolveAsset: options.resolveAsset ?? null,
        ...(options.linkCardLoading !== undefined
          ? { labels: { loading: options.linkCardLoading } }
          : {}),
      }),
    );
  if (options.upload !== false) list.push(Upload.configure(options.upload ?? {}));
  if (options.paste !== false) list.push(MemoPaste);
  return list;
}

// --- loading: unknown content is dropped, never preserved ----------------------------------------

function buildMarks(schema: Schema, marks: JSONContent['marks']): Mark[] {
  const out: Mark[] = [];
  for (const mark of marks ?? []) {
    const type = mark && typeof mark.type === 'string' ? schema.marks[mark.type] : undefined;
    if (!type) continue;
    try {
      out.push(type.create(mark.attrs ?? null));
    } catch {
      // Invalid attributes: drop the mark, keep the text.
    }
  }
  return out;
}

function cleanAttrs(type: NodeType, attrs: JSONContent['attrs']): Record<string, unknown> | null {
  if (!attrs) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs))
    if (key in (type.spec.attrs ?? {})) out[key] = value;
  return out;
}

/**
 * Fits `children` into `type`'s content expression: wraps what can be wrapped (inline runs →
 * one paragraph, a stray list item → a list). The first child that fits neither way and every
 * child after it go to `overflow`, for the caller to place after this node (a nested list item
 * becomes the next item, an image inside a paragraph the next block). `lift` (top level only)
 * unpacks such children instead, dropping leaves that fit nowhere.
 */
function fit(
  type: NodeType,
  children: PMNode[],
  lift = false,
): { content: PMNode[]; overflow: PMNode[] } {
  const content: PMNode[] = [];
  let match = type.contentMatch;
  const queue = [...children];
  while (queue.length) {
    const child = queue[0]!;
    const next = match.matchType(child.type);
    if (next) {
      content.push(queue.shift()!);
      match = next;
      continue;
    }
    const wrapping = match.findWrapping(child.type);
    if (wrapping && wrapping.length) {
      const inner = wrapping[wrapping.length - 1]!;
      const run = [queue.shift()!];
      while (queue.length && inner.contentMatch.matchFragment(Fragment.from([...run, queue[0]!])))
        run.push(queue.shift()!);
      let node: PMNode | null = inner.createAndFill(null, run);
      for (let i = wrapping.length - 2; node && i >= 0; i--)
        node = wrapping[i]!.createAndFill(null, node);
      const after = node && match.matchType(node.type);
      if (node && after) {
        content.push(node);
        match = after;
        continue;
      }
      queue.unshift(...run);
    }
    // A container whose own children fit here (a list nested in a list) is unpacked in place.
    const first = child.firstChild;
    const unpack =
      lift ||
      (!!first &&
        !child.isTextblock &&
        (!!match.matchType(first.type) || !!match.findWrapping(first.type)));
    if (!unpack) break;
    queue.shift();
    if (!child.isLeaf) queue.unshift(...child.content.content);
  }
  return { content, overflow: queue };
}

function build(schema: Schema, json: JSONContent): PMNode[] {
  if (!json || typeof json !== 'object') return [];
  if (json.type === 'text') {
    const text = typeof json.text === 'string' ? json.text : '';
    return text ? [schema.text(text, buildMarks(schema, json.marks))] : [];
  }
  const children = (Array.isArray(json.content) ? json.content : []).flatMap((c) =>
    build(schema, c),
  );
  const type = typeof json.type === 'string' ? schema.nodes[json.type] : undefined;
  if (!type || type === schema.topNodeType) return children; // unknown: lift its content
  const fitted = fit(type, children);
  // Marks the node does not allow on its content (a code mark in a caption) are removed.
  const content = fitted.content.map((child) =>
    child.marks.length ? child.mark(type.allowedMarks(child.marks)) : child,
  );
  const overflow = fitted.overflow;
  try {
    const node = type.createAndFill(
      cleanAttrs(type, json.attrs),
      content,
      buildMarks(schema, json.marks),
    );
    if (node) {
      node.check();
      return [node, ...overflow];
    }
  } catch {
    // Invalid attributes or content: fall through to lifting.
  }
  return children;
}

/**
 * The memo document for `content` (tiptap JSON): node types and marks the schema does not have
 * are dropped (their text kept where it fits), attributes it does not declare are removed, and
 * content that breaks a node's content expression is wrapped or lifted (nested lists flatten).
 */
export function sanitizeMemoContent(content: JSONContent, schema: Schema): PMNode {
  const top = schema.topNodeType;
  const children =
    content && content.type === top.name
      ? (content.content ?? []).flatMap((c) => build(schema, c))
      : build(schema, content);
  return top.createAndFill(null, fit(top, children, true).content) ?? top.createAndFill()!;
}
