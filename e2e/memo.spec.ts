import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/**
 * Memo mode in a real browser (docs/memo.md), against `/memo.html`.
 * Desktop cases run in `chromium`, touch cases in `webkit-mobile`. Assertions read the
 * playground hook `window.__rcmMemo`, never UI text.
 */

interface JsonNode {
  type?: string;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
}

async function gotoMemo(page: Page, query = '') {
  await page.goto(`/memo.html${query}`);
  await page.waitForFunction(() => !!window.__rcmMemo);
  await expect(editable(page)).toBeVisible();
}

const editable = (page: Page): Locator => page.locator('[data-rcm-memo] .ProseMirror');

const getDoc = (page: Page): Promise<JsonNode> =>
  page.evaluate(() => window.__rcmMemo!.getJSON() as JsonNode);

const blocks = async (page: Page): Promise<JsonNode[]> => (await getDoc(page)).content ?? [];

function textOf(node: JsonNode): string {
  return node.text ?? (node.content ?? []).map(textOf).join('');
}

function walk(node: JsonNode, visit: (n: JsonNode) => void) {
  visit(node);
  for (const child of node.content ?? []) walk(child, visit);
}

function typesAndMarks(doc: JsonNode) {
  const nodes = new Set<string>();
  const marks = new Set<string>();
  walk(doc, (n) => {
    nodes.add(n.type ?? '');
    for (const mark of n.marks ?? []) marks.add(mark.type);
  });
  return { nodes: [...nodes].sort(), marks: [...marks].sort() };
}

async function setContent(page: Page, html: string) {
  await page.evaluate((h) => void window.__rcmMemo!.editor.commands.setContent(h), html);
}

async function select(page: Page, from: number, to = from) {
  await page.evaluate(
    ([f, t]) =>
      void window.__rcmMemo!.editor.chain().focus().setTextSelection({ from: f!, to: t! }).run(),
    [from, to],
  );
}

/** Dispatches a paste event carrying the given clipboard flavours. */
async function paste(page: Page, data: Record<string, string>) {
  await editable(page).evaluate((el, flavours) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(flavours)) transfer.setData(type, value);
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, data);
}

const coords = (page: Page, pos: number) =>
  page.evaluate((p) => window.__rcmMemo!.editor.view.coordsAtPos(p), pos);

/** A PNG of the given size, drawn by the browser. */
async function png(page: Page, name: string, width: number, height: number) {
  const data = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w!;
      canvas.height = h!;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#36c';
      context.fillRect(0, 0, w!, h!);
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    [width, height],
  );
  return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

/** Picks files through the keyboard bar's photo button (`?keyboardBar=always`). */
async function pickImages(page: Page, files: Awaited<ReturnType<typeof png>>[]) {
  await editable(page).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('rcm-bar-photo').click();
  await (await chooser).setFiles(files);
}

const images = async (page: Page) => (await blocks(page)).filter((b) => b.type === 'image');

