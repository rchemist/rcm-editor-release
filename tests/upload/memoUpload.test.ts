import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor, Node } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { RcmUploadError, normalizeUploadResult } from '../../src/upload';
import type { RcmUploadContext, RcmUploadResult, RcmUploader } from '../../src/upload';
import { Upload, createMemoExtensions } from '../../src/index';
import type { UploadOptions } from '../../src/index';
import { destroyEditors, makeEditor } from '../helpers/editor';
import { imageFile } from '../helpers/fakeXhr';

const createObjectURL = URL.createObjectURL;
const revokeObjectURL = URL.revokeObjectURL;
let revoked: string[] = [];

beforeEach(() => {
  let n = 0;
  revoked = [];
  URL.createObjectURL = vi.fn(() => `blob:test/${++n}`);
  URL.revokeObjectURL = vi.fn((url: string) => void revoked.push(url));
});
afterEach(() => {
  destroyEditors();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const q = (editor: Editor, id: string) =>
  editor.view.dom.querySelector<HTMLElement>(`[data-testid="${id}"]`);

interface Call {
  file: File;
  ctx: RcmUploadContext;
  resolve: (v: string | RcmUploadResult) => void;
  reject: (e: unknown) => void;
}

function manual(): { uploader: RcmUploader; calls: Call[] } {
  const calls: Call[] = [];
  const uploader: RcmUploader = (file, ctx) =>
    new Promise((resolve, reject) => calls.push({ file, ctx, resolve, reject }));
  return { uploader, calls };
}

const setup = (upload: Partial<UploadOptions>, content = '<p>hello</p>') =>
  makeEditor(content, { features: { upload } });

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const nodes = (editor: Editor, type: string): JSONContent[] => {
  const out: JSONContent[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === type) out.push(node);
    node.content?.forEach(walk);
  };
  walk(editor.getJSON());
  return out;
};
const srcs = (editor: Editor) => nodes(editor, 'image').map((n) => String(n.attrs?.src));

/** Editor whose image node declares only `src`. */
function bareEditor(uploadImage: RcmUploader): Editor {
  const BareImage = Node.create({
    name: 'image',
    group: 'block',
    atom: true,
    addAttributes: () => ({ src: { default: null } }),
    parseHTML: () => [{ tag: 'img' }],
    renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
  });
  return new Editor({
    extensions: [StarterKit, BareImage, Upload.configure({ uploadImage })],
    content: '<p>x</p>',
  });
}

describe('upload result size and alt', () => {
  it('keeps positive finite sizes rounded and drops invalid ones', () => {
    expect(
      normalizeUploadResult({ src: 'a', width: 10.6, height: 4, alt: 'cat', name: 'n' }),
    ).toEqual({ src: 'a', width: 11, height: 4, alt: 'cat', name: 'n' });
    for (const bad of [0, -1, 0.2, NaN, Infinity, '10', null]) {
      expect(normalizeUploadResult({ src: 'a', width: bad, height: bad, alt: 3 })).toEqual({
        src: 'a',
      });
    }
  });

  it('writes them to the image when the schema declares the attributes', async () => {
    const editor = setup({
      uploadImage: async () => ({ src: 'https://c.test/a.png', width: 30, height: 20, alt: 'A' }),
    });
    editor.commands.uploadFiles([imageFile('a.png')]);
    await editor.storage.upload.whenSettled();
    expect(nodes(editor, 'image')[0]!.attrs).toMatchObject({ width: 30, height: 20, alt: 'A' });
  });

  it('ignores them when the image node has no such attributes', async () => {
    const editor = bareEditor(async () => ({ src: 'u', width: 30, height: 20, alt: 'A' }));
    editor.commands.uploadFiles([imageFile('a.png')]);
    await editor.storage.upload.whenSettled();
    expect(nodes(editor, 'image')[0]!.attrs).toEqual({ src: 'u' });
    editor.destroy();
  });
});

describe('upload preview', () => {
  it('shows the picked image while uploading, keeps blob: out of the JSON, revokes on success', async () => {
    const { uploader, calls } = manual();
    const editor = setup({ uploadImage: uploader });
    editor.commands.uploadFiles([imageFile('a.png')]);
    await tick();
    const preview = q(editor, 'rcm-upload-preview');
    expect(preview?.getAttribute('src')).toBe('blob:test/1');
    expect(preview?.classList.contains('rcm-upload-preview')).toBe(true);
    expect(JSON.stringify(editor.getJSON())).not.toContain('blob:');
    calls[0]!.ctx.onProgress?.(0.5);
    expect(q(editor, 'rcm-upload-placeholder')?.getAttribute('data-progress')).toBe('0.5');
    expect(revoked).toEqual([]);

    calls[0]!.resolve('https://c.test/a.png');
    await editor.storage.upload.whenSettled();
    expect(q(editor, 'rcm-upload-preview')).toBeNull();
    expect(revoked).toEqual(['blob:test/1']);
    expect(JSON.stringify(editor.getJSON())).not.toContain('blob:');
  });

  it('keeps one object URL through failure and retry, revoked on dismiss', async () => {
    const { uploader, calls } = manual();
    const editor = setup({ uploadImage: uploader });
    editor.commands.uploadFiles([imageFile('a.png')]);
    await tick();
    calls[0]!.reject(new Error('no'));
    await editor.storage.upload.whenSettled();
    expect(q(editor, 'rcm-upload-preview')?.getAttribute('src')).toBe('blob:test/1');
    q(editor, 'rcm-upload-retry')!.click();
    expect(q(editor, 'rcm-upload-preview')?.getAttribute('src')).toBe('blob:test/1');
    q(editor, 'rcm-upload-dismiss')!.click();
    expect(revoked).toEqual(['blob:test/1']);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('revokes on destroy and when the surrounding content is deleted', async () => {
    const { uploader } = manual();
    const first = setup({ uploadImage: uploader });
    first.commands.uploadFiles([imageFile('a.png')], { at: 3 });
    first.commands.setContent('<p>replaced</p>');
    expect(revoked).toEqual(['blob:test/1']);
    first.commands.uploadFiles([imageFile('b.png')]);
    first.destroy();
    expect(revoked).toEqual(['blob:test/1', 'blob:test/2']);
  });

  it('has no preview with preview: false, for other files, or without createObjectURL', async () => {
    const { uploader } = manual();
    const off = setup({ uploadImage: uploader, preview: false });
    off.commands.uploadFiles([imageFile('a.png')]);
    expect(q(off, 'rcm-upload-placeholder')).not.toBeNull();
    expect(q(off, 'rcm-upload-preview')).toBeNull();

    const other = setup({ uploadFile: uploader });
    other.commands.uploadFiles([new File(['x'], 'd.pdf', { type: 'application/pdf' })]);
    expect(q(other, 'rcm-upload-preview')).toBeNull();

    URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL;
    const none = setup({ uploadImage: uploader });
    none.commands.uploadFiles([imageFile('a.png')]);
    expect(q(none, 'rcm-upload-placeholder')).not.toBeNull();
    expect(q(none, 'rcm-upload-preview')).toBeNull();
  });
});

describe('pending uploads', () => {
  it('counts uploading and failed placeholders and reports every change', async () => {
    const { uploader, calls } = manual();
    const seen: number[] = [];
    const editor = setup({
      uploadImage: uploader,
      handlers: () => ({ onPendingChange: (count) => seen.push(count) }),
    });
    expect(editor.storage.upload.pendingCount()).toBe(0);
    editor.commands.uploadFiles([imageFile('a.png'), imageFile('b.png'), imageFile('c.png')]);
    expect(editor.storage.upload.pendingCount()).toBe(3);
    await tick();
    calls[0]!.resolve('u0');
    await tick();
    calls[1]!.reject(new Error('no'));
    await tick();
    expect(editor.storage.upload.pendingCount()).toBe(2); // one uploading, one failed
    calls[2]!.resolve('u2');
    await editor.storage.upload.whenSettled();
    expect(editor.storage.upload.pendingCount()).toBe(1);
    q(editor, 'rcm-upload-dismiss')!.click();
    expect(editor.storage.upload.pendingCount()).toBe(0);
    expect(seen).toEqual([3, 2, 1, 0]);
  });

  it("onFailure: 'remove' drops the placeholder after onUploadError", async () => {
    const original = new Error('server');
    const seen: [RcmUploadError, File][] = [];
    const counts: number[] = [];
    const editor = setup({
      onFailure: 'remove',
      uploadImage: async () => {
        throw original;
      },
      onUploadError: (error, file) => void seen.push([error, file]),
      onPendingChange: (count) => counts.push(count),
    });
    const before = JSON.stringify(editor.getJSON());
    editor.commands.uploadFiles([imageFile('a.png')]);
    await editor.storage.upload.whenSettled();
    expect(seen).toHaveLength(1);
    expect(seen[0]![0]).toBeInstanceOf(RcmUploadError);
    expect((seen[0]![0] as { cause?: unknown }).cause).toBe(original);
    expect(seen[0]![1].name).toBe('a.png');
    expect(q(editor, 'rcm-upload-error')).toBeNull();
    expect(q(editor, 'rcm-upload-placeholder')).toBeNull();
    expect(editor.storage.upload.pendingCount()).toBe(0);
    expect(counts).toEqual([1, 0]);
    expect(JSON.stringify(editor.getJSON())).toBe(before);
    expect(revoked).toHaveLength(1);
  });
});

describe('placeholder position', () => {
  it('in a memo list item the placeholder is a block where the image lands, after the list', async () => {
    const { uploader, calls } = manual();
    const editor = new Editor({
      extensions: createMemoExtensions({ upload: { uploadImage: uploader } }),
      content: '<p>above</p><ul><li><p>item</p></li></ul><p>below</p>',
    });
    editor.commands.setTextSelection(14); // end of the item text
    editor.commands.uploadFiles([imageFile('a.png')]);
    await tick();
    const list = editor.view.dom.querySelector('ul')!;
    const placeholder = q(editor, 'rcm-upload-placeholder');
    // Breaks when the placeholder is drawn at the cursor, inside the item.
    expect(placeholder?.classList.contains('rcm-upload-widget--block')).toBe(true);
    expect(list.contains(placeholder)).toBe(false);
    expect(list.nextElementSibling).toBe(placeholder);

    calls[0]!.resolve('https://c.test/a.png');
    await editor.storage.upload.whenSettled();
    // The image takes the placeholder's place.
    expect(q(editor, 'rcm-upload-placeholder')).toBeNull();
    expect((editor.getJSON().content ?? []).map((n) => n.type)).toEqual([
      'paragraph',
      'bulletList',
      'image',
      'paragraph',
    ]);
    expect(list.nextElementSibling?.tagName).toBe('FIGURE');
    editor.destroy();
  });
});

describe('file order', () => {
  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const anchors: [string, string, number][] = [
    ['an empty paragraph', '<p></p>', 1],
    ['the start of a paragraph', '<p>hello</p>', 1],
    ['the middle of a paragraph', '<p>hello</p>', 3],
    ['the end of a paragraph', '<p>hello</p>', 6],
    ['between blocks', '<p>a</p><p>b</p>', 3],
  ];

  it.each(anchors)(
    'matches the input order for any completion order at %s',
    async (_, html, at) => {
      for (const order of orders) {
        const { uploader, calls } = manual();
        const editor = setup({ uploadImage: uploader }, html);
        editor.commands.uploadFiles([imageFile('0.png'), imageFile('1.png'), imageFile('2.png')], {
          at,
        });
        await tick();
        for (const i of order) {
          calls[i]!.resolve(`u${i}`);
          await tick();
        }
        expect(srcs(editor), `completion ${order.join('')}`).toEqual(['u0', 'u1', 'u2']);
        // Nothing of the original text is lost.
        expect(editor.state.doc.textContent).toBe(textOf(html));
      }
    },
  );

  it('keeps remaining placeholders on their side of an inserted result', async () => {
    const { uploader, calls } = manual();
    const editor = setup({ uploadImage: uploader });
    editor.commands.uploadFiles([imageFile('0.png'), imageFile('1.png'), imageFile('2.png')]);
    await tick();
    calls[1]!.resolve('u1');
    await tick();
    const shown = Array.from(
      editor.view.dom.querySelectorAll('.rcm-upload-name, img[src="u1"]'),
      (el) => el.getAttribute('src') ?? el.textContent,
    );
    expect(shown).toEqual(['0.png', 'u1', '2.png']);
  });

  it('keeps an earlier upload alive when the later result behind it is deleted', async () => {
    const { uploader, calls } = manual();
    const editor = setup({ uploadImage: uploader });
    editor.commands.uploadFiles([imageFile('0.png'), imageFile('1.png')]);
    await tick();
    calls[1]!.resolve('u1');
    await tick();
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    editor.commands.deleteRange({ from: at, to: at + 1 });
    expect(calls[0]!.ctx.signal.aborted).toBe(false);
    calls[0]!.resolve('u0');
    await editor.storage.upload.whenSettled();
    expect(srcs(editor)).toEqual(['u0']);
  });

  it('keeps file order when images and file links are mixed', async () => {
    const pdf = new File(['x'], 'd.pdf', { type: 'application/pdf' });
    for (const [files, order] of [
      [
        [imageFile('0.png'), pdf],
        [0, 1],
      ],
      [
        [imageFile('0.png'), pdf],
        [1, 0],
      ],
      [
        [pdf, imageFile('1.png')],
        [0, 1],
      ],
      [
        [pdf, imageFile('1.png')],
        [1, 0],
      ],
    ] as [File[], number[]][]) {
      const { uploader, calls } = manual();
      const editor = setup({ uploadImage: uploader, uploadFile: uploader }, '<p>hello</p>');
      editor.commands.uploadFiles(files, { at: 3 });
      await tick();
      for (const i of order) {
        calls[i]!.resolve(`https://c.test/${i}`);
        await tick();
      }
      const html = editor.getHTML();
      expect(html.indexOf('https://c.test/0')).toBeGreaterThan(-1);
      expect(html.indexOf('https://c.test/0')).toBeLessThan(html.indexOf('https://c.test/1'));
    }
  });
});

function textOf(html: string): string {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el.textContent ?? '';
}
