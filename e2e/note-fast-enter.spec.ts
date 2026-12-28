// iOS sends no line break for an Enter right after the first character of a line. Here the page keeps
// the break from coming; seen with real keys in a simulator, which Playwright does not have.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

test.skip(({ browserName, isMobile }) => browserName !== 'webkit' || !isMobile, 'iOS only');

const lines = (page: Page) =>
  page.evaluate(() =>
    window.__rcmNote!.note.view.state.doc.content.content.map((node) => node.textContent),
  );

for (const lost of [true, false])
  test(`every Enter makes a line, ${lost ? 'also when its break never comes' : 'and only one'}`, async ({
    page,
  }) => {
    await page.goto('/note.html');
    await page.waitForFunction(() => !!window.__rcmNote);
    await page.evaluate((lost) => {
      const { view } = window.__rcmNote!.note;
      view.dispatch(view.state.tr.delete(0, view.state.doc.content.size));
      view.focus();
      if (lost)
        view.dom.addEventListener(
          'beforeinput',
          (event) => event.inputType === 'insertParagraph' && event.preventDefault(),
          true,
        );
    }, lost);
    for (const key of ['a', 'Enter', '1', 'Enter', '2', 'Enter', 'Enter', '3', 'Enter'])
      await page.keyboard.press(key);
    await expect.poll(() => lines(page)).toEqual(['a', '1', '2', '', '3', '']);
    // ProseMirror's own, 200 ms after the key, must not come on top.
    await page.waitForTimeout(300);
    expect(await lines(page)).toEqual(['a', '1', '2', '', '3', '']);
  });
