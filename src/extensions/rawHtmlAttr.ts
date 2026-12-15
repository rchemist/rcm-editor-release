// `rawHtml` placeholder markup: dependency-free, shared with the paste normalizer.

/**
 * Placeholder attribute holding the verbatim source block (escaped). Chosen obscure so author
 * HTML practically never collides; a colliding author element would parse as `rawHtml` (kept,
 * reported) rather than being dropped.
 */
export const RAW_HTML_ATTR = 'data-rcm-raw-html';

/** Attribute-escaping for generated placeholder markup (decoded by `getAttribute` on parse). */
export function escapeRawHtmlAttr(html: string): string {
  return html
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Placeholder markup the preservation step splices into HTML before tiptap parses it. */
export function rawHtmlPlaceholder(html: string): string {
  return `<div ${RAW_HTML_ATTR}="${escapeRawHtmlAttr(html)}"></div>`;
}
