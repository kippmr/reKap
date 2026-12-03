import {homedir} from 'node:os';

import Store from 'electron-store';

import {defaultInputDeviceId} from './constants';

// Main process only. The renderer reads and writes settings through `window.rekap.settings`.

export const shortcuts = {
  triggerCropper: 'Toggle reKap',
};

export type ShortcutName = keyof typeof shortcuts;

export type Settings = {
  rekapturesDir: string;
  showCursor: boolean;
  highlightClicks: boolean;
  record60fps: boolean;
  recordHevc: boolean;
  loopExports: boolean;
  recordAudio: boolean;
  recordSystemAudio: boolean;
  audioInputDeviceId?: string;
  lossyCompression: boolean;
  enableShortcuts: boolean;
  shortcuts: Record<ShortcutName, string>;
  // Transient UI state, reset on every launch
  cropper: Record<string, unknown>;
  actionBar: Record<string, unknown>;
};

const defaultShortcuts: Record<ShortcutName, string> = {
  triggerCropper: 'Command+Shift+5',
};

export const settings = new Store<Settings>({
  schema: {
    rekapturesDir: {
      type: 'string',
      default: `${homedir()}/Movies/reKaptures`,
    },
    showCursor: {
      type: 'boolean',
      default: true,
    },
    highlightClicks: {
      type: 'boolean',
      default: false,
    },
    record60fps: {
      type: 'boolean',
      default: false,
    },
    recordHevc: {
      type: 'boolean',
      default: false,
    },
    loopExports: {
      type: 'boolean',
      default: true,
    },
    recordAudio: {
      type: 'boolean',
      default: false,
    },
    recordSystemAudio: {
      type: 'boolean',
      default: false,
    },
    audioInputDeviceId: {
      type: ['string', 'null'],
      default: defaultInputDeviceId,
    },
    lossyCompression: {
      type: 'boolean',
      default: false,
    },
    enableShortcuts: {
      type: 'boolean',
      default: true,
    },
    shortcuts: {
      type: 'object',
      properties: Object.fromEntries(Object.keys(shortcuts).map(key => [key, {type: 'string'}])),
      default: defaultShortcuts,
    },
    cropper: {
      type: 'object',
      default: {},
    },
    actionBar: {
      type: 'object',
      default: {},
    },
  },
});

settings.set('cropper', {});
settings.set('actionBar', {});
