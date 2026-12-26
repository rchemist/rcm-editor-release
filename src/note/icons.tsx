import type { ReactNode } from 'react';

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

/** The icons memo mode does not have. */
export const NOTE_ICONS = {
  format: svg('M3 18L8 6l5 12M4.7 14h6.6M21 12v6M21 15a2.8 3 0 1 1-5.6 0a2.8 3 0 0 1 5.6 0'),
  title: svg('M5 7V5h14v2M12 5v14M9 19h6'),
  checklist: svg('M3.5 6.5l1.5 1.5 3-3M3.5 16.5l1.5 1.5 3-3M11 7h9M11 17h9'),
  indent: svg('M4 6h16M11 12h9M4 18h16M4 9l3 3-3 3'),
  outdent: svg('M4 6h16M11 12h9M4 18h16M7 9l-3 3 3 3'),
  table: svg('M4 5h16v14H4zM4 10h16M4 14.5h16M12 10v9'),
  addRow: svg('M4 5h16v7H4zM12 15v6M9 18h6'),
  addColumn: svg('M5 4h7v16H5zM15 12h6M18 9v6'),
  deleteRow: svg('M4 5h16v7H4zM9 18h6'),
  deleteColumn: svg('M5 4h7v16H5zM15 12h6'),
  deleteTable: svg('M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 10.5v5M13.5 10.5v5'),
  undo: svg('M9 7L5 11l4 4M5 11h9a5 5 0 0 1 0 10h-2'),
  redo: svg('M15 7l4 4-4 4M19 11h-9a5 5 0 0 0 0 10h2'),
};
