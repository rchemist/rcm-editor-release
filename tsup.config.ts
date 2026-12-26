import { defineConfig } from 'tsup';
import type { Options } from 'tsup';
import { tiptapVersionDefine } from './scripts/tiptap-version.mjs';

const shared: Options = {
  format: ['esm', 'cjs'],
  splitting: true,
  dts: true,
  sourcemap: true,
  // `npm run build` cleans dist once; per-config clean would race between the two builds.
  clean: false,
  outDir: 'dist',
  define: tiptapVersionDefine(),
  esbuildOptions(options) {
    options.sourcesContent = false;
  },
  // CodeMirror stays a real dynamic `import()`: consumer bundlers split the chunk
  // instead of `dist/react.js` carrying it.
  external: [
    'react',
    'react-dom',
    'react/jsx-runtime',
    /^@tiptap\//,
    /^@codemirror\//,
    /^@lezer\//,
    '@rchemist/listgrid',
  ],
};

// The host and the note editor must share one copy of these.
const noteExternal: Options['external'] = [
  ...(shared.external ?? []),
  'yjs',
  'y-prosemirror',
  'y-protocols',
  /^prosemirror-/,
];

export default defineConfig([
  // Framework-agnostic entries: no React, no client directive (usable from RSC / Node).
  {
    ...shared,
    entry: {
      index: 'src/index.ts',
      upload: 'src/upload/index.ts',
      paste: 'src/paste/index.ts',
      print: 'src/print/index.ts',
      docparser: 'src/docparser/index.ts',
    },
  },
  // React entries: esbuild drops module directives, so re-add `"use client"` as a banner.
  // Built separately so no shared chunk mixes client code into the core entries.
  {
    ...shared,
    entry: { react: 'src/react/index.ts' },
    // Single entry needs no chunks; splitting would make tsup prepend "use strict" to CJS
    // ahead of the banner, which demotes "use client" out of the directive prologue.
    splitting: false,
    banner: { js: '"use client";' },
  },
  // Vanilla mount: bundles the React component, renders it with react-dom/client.
  {
    ...shared,
    entry: { vanilla: 'src/vanilla/index.ts' },
    splitting: false,
  },
  // Memo mode: its own client bundle, so a memo host never loads the Word UI or schema kit.
  {
    ...shared,
    entry: { memo: 'src/memo/index.ts' },
    splitting: false,
    banner: { js: '"use client";' },
  },
  // Note mode: its own client bundle. The ESM build is split, so the paste cleaner it shares with
  // the other modes loads on its own; the CJS build is not, because tsup then puts "use strict"
  // ahead of the banner (see the React entries).
  ...(['esm', 'cjs'] as const).map((format): Options => ({
    ...shared,
    format: [format],
    splitting: format === 'esm',
    entry: { note: 'src/note/index.ts' },
    banner: { js: '"use client";' },
    external: noteExternal,
  })),
  // listgrid adapter: a client component importing `RcmEditor` from
  // `@rchemist/editor/react`, so that subpath stays external (no second RcmEditor copy).
  {
    ...shared,
    entry: { listgrid: 'src/listgrid/index.ts' },
    splitting: false,
    banner: { js: '"use client";' },
    external: [...(shared.external ?? []), '@rchemist/editor', '@rchemist/editor/react'],
  },
]);
