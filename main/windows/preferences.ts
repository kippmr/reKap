import type {BrowserWindow} from 'electron';

import type {PreferencesOptions} from '../common/bridge';
import {sendEvent, setWindowArgs, whenWindowReady} from '../utils/ipc';
import {createWindow} from './create-window';
import {windowManager} from './manager';
import {nativeWindowOptions, setupNativeWindow} from './native-window';

let prefsWindow: BrowserWindow | undefined;
let readyPromise: Promise<void> | undefined;

export type PreferencesWindowOptions = PreferencesOptions;

const openPrefsWindow = async (options?: PreferencesWindowOptions) => {
  windowManager.cropper?.close();

  if (prefsWindow) {
    if (options) {
      // A page that is still loading misses the event: it reads the arguments when its preload runs
      setWindowArgs(prefsWindow, options);
      sendEvent(prefsWindow, 'preferences.options', options);
    }

    await readyPromise;
    prefsWindow?.show();
    return prefsWindow;
  }

  const window = createWindow(
    'preferences',
    {
      title: 'Preferences',
      ...nativeWindowOptions({width: 600, height: 640}),
      minimizable: false,
    },
    {
      // The page reads this with `rekap.preferences.getInitialOptions()`
      args: options,
    },
  );

  prefsWindow = window;

  setupNativeWindow(window);

  window.on('close', () => {
    if (prefsWindow !== window) {
      return;
    }

    prefsWindow = undefined;
    readyPromise = undefined;
  });

  // The page calls `rekap.window.ready()` once it has mounted and its transitions have ended
  readyPromise = whenWindowReady(window);
  await readyPromise;

  if (!window.isDestroyed()) {
    window.show();
  }

  return window;
};

const closePrefsWindow = () => {
  prefsWindow?.close();
};

windowManager.setPreferences({
  open: openPrefsWindow,
  close: closePrefsWindow,
});
