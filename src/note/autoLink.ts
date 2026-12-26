// Makes links of addresses typed or pasted on this device (`autoLink`).
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey, yUndoPluginKey } from 'y-prosemirror';
import { findAddresses, type Address } from './addresses';
import { AFTER_REMOTE } from './editor';
import { schema } from './schema';

const link = schema.marks.link!;

export interface AutoLinkHost {
  /** Nothing is linked while the input method composes; call `settle` when it has ended. */
  composing(): boolean;
  /** The address starting here was a link before: it is never linked by itself again. */
  known(from: number): boolean;
  remember(from: number): void;
}

/** Text of a line or cell, one character per position. */
const textOf = (block: PMNode) => block.textBetween(0, block.content.size, undefined, '\ufffc');

const shift = (found: Address[], by: number): Address[] =>
  found.map(({ from, to, href }) => ({ from: from + by, to: to + by, href }));

/** The parts of the document after `tr` that it wrote. */
function written(tr: Transaction): [number, number][] {
  const out: [number, number][] = [];
  tr.mapping.maps.forEach((map, i) =>
    map.forEach((_from, _to, from, to) => {
      const later = tr.mapping.slice(i + 1);
      out.push([later.map(from, -1), later.map(to, 1)]);
    }),
  );
  return out;
}

function pasted(tr: Transaction): Address[] {
  const out: Address[] = [];
  for (const [from, to] of written(tr)) {
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return true;
      for (const found of shift(findAddresses(textOf(node)), pos + 1))
        if (found.from < to && found.to > from) out.push(found);
      return false;
    });
  }
  return out;
}

/** The addresses in the word a space or a new line was just typed after. */
function typed(tr: Transaction, before: EditorState): Address[] {
  const { empty, $from } = tr.selection;
  if (!empty || !$from.parent.isTextblock) return [];
  // In the middle of a word: what stands before the cursor is a piece of an address.
  if (/^\S/.test(textOf($from.parent).slice($from.parentOffset))) return [];
  let end: number;
  if ($from.parentOffset > 0) {
    end = $from.pos - 1;
    if (!/\s/.test(tr.doc.textBetween(end, $from.pos, undefined, '\ufffc'))) return [];
    if (!written(tr).some(([from, to]) => from <= end && to > end)) return [];
  } else {
    // A new line: the text the cursor was behind now ends the line above.
    end = tr.mapping.map(before.selection.from, -1);
    if (end + 2 !== $from.pos) return [];
  }
  const $end = tr.doc.resolve(end);
  if (!$end.parent.isTextblock) return [];
  const text = textOf($end.parent).slice(0, $end.parentOffset);
  const word = /\S*$/.exec(text)!;
  return shift(findAddresses(word[0]), $end.start() + word.index);
}

export function autoLink(host: AutoLinkHost) {
  const key = new PluginKey<Address[]>('autoLink');
  let ownPaste = false;

  function settle(view: EditorView) {
    if (view.isDestroyed || !view.editable) return;
    const waiting = key.getState(view.state);
    if (!waiting?.length || host.composing()) return;
    const { state } = view;
    const tr = state.tr.setMeta(key, true);
    for (const { from, to, href } of waiting) {
      // Still that address, not typed on and not a link already.
      const $from = state.doc.resolve(from);
      if (!$from.parent.isTextblock || to > $from.end()) continue;
      const still = shift(findAddresses(textOf($from.parent)), $from.start()).some(
        (found) => found.from === from && found.to === to && found.href === href,
      );
      if (!still || state.doc.rangeHasMark(from, to, link) || host.known(from)) continue;
      host.remember(from);
      tr.addMark(from, to, link.create({ href }));
    }
    if (!tr.docChanged) return view.dispatch(tr);
    // A step of its own: one undo takes the link away and leaves the text.
    const undo = (
      yUndoPluginKey.getState(state) as { undoManager: { stopCapturing(): void } } | undefined
    )?.undoManager;
    undo?.stopCapturing();
    view.dispatch(tr.setStoredMarks(state.storedMarks));
    undo?.stopCapturing();
  }

  const plugin = new Plugin<Address[]>({
    key,
    state: {
      init: () => [],
      apply(tr, waiting, before) {
        if (tr.getMeta(key)) return [];
        if (!tr.docChanged) return waiting;
        // Another device's change, undo and redo rewrite the note; none of them asks for links.
        if (tr.getMeta(ySyncPluginKey) || tr.getMeta(AFTER_REMOTE)) return [];
        const kept = waiting.flatMap(({ from, to, href }) => {
          const a = tr.mapping.map(from, 1);
          const b = tr.mapping.map(to, -1);
          return b - a === to - from ? [{ from: a, to: b, href }] : [];
        });
        if (!tr.getMeta('paste')) return [...kept, ...typed(tr, before)];
        const own = ownPaste;
        ownPaste = false;
        return own ? kept : [...kept, ...pasted(tr)];
      },
    },
    props: {
      // Text copied inside a note keeps the links it has, and those that were taken away stay away.
      transformPastedHTML(html) {
        ownPaste = html.includes('data-pm-slice');
        return html;
      },
      transformPastedText(text) {
        ownPaste = false;
        return text;
      },
    },
    view: () => ({ update: settle }),
  });
  return { plugin, settle };
}
