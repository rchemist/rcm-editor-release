// Places in a note that the host marks, e.g. what a comment is about. They live outside the note:
// nothing here writes to its document. Between edits a place is a pair of Yjs positions; while the
// user edits it is moved along in the editor, because splitting or joining lines writes the words
// anew, where the positions no longer find them.
import type { Node as PMNode } from '@tiptap/pm/model';
import { AllSelection, Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey } from 'y-prosemirror';
import * as Y from 'yjs';
import { textsOf } from './compat';

/** A passage: Yjs relative positions, encoded with `Y.encodeRelativePosition`. */
export interface NoteRange {
  /** Goes with the first character. */
  from: Uint8Array;
  /** Goes with the last character. */
  to: Uint8Array;
}

export interface NoteSelectionRange extends NoteRange {
  /** The selected words, lines joined with `\n`. */
  text: string;
}

export interface NoteMark extends NoteRange {
  id: string;
}

export interface NoteMarkState {
  id: string;
  /** False when none of the words between the two positions is left; the mark is then not drawn. */
  found: boolean;
}

/** A mark whose words went or came back, or whose positions had to be written anew. */
export interface NoteMarkChange extends NoteMark, NoteMarkState {}

interface Span {
  from: number;
  to: number;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** The part of a span from its first character to its last, or null without any. */
function words(doc: PMNode, from: number, to: number): Span | null {
  let span: Span | null = null;
  if (from >= to) return null;
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    span = {
      from: span?.from ?? Math.max(from, pos),
      to: Math.min(to, pos + node.nodeSize),
    };
  });
  return span;
}

const textOf = (doc: PMNode, span: Span) => doc.textBetween(span.from, span.to, '\n');

/** Where the texts of `body` stand in `doc`, which shows it. */
function layout(body: Y.XmlFragment, doc: PMNode) {
  const blocks = textsOf(body);
  /** `hidden`: places in the text of what the editor does not show. */
  const spots = new Map<unknown, { text: Y.XmlText; hidden: number[] } & Span>();
  let block = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const texts = blocks[block++] ?? [];
    const whole = texts.reduce((sum, text) => sum + text.length, 0) === node.content.size;
    let from = pos + 1;
    for (const text of texts) {
      const hidden = whole ? [] : embeds(text);
      const to = from + text.length - hidden.length;
      spots.set(text, { text, hidden, from, to });
      from = to;
    }
    return false;
  });
  const find = (at: Y.RelativePosition, follow: boolean): number | null => {
    const found = Y.createAbsolutePositionFromRelativePosition(at, body.doc!, follow);
    const spot = found && spots.get(found.type);
    if (!spot) return null;
    return spot.from + found.index - spot.hidden.filter((h) => h < found.index).length;
  };
  /** The position in Yjs of the character at `pos`: before it, or after it. */
  const tie = (pos: number, after: boolean): Uint8Array => {
    const spot = [...spots.values()].find((s) => s.from <= pos && pos < s.to)!;
    let index = pos - spot.from;
    for (const h of spot.hidden) if (h <= index) index++;
    return Y.encodeRelativePosition(
      Y.createRelativePositionFromTypeIndex(spot.text, after ? index + 1 : index, after ? -1 : 0),
    );
  };
  return {
    /** `follow`: also find what undo brought back on this device, which only this device can. */
    span(ends: Ends, follow = true): Span | null {
      if (!ends.start || !ends.end) return null;
      const from = find(ends.start, follow);
      const to = find(ends.end, follow);
      return from === null || to === null ? null : words(doc, from, to);
    },
    range: (span: Span): NoteRange => ({
      from: tie(span.from, false),
      to: tie(span.to - 1, true),
    }),
  };
}

function embeds(text: Y.XmlText): number[] {
  const out: number[] = [];
  let at = 0;
  for (const { insert } of text.toDelta() as { insert: unknown }[]) {
    if (typeof insert === 'string') at += insert.length;
    else out.push(at++);
  }
  return out;
}

