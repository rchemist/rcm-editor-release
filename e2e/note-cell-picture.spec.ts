import { expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

/** Pictures in table cells, with Korean composed beside them (CDP, Chromium only). */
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

async function open(page: Page, query = '') {
  await page.goto(`/note.html?files&shown${query}`);
  await page.waitForFunction(() => !!window.__rcmNote);
  await page.locator('.rcm-note .ProseMirror').click();
  await page.getByTestId('rcm-toolbar-table').click();
  await page.locator('.rcm-note td').first().click();
  return page.context().newCDPSession(page);
}
async function pick(page: Page, ...names: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('rcm-toolbar-photo').click();
  await (
    await chooser
  ).setFiles(names.map((name) => ({ name, mimeType: 'image/png', buffer: Buffer.from('x') })));
}
/** The first cell as the note has it: `#` is a picture. */
const cell = (page: Page) =>
  page.evaluate(() => {
    let found: string | undefined;
    window.__rcmNote!.note.view.state.doc.descendants((node) => {
      if (node.type.name === 'table_cell')
        found ??= node.textBetween(0, node.content.size, undefined, '#');
    });
    return found;
  });

test('a picked picture stands in the cell, as wide as the cell at most', async ({ page }, info) => {
  await open(page);
  await page.keyboard.type('ab');
  await page.keyboard.press('ArrowLeft');
  await pick(page, 'a.png', 'b.png');
  await expect.poll(() => cell(page)).toBe('a##b');
  const picture = page.locator('.rcm-note td figure.photo img').first();
  await expect(picture).toBeVisible();
  const [td, img] = [
    (await page.locator('.rcm-note td').first().boundingBox())!,
    (await picture.boundingBox())!,
  ];
  expect(img.width).toBeLessThanOrEqual(td.width);
  expect(img.width).toBeGreaterThan(td.width * 0.8);
  expect(img.width / img.height).toBeCloseTo(2, 1);
  await page.screenshot({ path: info.outputPath('cell.png') });
  // Passed over by an arrow key, a picture is not what the next key replaces.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('c');
  await expect.poll(() => cell(page)).toBe('a#c#b');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  expect(await cell(page)).toBe('a#b');
});

test('Korean is composed right behind, before and between pictures', async ({ page }) => {
  const session = await open(page);
  await pick(page, 'a.png', 'b.png');
  await expect.poll(() => cell(page)).toBe('##');
  await hangul(page, session);
  expect(await cell(page)).toBe('##한');
  for (const [place, expected] of [
    [1, '#한#한'],
    [0, '한#한#한'],
  ] as const) {
    for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft');
    // The editor reads a cursor the browser moved a moment later.
    await expect
      .poll(() =>
        page.evaluate(() => window.__rcmNote!.note.view.state.selection.$from.parentOffset),
      )
      .toBe(place);
    await hangul(page, session);
    expect(await cell(page)).toBe(expected);
  }
});

test('a syllable being composed is whole when the picture or another text arrives in its cell', async ({
  page,
}) => {
  const session = await open(page, '&slow');
  await pick(page, 'a.png');
  await page.waitForFunction(() => !!window.__rcmNote!.finish);
  await compose(session, '하');
  await page.evaluate(() => window.__rcmNote!.finish!());
  await expect.poll(() => cell(page)).toBe('#하');
  await compose(session, '한');
  await session.send('Input.insertText', { text: '한' });
  expect(await cell(page)).toBe('#한');
  await hangul(page, session);
  expect(await cell(page)).toBe('#한한');
});
