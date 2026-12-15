import { expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

/**
 * Korean composition in the memo editor. Same simulation and oracle as `ime.spec.ts`: CDP
 * `Input.imeSetComposition` for the jamo steps and `Input.insertText` to commit, replayed into a
 * plain `<textarea>` whose value the editor text must equal. Chromium only (CDP).
 */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'CDP only');

interface JsonNode {
  type?: string;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: JsonNode[];
}

/** 한글 as a 2-beolsik IME composes it: two syllables, each committed. */
const STEPS: { kind: 'compose' | 'commit'; text: string }[] = [
  { kind: 'compose', text: 'ㅎ' },
  { kind: 'compose', text: '하' },
  { kind: 'compose', text: '한' },
  { kind: 'commit', text: '한' },
  { kind: 'compose', text: 'ㄱ' },
  { kind: 'compose', text: '그' },
  { kind: 'compose', text: '글' },
  { kind: 'commit', text: '글' },
];

const menu = (page: Page) => page.getByTestId('rcm-selection-menu');

async function compose(
  page: Page,
  session: CDPSession,
  onStep?: (step: (typeof STEPS)[number]) => Promise<void>,
) {
  for (const step of STEPS) {
    if (step.kind === 'compose') {
      await session.send('Input.imeSetComposition', {
        text: step.text,
        selectionStart: step.text.length,
        selectionEnd: step.text.length,
      });
    } else {
      await session.send('Input.insertText', { text: step.text });
    }
    await onStep?.(step);
  }
}

/** What a plain textarea ends up holding for the same commands, selecting `selected` first. */
async function oracle(page: Page, session: CDPSession, initial = '', selected = false) {
  await page.evaluate(
    ([value, all]) => {
      const area = document.createElement('textarea');
      area.id = 'ime-oracle';
      area.style.cssText = 'position:fixed;top:0;right:0;width:120px;height:32px;';
      area.value = value as string;
      document.body.append(area);
      area.focus();
      if (all) area.select();
      else area.setSelectionRange(area.value.length, area.value.length);
    },
    [initial, selected] as const,
  );
  await compose(page, session);
  return page.locator('#ime-oracle').inputValue();
}

async function gotoMemo(page: Page, content?: JsonNode) {
  await page.goto('/memo.html');
  await page.waitForFunction(() => !!window.__rcmMemo);
  await page.locator('[data-rcm-memo] .ProseMirror').click();
  if (content)
    await page.evaluate((json) => void window.__rcmMemo!.editor.commands.setContent(json), content);
}

const focusAt = (page: Page, from: number, to = from) =>
  page.evaluate(
    ([f, t]) =>
      void window.__rcmMemo!.editor.chain().focus().setTextSelection({ from: f!, to: t! }).run(),
    [from, to],
  );

const getDoc = (page: Page): Promise<JsonNode> =>
  page.evaluate(() => window.__rcmMemo!.getJSON() as JsonNode);

function textOf(node: JsonNode): string {
  return node.text ?? (node.content ?? []).map(textOf).join('');
}

/** Composes into the editor, checking the menu stays hidden while a preedit is open. */
async function composeInEditor(page: Page, session: CDPSession) {
  await compose(page, session, async (step) => {
    if (step.kind === 'compose') await expect(menu(page)).toHaveCount(0);
  });
  await expect.poll(() => page.evaluate(() => window.__rcmMemo!.editor.view.composing)).toBe(false);
}

test('composing in a paragraph keeps every syllable once', async ({ page }) => {
  await gotoMemo(page);
  const session = await page.context().newCDPSession(page);
  await composeInEditor(page, session);
  const doc = await getDoc(page);
  expect(doc.content?.map((b) => b.type)).toEqual(['paragraph']);
  expect(textOf(doc)).toBe(await oracle(page, session));
});

test('composing over a selection hides the menu and replaces the selection', async ({ page }) => {
  await gotoMemo(page, {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '가나' }] }],
  });
  await focusAt(page, 1, 3);
  await expect(menu(page)).toBeVisible();
  const session = await page.context().newCDPSession(page);
  await composeInEditor(page, session);
  expect(textOf(await getDoc(page))).toBe(await oracle(page, session, '가나', true));
});

for (const [name, shortcut, type] of [
  ['a heading made with "# "', '# ', 'heading'],
  ['a list item made with "- "', '- ', 'bulletList'],
] as const) {
  test(`composing in ${name} keeps every syllable once`, async ({ page }) => {
    await gotoMemo(page);
    await page.keyboard.type(shortcut);
    const session = await page.context().newCDPSession(page);
    await composeInEditor(page, session);
    const doc = await getDoc(page);
    expect(doc.content?.[0]?.type).toBe(type);
    if (type === 'bulletList') expect(doc.content?.[0]?.content).toHaveLength(1);
    expect(textOf(doc)).toBe(await oracle(page, session));
  });
}

test('composing in an image caption keeps the image and every syllable once', async ({ page }) => {
  await gotoMemo(page, {
    type: 'doc',
    content: [{ type: 'image', content: [] } as JsonNode],
  });
  await page.evaluate(
    () =>
      void window.__rcmMemo!.editor.commands.setContent({
        type: 'doc',
        content: [{ type: 'image', attrs: { src: 'a_missing' } }, { type: 'paragraph' }],
      }),
  );
  await page.locator('.rcm-memo-image__caption').click();
  const session = await page.context().newCDPSession(page);
  await composeInEditor(page, session);
  const doc = await getDoc(page);
  expect(doc.content?.map((b) => b.type)).toEqual(['image', 'paragraph']);
  expect(textOf(doc.content![0]!)).toBe(await oracle(page, session));
});

test('composing in the link address input keeps every syllable once', async ({ page }) => {
  const paragraph = { type: 'paragraph', content: [{ type: 'text', text: 'memo link' }] };
  await gotoMemo(page, { type: 'doc', content: [paragraph] });
  await focusAt(page, 1, 5);
  await page.getByTestId('rcm-selection-link').click();
  const input = page.getByTestId('rcm-selection-link-input');
  const prefix = 'https://example.com/';
  await input.fill(prefix);
  const session = await page.context().newCDPSession(page);
  await compose(page, session, async () => {
    await expect(input).toBeFocused();
  });
  const typed = await input.inputValue();
  await input.press('Enter');
  const doc = await getDoc(page);
  const link = doc.content?.[0]?.content?.[0]?.marks?.find((m) => m.type === 'link');
  expect(link?.attrs?.href).toBe(typed);
  expect(textOf(doc)).toBe('memo link');
  expect(typed).toBe(await oracle(page, session, prefix));
});