interface Ends extends NoteRange {
  start: Y.RelativePosition | null;
  end: Y.RelativePosition | null;
  /** The passage as it was when these positions were last the current ones. */
  text: string;
}

function ends(range: NoteRange): Ends {
  const read = (bytes: Uint8Array) => {
    // Bytes that are no position are never found.
    try {
      const at = Y.decodeRelativePosition(bytes);
      return at.item || at.type || at.tname !== null ? at : null;
    } catch {
      return null;
    }
  };
  return {
    from: range.from,
    to: range.to,
    start: read(range.from),
    end: read(range.to),
    text: '',
  };
}

interface Place {
  /** Positions it was given or got, the current ones last. Undo can make earlier ones right again. */
  ends: Ends[];
  /** What `onChange` last told the host; `found: null` when it is to be told in any case. */
  told: { found: boolean | null; ends: Ends };
}

/** How many earlier positions are kept, besides the ones the host gave. */
const KEPT = 20;

/**
 * Move a span along with an edit made here; the same span back when the edit is elsewhere and moves
 * nothing. What is typed at its edges stays out, but a last or first syllable that is written anew (a
 * keyboard finishing or correcting it) stays in.
 */
function follow(tr: Transaction, span: Span): { span: Span | null; touched: boolean } {
  let { from, to } = span;
  let touched = false;
  tr.mapping.maps.forEach((map, i) => {
    let start = map.map(from, 1);
    let end = map.map(to, -1);
    map.forEach((a, b, c, d) => {
      if (b < from || a > to) return;
      touched = true;
      const doc = tr.docs[i]!;
      const size = Math.min(b - a, d - c);
      if (!size || !doc.resolve(a).sameParent(doc.resolve(b))) return;
      if (b === to && a > from) end = c + size;
      if (a === from && b < to) start = d - size;
    });
    from = start;
    to = end;
  });
  if (touched) return { span: words(tr.doc, from, to), touched };
  return { span: from === span.from ? span : { from, to }, touched };
}

/** Whether an edit only changes text inside lines, which leaves the characters around it as they are. */
const typed = (tr: Transaction): boolean =>
  tr.steps.every((step, i) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true;
    if (!(step instanceof ReplaceStep)) return false;
    const { from, to, slice } = step;
    const doc = tr.docs[i]!;
    return (
      doc.resolve(from).parent.isTextblock &&
      doc.resolve(from).sameParent(doc.resolve(to)) &&
      (slice.size === 0 || slice.content.firstChild!.isText)
    );
  });

interface Shown {
  spans: ReadonlyMap<string, Span>;
  drawn: DecorationSet;
}

export interface MarkHost {
  doc: Y.Doc;
  view(): EditorView;
  /** The fragment that is on screen: the note's own, or the one in the copy of a locked note. */
  body(): Y.XmlFragment;
  /** True while a change of another device is being shown. */
  applying(): boolean;
  onPress?: ((ids: string[], rect: DOMRect) => void) | undefined;
  onChange?: ((changed: NoteMarkChange[]) => void) | undefined;
  /** Runs once typing rests; again asked for, it starts to wait anew. */
  later(run: () => void): void;
}

