import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Arrow keys through a table: every stop is inside a cell, so what is typed keeps its shape. */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'CDP only');

/** The cells of each row as the note has them, and the cell the cursor is in. */
const table = (page: Page) =>
  page.evaluate(() => {
    const { doc, selection } = window.__rcmNote!.note.view.state;
    const rows: string[][] = [];
    let at = -1;
    let count = 0;
    doc.descendants((node, pos) => {
      if (node.type.name === 'table_row') rows.push([]);
      if (!/^table_(cell|header)$/.test(node.type.name)) return;
      rows.at(-1)!.push(node.textContent);
      if (selection.from > pos && selection.to < pos + node.nodeSize) at = count;
      count++;
    });
    return { rows, at };
  });

async function open(page: Page) {
  await page.goto('/note.html');
  await page.waitForFunction(() => !!window.__rcmNote);
  await page.locator('.rcm-note .ProseMirror').click();
  await page.keyboard.type('Cells');
  await page.keyboard.press('Enter');
  await page.getByTestId('rcm-toolbar-table').click();
  return page.locator('.rcm-note td, .rcm-note th');
}

for (const [key, first, order] of [
  ['ArrowLeft', 3, [2, 1, 0]],
  ['ArrowRight', 0, [1, 2, 3]],
] as const) {
  test(`${key} goes from cell to cell`, async ({ page }) => {
    const cells = await open(page);
    const { rows } = await table(page);
    const shape = rows.map((row) => row.length);
    await cells.nth(first).click();
    for (const next of order) {
      await page.keyboard.press(key);
      await expect.poll(async () => (await table(page)).at).toBe(next);
    }
    const session = await page.context().newCDPSession(page);
    for (const text of ['ㅎ', '하', '한'])
      await session.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
    await session.send('Input.insertText', { text: '한' });
    const after = await table(page);
    expect(after.rows.map((row) => row.length)).toEqual(shape);
    expect(after.rows.flat().indexOf('한')).toBe(order.at(-1));
  });
}
