import {BrowserWindow, shell, type BrowserWindowConstructorOptions} from 'electron';

import type {WindowKind} from '../common/bridge';
import {updateDockVisibility} from '../utils/dock';
import {registerWindow, sendEvent} from '../utils/ipc';
import {isRendererUrl, loadRoute, preloadPath} from '../utils/routes';

type CreateWindowOptions = {
  // Page to load, defaults to the window kind
  route?: string;
  // Available synchronously to the page (see `BridgeBootstrap.window.args`)
  args?: unknown;
  getState?: () => unknown;
};

/**
The only place a `BrowserWindow` is created: every window is sandboxed and context-isolated, has
no Node integration and talks to main exclusively through the `window.rekap` bridge of the preload.

Windows are created hidden. Callers show them when the page is ready.
*/
export const createWindow = (
  kind: WindowKind,
  options: BrowserWindowConstructorOptions,
  {route = kind, args, getState}: CreateWindowOptions = {},
) => {
  const window = new BrowserWindow({
    ...options,
    show: false,
    webPreferences: {
      ...options.webPreferences,
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  registerWindow(window, {kind, args, getState});

  const {webContents} = window;

  // Pages never open windows or navigate away from the app. Links go to the default browser.
  webContents.setWindowOpenHandler(({url}) => {
    if (/^(https?|mailto):/.test(url)) {
      shell.openExternal(url);
    }

    return {action: 'deny'};
  });

  webContents.on('will-navigate', (event, url) => {
    if (!isRendererUrl(url)) {
      event.preventDefault();
    }
  });

  window.on('focus', () => {
    sendEvent(window, 'window.focus');
  });

  window.on('blur', () => {
    sendEvent(window, 'window.blur');
  });

  window.on('show', updateDockVisibility);
  window.on('hide', updateDockVisibility);
  window.on('closed', updateDockVisibility);

  loadRoute(window, route);

  return window;
};
