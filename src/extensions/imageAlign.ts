// Image alignment as read from HTML: no tiptap import, so the paste cleaner can use it alone.
import { readMargin, readStyle } from './cssLength';

export type ImageAlign = 'left' | 'center' | 'right' | 'inline';

export const IMAGE_ALIGNS: ReadonlySet<string> = new Set<string>([
  'left',
  'center',
  'right',
  'inline',
]);

/** `align` from `data-align`, the legacy `align` attribute, `float`, or `display:block; margin: auto`. */
export function parseImageAlign(element: HTMLElement): ImageAlign | null {
  const data = element.getAttribute('data-align')?.trim().toLowerCase();
  if (data && IMAGE_ALIGNS.has(data)) return data as ImageAlign;
  const legacy = element.getAttribute('align')?.trim().toLowerCase();
  if (legacy === 'left' || legacy === 'right') return legacy;
  if (legacy === 'center' || legacy === 'middle') return 'center';
  const float = readStyle(element, 'float')?.trim().toLowerCase();
  if (float === 'left' || float === 'right') return float;
  const display = readStyle(element, 'display')?.trim().toLowerCase();
  if (display === 'block') {
    const left = readMargin(element, 'left')?.trim();
    const right = readMargin(element, 'right')?.trim();
    if (left === 'auto' && right === 'auto') return 'center';
  }
  if (display === 'inline-block' || display === 'inline') return 'inline';
  return null;
}
