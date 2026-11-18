import fs from 'node:fs';

import {BrowserWindow, dialog} from 'electron';

import type {Video} from '../video';
import {runJson} from './helper';
import {temporaryFile} from './temp';
import {generateTimestampedName} from './timestamped-name';

// Longer side of the thumbnail shown in the exports list and used as the drag icon
const PREVIEW_SIZE = 512;

export const generatePreviewImage = async (filePath: string): Promise<{path: string; data: string} | undefined> => {
  const previewPath = temporaryFile({extension: 'jpg'});

  try {
    await runJson(['thumbnail', filePath, '--out', previewPath, '--time', '0', '--max-size', String(PREVIEW_SIZE)]);
  } catch {
    return undefined;
  }

  try {
    const data = await fs.promises.readFile(previewPath);

    return {
      path: previewPath,
      data: `data:image/jpeg;base64,${data.toString('base64')}`,
    };
  } catch {
    return {
      path: previewPath,
      data: '',
    };
  }
};

export const saveSnapshot = async (video: Video, time: number, window = BrowserWindow.getFocusedWindow()) => {
  const options = {defaultPath: generateTimestampedName('Snapshot', '.jpg')};
  const {filePath: outputPath} = await (window
    ? dialog.showSaveDialog(window, options)
    : dialog.showSaveDialog(options));

  if (outputPath) {
    await runJson(['thumbnail', video.filePath, '--out', outputPath, '--time', String(time)]);
  }
};
