import {globalShortcut} from 'electron';
import log from 'electron-log/main';

import {settings, type ShortcutName} from './common/settings';
import {windowManager} from './windows/manager';

const openCropper = () => {
  if (!windowManager.cropper?.isOpen()) {
    windowManager.cropper?.open();
  }
};

// All settings that should be loaded and handled as global accelerators
const handlers = new Map<ShortcutName, () => void>([['triggerCropper', openCropper]]);

// If no action is passed, it resets
export const setCropperShortcutAction = (action = openCropper) => {
  const shortcut = settings.get('shortcuts').triggerCropper;
  handlers.set('triggerCropper', action);

  if (!(settings.get('enableShortcuts') && shortcut)) {
    return;
  }

  if (globalShortcut.isRegistered(shortcut)) {
    globalShortcut.unregister(shortcut);
  }

  registerShortcut(shortcut, action);
};

const registerShortcut = (shortcut: string, action: () => void) => {
  try {
    // `false` when the system or another application already holds the shortcut
    if (!globalShortcut.register(shortcut, action)) {
      log.warn('Could not register shortcut', shortcut);
    }
  } catch (error) {
    log.error('Error registering shortcut', shortcut, error);
  }
};

const registerFromStore = () => {
  if (settings.get('enableShortcuts')) {
    for (const [setting, action] of handlers) {
      const shortcut = settings.get('shortcuts')[setting];
      if (shortcut) {
        registerShortcut(shortcut, action);
      }
    }
  } else {
    globalShortcut.unregisterAll();
  }
};

export const updateShortcut = (setting: ShortcutName, shortcut: string | undefined) => {
  const oldShortcut = settings.get('shortcuts')[setting];

  try {
    if (oldShortcut && oldShortcut !== shortcut && globalShortcut.isRegistered(oldShortcut)) {
      globalShortcut.unregister(oldShortcut);
    }
  } catch (error) {
    log.error('Error unregistering old shortcutAccelerator', error);
  } finally {
    if (shortcut !== oldShortcut) {
      settings.set('shortcuts', {...settings.get('shortcuts'), [setting]: shortcut ?? ''});
      const handler = handlers.get(setting);

      if (shortcut && settings.get('enableShortcuts') && handler) {
        registerShortcut(shortcut, handler);
      }
    }
  }
};

export const toggleShortcuts = (enabled: boolean) => {
  if (enabled) {
    registerFromStore();
  } else {
    globalShortcut.unregisterAll();
  }
};

export const initializeGlobalAccelerators = () => {
  // Register keyboard shortcuts from store
  registerFromStore();
};
