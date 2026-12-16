import type { ReactNode } from 'react';

/** Path-only icons: no text, no dependency on the Word toolbar styles. */
function svg(d: string): ReactNode {
  return (
    <svg
      className="rcm-memo-icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

export const MEMO_ICONS = {
  bold: svg('M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z'),
  italic: svg('M11 5h7M6 19h7M14.5 5l-5 14'),
  underline: svg('M7 4v7a5 5 0 0 0 10 0V4M5 20h14'),
  link: svg(
    'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5',
  ),
  linkEdit: svg('M4 20h4L19 9l-4-4L4 16zM13 7l4 4'),
  linkRemove: svg(
    'M16 14l3-2.6a4 4 0 0 0-5.7-5.7L12 7M8 10l-3 2.6a4 4 0 0 0 5.7 5.7L12 17M4 4l16 16',
  ),
  linkApply: svg('M5 12.5l4.5 4.5L19 7.5'),
  paragraph: svg('M13 4v16M17 4v16M19 4H9.5a4.5 4.5 0 0 0 0 9H13'),
  heading: svg('M6 5v14M18 5v14M6 12h12'),
  quote: svg('M5 5v14M10 8h10M10 12h10M10 16h6'),
  bulletList: svg('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'),
  orderedList: svg(
    'M10 6h10M10 12h10M10 18h10M4 5.5l1-.8V9M3.5 13.5c0-1.2 2.5-1.2 2.5 0s-2.5 1.8-2.5 3h2.5',
  ),
  codeBlock: svg('M8 7l-5 5 5 5M16 7l5 5-5 5'),
  divider: svg('M4 12h16M8 6h8M8 18h8'),
  photo: svg('M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01'),
};