test('a photo wider than the editor shrinks without distortion', async ({ page }) => {
  await gotoMemo(page, '?keyboardBar=always&uploadDelay=50');
  await pickImages(page, [await png(page, 'wide.png', 1600, 800)]);
  const picture = page.locator('.rcm-memo-image img');
  await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1600);
  const box = (await picture.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual((await editable(page).boundingBox())!.width);
  expect(box.width / box.height).toBeCloseTo(2, 1);
});

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'mouse and desktop layout');

  test('Markdown shortcuts build heading, quote, lists, code block and rule', async ({ page }) => {
    await gotoMemo(page);
    const cases: [string, string][] = [
      ['# ', 'heading'],
      ['> ', 'blockquote'],
      ['- ', 'bulletList'],
      ['1. ', 'orderedList'],
      ['``` ', 'codeBlock'],
    ];
    for (const [shortcut, type] of cases) {
      await page.evaluate(() => void window.__rcmMemo!.editor.commands.clearContent());
      await editable(page).click();
      await page.keyboard.type(`${shortcut}abc`);
      const [first] = await blocks(page);
      expect(first?.type, shortcut).toBe(type);
      expect(textOf(first!), shortcut).toBe('abc');
    }
    await page.evaluate(() => void window.__rcmMemo!.editor.commands.clearContent());
    await editable(page).click();
    await page.keyboard.type('---abc');
    expect((await blocks(page)).map((b) => b.type)).toEqual(['horizontalRule', 'paragraph']);
  });

  test('empty editor and empty caption show their placeholder', async ({ page }) => {
    await gotoMemo(page);
    const hint = (selector: string) =>
      page
        .locator(selector)
        .evaluate((el) => [
          el.getAttribute('data-placeholder'),
          getComputedStyle(el, '::before').content,
        ]);
    const [text, shown] = await hint('.ProseMirror p.is-editor-empty');
    expect(shown).toBe(`"${text}"`);

    await page.evaluate(
      () =>
        void window.__rcmMemo!.editor.commands.setContent({
          type: 'doc',
          content: [{ type: 'image', attrs: { src: 'a_missing' } }],
        }),
    );
    const [caption, captionShown] = await hint('.rcm-memo-image__caption');
    expect(captionShown).toBe(`"${caption}"`);
  });

  test('mouse selection opens the menu above it; bold and link apply; collapsing hides it', async ({
    page,
  }) => {
    await gotoMemo(page);
    // A few lines above leave room for the menu.
    await setContent(page, '<p>one</p><p>two</p><p>three</p><p>hello memo world</p>');
    const start = 1 + 5 + 5 + 7; // start of the fourth paragraph's text
    const a = await coords(page, start);
    const b = await coords(page, start + 5);
    await page.mouse.move(a.left, (a.top + a.bottom) / 2);
    await page.mouse.down();
    await page.mouse.move(b.left, (b.top + b.bottom) / 2, { steps: 5 });
    await page.mouse.up();

    const menu = page.getByTestId('rcm-selection-menu');
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await coords(page, start)).top);

    const marked = async () => (await blocks(page))[3]!.content![0]!;
    await page.getByTestId('rcm-selection-bold').click();
    expect((await marked()).marks?.map((m) => m.type)).toEqual(['bold']);
    await expect(menu).toBeVisible();

    await page.getByTestId('rcm-selection-link').click();
    await page.getByTestId('rcm-selection-link-input').fill('https://example.com/a');
    await page.keyboard.press('Enter');
    const link = (await marked()).marks?.find((m) => m.type === 'link');
    expect(link?.attrs?.href).toBe('https://example.com/a');
    expect((await marked()).text).toBe('hello');

    await page.keyboard.press('ArrowRight');
    await expect(menu).toHaveCount(0);
  });

  test('menu at the first line stays inside the viewport without covering the selection', async ({
    page,
  }) => {
    await gotoMemo(page);
    await setContent(page, '<p>hello memo world</p>');
    await select(page, 1, 6);
    const box = (await page.getByTestId('rcm-selection-menu').boundingBox())!;
    const line = await coords(page, 1);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height <= line.top || box.y >= line.bottom).toBe(true);
  });

  test('a bare URL pasted into an empty line becomes a link card that fills in', async ({
    page,
  }) => {
    await gotoMemo(page, '?cardDelay=1500');
    await editable(page).click();
    await paste(page, { 'text/plain': 'https://example.com/post' });
    await expect
      .poll(async () => (await blocks(page))[0]?.attrs)
      .toMatchObject({
        url: 'https://example.com/post',
        pending: true,
      });
    await expect(page.getByTestId('rcm-link-card')).toHaveAttribute('data-pending', '1');
    await expect
      .poll(async () => (await blocks(page))[0]?.attrs)
      .toMatchObject({
        pending: false,
        title: 'Example page',
        site: 'Example',
      });
    expect((await blocks(page)).map((b) => b.type)).toEqual(['linkCard', 'paragraph']);
    await page.keyboard.type('after');
    expect((await blocks(page)).map((b) => b.type)).toEqual(['linkCard', 'paragraph']);
  });

  test('a URL pasted over selected text links the text', async ({ page }) => {
    await gotoMemo(page);
    await setContent(page, '<p>read this</p>');
    await select(page, 1, 5);
    await paste(page, { 'text/plain': 'https://example.com/x' });
    const [first] = await blocks(page);
    expect(first?.type).toBe('paragraph');
    expect(first?.content?.[0]).toMatchObject({
      text: 'read',
      marks: [{ type: 'link', attrs: { href: 'https://example.com/x' } }],
    });
    expect((await blocks(page)).length).toBe(1);
  });

  test('pasted Word HTML keeps only memo nodes and marks', async ({ page }) => {
    await gotoMemo(page);
    await editable(page).click();
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>
      <h2 class="MsoNormal">Title</h2>
      <p class="MsoNormal"><span style="color:#ff0000;font-family:Arial;font-size:18pt">red <b>bold</b></span><o:p></o:p></p>
      <table><tr><td><p>cell1</p></td><td><p style="background:yellow"><s>cell2</s></p></td></tr></table>
    </body></html>`;
    await paste(page, { 'text/html': html, 'text/plain': 'Title red bold cell1 cell2' });
    const doc = await getDoc(page);
    const { nodes, marks } = typesAndMarks(doc);
    expect(nodes).toEqual(['doc', 'paragraph', 'text']);
    expect(marks).toEqual(['bold']);
    const all = textOf(doc);
    for (const part of ['Title', 'red', 'bold', 'cell1', 'cell2']) expect(all).toContain(part);
    const colored = await editable(page).evaluate((el) => el.querySelectorAll('[style]').length);
    expect(colored).toBe(0);
  });

  test('two picked images preview, then land in pick order with their sizes', async ({ page }) => {
    // The first file finishes last: the order must still be the pick order.
    await gotoMemo(page, '?keyboardBar=always&uploadDelay=1500,200');
    const files = [await png(page, 'first.png', 40, 20), await png(page, 'second.png', 30, 50)];
    await pickImages(page, files);

    await expect(page.getByTestId('rcm-upload-preview')).toHaveCount(2);
    await expect(page.getByTestId('rcm-upload-preview').first()).toBeVisible();
    expect(JSON.stringify(await getDoc(page))).not.toContain('blob:');
    expect(await page.evaluate(() => window.__rcmMemo!.pendingUploads())).toBe(2);

    await expect.poll(async () => (await images(page)).length).toBe(2);
    expect((await images(page)).map((i) => i.attrs)).toEqual([
      { src: 'a_1', alt: null, width: 40, height: 20 },
      { src: 'a_2', alt: null, width: 30, height: 50 },
    ]);
    expect(JSON.stringify(await getDoc(page))).not.toContain('blob:');
    const pictures = page.locator('.rcm-memo-image img');
    await expect(pictures).toHaveCount(2);
    await expect
      .poll(() => pictures.first().evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBe(40);
  });

  test('a failed upload calls the error hook and leaves no image', async ({ page }) => {
    await gotoMemo(page, '?keyboardBar=always&fail=1');
    await pickImages(page, [await png(page, 'broken.png', 10, 10)]);
    await expect
      .poll(() => page.evaluate(() => window.__rcmMemo!.uploadErrors))
      .toEqual(['broken.png']);
    await expect(page.getByTestId('rcm-upload-error')).toBeVisible();
    expect(await images(page)).toHaveLength(0);
    await page.getByTestId('rcm-upload-dismiss').click();
    await expect.poll(() => page.evaluate(() => window.__rcmMemo!.pendingUploads())).toBe(0);
    expect(await images(page)).toHaveLength(0);
  });

  test('typing in the caption fills the image node and Enter leaves for a new paragraph', async ({
    page,
  }) => {
    await gotoMemo(page, '?keyboardBar=always&uploadDelay=100');
    await pickImages(page, [await png(page, 'photo.png', 60, 40)]);
    await expect.poll(async () => (await images(page)).length).toBe(1);

    await page.locator('.rcm-memo-image__caption').click();
    await page.keyboard.type('a caption');
    expect(textOf((await images(page))[0]!)).toBe('a caption');

    await page.keyboard.press('Enter');
    await page.keyboard.type('below');
    const doc = await blocks(page);
    const at = doc.findIndex((b) => b.type === 'image');
    expect(textOf(doc[at]!)).toBe('a caption');
    expect(doc[at + 1]?.type).toBe('paragraph');
    expect(textOf(doc[at + 1]!)).toBe('below');
  });
});

test.describe('touch', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone emulation only');

  test('the keyboard bar appears with focus and toggles heading, quote and list', async ({
    page,
  }) => {
    await gotoMemo(page);
    const bar = page.getByTestId('rcm-keyboard-bar');
    await expect(bar).toHaveCount(0);
    await editable(page).tap();
    await expect(bar).toBeVisible();
    await page.keyboard.type('memo');

    for (const [button, type] of [
      ['heading', 'heading'],
      ['quote', 'blockquote'],
      ['bulletList', 'bulletList'],
    ] as const) {
      await page.getByTestId(`rcm-bar-${button}`).tap();
      expect((await blocks(page))[0]?.type).toBe(type);
      await expect(page.getByTestId(`rcm-bar-${button}`)).toHaveAttribute('aria-pressed', 'true');
      await page.getByTestId(`rcm-bar-${button}`).tap();
      expect((await blocks(page))[0]?.type).toBe('paragraph');
      await expect(bar).toBeVisible();
      await expect(editable(page)).toBeFocused();
    }
    expect(textOf((await blocks(page))[0]!)).toBe('memo');
  });

  test('the selection menu sits below the selection, clear of the native handles', async ({
    page,
  }) => {
    await gotoMemo(page);
    await setContent(page, '<p>one</p><p>two</p><p>three</p><p>hello memo world</p>');
    await editable(page).tap();
    await select(page, 18, 23);
    const menu = page.getByTestId('rcm-selection-menu');
    await expect(menu).toBeVisible();
    const bottom = (await coords(page, 23)).bottom;
    const box = (await menu.boundingBox())!;
    expect(box.y).toBeGreaterThan(bottom + 24);
    // Room for the iOS callout: this project has an iPhone user agent.
    expect(box.y).toBeGreaterThanOrEqual(bottom + 60);
    const viewport = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  });

  test('tapping the selection menu and the photo button works and keeps the focus', async ({
    page,
  }) => {
    await gotoMemo(page);
    await setContent(page, '<p>hello memo world</p>');
    await editable(page).tap();
    await select(page, 1, 6);
    await page.getByTestId('rcm-selection-bold').tap();
    expect((await blocks(page))[0]?.content?.[0]?.marks?.map((m) => m.type)).toEqual(['bold']);
    await expect(editable(page)).toBeFocused();

    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('rcm-bar-photo').tap();
    await (await chooser).setFiles([await png(page, 'tap.png', 20, 20)]);
    await expect.poll(async () => (await images(page)).length).toBe(1);
  });

  test('the keyboard bar follows the visual viewport', async ({ page }) => {
    await gotoMemo(page);
    await editable(page).tap();
    const bar = page.getByTestId('rcm-keyboard-bar');
    await expect(bar).toHaveAttribute('data-keyboard', 'closed');

    // No engine here opens a real keyboard: shrink the visual viewport by hand.
    await page.evaluate(() => {
      const vv = window.visualViewport!;
      const height = window.innerHeight - 300;
      Object.defineProperty(vv, 'height', { configurable: true, get: () => height });
      vv.dispatchEvent(new Event('resize'));
    });
    await expect(bar).toHaveAttribute('data-keyboard', 'open');
    const box = (await bar.boundingBox())!;
    const inner = await page.evaluate(() => window.innerHeight);
    expect(Math.round(box.y + box.height)).toBe(inner - 300);
  });
});
