#!/usr/bin/env node
// Bundles the Electron main process (ESM) and the preload script (CommonJS) into dist-js/ with
// Vite (Rolldown), the same toolchain as the renderer. They are two builds because they differ
// in module format, platform and externals. `--watch` rebuilds on change (used by `pnpm dev`).
import {rm} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import {build} from 'vite';

const root = path.join(import.meta.dirname, '..');
const outDir = path.join(root, 'dist-js');
const watch = process.argv.includes('--watch');
const mode = watch ? 'development' : 'production';

/**
@type {import('vite').InlineConfig}
*/
const common = {
  configFile: false,
  root,
  mode,
  publicDir: false,
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode),
  },
  build: {
    outDir,
    // Cleared once below: the two builds share the directory
    emptyOutDir: false,
    sourcemap: true,
    minify: false,
    reportCompressedSize: false,
    copyPublicDir: false,
    watch: watch ? {} : null,
  },
};

/**
@type {import('vite').InlineConfig}
*/
const main = {
  ...common,
  ssr: {
    target: 'node',
    // Bundle every dependency, except the packages that must stay on disk: Electron itself and
    // pnpm, which is run as an executable from its own package directory.
    noExternal: true,
    external: ['electron', 'pnpm'],
  },
  build: {
    ...common.build,
    // Electron 45
    target: 'node24',
    ssr: true,
    rolldownOptions: {
      input: {index: path.join(root, 'main', 'index.ts')},
      output: {
        format: 'esm',
        entryFileNames: '[name].js',
        // One file: nothing is loaded lazily enough to be worth a second read from the asar
        codeSplitting: false,
      },
    },
  },
};

/**
@type {import('vite').InlineConfig}
*/
const preload = {
  ...common,
  build: {
    ...common.build,
    // Electron 45
    target: 'chrome156',
    // Sandboxed preloads are CommonJS and can only require `electron` (its renderer subset)
    lib: {
      entry: {preload: path.join(root, 'main', 'preload.ts')},
      formats: ['cjs'],
      fileName: () => 'preload.cjs',
    },
    rolldownOptions: {
      external: ['electron'],
    },
  },
};

await rm(outDir, {recursive: true, force: true});

// Tells scripts/develop.mjs when both bundles of this run are on disk: what is in dist-js before
// that may be left over from an earlier run, or half written.
const pending = new Set([main, preload]);

const buildAndReport = async config => {
  const result = await build(config);

  if (!watch) {
    return;
  }

  result.on('event', event => {
    if (event.code === 'BUNDLE_END' && pending.delete(config) && pending.size === 0) {
      process.send?.('built');
    }
  });
};

try {
  await Promise.all([buildAndReport(main), buildAndReport(preload)]);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
