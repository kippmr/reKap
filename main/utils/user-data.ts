import fs from 'node:fs';
import path from 'node:path';

import {app} from 'electron';

// Imported first by index.ts, before any store is created: an unpackaged build (`pnpm dev`,
// `pnpm start`) keeps its settings, plugins and recording history apart from the installed app.
// They would otherwise share the single-instance lock and delete each other's recordings on quit.
if (!app.isPackaged) {
  const userData = path.join(app.getPath('appData'), `${app.name} Dev`);
  fs.mkdirSync(userData, {recursive: true});
  app.setPath('userData', userData);
}
