import { Plugin } from '@tiptap/pm/state';

/**
 * iOS sends no line break for an Enter right after the first character of a line, only the key.
 * ProseMirror makes the break itself when none came within 200 ms, but remembers one Enter: the break is
 * lost when another key comes sooner. So the one it waits for is made before the next key.
 */
export const fastEnter = () =>
  new Plugin({
    props: {
      handleDOMEvents: {
        keydown(view) {
          // Set by ProseMirror on iOS only, and cleared once the break is made.
          const { input } = view as unknown as { input: { lastIOSEnter: number } };
          if (!input.lastIOSEnter || !view.editable) return false;
          input.lastIOSEnter = 0;
          const enter = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' });
          view.someProp('handleKeyDown', (handle) => handle(view, enter));
          return false;
        },
      },
    },
  });
