import './utils/user-data';
import path from 'node:path';

import {app, BrowserWindow} from 'electron';
import log from 'electron-log/main';

import './windows/load';
import {setupBridge} from './bridge';
import {settings} from './common/settings';
import {ensureScreenCapturePermissions, hasMicrophoneAccess} from './common/system-permissions';
import {confirmQuitWhileExporting} from './export';
import {initializeGlobalAccelerators} from './global-accelerators';
import {plugins} from './plugins';
import {loadOpenWithApps} from './plugins/built-in/open-with-plugin';
import {stopRecordingWithNoEdit} from './recorder';
import {cleanPastRecordings, hasActiveRecording} from './recording-history';
import {setupRemoteStates} from './remote-states';
import {initializeTray} from './tray';
import {handleDeepLink} from './utils/deep-linking';
import {initializeDevices} from './utils/devices';
import {updateDockVisibility} from './utils/dock';
import {setupErrorHandling} from './utils/errors';
import {openFiles} from './utils/open-files';
import {registerSchemes, setupProtocol} from './utils/protocol';
import {isDevelopment} from './utils/routes';
import {windowManager} from './windows/manager';

log.transports.file.level = 'info';

// A second copy only hands what it was asked to open over to the running one (`second-instance`
// below). Nothing here may touch the recordings, which belong to the instance holding the lock.
const hasInstanceLock = app.requestSingleInstanceLock();

if (!hasInstanceLock) {
  app.exit(0);
}

// Received before the app is ready: opened once it is
const filesToOpen: string[] = [];
const linksToOpen: string[] = [];

let isExitCleanupRunning = false;
let isExitCleanupComplete = false;

// Must happen before the app is ready
registerSchemes();

const openDeepLink = async (url: string) => {
  try {
    // Some routes answer with a promise (opening the preferences), others with nothing
    await Promise.resolve(handleDeepLink(url));
  } catch (error) {
    log.error(`Could not open ${url}`, error);
  }
};

const isDeepLink = (value: string) => /^(rekap|kap):\/\//.test(value);

app.on('open-file', (event, filePath) => {
  event.preventDefault();

  if (app.isReady()) {
    openFiles(filePath);
  } else {
    filesToOpen.push(filePath);
  }
});

app.on('will-finish-launching', () => {
  app.on('open-url', (event, url) => {
    event.preventDefault();

    // Windows cannot be created yet
    if (app.isReady()) {
      openDeepLink(url);
    } else {
      linksToOpen.push(url);
    }
  });
});

// macOS sends files and links to the running app itself (`open-file`, `open-url`). This is for a
// copy that was started directly, for example with `open -n` or from a terminal.
app.on('second-instance', async (_, argv) => {
  await app.whenReady();

  // The first argument is the executable
  const arguments_ = argv.slice(1);
  const links = arguments_.filter(argument => isDeepLink(argument));
  const files = arguments_.filter(argument => path.isAbsolute(argument));

  for (const link of links) {
    openDeepLink(link);
  }

  // Only videos are opened, anything else is ignored
  const editors = await openFiles(...files);

  if (links.length > 0 || editors.length > 0) {
    return;
  }

  if (BrowserWindow.getAllWindows().some(window => !window.isDestroyed() && window.isVisible())) {
    app.focus({steal: true});
  } else {
    windowManager.cropper?.open();
  }
});

// reKap lives in the menu bar: it stays running without windows
app.on('window-all-closed', () => {
  updateDockVisibility();
});

// Quitting can still be called off here and, after this, by an editor with an unsaved recording
// (see windows/editor.ts). Nothing that cannot be undone may happen before `will-quit`.
app.on('before-quit', event => {
  if (isExitCleanupComplete) {
    return;
  }

  if (!confirmQuitWhileExporting()) {
    event.preventDefault();
  }
});

// Every window is closed and nothing can cancel the quit anymore: stop the recording and delete
// the recordings of this session, then quit for real.
app.on('will-quit', event => {
  if (isExitCleanupComplete || !hasInstanceLock) {
    return;
  }

  event.preventDefault();

  if (isExitCleanupRunning) {
    return;
  }

  isExitCleanupRunning = true;

  (async () => {
    try {
      await stopRecordingWithNoEdit();
      cleanPastRecordings();
    } catch (error) {
      log.error(error);
    }

    isExitCleanupComplete = true;
    // Not from within this `will-quit`: when nothing above had to wait, we are still inside the
    // quit that was just called off, and Electron ignores a quit requested during one
    setImmediate(() => {
      app.quit();
    });
  })();
});

// Everything that is not needed to show the first window. None of it may delay the launch.
const initializeInBackground = () => {
  initializeDevices().catch(error => {
    log.warn('Could not initialize the audio devices', error);
  });

  loadOpenWithApps().catch(error => {
    log.warn('Could not load the “Open With” applications', error);
  });

  if (!isDevelopment) {
    // Give the launch some room before pnpm starts working
    setTimeout(async () => {
      try {
        await plugins.upgrade();
      } catch (error) {
        log.warn('Could not upgrade the plugins', error);
      }
    }, 10_000);
  }
};

(async () => {
  await app.whenReady();

  setupErrorHandling();
  setupProtocol();
  setupBridge();
  setupRemoteStates();

  // A menu bar app: no Dock icon until a regular window is showing (see utils/dock.ts)
  app.setActivationPolicy('accessory');
  app.setAboutPanelOptions({copyright: 'Copyright © 2026 Matthew Kipp. Based on Kap, copyright © Wulkano.'});

  initializeTray();
  initializeGlobalAccelerators();
  initializeInBackground();

  // `rekap://` is ours; `kap://` is what existing Kap plugins use for their OAuth callbacks.
  // An unpackaged build would register the bare Electron binary and take the links away from the
  // installed app.
  if (!isDevelopment) {
    for (const scheme of ['rekap', 'kap']) {
      if (!app.isDefaultProtocolClient(scheme)) {
        app.setAsDefaultProtocolClient(scheme);
      }
    }
  }

  if (filesToOpen.length > 0 || linksToOpen.length > 0) {
    openFiles(...filesToOpen);

    for (const link of linksToOpen) {
      openDeepLink(link);
    }

    hasActiveRecording();
  } else if (
    !(await hasActiveRecording()) &&
    !app.getLoginItemSettings().wasOpenedAtLogin &&
    (await ensureScreenCapturePermissions()) &&
    (!settings.get('recordAudio') || hasMicrophoneAccess())
  ) {
    windowManager.cropper?.open();
  }
})();
