import {app} from 'electron';
import log from 'electron-log/main';

import './windows/load';
import {setupBridge} from './bridge';
import {settings} from './common/settings';
import {ensureScreenCapturePermissions, hasMicrophoneAccess} from './common/system-permissions';
import {setUpExportsListeners} from './export';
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

const filesToOpen: string[] = [];

let isOnExitCleanupComplete = false;

// Must happen before the app is ready
registerSchemes();

app.on('open-file', (event, path) => {
  event.preventDefault();

  if (app.isReady()) {
    openFiles(path);
  } else {
    filesToOpen.push(path);
  }
});

app.on('will-finish-launching', () => {
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });
});

// reKap lives in the menu bar: it stays running without windows
app.on('window-all-closed', () => {
  updateDockVisibility();
});

app.on('before-quit', async event => {
  if (isOnExitCleanupComplete) {
    return;
  }

  event.preventDefault();

  try {
    await stopRecordingWithNoEdit();
    cleanPastRecordings();
  } catch (error) {
    log.error(error);
  }

  isOnExitCleanupComplete = true;
  app.quit();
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
  setUpExportsListeners();
  initializeInBackground();

  // `rekap://` is ours; `kap://` is what existing Kap plugins use for their OAuth callbacks
  for (const scheme of ['rekap', 'kap']) {
    if (!app.isDefaultProtocolClient(scheme)) {
      app.setAsDefaultProtocolClient(scheme);
    }
  }

  if (filesToOpen.length > 0) {
    openFiles(...filesToOpen);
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
