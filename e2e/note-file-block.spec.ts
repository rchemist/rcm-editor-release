import { devices, expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'CDP only');

const compose = (session: CDPSession, text: string) =>
  session.send('Input.imeSetComposition', {
    text,
    selectionStart: text.length,
    selectionEnd: text.length,
  });
async function hangul(page: Page, session: CDPSession) {
  for (const step of ['ㅎ', '하', '한']) {
    await compose(session, step);
    await page.waitForTimeout(15);
  }
  await session.send('Input.insertText', { text: '한' });
}

async function open(page: Page) {
  await page.goto('/note.html?blocks');
  await page.waitForFunction(() => !!window.__rcmNote);
  await page.locator('.rcm-note .ProseMirror').click();
  return page.context().newCDPSession(page);
}

const insert = (page: Page, src: string, name: string, size = '2048') =>
  page.evaluate(
    ({ src, name, size }) =>
      window.__rcmNote!.blockInsert
        ? window.__rcmNote!.blockInsert([{ src, name, type: 'application/pdf', size }])
        : window.__rcmNote!.note.insertFiles([{ src, name, type: 'application/pdf', size }]),
    { src, name, size },
  );

const kinds = (page: Page) =>
  page.evaluate(() =>
    window.__rcmNote!.note.view.state.doc.content.content.map((n) => n.type.name),
  );

/** The note from top to bottom: the text of a line, `#` and the src of a card, `|` for a table. */
const shape = (page: Page) =>
  page.evaluate(() =>
    window.__rcmNote!.note.view.state.doc.content.content.map((node) =>
      node.type.name === 'file'
        ? `#${node.attrs.src as string}`
        : node.type.name === 'table'
          ? `|${node.textContent}`
          : node.textContent,
    ),
  );
const selection = (page: Page) =>
  page.evaluate(() => {
    const { view } = window.__rcmNote!.note;
    const { from, to } = view.state.selection;
    return { from, to, focused: document.activeElement === view.dom };
  });

test('Hangul composes in the lines above and under a card', async ({ page }) => {
  const session = await open(page);
  await page.keyboard.type('ab');
  await insert(page, 'f1', 'a.pdf');
  // The cursor is in the line under it.
  await hangul(page, session);
  await expect.poll(() => shape(page)).toEqual(['ab', '#f1', '한']);
  await page.keyboard.press('Home');
  await hangul(page, session);
  await expect.poll(() => shape(page)).toEqual(['ab', '#f1', '한한']);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await hangul(page, session);
  await expect.poll(() => shape(page)).toEqual(['ab한', '#f1', '한한']);
});

test('a late insert leaves a composition alone', async ({ page }) => {
  const session = await open(page);
  await page.keyboard.type('ab');
  await compose(session, 'ㅎ');
  await compose(session, '하');
  await page.evaluate(() =>
    window.__rcmNote!.note.insertFiles([{ src: 'f1', name: 'a.pdf', type: '', size: '' }]),
  );
  // Looked at before the next key: that one brings the cursor back by itself.
  expect((await selection(page)).from).toBe(4);
  await compose(session, '한');
  await session.send('Input.insertText', { text: '한' });
  await expect.poll(() => shape(page)).toEqual(['ab한', '#f1', '']);
  await page.keyboard.type('c');
  await expect.poll(() => shape(page)).toEqual(['ab한c', '#f1', '']);
});

test('a pasted file goes to the host; Enter on the selected card opens it', async ({ page }) => {
  await open(page);
  await page.keyboard.type('ab');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'a.pdf', { type: 'application/pdf' }));
    data.setData('text/plain', 'a.pdf');
    window.__rcmNote!.note.view.dom.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  expect(await page.evaluate(() => window.__rcmNote!.blockFiles)).toEqual([
    { name: 'a.pdf', type: 'application/pdf' },
  ]);
  await insert(page, 'f1', 'a.pdf');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__rcmNote!.opened)).toEqual(['f1']);
  expect(await shape(page)).toEqual(['ab', '#f1', '']);
});

test('a card dragged into a table cell goes below the table', async ({ page }) => {
  await open(page);
  await insert(page, 'f1', 'a.pdf');
  await page.getByTestId('rcm-toolbar-table').click();
  await page.locator('.rcm-note td').first().click();
  await page.keyboard.type('cell');
  await expect.poll(() => shape(page)).toEqual(['', '#f1', '', '|cell', '']);
  const card = (await page.locator('.rcm-note .file').boundingBox())!;
  const cell = (await page.locator('.rcm-note td').first().boundingBox())!;
  await page.mouse.move(card.x + 10, card.y + 10);
  await page.mouse.down();
  await page.mouse.move(cell.x + 12, cell.y + 12, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => shape(page)).toEqual(['', '', '|cell', '#f1', '']);
});

