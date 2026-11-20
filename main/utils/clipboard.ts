import {pathToFileURL} from 'node:url';

import {clipboard, ClipboardItem} from 'electron';

// Raw pasteboard type, see the `electron application/osclipboard` custom format of `clipboard`
const fileUrlType = 'electron application/osclipboard;format="public.file-url"';

/**
Put file references (not the file contents) on the clipboard, so they can be pasted in Finder,
Mail, Slack, ... (was `clipboard.writeBuffer('NSFilenamesPboardType', ...)`).
*/
export const copyFilesToClipboard = async (filePaths: string[]) => {
  await clipboard.write(
    filePaths.map(filePath => {
      const url = pathToFileURL(filePath).href;
      return new ClipboardItem({[fileUrlType]: url, 'text/plain': filePath});
    }),
  );
};
