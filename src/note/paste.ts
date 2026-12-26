// The Word / Hangul / web cleaner is the one memo mode uses. It is loaded on its own so that
// opening a note does not wait for it.
export type Cleaner = typeof import('../paste/normalize');

export const loadCleaner = (): Promise<Cleaner> => import('../paste/normalize');

/** Whether pasted HTML may come from an office program or Google Docs (a superset; cheap). */
export const hasOfficeMarks = (html: string): boolean =>
  /mso|urn:schemas-microsoft|docs-internal-guid|<\s*(?:o:p|[vw]:)|hancom|hwp|hstyle|한컴|class=["'][^"']*(?:Mso|WordSection)/i.test(
    html,
  );
