import { expect, test, devices } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

/**
 * Korean composition in the note editor, through CDP `Input.imeSetComposition`, alone and while
 * another device writes. Chromium only (CDP).
 */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'CDP only');

/** Each inner array is one syllable as a 2-set keyboard builds it. */
const HANGEUL = [
  ['ㅎ', '하', '한'],
  ['ㄱ', '그', '글'],
];
const GANADARA = [
  ['ㄱ', '가'],
  ['ㄴ', '나'],
  ['ㄷ', '다'],
  ['ㄹ', '라'],
];

async function compose(session: CDPSession, text: string) {
  await session.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    windowsVirtualKeyCode: 229,
    key: 'Process',
  });
  await session.send('Input.imeSetComposition', {
    text,
    selectionStart: text.length,
    selectionEnd: text.length,
  });
}
const commit = (session: CDPSession, text: string) => session.send('Input.insertText', { text });

async function hangul(page: Page, session: CDPSession, syllables: string[][], gap = 15) {
  for (const steps of syllables) {
    for (const step of steps) {
      await compose(session, step);
      await page.waitForTimeout(gap);
    }
    await commit(session, steps.at(-1)!);
  }
}

const lines = (page: Page) =>
  page.locator('.rcm-note .ProseMirror').evaluate((root) =>
    [...root.querySelectorAll('[data-content], td')].map((cell) => {
      const kind = cell.closest<HTMLElement>('[data-line]')?.dataset.kind;
      const name = cell.tagName === 'TD' ? 'td' : kind === 'body' ? '' : kind;
      return (name ? `${name}:` : '') + cell.textContent;
    }),
  );

async function open(page: Page) {
  await page.goto('/note.html');
  await page.waitForFunction(() => !!window.__rcmNote);
  await page.locator('.rcm-note .ProseMirror').click();
  return page.context().newCDPSession(page);
}
const tool = (page: Page, id: string) => page.getByTestId(`rcm-toolbar-${id}`).click();
const format = async (page: Page, id: string) => {
  await tool(page, 'format');
  await tool(page, id);
};
const remote = (page: Page, line: number, text: string) =>
  page.evaluate(([l, t]) => window.__rcmNote!.remote(l as number, t as string), [line, text]);

test('composes in lines, lists and a checklist', async ({ page }) => {
  const session = await open(page);
  await hangul(page, session, HANGEUL);
  await page.keyboard.press('Enter');
  await format(page, 'bulletList');
  await hangul(page, session, HANGEUL);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await tool(page, 'checklist');
  await hangul(page, session, GANADARA);
  await page.locator('.task-box').click();
  await page.keyboard.press('Enter');
  await hangul(page, session, HANGEUL);
  expect(await lines(page)).toEqual(['한글', 'bullet:한글', 'check:가나다라', 'check:한글']);
});

test('keeps every jamo through Backspace', async ({ page }) => {
  const session = await open(page);
  for (const step of ['ㄱ', '가', '갑', '값', '갑', '가', 'ㄱ', '']) await compose(session, step);
  await hangul(page, session, [['ㄱ', '가', '갑', '값']]);
  await page.keyboard.press('Backspace');
  await hangul(page, session, [['ㄷ', '다', '달', '닭']]);
  expect(await lines(page)).toEqual(['닭']);
});

test('keeps a syllable whole around bold and a table cell', async ({ page }) => {
  const session = await open(page);
  await compose(session, '가');
  await format(page, 'bold');
  await hangul(page, session, [
    ['ㄴ', '나'],
    ['ㄷ', '다'],
  ]);
  await expect(page.locator('.rcm-note .ProseMirror strong')).toHaveText('나다');
  await page.keyboard.press('Enter');
  await tool(page, 'table');
  await hangul(page, session, HANGEUL);
  await page.keyboard.press('Tab');
  await hangul(page, session, GANADARA);
  expect((await lines(page)).filter((line) => line.startsWith('td:') && line !== 'td:')).toEqual([
    'td:한글',
    'td:가나다라',
  ]);
});

test("shows another device's text after a composition, without breaking it", async ({ page }) => {
  const session = await open(page);
  await page.keyboard.type('첫');
  await page.keyboard.press('Enter');
  await page.keyboard.type('둘');
  await compose(session, 'ㅎ');
  await remote(page, 0, ' 원격');
  await compose(session, '하');
  // Held while the hand is on a syllable.
  expect((await lines(page))[0]).toBe('첫');
  await compose(session, '한');
  await commit(session, '한');
  await expect.poll(() => lines(page)).toEqual(['첫 원격', '둘한']);
});

