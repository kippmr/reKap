import path from 'node:path';

import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

const renderer = import.meta.dirname;

// One HTML entry per window (renderer/windows/<name>/index.html): each window only loads the code
// and styles of its own page, the rest is shared chunks. Main loads them as `rekap://app/<name>/`
// (or from the dev server), see main/utils/routes.ts.
const windows = ['editor', 'exports', 'history', 'preferences', 'config', 'dialog'];

// The dev server needs what the packaged app must not allow: the inline React Refresh preamble and
// the HMR websocket. The policy of the built pages is set by main/utils/protocol.ts.
const developmentContentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: rekap-media:",
  'media-src rekap-media:',
  "connect-src 'self' ws://localhost:*",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export default defineConfig({
  root: path.join(renderer, 'windows'),
  // Relative asset URLs: the pages are served from a custom protocol, one directory per window
  base: './',
  publicDir: path.join(renderer, 'public'),
  plugins: [react()],
  resolve: {
    // `components/*`, `hooks/*`, `common/*`, ... from renderer/tsconfig.json
    tsconfigPaths: true,
  },
  css: {
    modules: {
      // `.nav-item` in a module is `styles.navItem` in the component
      localsConvention: 'camelCase',
    },
  },
  build: {
    outDir: path.join(renderer, 'out'),
    emptyOutDir: true,
    // What the pages were written for. The WebKit of macOS 27, which shows them, has all of it.
    target: 'chrome156',
    modulePreload: {polyfill: false},
    rolldownOptions: {
      input: Object.fromEntries(windows.map(name => [name, path.join(renderer, 'windows', name, 'index.html')])),
    },
  },
  server: {
    port: 8000,
    strictPort: true,
    headers: {
      'Content-Security-Policy': developmentContentSecurityPolicy,
    },
    fs: {
      // The renderer imports shared types and constants from ../main/common (the `common` symlink)
      allow: [path.join(renderer, '..')],
    },
  },
});
