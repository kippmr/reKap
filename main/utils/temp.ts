import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// `os.tmpdir()` is a symlink on macOS (/var -> /private/var): resolve it so the paths compare equal
// to the ones other tools report
let root: string | undefined;
const temporaryRoot = () => (root ??= fs.realpathSync(os.tmpdir()));

/**
A unique path for a temporary file. The file itself is not created.
*/
export const temporaryFile = ({extension}: {extension?: string} = {}) =>
  path.join(temporaryRoot(), randomUUID() + (extension ? `.${extension.replace(/^\./, '')}` : ''));

/**
Creates a unique, empty temporary directory and returns its path.
*/
export const temporaryDirectory = () => fs.mkdtempSync(path.join(temporaryRoot(), 'rekap-'));
