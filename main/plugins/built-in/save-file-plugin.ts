import fs from 'node:fs';
import path from 'node:path';

import {dialog, Notification, shell, type BrowserWindow} from 'electron';

import {settings} from '../../common/settings';
import {Format} from '../../common/types';
import type {ShareServiceContext} from '../service-context';

const action = async (context: ShareServiceContext & {targetFilePath: string}) => {
  const temporaryFilePath = await context.filePath();

  // Execution has been interrupted
  if (context.isCanceled) {
    return;
  }

  // Copy the file, so we can still use the temporary source for future exports
  // It stays in the temporary folder (other apps can have it open: Open With, drag and drop) until
  // the system cleans that folder up. A conversion whose file is gone is simply done again.
  await fs.promises.copyFile(temporaryFilePath, context.targetFilePath, fs.constants.COPYFILE_FICLONE);

  const notification = new Notification({
    title: 'File saved successfully!',
    body: 'Click to show the file in Finder',
  });

  notification.on('click', () => {
    shell.showItemInFolder(context.targetFilePath);
  });

  notification.show();
};

const saveFile = {
  title: 'Save to Disk',
  formats: ['gif', 'mp4', 'webm', 'apng', 'av1', 'hevc'],
  action,
};

export const shareServices = [saveFile] as any[];

const filterMap = new Map([
  [Format.mp4, [{name: 'Movies', extensions: ['mp4']}]],
  [Format.webm, [{name: 'Movies', extensions: ['webm']}]],
  [Format.gif, [{name: 'Images', extensions: ['gif']}]],
  [Format.apng, [{name: 'Images', extensions: ['apng']}]],
  [Format.av1, [{name: 'Movies', extensions: ['mp4']}]],
  [Format.hevc, [{name: 'Movies', extensions: ['mp4']}]],
]);

let lastSavedDirectory: string;

export const askForTargetFilePath = async (window: BrowserWindow | undefined, format: Format, fileName: string) => {
  const rekapturesDir = settings.get('rekapturesDir');
  await fs.promises.mkdir(rekapturesDir, {recursive: true});

  const defaultPath = path.join(lastSavedDirectory ?? rekapturesDir, fileName);

  const filters = filterMap.get(format);

  const options = {title: fileName, defaultPath, filters};
  const {filePath} = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options));

  if (filePath) {
    lastSavedDirectory = path.dirname(filePath);
    return filePath;
  }

  return undefined;
};
