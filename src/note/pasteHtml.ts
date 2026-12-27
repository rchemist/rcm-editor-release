// Pasted HTML in the shape of a note: every line a block of its own, every table cell one line.
import { flattenListsIn, isFileCard } from './clipboard';

const LINES = 'p, h1, h2, h3, h4, h5, h6, [data-line]';
const BLOCKS =
  'address, article, aside, blockquote, caption, dd, details, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, img, li, main, nav, ol, p, pre, section, summary, table, tbody, td, tfoot, th, thead, tr, ul';
const HAS_WORK = /<(?:ul|ol|img|br|pre|table)\b|white-space|data-note-file/i;
const BARE_CELLS = /^(?:\s|<meta[^>]*>|<!--[^>]*-->)*<(?:tr|t[dh]|tbody|thead|tfoot)\b/i;
const SPACE = /white-space(?:-collapse)?:\s*(?:(pre|break-spaces)|normal|nowrap|collapse)/i;

const blank = (text: string | null) => !/\S/.test(text ?? '');

function textsIn(root: Node): Text[] {
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  while (walker.nextNode()) out.push(walker.currentNode as Text);
  return out;
}

function keepsSpace(from: HTMLElement | null): boolean {
  for (let node = from; node; node = node.parentElement) {
    const said = SPACE.exec(node.getAttribute('style') ?? '');
    if (said) return Boolean(said[1]);
    if (node.nodeName === 'PRE') return true;
  }
  return false;
}

/** Where white space counts, a line break in the text is one on the screen. */
function breakLines(root: HTMLElement) {
  for (const text of textsIn(root)) {
    if (!text.data.includes('\n')) continue;
    if (!keepsSpace(text.parentElement)) continue;
    // Between blocks it only lays out the source.
    if (blank(text.data) && text.parentElement!.querySelector(`:scope > :is(${BLOCKS})`)) continue;
    const page = text.ownerDocument;
    text.replaceWith(
      ...text.data.split('\n').flatMap((line, i) => (i ? [page.createElement('br'), line] : line)),
    );
  }
}

/** Makes one line of all the text, a space where a line ended. Returns how many ends there were. */
function joinLines(root: HTMLElement): number {
  const page = root.ownerDocument;
  const gaps = new Set<Text>();
  const gap = () => {
    const text = page.createTextNode(' ');
    gaps.add(text);
    return text;
  };
  for (const br of root.querySelectorAll('br')) br.replaceWith(gap());
  for (const block of [...root.querySelectorAll(BLOCKS)].reverse())
    if (block.nodeName !== 'IMG' && !isFileCard(block))
      block.replaceWith(gap(), ...block.childNodes, gap());
  let joined = 0;
  let last = '';
  let open: Text | undefined;
  for (const text of textsIn(root)) {
    if (gaps.has(text)) {
      if (open || !last) text.remove();
      else open = text;
    } else if (!blank(text.data)) {
      if (open) {
        joined++;
        if (/\s$/.test(last) || /^\s/.test(text.data)) open.remove();
      }
      open = undefined;
      last = text.data;
    }
  }
  open?.remove();
  return joined;
}

/** Cells hold one line of text and pictures. A table that only lays a page out gives way to its contents. */
function flattenTables(root: HTMLElement): boolean {
  let changed = false;
  for (const table of root.querySelectorAll('table')) {
    const cells = [...table.querySelectorAll<HTMLElement>('td, th')];
    const layout =
      table.querySelector('table') !== null ||
      (cells.length === 1 && joinLines(cells[0]!.cloneNode(true) as HTMLElement) > 0);
    if (layout) {
      const own = [...table.querySelectorAll<HTMLElement>('td, th, caption')].filter(
        (cell) => cell.closest('table') === table,
      );
      table.replaceWith(
        ...own.map((cell) => {
          const block = root.ownerDocument.createElement('div');
          block.append(...cell.childNodes);
          return block;
        }),
      );
      changed = true;
      continue;
    }
    for (const cell of cells) {
      if (!cell.querySelector(`br, :is(${BLOCKS}):not(img)`)) continue;
      changed = true;
      joinLines(cell);
    }
  }
  return changed;
}

