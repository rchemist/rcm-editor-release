// The tiptap `upload` extension over the ProseMirror upload pipeline (upload/pipeline.ts).
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { createUploadPipeline, createUploadStorage, destroyUploads } from '../upload/pipeline';
import type { UploadFilesOptions, UploadOptions, UploadStorage } from '../upload/pipeline';

export { DEFAULT_UPLOAD_LABELS, UPLOAD_PLUGIN_KEY } from '../upload/pipeline';
export type {
  UploadFilesOptions,
  UploadHandlers,
  UploadLabels,
  UploadOptions,
  UploadStorage,
} from '../upload/pipeline';

declare module '@tiptap/core' {
  interface Storage {
    /** Upload pipeline state: `whenSettled()` resolves when every started upload has finished. */
    upload: UploadStorage;
  }

  interface Commands<ReturnType> {
    upload: {
      /**
       * Runs files through the upload pipeline: each gets a placeholder where its result will land,
       * then the uploader's result is inserted at the placeholder (images as `image`, other files
       * as a link with the file name when `uploadFile` exists). Returns false when nothing was
       * accepted (no files the pipeline handles, or the editor is not editable). Failures leave
       * the document unchanged and show an error placeholder.
       */
      uploadFiles: (files: readonly File[] | FileList, options?: UploadFilesOptions) => ReturnType;
    };
  }
}

type Pipeline = ReturnType<typeof createUploadPipeline>;
const pipelines = new WeakMap<UploadStorage, Pipeline>();

/** The pipeline of one editor, made by whichever of commands and plugins is collected first. */
function pipelineOf(editor: Editor, storage: UploadStorage, options: UploadOptions): Pipeline {
  let pipeline = pipelines.get(storage);
  if (!pipeline) {
    pipeline = createUploadPipeline(storage, {
      options: () => options,
      host: {
        state: () => editor.state,
        schema: () => editor.schema,
        isDestroyed: () => editor.isDestroyed,
        isEditable: () => editor.isEditable,
        dispatch: (tr) => editor.view.dispatch(tr),
        commit: (build) =>
          void editor
            .chain()
            .command(({ tr }) => {
              build(tr);
              return true;
            })
            .run(),
        upload: (files, at) =>
          editor.commands.uploadFiles(files, at === undefined ? undefined : { at }),
      },
    });
    pipelines.set(storage, pipeline);
  }
  return pipeline;
}

export const Upload = Extension.create<UploadOptions, UploadStorage>({
  name: 'upload',

  addOptions() {
    return { handlers: null, preview: true, onFailure: 'keep' };
  },

  addStorage() {
    return createUploadStorage();
  },

  onDestroy() {
    destroyUploads(this.storage);
  },

  addCommands() {
    const pipeline = pipelineOf(this.editor, this.storage, this.options);

    return {
      uploadFiles:
        (files, options) =>
        ({ tr, state, dispatch }) =>
          pipeline.add(tr, state, files, options, !dispatch),
    };
  },

  addProseMirrorPlugins() {
    return [pipelineOf(this.editor, this.storage, this.options).plugin()];
  },
});
