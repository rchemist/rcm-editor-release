// The marker of a numbered line is drawn beside the text, in a gap that holds one digit. Longer
// numbers have to stay on one line and grow away from the text; jsdom has no layout to see that in.
import { expect, test } from '@playwright/test';

test('numbers of two and three digits stay on one line and off the text', async ({ page }) => {
  await page.goto('/note.html');
  await page.waitForFunction(() => !!window.__rcmNote);
  await page.evaluate(() => {
    const { view } = window.__rcmNote!.note;
    const { doc, schema, tr } = view.state;
    const type = doc.firstChild!.type;
    const line = (attrs: object, text: string) => type.create(attrs, schema.text(text));
    const list = (indent: number) =>
      Array.from({ length: 100 }, () => line({ kind: 'number', indent }, '가나다'));
    view.dispatch(
      tr.replaceWith(0, doc.content.size, [
        line({ kind: 'body' }, '제목'),
        ...list(0),
        line({ kind: 'body' }, '사이'),
        ...list(2),
      ]),
    );
  });
  const markers = () =>
    page.evaluate(() =>
      ['0', '2'].flatMap((indent) =>
        ['1', '10', '100'].map((number) => {
          const line = document.querySelector(
            `[data-kind='number'][data-indent='${indent}'][data-number='${number}']`,
          )!;
          const marker = getComputedStyle(line, '::before');
          return {
            height: parseFloat(marker.height),
            end: parseFloat(marker.left) + parseFloat(marker.width),
            text: parseFloat(getComputedStyle(line).paddingLeft),
          };
        }),
      ),
    );
  await expect(page.locator("[data-number='100']")).toHaveCount(2);
  const all = await markers();
  for (const { height, end, text } of all) {
    expect(height).toBeCloseTo(all[0]!.height, 0);
    expect(end).toBeLessThan(text);
  }
});