export function noteMarks(host: MarkHost) {
  const key = new PluginKey<Shown>('marks');
  let places = new Map<string, Place>();
  let current: string | null = null;
  /** The document as typing left it, while the positions have not been checked against it. */
  let unchecked: PMNode | null = null;
  /** The edit at hand wrote lines anew. */
  let rewritten = false;

  const draw = (id: string, { from, to }: Span) =>
    Decoration.inline(
      from,
      to,
      {
        // An element for each, so that marks can overlap.
        nodeName: 'span',
        class: id === current ? 'rcm-note-mark rcm-note-mark-current' : 'rcm-note-mark',
        'data-mark': id,
      },
      { id },
    );
  const show = (doc: PMNode, spans: ReadonlyMap<string, Span>): Shown => ({
    spans,
    drawn: DecorationSet.create(
      doc,
      [...spans].map(([id, span]) => draw(id, span)),
    ),
  });
  /** After an edit made here: runs for every key, so only what the edit touches is drawn anew. */
  function move(tr: Transaction, shown: Shown): Shown {
    const spans = new Map<string, Span>();
    let drawn = shown.drawn.map(tr.mapping, tr.doc);
    for (const [id, before] of shown.spans) {
      const { span, touched } = follow(tr, before);
      if (span) spans.set(id, span);
      if (!touched) continue;
      drawn = drawn.remove(drawn.find(undefined, undefined, (spec) => spec.id === id));
      if (span) drawn = drawn.add(tr.doc, [draw(id, span)]);
    }
    return { spans, drawn };
  }

  /** Read the places from the document. `undone`: this device's own undo or redo changed it. */
  function read(doc: PMNode, undone: boolean): Map<string, Span> {
    const spans = new Map<string, Span>();
    if (!places.size) return spans;
    const at = layout(host.body(), doc);
    for (const [id, place] of places) {
      let span: Span | null = null;
      if (undone) {
        const known = place.ends
          .map((e) => ({ text: e.text, span: at.span(e) }))
          .filter((e) => e.span)
          .reverse();
        span = (known.find((e) => textOf(doc, e.span!) === e.text) ?? known[0])?.span ?? null;
      } else span = at.span(place.ends.at(-1)!);
      if (span) spans.set(id, span);
    }
    return spans;
  }

  function report() {
    check();
    const { spans } = key.getState(host.view().state)!;
    const changed: NoteMarkChange[] = [];
    for (const [id, place] of places) {
      const last = place.ends.at(-1)!;
      const found = spans.has(id);
      if (place.told.found === found && place.told.ends === last) continue;
      place.told = { found, ends: last };
      changed.push({ id, from: last.from, to: last.to, found });
    }
    if (changed.length) host.onChange?.(changed);
  }

  /** The document holds the change now. `own`: it was made here, so new positions are ours to give. */
  function settle(own: boolean) {
    unchecked = null;
    if (!places.size) return;
    const { doc } = host.view().state;
    const { spans } = key.getState(host.view().state)!;
    const at = layout(host.body(), doc);
    let news = false;
    for (const [id, place] of places) {
      const span = spans.get(id) ?? null;
      let last = place.ends.at(-1)!;
      // What another device would find, or this one when it opens the note again.
      const seen = own ? at.span(last, false) : span;
      if (seen?.from !== span?.from || seen?.to !== span?.to) {
        // Of "aa" Yjs may have kept the other "a" than the one deleted here. A passage that is gone
        // gets its positions the wrong way round, which find nothing.
        last = ends(span ? at.range(span) : { from: last.to, to: last.from });
        place.ends.push(last);
        if (place.ends.length > KEPT) place.ends.splice(1, 1);
      }
      if (span) last.text = textOf(doc, span);
      news ||= place.told.found !== Boolean(span) || place.told.ends !== last;
    }
    if (news) host.later(report);
  }

  /**
   * Typing leaves the positions right but for rare cases ("a" typed before "ab" can be the second "a"
   * for Yjs), so they are checked when it rests, and before anything else than this editor writes into
   * the document: undo and other devices' changes start from them.
   */
  function check() {
    if (unchecked && unchecked === host.view().state.doc) settle(true);
  }
  const beforeOthers = (transaction: Y.Transaction) => {
    if (transaction.origin !== ySyncPluginKey) check();
  };
  host.doc.on('beforeTransaction', beforeOthers);

  const redraw = (spans: ReadonlyMap<string, Span>) => {
    const view = host.view();
    view.dispatch(view.state.tr.setMeta(key, spans));
  };

  const plugin: Plugin<Shown> = new Plugin<Shown>({
    key,
    state: {
      init: (_config, state) => show(state.doc, read(state.doc, false)),
      apply(tr, shown) {
        const given = tr.getMeta(key) as ReadonlyMap<string, Span> | undefined;
        if (given) return show(tr.doc, given);
        if (!tr.docChanged || !places.size) return shown;
        // y-prosemirror replaces the whole document: its steps say nothing about places.
        if (tr.getMeta(ySyncPluginKey)) {
          rewritten = true;
          return show(tr.doc, read(tr.doc, !host.applying()));
        }
        if (!typed(tr)) rewritten = true;
        return move(tr, shown);
      },
    },
    view: () => ({
      update(view, previous) {
        if (view.state.doc === previous.doc || !places.size) return;
        const now = rewritten || host.applying();
        rewritten = false;
        if (now) return settle(!host.applying());
        unchecked = view.state.doc;
        host.later(report);
      },
    }),
    props: {
      decorations: (state) => key.getState(state)!.drawn,
      handleDOMEvents: {
        click(view, event) {
          const pressed: HTMLElement[] = [];
          for (
            let el = event.target as HTMLElement | null;
            el && el !== view.dom;
            el = el.parentElement
          )
            if (el.dataset.mark !== undefined) pressed.push(el);
          // The end of selecting words is a click too.
          const selected = view.dom.ownerDocument.getSelection()?.isCollapsed === false;
          if (!pressed.length || selected) return false;
          const { clientX: x, clientY: y } = event;
          const rect =
            [...pressed[0]!.getClientRects()].find(
              (r) => r.left <= x && x <= r.right && r.top <= y && y <= r.bottom,
            ) ?? pressed[0]!.getBoundingClientRect();
          host.onPress?.([...new Set(pressed.map((el) => el.dataset.mark!))], rect);
          return false;
        },
      },
    },
  });

  return {
    plugin,
    check,
    settle,
    /** The selected words, or null when no text is selected. */
    selected(): NoteSelectionRange | null {
      const { doc, selection } = host.view().state;
      if (!(selection instanceof TextSelection || selection instanceof AllSelection)) return null;
      const span = words(doc, selection.from, selection.to);
      return span && { ...layout(host.body(), doc).range(span), text: textOf(doc, span) };
    },
    /** Where a range is in `doc`, which shows `body()`. */
    locate: (range: NoteRange, doc: PMNode) => layout(host.body(), doc).span(ends(range)),
    destroy() {
      report();
      host.doc.off('beforeTransaction', beforeOthers);
    },
    set(marks: readonly NoteMark[]): NoteMarkState[] {
      check();
      const { doc } = host.view().state;
      const before = places;
      const kept = key.getState(host.view().state)!.spans;
      places = new Map();
      const fresh = new Set<string>();
      for (const mark of marks) {
        const old = before.get(mark.id);
        // Positions it had before: the host has not stored the newer ones yet.
        if (old?.ends.some((e) => sameBytes(e.from, mark.from) && sameBytes(e.to, mark.to))) {
          places.set(mark.id, old);
          continue;
        }
        const given = ends(mark);
        places.set(mark.id, { ends: [given], told: { found: true, ends: given } });
        fresh.add(mark.id);
      }
      if (fresh.size || [...before.keys()].join('\n') !== [...places.keys()].join('\n')) {
        const found = read(doc, false);
        const spans = new Map<string, Span>();
        for (const id of places.keys()) {
          const span = fresh.has(id) ? found.get(id) : kept.get(id);
          if (span) spans.set(id, span);
        }
        redraw(spans);
        settle(host.view().editable);
      }
      const { spans } = key.getState(host.view().state)!;
      // The answer says "not found": words that arrive before the next report are news all the same.
      for (const [id, { told }] of places) if (told.found && !spans.has(id)) told.found = null;
      return [...places.keys()].map((id) => ({ id, found: spans.has(id) }));
    },
    show(id: string | null): boolean {
      const view = host.view();
      if (current !== id) {
        current = id;
        redraw(key.getState(view.state)!.spans);
      }
      const at = [...view.dom.querySelectorAll<HTMLElement>('[data-mark]')].find(
        (el) => el.dataset.mark === id,
      );
      at?.scrollIntoView?.({ block: 'center' });
      return Boolean(at);
    },
  };
}
