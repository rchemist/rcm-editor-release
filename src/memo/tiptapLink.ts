import type { Editor } from '@tiptap/core';
import type {} from '@tiptap/starter-kit';
import type { LinkTarget } from './barEditor';

/** `LinkTarget` of a tiptap editor with the `link` mark. */
export function tiptapLink(editor: Editor): LinkTarget {
  return {
    isLinked: () => editor.isActive('link'),
    href: () => String(editor.getAttributes('link').href ?? ''),
    apply(href) {
      const chain = editor.chain().focus();
      if (editor.isActive('link')) chain.extendMarkRange('link').setLink({ href });
      else if (editor.state.selection.empty) {
        // Nothing selected: the address becomes the link text, and typing goes on unlinked.
        chain
          .insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] })
          .unsetMark('link');
      } else chain.setLink({ href });
      chain.run();
    },
    remove: () => void editor.chain().focus().extendMarkRange('link').unsetLink().run(),
  };
}
