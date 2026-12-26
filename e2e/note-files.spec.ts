import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';

/** Files from the system: chosen, and dropped as the browser itself hands them over (CDP). */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'CDP only');

const seen = (page: Page) =>
  page.evaluate(() => {
    const { note, uploaded, rejected } = window.__rcmNote!;
    return { uploaded, rejected, stored: note.imageSources() };
  });

for (const way of ['chosen', 'dropped']) {
  test(`a picture the system has no type for is taken when ${way}, the other file is told`, async ({
    page,
  }, info) => {
    const files = ['IMG_1.HEIC', 'plan.pdf', 'noending'].map((name) => info.outputPath(name));
    for (const path of files) writeFileSync(path, 'x');
    await page.goto('/note.html?files');
    await page.waitForFunction(() => !!window.__rcmNote);
    const text = page.locator('.rcm-note .ProseMirror');
    await text.click();
    const give = async (paths: string[]) => {
      if (way === 'chosen') {
        // The picker is given the files as a system does that lets every file through.
        const chooser = page.waitForEvent('filechooser');
        await page.getByTestId('rcm-toolbar-photo').click();
        await (await chooser).setFiles(paths);
        return;
      }
      const box = (await text.boundingBox())!;
      const session = await page.context().newCDPSession(page);
      for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
        await session.send('Input.dispatchDragEvent', {
          type,
          x: box.x + 20,
          y: box.y + 10,
          data: { items: [], files: paths, dragOperationsMask: 1 },
        });
    };
    await give(files);
    await expect.poll(async () => (await seen(page)).stored).toEqual(['picture1']);
    expect(await seen(page)).toMatchObject({
      uploaded: [{ name: 'IMG_1.HEIC', type: 'image/heic' }],
      rejected: ['plan.pdf', 'noending'],
    });
    // Alone, a file that is not taken does not make the browser open it in place of the note.
    await give([files[1]!]);
    await expect.poll(async () => (await seen(page)).rejected).toHaveLength(3);
    expect(page.url()).toContain('/note.html');
    expect((await seen(page)).stored).toEqual(['picture1']);
  });
}
