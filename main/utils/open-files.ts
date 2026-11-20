import path from 'node:path';

import {supportedVideoExtensions} from '../common/constants';
import {Video} from '../video';

const fileExtensions = new Set(supportedVideoExtensions.map(extension => `.${extension}`));

export const openFiles = async (...filePaths: string[]) =>
  Promise.all(
    filePaths
      .filter(filePath => fileExtensions.has(path.extname(filePath).toLowerCase()))
      .map(async filePath =>
        Video.getOrCreate({
          filePath,
        }).openEditorWindow(),
      ),
  );
