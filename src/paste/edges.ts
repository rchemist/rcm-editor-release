// Shared by the Word paste normalizer plugin and the memo paste plugin.
import { Slice } from '@tiptap/pm/model';
import type { Node as PMNode } from '@tiptap/pm/model';

/**
 * Close the synthetic edge openness of an external-HTML paste when the edge node is a
 * textblock (paragraph/heading — none of this schema's textblocks require content, so the
 * closed node is valid as-is): the pasted paragraphs then land as their own nodes, keeping
 * lineHeight/indent/margins, instead of merging into the host paragraph. Deeper structures
 * (lists, tables, isolating nodes) keep ProseMirror's fitting behaviour.
 */
export function closeExternalTextblockEdges(slice: Slice): Slice {
  const closable = (node: PMNode | null | undefined): boolean =>
    !!node && node.isTextblock && !node.type.spec.isolating && !node.type.spec.code;
  const openStart = slice.openStart > 0 && closable(slice.content.firstChild) ? 0 : slice.openStart;
  const openEnd = slice.openEnd > 0 && closable(slice.content.lastChild) ? 0 : slice.openEnd;
  if (openStart === slice.openStart && openEnd === slice.openEnd) return slice;
  return new Slice(slice.content, openStart, openEnd);
}