test('shows it under an open composition after a rest, on another line', async ({ page }) => {
  const session = await open(page);
  await page.keyboard.type('첫');
  await page.keyboard.press('Enter');
  await compose(session, '하');
  await remote(page, 0, ' 원격');
  await expect.poll(() => lines(page), { timeout: 6000 }).toEqual(['첫 원격', '하']);
  await compose(session, '한');
  await commit(session, '한');
  expect(await lines(page)).toEqual(['첫 원격', '한']);
});

test('keeps a typed word whole when another device appends at the cursor', async ({ page }) => {
  const session = await open(page);
  await page.keyboard.type('ab');
  await remote(page, 0, '[원격]');
  await hangul(page, session, HANGEUL, 150);
  await expect.poll(() => lines(page)).toEqual(['ab한글[원격]']);
});

test('pastes while composing and keeps the lines', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const session = await open(page);
  await page.evaluate(() => navigator.clipboard.writeText('붙인 첫 줄\n둘째 줄'));
  await compose(session, '한');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => lines(page)).toEqual(['한붙인 첫 줄', '둘째 줄']);
  await hangul(page, session, GANADARA);
  expect(await lines(page)).toEqual(['한붙인 첫 줄', '둘째 줄가나다라']);
});

/** What the page is told when another screen covers it, and when it is back. */
const cover = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((to) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

test('keeps the syllable being composed when another screen covers the page', async ({ page }) => {
  const session = await open(page);
  await page.keyboard.type('앞뒤');
  await page.keyboard.press('ArrowLeft');
  await compose(session, 'ㅎ');
  await compose(session, '하');
  await cover(page, 'hidden');
  await cover(page, 'visible');
  await expect(page.locator('.rcm-note .ProseMirror')).toBeFocused();
  expect(await lines(page)).toEqual(['앞하뒤']);
  // The next key starts a syllable of its own.
  await hangul(page, session, GANADARA);
  expect(await lines(page)).toEqual(['앞하가나다라뒤']);
});

test('leaves the field alone when it is covered without a composition', async ({ page }) => {
  const session = await open(page);
  await hangul(page, session, HANGEUL);
  await page.evaluate(() => {
    (window as unknown as { __blurs: number }).__blurs = 0;
    document
      .querySelector('.rcm-note .ProseMirror')!
      .addEventListener('blur', () => ((window as unknown as { __blurs: number }).__blurs += 1));
  });
  await cover(page, 'hidden');
  await cover(page, 'visible');
  expect(await page.evaluate(() => (window as unknown as { __blurs: number }).__blurs)).toBe(0);
  expect(await lines(page)).toEqual(['한글']);
});

test('opens a menu above the keyboard bar without leaving the note', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  await page.goto('/note.html');
  await page.locator('.rcm-note .ProseMirror').tap();
  await page.keyboard.type('첫');
  const editing = () =>
    page.evaluate(() => document.activeElement?.classList.contains('ProseMirror'));
  await page.getByTestId('rcm-bar-format').tap();
  const menu = page.getByTestId('rcm-bar-format-menu');
  await expect(menu).toBeVisible();
  expect(await editing()).toBe(true);
  const box = (await menu.boundingBox())!;
  const bar = (await page.getByTestId('rcm-keyboard-bar').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height / 2);
  await page.getByTestId('rcm-bar-heading').tap();
  await expect(menu).toHaveCount(0);
  expect(await editing()).toBe(true);
  expect(await lines(page)).toEqual(['heading:첫']);
  await context.close();
});

test('opens a menu under its button in a blurred header of the host', async ({ page }) => {
  await page.goto('/note.html?header');
  await page.locator('.rcm-note .ProseMirror').click();
  await tool(page, 'format');
  const button = (await page.getByTestId('rcm-toolbar-format').boundingBox())!;
  const menu = (await page.getByTestId('rcm-toolbar-format-menu').boundingBox())!;
  expect(Math.abs(menu.x - button.x)).toBeLessThan(1);
  expect(menu.y).toBeGreaterThanOrEqual(button.y + button.height);
  expect(menu.y).toBeLessThan(button.y + button.height + 12);
});