test('arrow keys pass a card, Backspace removes it and undo brings it back', async ({ page }) => {
  await open(page);
  await page.keyboard.type('ab');
  await insert(page, 'f1', 'a.pdf');
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() => page.evaluate(() => window.__rcmNote!.note.view.state.selection.node?.type.name))
    .toBe('file');
  await page.keyboard.press('Backspace');
  await expect.poll(() => kinds(page)).not.toContain('file');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => kinds(page)).toContain('file');
});

test('a dropped file goes to the host and inserts where it was dropped', async ({ page }, info) => {
  await open(page);
  await page.keyboard.type('ab');
  const box = (await page.locator('.rcm-note .ProseMirror').boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const path = info.outputPath('drop.pdf');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path, 'x');
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await session.send('Input.dispatchDragEvent', {
      type,
      x: box.x + 20,
      y: box.y + 10,
      data: { items: [], files: [path], dragOperationsMask: 1 },
    });
  await expect
    .poll(() => page.evaluate(() => window.__rcmNote!.blockFiles!.map((f) => f.name)))
    .toEqual(['drop.pdf']);
  await insert(page, 'f1', 'drop.pdf');
  await expect.poll(() => kinds(page)).toEqual(['line', 'file', 'line']);
});

test('insert called late stays below the block where the file was dropped', async ({
  page,
}, info) => {
  await open(page);
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  const box = (await page.locator('.rcm-note .ProseMirror').boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const path = info.outputPath('late.pdf');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path, 'x');
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await session.send('Input.dispatchDragEvent', {
      type,
      x: box.x + 20,
      y: box.y + 50,
      data: { items: [], files: [path], dragOperationsMask: 1 },
    });
  await expect
    .poll(() => page.evaluate(() => window.__rcmNote!.blockFiles!.map((f) => f.name)))
    .toEqual(['late.pdf']);
  // Type above the drop point before the host inserts.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.type('above');
  await insert(page, 'f1', 'late.pdf');
  await expect.poll(() => shape(page)).toEqual(['firstabove', 'second', '#f1', '']);
});

test('a mouse press opens and selects', async ({ page }) => {
  await open(page);
  await page.keyboard.type('ab');
  await insert(page, 'f1', 'a.pdf');
  await page.locator('.rcm-note .file').click();
  expect(await page.evaluate(() => window.__rcmNote!.opened)).toEqual(['f1']);
  await expect(page.locator('.rcm-note .file')).toHaveClass(/ProseMirror-selectednode/);
  // The editor keeps the keys: they work on the selected card.
  expect((await selection(page)).focused).toBe(true);
  await page.keyboard.press('Backspace');
  await expect.poll(() => shape(page)).toEqual(['ab', '']);
});

test('a tap opens without moving focus or selection', async ({ browser }) => {
  const context = await browser.newContext(devices['Pixel 7']);
  const page = await context.newPage();
  await page.goto('/note.html?blocks');
  await page.waitForFunction(() => !!window.__rcmNote);
  await insert(page, 'f1', 'a.pdf');
  await page.locator('.rcm-note .file').tap();
  await expect.poll(() => page.evaluate(() => window.__rcmNote!.opened)).toEqual(['f1']);
  expect((await selection(page)).focused).toBe(false);

  await page.locator('.rcm-note [data-line]').first().tap();
  await page.keyboard.type('abc');
  await expect.poll(async () => (await selection(page)).from).toBe(4);
  await page.keyboard.press('ArrowLeft');
  // The editor hears of the browser's selection a moment later.
  await expect.poll(async () => (await selection(page)).from).toBe(3);
  const before = await selection(page);
  expect(before.focused).toBe(true);
  await page.locator('.rcm-note .file').tap();
  await expect.poll(() => page.evaluate(() => window.__rcmNote!.opened)).toEqual(['f1', 'f1']);
  expect(await selection(page)).toEqual(before);
  await context.close();
});

test('a card can be dragged to another place', async ({ page }) => {
  await open(page);
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await insert(page, 'f1', 'a.pdf');
  await expect.poll(() => kinds(page)).toEqual(['line', 'line', 'file', 'line']);
  const card = (await page.locator('.rcm-note .file').boundingBox())!;
  const first = (await page.locator('.rcm-note [data-line]').first().boundingBox())!;
  await page.mouse.move(card.x + 10, card.y + 10);
  await page.mouse.down();
  await page.mouse.move(first.x + 10, first.y + 10, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => shape(page)).toEqual(['#f1', 'first', 'second', '']);
});

test('a long name stays on one line at phone width with its ending visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await open(page);
  await insert(page, 'f1', 'a-very-long-file-name-that-goes-on-and-on-and-on.pdf');
  const card = page.locator('.rcm-note .file');
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.height).toBeLessThan(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(card.locator('.file__tail')).toHaveText(/\.pdf$/);
  // The host's detail here repeats the whole name; the ending is still inside the card.
  const name = (await card.locator('.file__name').boundingBox())!;
  const tail = (await card.locator('.file__tail').boundingBox())!;
  expect(tail.width).toBeGreaterThan(0);
  expect(tail.x + tail.width).toBeLessThanOrEqual(name.x + name.width + 1);
});
