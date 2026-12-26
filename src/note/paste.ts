// The Word / Hangul / web cleaner is the one memo mode uses. It is loaded on its own so that
// opening a note does not wait for it: a note asks for it once it has been open for a while.
export type Cleaner = typeof import('../paste/normalize');

/** How long a note is open before the cleaner is fetched. A paste that needs it fetches it at once. */
export const CLEANER_DELAY_MS = 2000;

/** Runs `run` when the page has nothing better to do (Safari: now). */
export const whenIdle = (run: () => void): void => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run);
  else run();
};

export const loadCleaner = (): Promise<Cleaner> => import('../paste/normalize');

/** Whether pasted HTML may come from an office program or Google Docs (a superset; cheap). */
export const hasOfficeMarks = (html: string): boolean =>
  /mso|urn:schemas-microsoft|docs-internal-guid|<\s*(?:o:p|[vw]:)|hancom|hwp|hstyle|한컴|class=["'][^"']*(?:Mso|WordSection)/i.test(
    html,
  );
