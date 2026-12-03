import path from 'node:path';
import process from 'node:process';

import {vi} from 'vitest';

import {temporaryDirectory} from '../../main/utils/temp';

const temporaryDir = temporaryDirectory();

(process.versions as any).chrome = '';

export const app = {
  name: 'reKap',
  isPackaged: false,
  getPath: (name: string) => path.resolve(temporaryDir, name),
  // The repository root: `native/bin/rekap-helper` and `static/` are resolved from here
  getAppPath: () => process.cwd(),
  getVersion: () => '0.0.0',
  getName: () => 'reKap',
  isReady: () => true,
  whenReady: async () => undefined,
  on: vi.fn(),
  once: vi.fn(),
  focus: vi.fn(),
};

export const shell = {
  showItemInFolder: vi.fn(),
  openExternal: vi.fn(),
  openPath: vi.fn(),
};

export const clipboard = {
  writeText: vi.fn(),
  write: vi.fn(),
};

export const dialog = {
  showMessageBox: vi.fn(async () => ({response: 0, checkboxChecked: false})),
  showOpenDialog: vi.fn(async () => ({canceled: true, filePaths: []})),
  showSaveDialog: vi.fn(async () => ({canceled: true})),
};

export const ipcMain = {
  on: vi.fn(),
  once: vi.fn(),
  handle: vi.fn(),
};

export const ipcRenderer = {
  on: vi.fn(),
  send: vi.fn(),
  invoke: vi.fn(),
};

export const contextBridge = {
  exposeInMainWorld: vi.fn(),
};

export const nativeImage = {
  createFromPath: vi.fn(() => ({})),
  createFromDataURL: vi.fn(() => ({})),
};

export const screen = {
  getAllDisplays: () => [],
  getPrimaryDisplay: () => ({
    id: 1,
    scaleFactor: 2,
    bounds: {
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
    },
  }),
  getCursorScreenPoint: () => ({x: 0, y: 0}),
  on: vi.fn(),
};

export const protocol = {
  registerSchemesAsPrivileged: vi.fn(),
  handle: vi.fn(),
};

export const net = {
  fetch: vi.fn(),
};

export const globalShortcut = {
  register: vi.fn(),
  unregister: vi.fn(),
};

export const systemPreferences = {
  getMediaAccessStatus: () => 'granted',
  askForMediaAccess: async () => true,
};

export const BrowserWindow = {
  getAllWindows: () => [],
  fromWebContents: () => undefined,
};

export class Menu {
  static buildFromTemplate = vi.fn(() => new Menu());
  static setApplicationMenu = vi.fn();
  popup = vi.fn();
}

export class Tray {}

export class Notification {
  on = vi.fn();
  show = vi.fn();
  close = vi.fn();
}

export class ClipboardItem {}

// CommonJS-style consumers (`import electron from 'electron'`, for example electron-store)
const electron = {
  app,
  shell,
  clipboard,
  dialog,
  ipcMain,
  ipcRenderer,
  contextBridge,
  nativeImage,
  screen,
  protocol,
  net,
  globalShortcut,
  systemPreferences,
  BrowserWindow,
  Menu,
  Tray,
  Notification,
  ClipboardItem,
};

export default electron;
