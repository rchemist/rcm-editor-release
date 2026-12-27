// Link editing of a note (only with `links` on).
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { LinkTarget } from '../memo/barEditor';
import { findAddresses } from './addresses';
import { schema } from './schema';

const link = schema.marks.link!;

/** The link mark at the selection, or null. */
function linkAt(state: EditorState) {
  const { $from, from, to, empty } = state.selection;
  if (empty) return link.isInSet($from.marks()) ?? link.isInSet($from.nodeAfter?.marks ?? []);
  let found = null;
  state.doc.nodesBetween(from, to, (node) => {
    found ??= link.isInSet(node.marks) ?? null;
  });
  return found as ReturnType<typeof link.isInSet> | null;
}

/** The selection, widened over the whole link it touches. */
function linkRange(state: EditorState): [number, number] {
  let { from, to } = state.selection;
  const { $from } = state.selection;
  const mark = linkAt(state);
  if (!mark) return [from, to];
  let pos = $from.start();
  let start = -1;
  const runs: [number, number][] = [];
  $from.parent.forEach((child) => {
    if (mark.isInSet(child.marks)) {
      if (start < 0) start = pos;
    } else if (start >= 0) {
      runs.push([start, pos]);
      start = -1;
    }
    pos += child.nodeSize;
  });
  if (start >= 0) runs.push([start, pos]);
  for (const [a, b] of runs) {
    if (a <= to && b >= from) {
      from = Math.min(from, a);
      to = Math.max(to, b);
    }
  }
  return [from, to];
}

/** `onRemove` hears where a link starts that is about to be taken away. */
export function noteLink(view: () => EditorView, onRemove?: (from: number) => void): LinkTarget {
  return {
    isLinked: () => Boolean(linkAt(view().state)),
    href: () => String(linkAt(view().state)?.attrs.href ?? ''),
    parse(typed) {
      const [found] = findAddresses(typed);
      return found?.from === 0 && found.to === typed.length ? found.href : null;
    },
    apply(href, typed = href) {
      const { state } = view();
      const mark = link.create({ href });
      const [from, to] = linkRange(state);
      const tr = state.tr;
      if (from === to) {
        // Nothing selected: what was typed becomes the link text, and typing goes on unlinked.
        tr.replaceSelectionWith(schema.text(typed, [mark]), false).removeStoredMark(link);
      } else tr.addMark(from, to, mark);
      view().dispatch(tr);
      view().focus();
    },
    remove() {
      const { state } = view();
      const [from, to] = linkRange(state);
      onRemove?.(from);
      view().dispatch(state.tr.removeMark(from, to, link));
      view().focus();
    },
  };
}

/** A paste into a note without links keeps the words and drops the address. */
export function stripLinks(slice: Slice): Slice {
  const strip = (content: Fragment): Fragment => {
    const out: PMNode[] = [];
    content.forEach((node) => {
      out.push(
        node.isInline ? node.mark(link.removeFromSet(node.marks)) : node.copy(strip(node.content)),
      );
    });
    return Fragment.from(out);
  };
  return new Slice(strip(slice.content), slice.openStart, slice.openEnd);
}
