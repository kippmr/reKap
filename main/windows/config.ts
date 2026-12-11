import {once} from 'node:events';

import type {BrowserWindow} from 'electron';

import type {ConfigWindowTarget} from '../common/bridge';
import {whenWindowReady} from '../utils/ipc';
import {createWindow} from './create-window';
import {windowManager} from './manager';
import {nativeSheetOptions, setupNativeWindow} from './native-window';

// The same sheet whether it comes out of the preferences or an editor
const sheetSize = {width: 460, height: 480};

const openWindow = async (target: ConfigWindowTarget, parent: BrowserWindow) => {
  const configWindow = createWindow('config', nativeSheetOptions({...sheetSize, parent}), {
    // The page reads this with `rekap.pluginConfig.getTarget()`
    args: target,
  });

  setupNativeWindow(configWindow);

  const closed = once(configWindow, 'closed');

  await whenWindowReady(configWindow);

  if (!configWindow.isDestroyed()) {
    configWindow.show();
  }

  await closed;
};

const openConfigWindow = async (pluginName: string) => {
  const prefsWindow = await windowManager.preferences?.open();

  if (prefsWindow) {
    await openWindow({pluginName}, prefsWindow);
  }
};

const openEditorConfigWindow = async (pluginName: string, serviceTitle: string, editorWindow: BrowserWindow) =>
  openWindow({pluginName, serviceTitle}, editorWindow);

windowManager.setConfig({
  open: openConfigWindow,
  openForEditService: openEditorConfigWindow,
});
