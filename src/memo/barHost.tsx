import { useEffect, useRef } from 'react';
import type { BarEditor } from './barEditor';

/** What a mounted bar offers to the items it runs (`MemoBarItem.run` only gets the editor). */
export type OnFiles = (files: File[]) => void;
type Host<T> = WeakMap<BarEditor, T[]>;

const choosers: Host<(onFiles: OnFiles) => void> = new WeakMap();
const linkOpeners: Host<() => void> = new WeakMap();

function register<T>(host: Host<T>, editor: BarEditor, value: T): () => void {
  host.set(editor, [...(host.get(editor) ?? []), value]);
  return () =>
    void host.set(
      editor,
      (host.get(editor) ?? []).filter((other) => other !== value),
    );
}

/** Opens the file chooser of the bar mounted last. */
export function chooseFiles(editor: BarEditor, onFiles: OnFiles): void {
  choosers.get(editor)?.at(-1)?.(onFiles);
}

/** Toggles the link row of the mounted toolbar. */
export function openLinkEditor(editor: BarEditor): void {
  linkOpeners.get(editor)?.at(-1)?.();
}

export function useLinkOpener(editor: BarEditor, open: () => void): void {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => register(linkOpeners, editor, () => latest.current()), [editor]);
}

/** The hidden image file input of a bar. */
export function FileChooser({ editor, testId }: { editor: BarEditor; testId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const onFiles = useRef<OnFiles | null>(null);

  useEffect(
    () =>
      register(choosers, editor, (next: OnFiles) => {
        onFiles.current = next;
        input.current?.click();
      }),
    [editor],
  );

  return (
    <input
      ref={input}
      type="file"
      accept="image/*"
      multiple
      hidden
      tabIndex={-1}
      aria-hidden="true"
      data-testid={testId}
      onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        // Allow choosing the same file again.
        event.target.value = '';
        if (files.length > 0) onFiles.current?.(files);
      }}
    />
  );
}