test('moves the keyboard bar when the layout viewport changes without an event', async ({
  browser,
}) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  // The bar hears nothing: only its own measuring can move it.
  await page.addInitScript(() => {
    const stop = (event: Event) => event.stopImmediatePropagation();
    window.addEventListener('resize', stop, true);
    window.visualViewport!.addEventListener('resize', stop, true);
    window.visualViewport!.addEventListener('scroll', stop, true);
    let inset = 100;
    const vv = window.visualViewport!;
    Object.defineProperty(vv, 'height', { get: () => window.innerHeight - inset });
    (window as unknown as { setInset(n: number): void }).setInset = (n) => void (inset = n);
  });
  await page.goto('/note.html');
  const set = (n: number) =>
    page.evaluate((v) => (window as unknown as { setInset(n: number): void }).setInset(v), n);
  await set(200);
  await page.locator('.rcm-note .ProseMirror').tap();
  const bar = page.getByTestId('rcm-keyboard-bar');
  // Measured when it appears, not when the note was opened.
  await expect(bar).toHaveCSS('bottom', '200px');
  await set(0);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: size.height - 120 });
  await expect(bar).toHaveCSS('bottom', '0px');
  await context.close();
});

test('edits a link in the keyboard bar and links what is typed', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  await page.goto('/note.html?links');
  const note = page.locator('.rcm-note .ProseMirror');
  await note.tap();
  await page.keyboard.type('가나 https://example.com');
  await expect(note.locator('a')).toHaveCount(0);
  await page.keyboard.type(' ');
  await expect(note.locator('a')).toHaveText('https://example.com');
  const session = await context.newCDPSession(page);
  // Composing right after the new link: the syllables and the link both stay whole.
  await hangul(page, session, HANGEUL);
  await expect(note).toHaveText('가나 https://example.com 한글');

  await page.getByTestId('rcm-bar-link').tap();
  const input = page.getByTestId('rcm-bar-link-input');
  await expect(input).toBeFocused();
  const bar = page.getByTestId('rcm-keyboard-bar');
  const [row, all] = [(await input.boundingBox())!, (await bar.boundingBox())!];
  expect(row.y).toBeGreaterThanOrEqual(all.y);
  expect(row.x + row.width).toBeLessThanOrEqual(all.x + all.width);
  await input.fill('https://example.com/b');
  await page.getByTestId('rcm-bar-link-apply').tap();
  await expect(note).toBeFocused();
  await page.keyboard.type('끝');
  await expect(note).toHaveText('가나 https://example.com 한글https://example.com/b끝');
  await expect(note.locator('a')).toHaveCount(2);
  await context.close();
});

test('scrolls a wide table by itself, with the cell being typed in view', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  await page.goto('/note.html');
  await page.locator('.rcm-note .ProseMirror').tap();
  await page.evaluate(() => {
    const data = new DataTransfer();
    const cell = '<td>셀내용0</td>';
    data.setData('text/html', `<table><tr>${cell.repeat(7)}</tr></table><p>끝</p>`);
    document
      .querySelector('.ProseMirror')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
  });
  const box = page.locator('.rcm-note .tableWrapper');
  const scrolled = () => box.evaluate((el) => el.scrollLeft);
  const cells = page.locator('.rcm-note td');
  // One line of text in each cell, and nothing but the table is wider than the screen.
  expect((await cells.first().boundingBox())!.width).toBeGreaterThanOrEqual(90);
  expect(await box.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(
    await page.evaluate(() => {
      const note = document.querySelector('.rcm-note')!;
      const root = document.documentElement;
      return note.scrollWidth <= note.clientWidth && root.scrollWidth <= root.clientWidth;
    }),
  ).toBe(true);

  await box.evaluate((el) => el.scrollTo({ left: 0 }));
  await cells.first().tap();
  // As the editor knows it: the browser's own selection is there a moment earlier.
  const inCell = () =>
    page.evaluate(() => {
      const { $from } = window.__rcmNote!.note.view.state.selection;
      return $from.depth === 3 ? $from.index(2) : -1;
    });
  await expect.poll(inCell).toBe(0);
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  await expect.poll(inCell).toBe(6);
  await page.keyboard.press('End');
  const session = await context.newCDPSession(page);
  await hangul(page, session, HANGEUL);
  await expect(cells.last()).toContainText('한글');
  expect(await scrolled()).toBeGreaterThan(100);
  // The cursor is in the part of the table that shows.
  const cursorShows = () =>
    box.evaluate((el) => {
      const at = getSelection()!.getRangeAt(0).getBoundingClientRect();
      const shown = el.getBoundingClientRect();
      return at.left >= shown.left && at.right <= shown.right + 1;
    });
  expect(await cursorShows()).toBe(true);
  await page.keyboard.type('a');
  expect(await cursorShows()).toBe(true);
  // Another device's text does not move the table back.
  const at = await scrolled();
  await page.evaluate(() => window.__rcmNote!.remote(1, ' 원격'));
  await expect(page.locator('.rcm-note [data-line]')).toHaveText('끝 원격');
  expect(await scrolled()).toBe(at);
  await context.close();
});

