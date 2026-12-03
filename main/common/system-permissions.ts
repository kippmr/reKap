import {systemPreferences, shell, dialog, app} from 'electron';

import {runJson} from '../utils/helper';

// Main process only. The renderer goes through `window.rekap.permissions`.

export type PrivacyPane =
  | 'Privacy_Microphone'
  | 'Privacy_ScreenCapture'
  | 'Privacy_Accessibility'
  | 'Privacy_AudioCapture';

let isDialogShowing = false;

export const openSystemPreferences = async (pane: PrivacyPane) =>
  shell.openExternal(`x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?${pane}`);

const promptSystemSettings =
  (options: {message: string; detail: string; pane: PrivacyPane}) =>
  async ({hasAsked}: {hasAsked?: boolean} = {}) => {
    if (hasAsked || isDialogShowing) {
      return false;
    }

    isDialogShowing = true;

    try {
      app.focus({steal: true});
      const {response} = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Open System Settings', 'Cancel'],
        defaultId: 0,
        message: options.message,
        detail: options.detail,
        cancelId: 1,
      });

      if (response === 0) {
        await openSystemPreferences(options.pane);
        app.quit();
      }
    } finally {
      isDialogShowing = false;
    }

    return false;
  };

// Microphone

const getMicrophoneAccess = () => systemPreferences.getMediaAccessStatus('microphone');

const microphoneFallback = promptSystemSettings({
  message: 'reKap cannot access the microphone.',
  detail:
    'reKap requires microphone access to be able to record audio. You can grant this in System Settings. Afterwards, launch reKap for the changes to take effect.',
  pane: 'Privacy_Microphone',
});

export const ensureMicrophonePermissions = async (
  fallback: (options?: {hasAsked?: boolean}) => Promise<boolean> = microphoneFallback,
) => {
  const access = getMicrophoneAccess();

  if (access === 'granted') {
    return true;
  }

  if (access !== 'denied') {
    const isGranted = await systemPreferences.askForMediaAccess('microphone');

    return isGranted ? true : fallback({hasAsked: true});
  }

  return fallback();
};

export const hasMicrophoneAccess = () => getMicrophoneAccess() === 'granted';

// Screen capture

const screenCaptureFallback = promptSystemSettings({
  message: 'reKap cannot record the screen.',
  detail:
    'reKap requires screen recording access to be able to record the screen. You can grant this in System Settings. Afterwards, launch reKap for the changes to take effect.',
  pane: 'Privacy_ScreenCapture',
});

export const hasScreenCaptureAccess = () => systemPreferences.getMediaAccessStatus('screen') === 'granted';

let hasRequestedScreenCapture = false;

/**
Returns whether reKap can record the screen. The first time it cannot, the system prompt is shown
(through `rekap-helper permissions --request screen`, which is attributed to reKap); after that a
dialog pointing to System Settings.
*/
export const ensureScreenCapturePermissions = async (
  fallback: (options?: {hasAsked?: boolean}) => Promise<boolean> = screenCaptureFallback,
) => {
  if (hasScreenCaptureAccess()) {
    return true;
  }

  const status = systemPreferences.getMediaAccessStatus('screen');

  if (status === 'not-determined' && !hasRequestedScreenCapture) {
    hasRequestedScreenCapture = true;

    try {
      const {screen} = await runJson<{screen: boolean}>(['permissions', '--request', 'screen']);

      if (screen) {
        return true;
      }
    } catch {}

    // The system prompt was just shown, don't stack our own dialog on top of it
    return fallback({hasAsked: true});
  }

  return fallback();
};
