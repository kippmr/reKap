#!/usr/bin/env node
// Development runner: Vite dev server (HMR) for the renderer (port 8000), Vite in
// watch mode for main/preload, and Electron once both are ready.
import {spawn} from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.REKAP_RENDERER_PORT ?? 8000);
const children = new Set();

const run = (command, arguments_, options = {}) => {
  const child = spawn(command, arguments_, {cwd: root, stdio: 'inherit', ...options});
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
};

const shutdown = (code = 0) => {
  for (const child of children) {
    child.kill();
  }

  process.exit(code);
};

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const waitFor = async (check, label, timeout = 120_000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    // eslint-disable-next-line no-await-in-loop
    if (await check()) {
      return;
    }

    // eslint-disable-next-line no-await-in-loop
    await delay(250);
  }

  throw new Error(`Timed out waiting for ${label}`);
};

const bin = name => path.join(root, 'node_modules', '.bin', name);

run(bin('vite'), ['--config', 'renderer/vite.config.ts', '--port', String(port), '--strictPort']);

// The files in dist-js say nothing: they may be from an earlier run and are deleted when this
// one starts. The build script reports when it has written both bundles (see build-main.mjs).
let isMainBuilt = false;
let hasMainBuildExited = false;

const mainBuild = run(process.execPath, [path.join(root, 'scripts', 'build-main.mjs'), '--watch'], {
  stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
});

mainBuild.once('message', () => {
  isMainBuilt = true;
});

mainBuild.once('exit', () => {
  hasMainBuildExited = true;
});

try {
  await waitFor(() => {
    if (hasMainBuildExited) {
      throw new Error('The main process build exited');
    }

    return isMainBuilt;
  }, 'main bundle');
  await waitFor(async () => {
    try {
      await fetch(`http://localhost:${port}/`, {signal: AbortSignal.timeout(2000)});
      return true;
    } catch {
      return false;
    }
  }, `renderer dev server on port ${port}`);
} catch (error) {
  console.error(error);
  shutdown(1);
}

const electron = run(bin('electron'), ['.'], {
  env: {
    ...process.env,
    NODE_ENV: 'development',
    REKAP_RENDERER_URL: `http://localhost:${port}`,
  },
});
// `code` is null when Electron was killed by a signal.
electron.on('exit', code => shutdown(code === null ? 0 : code));