const marked = (page: Page) =>
  page
    .locator('.rcm-note .rcm-note-mark')
    .evaluateAll((all) => all.map((el) => `${(el as HTMLElement).dataset.mark}:${el.textContent}`));
const selectedText = () => {
  const { state } = window.__rcmNote!.note.view;
  return state.doc.textBetween(state.selection.from, state.selection.to);
};

test('composes at both edges of a mark and inside it', async ({ page }) => {
  await page.goto('/note.html?comments');
  await page.waitForFunction(() => !!window.__rcmNote);
  await page.locator('.rcm-note .ProseMirror').click();
  const session = await page.context().newCDPSession(page);
  await page.keyboard.type('앞여기뒤');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(selectedText)).toBe('여기');
  await page.getByTestId('rcm-selection-comment').click();
  await expect.poll(() => marked(page)).toEqual(['c1:여기']);

  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(selectedText)).toBe('');
  await hangul(page, session, HANGEUL);
  expect(await marked(page)).toEqual(['c1:여기']);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await hangul(page, session, GANADARA);
  expect((await marked(page)).join('').replaceAll('c1:', '')).toBe('여가나다라기');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  // Shown while a syllable is open.
  await compose(session, 'ㅎ');
  await compose(session, '하');
  await page.evaluate(() => window.__rcmNote!.note.showMark('c1'));
  await compose(session, '한');
  await commit(session, '한');
  expect(await lines(page)).toEqual(['앞한여가나다라기한글뒤']);
  await expect(page.locator('.rcm-note-mark-current').first()).toBeVisible();
  expect((await marked(page)).join('').replaceAll('c1:', '')).toBe('여가나다라기');
});

test('takes the syllable being composed into the selected range', async ({ page }) => {
  const session = await open(page);
  await page.keyboard.type('글');
  await compose(session, '한');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  // At once, before the browser has told the editor of the selection.
  const text = await page.evaluate(() => window.__rcmNote!.note.selectionRange()?.text);
  expect(text).toBe('글한');
});

for (const device of ['mouse', 'touch'] as const) {
  test(`marks words of a read-only note (${device})`, async ({ browser }) => {
    const context = await browser.newContext(device === 'touch' ? devices['Pixel 7'] : {});
    const page = await context.newPage();
    await page.goto('/note.html?comments&readonly');
    const words = page.locator('.rcm-note [data-content]').nth(2);
    if (device === 'mouse') await words.dblclick({ position: { x: 8, y: 10 } });
    else {
      // As a long press leaves it: words selected, the note without the focus.
      await words.evaluate((el) =>
        document.getSelection()!.setBaseAndExtent(el.firstChild!, 0, el.firstChild!, 2),
      );
    }
    const comment = page.getByTestId('rcm-selection-comment');
    await expect(comment).toBeVisible();
    await expect(page.getByTestId('rcm-selection-bold')).toHaveCount(0);
    if (device === 'mouse') await comment.click();
    else await comment.tap();
    await expect.poll(async () => (await marked(page)).map((m) => m.trim())).toEqual(['c1:여기']);

    await page.evaluate(() => document.getSelection()!.removeAllRanges());
    await expect(comment).toHaveCount(0);
    const mark = page.locator('.rcm-note-mark');
    if (device === 'mouse') await mark.click();
    else await mark.tap();
    expect(await page.evaluate(() => window.__rcmNote!.pressed)).toEqual(['c1']);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(mark).not.toBeInViewport();
    await page.evaluate(() => window.__rcmNote!.note.showMark('c1'));
    await expect(mark).toBeInViewport();
    await context.close();
  });
}
