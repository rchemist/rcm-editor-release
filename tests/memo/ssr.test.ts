// @vitest-environment node
// Breaks when `@rchemist/editor/memo` or the core touches window/document at module load, or when
// MemoEditor cannot server-render (Next server components, Expo DOM pre-render).
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

describe('memo entry without a DOM', () => {
  it('imports and server-renders the editor shell', { timeout: 20_000 }, async () => {
    expect(typeof globalThis.document).toBe('undefined');
    const memo = await import('../../src/memo/index');
    await import('../../src/index');
    const html = renderToString(
      createElement(memo.MemoEditor, {
        defaultValue: { type: 'doc', content: [{ type: 'paragraph' }] },
      }),
    );
    expect(html).toContain('data-rcm-memo');
  });
});
