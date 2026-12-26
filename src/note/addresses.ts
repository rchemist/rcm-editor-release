// Finds web and mail addresses in text, without the particles and punctuation written after them.
import { isNoteLinkUrl } from './schema';

export interface Address {
  from: number;
  to: number;
  href: string;
}

/** Endings an address may have without `https://` or `www.`: common ones that are no file names. */
const DOMAINS =
  'com|net|org|edu|gov|info|biz|kr|jp|cn|tw|uk|us|eu|de|fr|io|ai|co|me|dev|app|shop|site|online|tv';

const START = new RegExp(
  [
    '(https?:\\/\\/)',
    '((?:mailto:)?[a-z0-9_%+-]+(?:\\.[a-z0-9_%+-]+)*@(?:[a-z0-9-]+\\.)+[a-z]{2,})',
    `(www\\.(?:[a-z0-9-]+\\.)+[a-z]{2,}|(?:[a-z0-9-]+\\.)+(?:${DOMAINS}))(?![a-z0-9-]|\\.[a-z0-9])`,
  ].join('|'),
  'gi',
);

/** A match right after one of these is the middle of something else. */
const INSIDE = /[a-z0-9_@/.%+-]/i;
const PLAIN = /[a-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/i;
/** Korean and other letters: part of an address after these, a particle after a letter or digit. */
const LETTER = /[\p{L}\p{M}\p{N}]/u;
const JOINS = /[/=_#-]/;

const PARTICLE =
  /[/=_#-](?:은|는|이|가|을|를|에|의|도|로|와|과|만|나|랑|에서|에는|에도|으로|로는|부터|까지|에게|처럼|보다|이나|이랑|하고|라고|이라고|라는|이라는|입니다|이다|예요|이에요)$/;

/** Longer runs without a space are data, not addresses. */
const MAX_WORD = 4096;

function extend(word: string, start: number, at: number): number {
  let end = at;
  let letters = false;
  while (end < word.length) {
    const char = word[end]!;
    if (char.charCodeAt(0) < 128) {
      if (!PLAIN.test(char)) break;
      letters = false;
    } else {
      if (!LETTER.test(char) || !(letters || JOINS.test(word[end - 1]!))) break;
      letters = true;
    }
    end++;
  }
  const particle = PARTICLE.exec(word.slice(start, end));
  return particle ? start + particle.index + 1 : end;
}

/** Leaves out the punctuation of the sentence, and a bracket that was opened before the address. */
function trim(text: string): string {
  let out = text;
  for (;;) {
    const last = out.at(-1);
    const open = last === ')' ? '(' : last === ']' ? '[' : null;
    const loose = open !== null && out.split(open).length < out.split(last!).length;
    if (!loose && !(last && ".,:;!?'".includes(last))) return out;
    out = out.slice(0, -1);
  }
}

function inWord(word: string): Address[] {
  const out: Address[] = [];
  START.lastIndex = 0;
  for (let match = START.exec(word); match; match = START.exec(word)) {
    const [all, scheme, mail] = match;
    const from = match.index;
    if (from > 0 && INSIDE.test(word[from - 1]!)) continue;
    let to = from + all.length;
    if (scheme || (!mail && /^(?:[/?#]|:\d)/.test(word.slice(to)))) {
      to = extend(word, from, to);
    }
    const text = trim(word.slice(from, to));
    const href =
      scheme || /^mailto:/i.test(text) ? text : `${mail ? 'mailto:' : 'https://'}${text}`;
    START.lastIndex = Math.max(to, from + all.length);
    if (scheme && text.length <= scheme.length) continue;
    if (isNoteLinkUrl(href)) out.push({ from, to: from + text.length, href });
  }
  return out;
}

export function findAddresses(text: string): Address[] {
  const out: Address[] = [];
  for (const { 0: word, index } of text.matchAll(/[^\s<>"“”‘’「」『』《》\ufffc]+/g)) {
    if (word.length > MAX_WORD) continue;
    for (const found of inWord(word))
      out.push({ from: index + found.from, to: index + found.to, href: found.href });
  }
  return out;
}
