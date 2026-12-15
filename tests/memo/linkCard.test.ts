import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import type { Content, JSONContent } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { StarterKit } from '@tiptap/starter-kit';
import { LinkCard, isAllowedLinkUrl } from '../../src/extensions/linkCard';
import type { LinkCardOptions } from '../../src/extensions/linkCard';

const URL_A = 'https://example.test/post';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
  document.body.innerHTML = '';
});

function make(content: Content = '<p></p>', options: Partial<LinkCardOptions> = {}): Editor {
  const element = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({
    element,
    extensions: [StarterKit, LinkCard.configure(options)],
    content,
  });
  editors.push(editor);
  return editor;
}

/** Runs the paste handlers with a clipboard stub (jsdom has no `ClipboardEvent`). */
function paste(editor: Editor, text: string, files: unknown[] = []): boolean {
  const event = {
    preventDefault() {},
    clipboardData: { files, getData: (type: string) => (type === 'text/plain' ? text : '') },
  } as unknown as ClipboardEvent;
  return !!editor.view.someProp('handlePaste', (handle) => handle(editor.view, event, Slice.empty));
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const blocks = (editor: Editor): JSONContent[] => editor.getJSON().content ?? [];
const cards = (editor: Editor) => blocks(editor).filter((node) => node.type === 'linkCard');
const linkHrefs = (editor: Editor) =>
  blocks(editor)
    .flatMap((node) => node.content ?? [])
    .flatMap((node) => node.marks ?? [])
    .filter((mark) => mark.type === 'link')
    .map((mark) => mark.attrs?.href as unknown);

describe('isAllowedLinkUrl', () => {
  it('accepts only absolute http, https and mailto URLs', () => {
    for (const url of [URL_A, 'http://example.test', 'mailto:a@example.test']) {
      expect(isAllowedLinkUrl(url)).toBe(true);
    }
    for (const url of [
      'javascript:alert(1)',
      'ftp://example.test',
      '/relative',
      'example.test',
      'http:example.test',
      'mailto:',
      'https://a.test/ b',
      `${URL_A}\n`,
    ]) {
      expect(isAllowedLinkUrl(url)).toBe(false);
    }
  });
});

describe('pasting a URL', () => {
  it('creates a pending card in an empty paragraph and fills it from the fetcher', async () => {
    const fetchLinkCard = vi.fn(async () => ({
      title: 'T',
      description: 'D',
      imageAsset: 'https://example.test/i.png',
    }));
    const editor = make('<p></p>', { fetchLinkCard });
    expect(paste(editor, `  ${URL_A}\n`)).toBe(true);
    expect(cards(editor)[0]?.attrs).toMatchObject({ url: URL_A, pending: true });
    expect(editor.view.dom.querySelector('.rcm-link-card[data-pending]')).not.toBeNull();

    await flush();
    expect(fetchLinkCard).toHaveBeenCalledWith(URL_A);
    expect(cards(editor)[0]?.attrs).toMatchObject({
      title: 'T',
      description: 'D',
      site: 'example.test',
      pending: false,
    });
    const card = editor.view.dom.querySelector('.rcm-link-card');
    expect(card?.hasAttribute('data-pending')).toBe(false);
    expect(card?.querySelector('img')?.getAttribute('src')).toBe('https://example.test/i.png');
    expect(card?.querySelector('a')).toBeNull();
  });

  it('leaves the cursor in a paragraph after the card', () => {
    const editor = make();
    paste(editor, URL_A);
    expect(blocks(editor).map((node) => node.type)).toEqual(['linkCard', 'paragraph']);
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
  });

  it.each([
    ['null', async () => null],
    ['a rejection', async () => Promise.reject(new Error('offline'))],
    [
      'a synchronous throw',
      () => {
        throw new Error('broken');
      },
    ],
  ])('keeps a URL-only card when the fetcher gives %s', async (_name, fetchLinkCard) => {
    const editor = make('<p></p>', { fetchLinkCard });
    paste(editor, URL_A);
    await flush();
    expect(cards(editor)[0]?.attrs).toMatchObject({
      title: null,
      site: 'example.test',
      pending: false,
    });
  });

  it('creates a card that is not pending without a fetcher', async () => {
    const editor = make();
    paste(editor, URL_A);
    await flush();
    expect(cards(editor)[0]?.attrs).toMatchObject({ site: 'example.test', pending: false });
  });

  it('undoes the card in one step and redo restores it filled', async () => {
    const editor = make('<p></p>', { fetchLinkCard: async () => ({ title: 'T' }) });
    paste(editor, URL_A);
    await flush();
    editor.commands.undo();
    expect(cards(editor)).toEqual([]);
    editor.commands.redo();
    expect(cards(editor)[0]?.attrs).toMatchObject({ title: 'T', pending: false });
  });

  it('links the selected text instead of creating a card', () => {
    for (const url of [URL_A, 'mailto:a@example.test']) {
      const editor = make('<p>word</p>');
      editor.commands.selectAll();
      editor.commands.setTextSelection({ from: 1, to: 5 });
      expect(paste(editor, url)).toBe(true);
      expect(cards(editor)).toEqual([]);
      expect(linkHrefs(editor)).toEqual([url]);
      expect(editor.getText()).toBe('word');
    }
  });

  it('ignores a javascript: URL over a selection', () => {
    const editor = make('<p>word</p>');
    editor.commands.setTextSelection({ from: 1, to: 5 });
    paste(editor, 'javascript:alert(1)');
    expect(linkHrefs(editor)).toEqual([]);
    expect(cards(editor)).toEqual([]);
  });

  it('does not make a card outside an empty paragraph or from other clipboard content', () => {
    const inText = make('<p>word</p>');
    inText.commands.setTextSelection(3);
    paste(inText, URL_A);
    expect(cards(inText)).toEqual([]);

    const heading = make('<h1></h1>');
    paste(heading, URL_A);
    expect(cards(heading)).toEqual([]);

    const listItem = make('<ul><li><p></p></li></ul>');
    listItem.commands.setTextSelection(3);
    paste(listItem, URL_A);
    expect(JSON.stringify(listItem.getJSON())).not.toContain('linkCard');

    for (const text of [`see ${URL_A}`, 'mailto:a@example.test']) {
      const editor = make();
      paste(editor, text);
      expect(cards(editor)).toEqual([]);
    }
    const withFile = make();
    paste(withFile, URL_A, [{}]);
    expect(cards(withFile)).toEqual([]);
  });

  it('is harmless when the editor is destroyed before the fetch settles', async () => {
    let resolve: (value: { title: string }) => void = () => {};
    const editor = make('<p></p>', {
      fetchLinkCard: () => new Promise((done) => (resolve = done)),
    });
    paste(editor, URL_A);
    await flush();
    editor.destroy();
    const dispatch = vi.spyOn(editor.view, 'dispatch');
    resolve({ title: 'T' });
    await flush();
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('cards that arrive pending', () => {
  const pending = (url: string) => ({ type: 'linkCard', attrs: { url, pending: true } });
  const doc = (...content: JSONContent[]) => ({ type: 'doc', content });

  it('fetches initial content once per URL, without an undo step', async () => {
    const fetchLinkCard = vi.fn(async () => ({ title: 'T' }));
    const editor = make(doc(pending(URL_A), pending(URL_A)), { fetchLinkCard });
    await flush();
    expect(fetchLinkCard).toHaveBeenCalledTimes(1);
    for (const card of cards(editor)) {
      expect(card.attrs).toMatchObject({ title: 'T', pending: false });
    }
    expect(editor.can().undo()).toBe(false);
  });

  it('fetches cards from setContent and from pasted card HTML', async () => {
    const fetchLinkCard = vi.fn(async (url: string) => ({ title: url }));
    const editor = make('<p></p>', { fetchLinkCard });
    editor.commands.setContent(doc(pending(URL_A)));
    await flush();
    expect(cards(editor)[0]?.attrs).toMatchObject({ title: URL_A, pending: false });

    const other = 'https://other.example.test/';
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent(
      `<div data-rcm-link-card data-url="${other}" data-pending="1"></div>`,
    );
    await flush();
    expect(cards(editor)[1]?.attrs).toMatchObject({ title: other, pending: false });
  });

  it('clears pending with the host name when there is no fetcher', async () => {
    const editor = make(doc(pending(URL_A)));
    await flush();
    expect(cards(editor)[0]?.attrs).toMatchObject({ site: 'example.test', pending: false });
    expect(editor.can().undo()).toBe(false);
  });

  it('never hands a disallowed URL to the fetcher', async () => {
    const fetchLinkCard = vi.fn(async () => ({ title: 'T' }));
    const editor = make(doc(pending('javascript:alert(1)')), { fetchLinkCard });
    await flush();
    expect(fetchLinkCard).not.toHaveBeenCalled();
    expect(cards(editor)[0]?.attrs).toMatchObject({ pending: false });
  });
});

describe('commands', () => {
  it('insertLinkCard replaces an empty paragraph, fetches, and rejects disallowed URLs', async () => {
    const editor = make('<p></p>', { fetchLinkCard: async () => ({ title: 'T' }) });
    expect(editor.commands.insertLinkCard('javascript:alert(1)')).toBe(false);
    expect(cards(editor)).toEqual([]);
    expect(editor.commands.insertLinkCard(URL_A)).toBe(true);
    expect(blocks(editor)[0]?.type).toBe('linkCard');
    await flush();
    expect(cards(editor)[0]?.attrs).toMatchObject({ title: 'T', pending: false });
  });

  it('updateLinkCard updates matching cards only', () => {
    const editor = make();
    editor.commands.insertLinkCard(URL_A);
    expect(editor.commands.updateLinkCard('https://other.test', { title: 'N' })).toBe(false);
    expect(editor.commands.updateLinkCard(URL_A, { title: 'N' })).toBe(true);
    expect(cards(editor)[0]?.attrs?.title).toBe('N');
  });

  it('linkCardToLink turns the card into a linked paragraph', () => {
    const editor = make();
    editor.commands.insertLinkCard(URL_A, { title: 'Title' });
    expect(editor.commands.linkCardToLink()).toBe(false);
    editor.commands.setNodeSelection(0);
    expect(editor.commands.linkCardToLink()).toBe(true);
    expect(cards(editor)).toEqual([]);
    expect(linkHrefs(editor)).toEqual([URL_A]);
    expect(blocks(editor)[0]?.content?.[0]?.text).toBe('Title');

    const untitled = make();
    untitled.commands.insertLinkCard(URL_A);
    expect(untitled.commands.linkCardToLink(0)).toBe(true);
    expect(blocks(untitled)[0]?.content?.[0]?.text).toBe(URL_A);
  });
});

describe('serialization', () => {
  const attrs = {
    url: URL_A,
    title: 'T',
    description: 'D',
    site: 'S',
    imageAsset: 'a_1',
    pending: true,
  };
  const data =
    `data-url="${URL_A}" data-title="T" data-description="D" data-site="S" ` +
    'data-image-asset="a_1" data-pending="1"';

  it.each(['data-rcm-link-card', 'data-mello-linkcard'])('parses the %s element', (marker) => {
    const editor = make(`<div ${marker} ${data}><span>S</span></div>`);
    expect(cards(editor)[0]?.attrs).toEqual(attrs);
  });

  it('round-trips attributes through JSON and HTML', () => {
    const editor = make({ type: 'doc', content: [{ type: 'linkCard', attrs }] });
    expect(cards(editor)[0]?.attrs).toEqual(attrs);
    expect(cards(make(editor.getHTML()))[0]?.attrs).toEqual(attrs);
  });

  it('shows host asset images through resolveAsset and none when unresolved', async () => {
    const content = { type: 'doc', content: [{ type: 'linkCard', attrs }] };
    const resolved = make(content, {
      resolveAsset: async (id) => `https://cdn.example.test/${id}`,
    });
    await flush();
    expect(resolved.view.dom.querySelector('img')?.getAttribute('src')).toBe(
      'https://cdn.example.test/a_1',
    );
    const missing = make(content, { resolveAsset: () => null });
    expect(missing.view.dom.querySelector('.rcm-link-card img')).toBeNull();
  });
});