/** Puts text that stands beside blocks, or right in a container, into a line when it has a break. */
function wrapLooseLines(root: HTMLElement) {
  for (const br of root.querySelectorAll('br')) {
    // Already in a line, made here for an earlier break too.
    if (br.closest(LINES)) continue;
    const loose = (node: Node | null): node is ChildNode =>
      node !== null &&
      (node.nodeType !== 1 ||
        !((node as Element).matches(BLOCKS) || (node as Element).querySelector(BLOCKS)));
    let top: ChildNode = br;
    while (top.parentElement !== root && loose(top.parentElement)) top = top.parentElement;
    while (loose(top.previousSibling)) top = top.previousSibling;
    const run: ChildNode[] = [];
    for (let node: ChildNode | null = top; loose(node); node = node.nextSibling) run.push(node);
    const line = root.ownerDocument.createElement('p');
    top.before(line);
    // A break right after a picture only ends the picture's line.
    const ends = line.previousSibling?.nodeName === 'IMG' && run[0]!.nodeName === 'BR';
    if (ends) run.shift()!.remove();
    if (run.length > 0) line.append(...run);
    else line.remove();
  }
}

/** A copy of `line` with what stands behind `node`, which leaves `line`. */
function cutAfter(node: Element, line: Element): HTMLElement {
  let rest: HTMLElement | undefined;
  for (let at = node; ; at = at.parentElement!) {
    const parent = at.parentElement!;
    const part = parent.cloneNode(false) as HTMLElement;
    if (rest) part.append(rest);
    while (at.nextSibling) part.append(at.nextSibling);
    rest = part;
    if (parent === line) return part;
  }
}

function splitLines(root: HTMLElement) {
  /** Lines whose last break was seen. */
  const split = new Set<Element>();
  // From the end, so each break moves only what stands between it and the next.
  for (const br of [...root.querySelectorAll('br')].reverse()) {
    const line = br.closest(LINES);
    if (!line) continue;
    const next = cutAfter(br, line);
    br.remove();
    const last = !split.has(line);
    split.add(line);
    // Nothing behind the last break: it makes no line of its own.
    if (last && blank(next.textContent) && !next.querySelector('img')) continue;
    next.removeAttribute('data-pm-slice');
    if (next.hasAttribute('data-line')) {
      // As with an item of several blocks: only its first line has the bullet or the box.
      next.setAttribute('data-kind', 'body');
      next.setAttribute('data-checked', 'false');
    }
    line.after(next);
  }
}

export interface PasteTarget {
  /** Pictures that stay. */
  keepsImage(src: string): boolean;
  /** File cards that stay. The name of another stays as text. */
  keepsFile(src: string): boolean;
  /** Into a table cell, which holds one line of text and pictures. */
  intoCell: boolean;
}

/** Lists, line breaks and tables of other apps as lines and plain cells; no pictures from elsewhere. */
export function shapePasted(
  html: string,
  { keepsImage, keepsFile, intoCell }: PasteTarget,
): string {
  if (!intoCell && !HAS_WORK.test(html)) return html;
  // On their own, rows and cells would be dropped by the parser.
  const source = BARE_CELLS.test(html) ? `<table>${html}</table>` : html;
  const { body } = new DOMParser().parseFromString(source, 'text/html');
  for (const br of body.querySelectorAll('br.Apple-interchange-newline')) br.remove();
  for (const img of body.querySelectorAll('img'))
    if (!keepsImage(img.getAttribute('src') ?? '')) img.remove();
  for (const card of [...body.querySelectorAll('[data-note-file]')]) {
    if (keepsFile(card.getAttribute('data-src') ?? '')) continue;
    const name = card.getAttribute('data-name') ?? card.textContent ?? '';
    const line = body.ownerDocument.createElement('p');
    line.textContent = name;
    card.replaceWith(line);
  }
  breakLines(body);
  const reshaped = flattenTables(body);
  const table = body.querySelector('table');
  if (intoCell && (!table || body.textContent!.trim() !== table.textContent!.trim())) {
    const slice = body.querySelector('[data-pm-slice]') !== null;
    joinLines(body);
    const line = body.ownerDocument.createElement('span');
    line.append(...body.childNodes);
    if (slice) line.setAttribute('data-pm-slice', '0 0 []');
    body.append(line);
    return body.innerHTML;
  }
  // How open the copied slice was is not known any more.
  if (reshaped) body.querySelector('[data-pm-slice]')?.setAttribute('data-pm-slice', '0 0 []');
  flattenListsIn(body);
  wrapLooseLines(body);
  splitLines(body);
  return body.innerHTML;
}
