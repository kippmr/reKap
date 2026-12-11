import type {BrowserWindow} from 'electron';

import type {MacWindow} from '../utils/windows';
import type {Video} from '../video';
import type {DialogOptions} from './dialog';
import type {PreferencesWindowOptions} from './preferences';

export type EditorManager = {
  open: (video: Video) => Promise<void>;
  areAnyBlocking: () => boolean;
  getVideo: (window: BrowserWindow) => Video | undefined;
};

export type CropperManager = {
  open: () => Promise<void>;
  close: () => void;
  disable: () => void;
  setRecording: () => void;
  isOpen: () => boolean;
  selectApp: (window: MacWindow) => Promise<void>;
};

export type ConfigManager = {
  open: (pluginName: string) => Promise<void>;
  openForEditService: (pluginName: string, serviceTitle: string, parent: BrowserWindow) => Promise<void>;
};

export type DialogManager = {
  open: (options: DialogOptions) => Promise<number | void>;
  performAction: (window: BrowserWindow, index: number) => Promise<void>;
};

export type ExportsManager = {
  open: () => Promise<BrowserWindow>;
  get: () => BrowserWindow | undefined;
};

export type HistoryManager = {
  open: () => Promise<BrowserWindow>;
  get: () => BrowserWindow | undefined;
};

export type PreferencesManager = {
  open: (options?: PreferencesWindowOptions) => Promise<BrowserWindow | undefined>;
  close: () => void;
};

export class WindowManager {
  editor?: EditorManager;
  cropper?: CropperManager;
  config?: ConfigManager;
  dialog?: DialogManager;
  exports?: ExportsManager;
  history?: HistoryManager;
  preferences?: PreferencesManager;

  setEditor = (editorManager: EditorManager) => {
    this.editor = editorManager;
  };

  setCropper = (cropperManager: CropperManager) => {
    this.cropper = cropperManager;
  };

  setConfig = (configManager: ConfigManager) => {
    this.config = configManager;
  };

  setDialog = (dialogManager: DialogManager) => {
    this.dialog = dialogManager;
  };

  setExports = (exportsManager: ExportsManager) => {
    this.exports = exportsManager;
  };

  setHistory = (historyManager: HistoryManager) => {
    this.history = historyManager;
  };

  setPreferences = (preferencesManager: PreferencesManager) => {
    this.preferences = preferencesManager;
  };
}

export const windowManager = new WindowManager();
