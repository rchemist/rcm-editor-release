// `replaceImageSrc`: swap a provisional image src (e.g. an offline `local_<uuid>`) for the final one.
import { Extension } from '@tiptap/core';

/** New attributes for the images `replaceImageSrc` finds. */
export interface ReplaceImageSrcAttrs {
  src: string;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    replaceImageSrc: {
      /**
       * Updates every `image`/`inlineImage` whose `src` equals `oldSrc` with `attrs` (only the
       * attributes the node type declares; `undefined` fields are left as they are). Returns
       * false when no image matched.
       */
      replaceImageSrc: (oldSrc: string, attrs: ReplaceImageSrcAttrs) => ReturnType;
    };
  }
}

const IMAGE_TYPES = new Set(['image', 'inlineImage']);

export const ReplaceImageSrc = Extension.create({
  name: 'replaceImageSrc',

  addCommands() {
    return {
      replaceImageSrc:
        (oldSrc, attrs) =>
        ({ tr, dispatch }) => {
          let found = false;
          tr.doc.descendants((node, pos) => {
            if (!IMAGE_TYPES.has(node.type.name) || node.attrs.src !== oldSrc) return;
            found = true;
            if (!dispatch) return false;
            const next: Record<string, unknown> = { ...node.attrs };
            for (const [key, value] of Object.entries(attrs))
              if (value !== undefined && key in node.attrs) next[key] = value;
            tr.setNodeMarkup(pos, undefined, next, node.marks);
            return false;
          });
          return found;
        },
    };
  },
});
