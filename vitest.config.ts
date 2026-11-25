import path from 'node:path';

import {defineConfig} from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      // The main process is tested outside of Electron
      {find: /^electron$/, replacement: path.resolve(import.meta.dirname, 'test/mocks/electron.ts')},
    ],
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    env: {
      // Timestamped names are in local time
      TZ: 'America/New_York',
    },
    // The converter tests run the real ffmpeg and gifsicle: most take a few seconds, the slowest
    // encoders (AV1, VP9) can take over a minute on a slow or busy machine
    testTimeout: 3 * 60 * 1000,
    hookTimeout: 30 * 1000,
    server: {
      deps: {
        // Processed by Vite so that their `electron` import is the mock as well
        inline: ['electron-store'],
      },
    },
  },
});
