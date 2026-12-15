import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { createMemoExtensions, sanitizeMemoContent } from '../../src/memo/kit';
import type { CreateMemoExtensionsOptions } from '../../src/memo/kit';
import { pressKey } from '../helpers/editor';

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
});

function memo(content: string | JSONContent = '', options: CreateMemoExtensionsOptions = {}) {
  const editor = new Editor({ extensions: createMemoExtensions(options), content });
  editors.push(editor);
  return editor;
}

function load(editor: Editor, json: JSONContent) {
  editor.commands.setContent(sanitizeMemoContent(json, editor.schema).toJSON());
}

const types = (json: JSONContent): string[] => (json.content ?? []).map((n) => n.type ?? '');

describe('memo schema', () => {
  it('has exactly the memo nodes and marks', () => {
    const editor = memo();
    const nodes = Object.keys(editor.schema.nodes).sort();
    expect(nodes).toEqual(
      [
        'blockquote',
        'bulletList',
        'codeBlock',
        'doc',
        'hardBreak',
        'heading',
        'horizontalRule',
        'image',
        'linkCard',
        'listItem',
        'orderedList',
        'paragraph',
        'text',
      ].sort(),
    );
    expect(Object.keys(editor.schema.marks).sort()).toEqual(
      ['bold', 'code', 'italic', 'link', 'underline'].sort(),
    );
  });

  it('keeps heading level 1 only: h2 parses as a paragraph', () => {
    const editor = memo('<h1>A</h1><h2>B</h2>');
    expect(editor.getJSON().content?.map((n) => [n.type, n.attrs?.level])).toEqual([
      ['heading', 1],
      ['paragraph', undefined],
    ]);
  });

  it('lists do not nest', () => {
    const editor = memo('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>');
    const list: JSONContent | undefined = editor.getJSON().content?.[0];
    expect(list?.type).toBe('bulletList');
    for (const item of list?.content ?? []) expect(types(item)).toEqual(['paragraph']);
    expect(editor.getText()).toContain('b');
  });

  it('applies Markdown input rules (#, >, -, 1., ```, ---)', () => {
    const editor = memo();
    const type = (text: string) => {
      editor.commands.clearContent();
      const { view } = editor;
      for (const ch of text) {
        const { from, to } = view.state.selection;
        const handled = view.someProp('handleTextInput', (f) =>
          f(view, from, to, ch, () => view.state.tr.insertText(ch, from, to)),
        );
        if (!handled) view.dispatch(view.state.tr.insertText(ch, from, to));
      }
      return editor.getJSON().content?.[0]?.type;
    };
    expect(type('# ')).toBe('heading');
    expect(type('> ')).toBe('blockquote');
    expect(type('- ')).toBe('bulletList');
    expect(type('1. ')).toBe('orderedList');
    expect(type('``` ')).toBe('codeBlock');
    expect(type('---')).toBe('horizontalRule');
  });

  it('link marks accept http, https and mailto only', () => {
    const editor = memo('<p><a href="javascript:alert(1)">x</a> <a href="mailto:a@b.c">m</a></p>');
    const marks = (editor.getJSON().content?.[0]?.content ?? []).flatMap((t) => t.marks ?? []);
    expect(marks.map((m) => m.attrs?.href)).toEqual(['mailto:a@b.c']);
    editor.commands.setTextSelection({ from: 1, to: 2 });
    expect(editor.commands.setLink({ href: 'javascript:alert(1)' })).toBe(false);
  });
});

describe('memo loading drops what the schema lacks', () => {
  it('drops unknown nodes and marks but keeps their text', () => {
    const editor = memo();
    load(editor, {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'cell' }] }],
                },
              ],
            },
          ],
        },
        {
          type: 'paragraph',
          attrs: { textAlign: 'center', lineHeight: 2 },
          content: [
            {
              type: 'text',
              text: 'red',
              marks: [{ type: 'textStyle', attrs: { color: 'red' } }, { type: 'bold' }],
            },
          ],
        },
      ],
    });
    const json: JSONContent = editor.getJSON();
    expect(types(json)).toEqual(['paragraph', 'paragraph']);
    expect(json.content?.[0]?.content?.[0]?.text).toBe('cell');
    expect(json.content?.[1]?.attrs).toBeUndefined();
    expect(json.content?.[1]?.content?.[0]?.marks).toEqual([{ type: 'bold' }]);
  });

  it('flattens nested list items into siblings', () => {
    const editor = memo();
    const item = (text: string, extra: JSONContent[] = []): JSONContent => ({
      type: 'listItem',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }, ...extra],
    });
    load(editor, {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [item('a', [{ type: 'bulletList', content: [item('b')] }]), item('c')],
        },
      ],
    });
    const list: JSONContent | undefined = editor.getJSON().content?.[0];
    expect(list?.type).toBe('bulletList');
    expect((list?.content ?? []).map((li) => li.content?.[0]?.content?.[0]?.text)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('moves an image out of a paragraph and keeps the following text', () => {
    const editor = memo();
    load(editor, {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'before' },
            { type: 'image', attrs: { src: 'a_1', width: 10, height: 20 } },
            { type: 'text', text: 'after' },
          ],
        },
      ],
    });
    const json: JSONContent = editor.getJSON();
    expect(types(json)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(json.content?.[1]?.attrs).toMatchObject({ src: 'a_1', width: 10, height: 20 });
  });
});

