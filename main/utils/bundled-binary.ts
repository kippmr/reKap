import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {app} from 'electron';

/**
Path of an executable that ships with reKap.

Packaged, they all live in `reKap.app/Contents/Resources/bin` (`extraResources` in the electron-builder config). In development and in the tests, they are where their build script leaves them: `<directory>/bin/<name>` in the repository.
*/
export const getBundledBinaryPath = (name: string, directory: 'native' | 'vendor') =>
  app.isPackaged
    ? path.join(process.resourcesPath, 'bin', name)
    : path.join(app.getAppPath?.() ?? process.cwd(), directory, 'bin', name);

const buildScripts = {native: 'pnpm build:native', vendor: 'pnpm build:vendor'};

/**
Throws an error that says how to build the binary when it is missing, instead of a bare `ENOENT` from `spawn`.
*/
export const assertBundledBinary = (binaryPath: string, directory: 'native' | 'vendor' = 'vendor') => {
  if (fs.existsSync(binaryPath)) {
    return;
  }

  const name = path.basename(binaryPath);

  throw new Error(
    app.isPackaged
      ? `The bundled ${name} binary is missing (${binaryPath})`
      : `The ${name} binary is missing (${binaryPath}). Build it with \`${buildScripts[directory]}\`.`,
  );
};
