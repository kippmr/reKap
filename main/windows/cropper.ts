import {setTimeout as delay} from 'node:timers/promises';

import {systemPreferences, dialog, screen, app, type BrowserWindow, type Display} from 'electron';

import type {CropperDisplay} from '../common/bridge';
import {settings} from '../common/settings';
import {
  hasMicrophoneAccess,
  ensureMicrophonePermissions,
  openSystemPreferences,
  ensureScreenCapturePermissions,
} from '../common/system-permissions';
import {sendEvent} from '../utils/ipc';
import {activateWindow, type MacWindow} from '../utils/windows';
import {createWindow} from './create-window';
import {windowManager} from './manager';

const croppers = new Map<number, BrowserWindow>();
let notificationId: number | undefined;
let isOpen = false;
// While another application is being brought forward for "select app", losing focus is expected
let isSelectingApp = false;
// From the moment a recording is requested until it is over: the croppers are the recording
// overlay then, and only the recorder closes them
let isRecording = false;

const closeAllCroppers = () => {
  screen.removeListener('display-removed', onDisplayRemoved);
  screen.removeListener('display-added', onDisplayAdded);

  for (const [id, cropper] of croppers) {
    cropper.destroy();
    croppers.delete(id);
  }

  isOpen = false;
  isSelectingApp = false;
  isRecording = false;

  if (notificationId === undefined) {
    return;
  }

  systemPreferences.unsubscribeWorkspaceNotification(notificationId);
  notificationId = undefined;
};

const openCropper = (display: Display, activeDisplayId?: number) => {
  const {id, bounds} = display;
  const {x, y, width, height} = bounds;
  const isActive = activeDisplayId === id;

  const displayInfo: CropperDisplay = {
    isActive,
    id,
    x,
    y,
    width,
    height,
  };

  if (isActive) {
    const savedCropper = settings.get('cropper');

    if (savedCropper.displayId === id) {
      displayInfo.cropper = savedCropper;
    }
  }

  const cropper = createWindow(
    'cropper',
    {
      x,
      y,
      width,
      height,
      hasShadow: false,
      enableLargerThanScreen: true,
      resizable: false,
      movable: false,
      frame: false,
      transparent: true,
      webPreferences: {
        // The overlay has to keep tracking the cursor while another application is focused
        backgroundThrottling: false,
      },
    },
    {
      // The page reads this with `rekap.cropper.getDisplay()` (was the `display` message)
      args: displayInfo,
    },
  );

  cropper.setAlwaysOnTop(true, 'screen-saver', 1);

  cropper.on('focus', () => {
    sendEvent(cropper, 'cropper.active', true);
  });

  cropper.on('blur', () => {
    if (!isSelectingApp) {
      sendEvent(cropper, 'cropper.active', false);
    }
  });

  cropper.on('closed', closeAllCroppers);
  croppers.set(id, cropper);
  return cropper;
};

const onDisplayRemoved = (_: unknown, oldDisplay: Display) => {
  const {id} = oldDisplay;
  const cropper = croppers.get(id);

  if (!cropper) {
    return;
  }

  const wasFocused = cropper.isFocused();

  cropper.removeListener('closed', closeAllCroppers);
  cropper.destroy();
  croppers.delete(id);

  if (wasFocused && !isRecording) {
    const activeDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
    croppers.get(activeDisplayId)?.focus();
  }
};

const onDisplayAdded = (_: unknown, newDisplay: Display) => {
  // A new cropper would be live (not click-through) in the middle of the recording
  if (isRecording) {
    return;
  }

  const cropper = openCropper(newDisplay);
  cropper.showInactive();
};

const openCropperWindow = async () => {
  if (isRecording) {
    return;
  }

  closeAllCroppers();
  if (windowManager.editor?.areAnyBlocking() || !(await ensureScreenCapturePermissions())) {
    return;
  }

  const isRecordAudio = settings.get('recordAudio');

  if (isRecordAudio && !hasMicrophoneAccess()) {
    const isGranted = await ensureMicrophonePermissions(async () => {
      const {response} = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Open System Settings', 'Continue'],
        defaultId: 1,
        message: 'reKap cannot access the microphone.',
        detail:
          'Audio recording is enabled but reKap does not have access to the microphone. Continue without audio or grant reKap access to the microphone in System Settings.',
        cancelId: 2,
      });

      if (response === 0) {
        openSystemPreferences('Privacy_Microphone');
        return false;
      }

      if (response === 1) {
        settings.set('recordAudio', false);
        return true;
      }

      return false;
    });

    if (!isGranted) {
      return;
    }
  }

  // Another call may have opened the croppers while we were waiting for a permission dialog
  if (isOpen) {
    return;
  }

  isOpen = true;

  const displays = screen.getAllDisplays();
  const activeDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;

  for (const display of displays) {
    openCropper(display, activeDisplayId);
  }

  // The windows are transparent and the page paints nothing until it has mounted, so they can be
  // shown right away: waiting for the page would only delay the moment the overlay takes input.
  for (const cropper of croppers.values()) {
    cropper.showInactive();
  }

  // reKap is a menu bar app and is usually not the active application: focusing a window of an
  // inactive application does not give it the keyboard, so Escape would not reach the overlay.
  app.focus({steal: true});
  croppers.get(activeDisplayId)?.focus();

  notificationId = systemPreferences.subscribeWorkspaceNotification(
    'NSWorkspaceActiveSpaceDidChangeNotification',
    () => {
      closeAllCroppers();
    },
  );

  screen.on('display-removed', onDisplayRemoved);
  screen.on('display-added', onDisplayAdded);
};

const selectApp = async (window: MacWindow) => {
  isSelectingApp = true;

  try {
    await activateWindow(window);
  } catch {}

  const {
    ownerName,
    bounds: {x, y, width, height},
  } = window;

  const display = screen.getDisplayMatching({
    x,
    y,
    width,
    height,
  });
  const {
    id,
    bounds: {x: screenX, y: screenY},
  } = display;

  // For some reason this happened a bit too early without the timeout
  await delay(300);

  isSelectingApp = false;

  for (const cropper of croppers.values()) {
    sendEvent(cropper, 'cropper.active', false);
  }

  croppers.get(id)?.focus();

  sendEvent(croppers.get(id), 'cropper.selectApp', {
    ownerName,
    x: x - screenX,
    y: y - screenY,
    width,
    height,
  });
};

const disableCroppers = () => {
  isRecording = true;

  if (notificationId !== undefined) {
    systemPreferences.unsubscribeWorkspaceNotification(notificationId);
    notificationId = undefined;
  }

  for (const cropper of croppers.values()) {
    cropper.removeAllListeners('blur');
    cropper.setIgnoreMouseEvents(true);
    cropper.setVisibleOnAllWorkspaces(true);
  }
};

const setRecordingCroppers = () => {
  for (const cropper of croppers.values()) {
    sendEvent(cropper, 'cropper.startRecording');
  }
};

const isCropperOpen = () => isOpen;

// For everything but the recorder: the overlay of a recording stays
const closeCroppers = () => {
  if (!isRecording) {
    closeAllCroppers();
  }
};

// For the recorder, when the recording is over (or could not be started)
export const closeRecordingCroppers = closeAllCroppers;

// Not `before-quit`: that quit can still be canceled, which would leave a recording without its overlay
app.on('will-quit', closeAllCroppers);

windowManager.setCropper({
  open: openCropperWindow,
  close: closeCroppers,
  selectApp,
  setRecording: setRecordingCroppers,
  isOpen: isCropperOpen,
  disable: disableCroppers,
});