describe('memo image', () => {
  const doc = (caption?: JSONContent[]): JSONContent => ({
    type: 'doc',
    content: [
      {
        type: 'image',
        attrs: { src: 'a_7f3k2m9x', width: 1600, height: 1200, alt: 'room' },
        content: caption,
      },
      { type: 'paragraph' },
    ],
  });

  it('round-trips host id, size, alt and a marked caption through JSON', () => {
    const caption = [
      { type: 'text', text: '거실 ' },
      { type: 'text', text: '창가', marks: [{ type: 'bold' }] },
    ];
    const editor = memo(doc(caption));
    const image = editor.getJSON().content?.[0];
    expect(image).toEqual({
      type: 'image',
      attrs: { src: 'a_7f3k2m9x', alt: 'room', width: 1600, height: 1200 },
      content: caption,
    });
  });

  it('caption marks exclude code', () => {
    const editor = memo();
    load(editor, doc([{ type: 'text', text: 'x', marks: [{ type: 'code' }, { type: 'bold' }] }]));
    expect(editor.getJSON().content?.[0]?.content?.[0]?.marks).toEqual([{ type: 'bold' }]);
    editor.commands.setContent(
      '<figure><img src="a"><figcaption><code>y</code></figcaption></figure>',
    );
    expect(editor.getJSON().content?.[0]?.content?.[0]?.marks).toBeUndefined();
  });

  it('parses figure+figcaption and bare img HTML', () => {
    const editor = memo(
      '<figure><img src="https://x.test/a.png" width="20" height="10"><figcaption>cap <b>b</b></figcaption></figure><p><img src="a_2"></p>',
    );
    const json: JSONContent = editor.getJSON();
    expect(json.content?.[0]).toMatchObject({
      type: 'image',
      attrs: { src: 'https://x.test/a.png', width: 20, height: 10 },
    });
    expect(editor.state.doc.firstChild?.textContent).toBe('cap b');
    expect(json.content?.some((n) => n.type === 'image' && n.attrs?.src === 'a_2')).toBe(true);
  });

  it('shows host srcs through resolveAsset and keeps the id in JSON and HTML', async () => {
    const seen: string[] = [];
    const editor = memo(doc(), {
      resolveAsset: (src) => {
        seen.push(src);
        return `https://cdn.test/${src}.jpg`;
      },
    });
    const img = editor.view.dom.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://cdn.test/a_7f3k2m9x.jpg');
    expect(seen).toEqual(['a_7f3k2m9x']);
    expect(editor.getHTML()).toContain('src="a_7f3k2m9x"');
  });

  it('does not resolve http srcs and marks unresolved host srcs missing', () => {
    const editor = memo(
      {
        type: 'doc',
        content: [
          { type: 'image', attrs: { src: 'https://x.test/a.png' } },
          { type: 'image', attrs: { src: 'local_1' } },
        ],
      },
      { resolveAsset: () => null },
    );
    const figures = editor.view.dom.querySelectorAll('figure');
    expect(figures[0]?.querySelector('img')?.getAttribute('src')).toBe('https://x.test/a.png');
    expect(figures[1]?.getAttribute('data-asset-state')).toBe('missing');
    expect(figures[1]?.querySelector('img')?.hasAttribute('src')).toBe(false);
  });

  it('replaceImageSrc swaps a local id for the uploaded asset', () => {
    const editor = memo({
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: 'local_9' }, content: [{ type: 'text', text: 'c' }] },
      ],
    });
    expect(editor.commands.replaceImageSrc('nope', { src: 'x' })).toBe(false);
    expect(editor.commands.replaceImageSrc('local_9', { src: 'a_9', width: 30, height: 40 })).toBe(
      true,
    );
    expect(editor.getJSON().content?.[0]).toMatchObject({
      attrs: { src: 'a_9', width: 30, height: 40 },
      content: [{ type: 'text', text: 'c' }],
    });
  });

  it('Enter in a caption opens a paragraph below; Backspace at its start selects the image', () => {
    const editor = memo(doc([{ type: 'text', text: 'cap' }]));
    editor.commands.setTextSelection(1); // start of the caption
    expect(pressKey(editor, 'Backspace')).toBe(true);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 4)));
    expect(pressKey(editor, 'Enter')).toBe(true);
    expect(types(editor.getJSON()).slice(0, 2)).toEqual(['image', 'paragraph']);
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(editor.state.doc.firstChild?.textContent).toBe('cap');
  });

  it('insertImage replaces an empty paragraph', () => {
    const editor = memo('<p></p>');
    expect(editor.commands.insertImage({ src: 'a_1', width: 5, height: 5, caption: 'hi' })).toBe(
      true,
    );
    expect(editor.getJSON().content?.[0]).toMatchObject({
      type: 'image',
      attrs: { src: 'a_1' },
      content: [{ type: 'text', text: 'hi' }],
    });
  });
});
