import {once} from 'node:events';

import type {BrowserWindow} from 'electron';

import type {ConfigWindowTarget} from '../common/bridge';
import {whenWindowReady} from '../utils/ipc';
import {createWindow} from './create-window';
import {windowManager} from './manager';

const openWindow = async (target: ConfigWindowTarget, parent: BrowserWindow, size: {width: number; height: number}) => {
  const configWindow = createWindow(
    'config',
    {
      ...size,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      titleBarStyle: 'hiddenInset',
      parent,
      modal: true,
    },
    {
      // The page reads this with `rekap.pluginConfig.getTarget()`
      args: target,
    },
  );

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
    await openWindow({pluginName}, prefsWindow, {width: 320, height: 436});
  }
};

const openEditorConfigWindow = async (pluginName: string, serviceTitle: string, editorWindow: BrowserWindow) =>
  openWindow({pluginName, serviceTitle}, editorWindow, {width: 480, height: 420});

windowManager.setConfig({
  open: openConfigWindow,
  openForEditService: openEditorConfigWindow,
});
