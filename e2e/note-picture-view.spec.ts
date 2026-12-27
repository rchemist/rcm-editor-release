// A picture the host draws between the lines: what happens in it is the host's.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function open(page: Page, lines = 0) {
  await page.goto('/note.html?pictures');
  await page.waitForFunction(() => !!window.__rcmNote);
  await page.evaluate((lines) => {
    const { view } = window.__rcmNote!.note;
    const { line, image } = view.state.schema.nodes;
    const text = (t: string) => line!.create(null, view.state.schema.text(t));
    const more = Array.from({ length: lines }, (_, i) => text(`more ${i}`));
    view.dispatch(
      view.state.tr.replaceWith(0, view.state.doc.content.size, [
        text('above'),
        image!.create({ src: 'strip1/a' }),
        text('below'),
        ...more,
      ]),
    );
  }, lines);
}
const shape = (page: Page) =>
  page.evaluate(() =>
    window.__rcmNote!.note.view.state.doc.content.content.map((node) =>
      node.type.name === 'image' ? `#${node.attrs.src as string}` : node.textContent,
    ),
  );
const strips = (page: Page) => page.evaluate(() => window.__rcmNote!.strips!);
const selected = (page: Page) =>
  page.evaluate(() => window.__rcmNote!.note.view.state.selection.toJSON().type as string);

test('keys, words and undo in a field of the host stay there', async ({ page }) => {
  await open(page);
  await page.getByTestId('field').click();
  await page.keyboard.type('mine');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(page.getByTestId('field')).toHaveValue('min');
  expect(await shape(page)).toEqual(['above', '#strip1/a', 'below']);
});

test('a selection menu does not stay over what is drawn', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse');
  await open(page);
  await page.getByText('above', { exact: true }).click();
  await page.keyboard.press('Shift+Home');
  await expect(page.getByTestId('rcm-selection-menu')).toBeVisible();
  await page.getByTestId('sheet').click();
  await expect(page.getByTestId('sheet')).toBeFocused();
  await expect(page.getByTestId('rcm-selection-menu')).toBeHidden();
});

for (const pointerType of ['mouse', 'pen'] as const)
  test(`a stroke of a ${pointerType} is whole and drags nothing`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'CDP only');
    await open(page);
    const box = (await page.getByTestId('sheet').boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const send = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', i: number) =>
      session.send('Input.dispatchMouseEvent', {
        type,
        x: box.x + 20 + i * 8,
        y: box.y + 20 + i * 5,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
        pointerType,
      });
    await send('mousePressed', 0);
    // On past the strip, over the line below.
    for (let i = 1; i <= 25; i++) await send('mouseMoved', i);
    await send('mouseReleased', 25);
    const seen = await strips(page);
    expect(seen[0]).toBe('pointerdown');
    expect(seen).not.toContain('pointercancel');
    expect(seen.filter((type) => type === 'pointermove').length).toBeGreaterThan(5);
    expect(await shape(page)).toEqual(['above', '#strip1/a', 'below']);
  });

test('arrow keys pass it, Enter opens it, Backspace removes it, undo brings it back', async ({
  page,
}) => {
  await open(page);
  await page.getByText('below', { exact: true }).click();
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => selected(page)).toBe('node');
  await page.keyboard.press('Enter');
  // ProseMirror handles Enter a little later on iOS.
  await expect.poll(() => strips(page)).toEqual(['open strip1/a']);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => selected(page)).toBe('text');
  await page.evaluate(() => window.__rcmNote!.strip!.select());
  // Apart from the making of the note, which is an edit too.
  await page.waitForTimeout(600);
  await page.keyboard.press('Backspace');
  await expect.poll(() => shape(page)).toEqual(['above', 'below']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => shape(page)).toEqual(['above', '#strip1/a', 'below']);
});

test('a photo dropped on it goes below it', async ({ page, isMobile }, info) => {
  test.skip(isMobile, 'CDP only');
  await open(page);
  const box = (await page.getByTestId('sheet').boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const path = info.outputPath('drop.png');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path, 'x');
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await session.send('Input.dispatchDragEvent', {
      type,
      x: box.x + 40,
      y: box.y + 40,
      data: { items: [], files: [path], dragOperationsMask: 1 },
    });
  await expect.poll(() => shape(page)).toEqual(['above', '#strip1/a', '#photo1', 'below']);
});

test('growing moves the text in view neither from above it nor within it', async ({ page }) => {
  await open(page, 80);
  const grow = (by: number) =>
    page.evaluate(async (by) => {
      const sheet = document.querySelector<HTMLElement>('[data-testid=sheet]')!;
      sheet.style.height = `${sheet.offsetHeight + by}px`;
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    }, by);
  const top = (text: string) =>
    page
      .getByText(text, { exact: true })
      .evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await page.getByText('more 40', { exact: true }).evaluate((el) => el.scrollIntoView());
  await page.waitForTimeout(200);
  const before = await top('more 40');
  await grow(150);
  expect(Math.abs((await top('more 40')) - before)).toBeLessThanOrEqual(1);
  await page.evaluate(() => window.scrollTo(0, 60));
  await page.waitForTimeout(200);
  await grow(150);
  expect(await page.evaluate(() => Math.round(scrollY))).toBe(60);
});

test('the name of a file keeps a space where its two parts meet', async ({ page }) => {
  await open(page);
  const widths = await page.evaluate(() => {
    const { note } = window.__rcmNote!;
    // The last ten characters are apart: a space ends the first part, then begins the second.
    const width = (name: string) => {
      note.insertFiles([{ src: name, name, type: '', size: '' }]);
      const [head, tail] = [...document.querySelectorAll('.file__name')].at(-1)!.children;
      return head!.getBoundingClientRect().width + tail!.getBoundingClientRect().width;
    };
    return [width('ab 345678.pdf'), width('ab345678.pdf'), width('ab  45678.pdf')];
  });
  expect(widths[0]).toBeGreaterThan(widths[1]! + 2);
});
