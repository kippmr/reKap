// The contract between the main process and the sandboxed renderer.
//
// TYPES ONLY. This file is imported by the renderer (through the `renderer/common` symlink), the
// preload script and the main process, so it must never import a module with runtime side effects
// (`electron`, `electron-store`, Node built-ins, ...). `import type` only.
//
// The renderer uses the API as `window.rekap` (see `RekapApi`). docs/renderer-bridge.md maps every
// old `remote` / `electron-better-ipc` / `electron-util` usage to its replacement.

import type {Flags} from './flags';
import type {Settings, ShortcutName} from './settings';
import type {Rectangle, StartRecordingOptions, CreateExportOptions} from './types';

export type {Settings, ShortcutName} from './settings';
export type {Flags} from './flags';

export type Unsubscribe = () => void;

// --- Shared data shapes ---

export type AppInfo = {
  name: string;
  version: string;
  isDevelopment: boolean;
};

export type ThemeState = {
  isDarkMode: boolean;
  // RGBA hex without the leading `#`, as `systemPreferences.getAccentColor()` returned it
  accentColor: string;
  // Replaces the `AppleAquaColorVariant` user default lookup
  tint: 'blue' | 'graphite';
  // `systemPreferences.getColor(name)` for every macOS system colour, keyed by name (`control-background`, ...)
  systemColors: Record<string, string>;
};

export type WindowKind = 'cropper' | 'editor' | 'exports' | 'history' | 'preferences' | 'config' | 'dialog';

export type WindowInfo = {
  id: number;
  kind: WindowKind;
  closable: boolean;
  minimizable: boolean;
  maximizable: boolean;
};

export type AudioDevice = {
  id: string;
  name: string;
};

export type PrivacyPane =
  | 'Privacy_Microphone'
  | 'Privacy_ScreenCapture'
  | 'Privacy_Accessibility'
  | 'Privacy_AudioCapture';

export type MenuItemTemplate = {
  label?: string;
  type?: 'normal' | 'separator' | 'submenu' | 'checkbox' | 'radio';
  checked?: boolean;
  enabled?: boolean;
  visible?: boolean;
  accelerator?: string;
  // Image data URL (for example `App.icon`). Drawn at 16x16 points.
  icon?: string;
  submenu?: MenuItemTemplate[];
  // Stays in the renderer: the preload swaps it for an id before the template is sent to main
  click?: () => void;
};

// Position in CSS pixels relative to the window content. Defaults to the cursor position.
export type MenuPosition = {
  x?: number;
  y?: number;
};

// What actually crosses the process boundary for `menu.popup`
export type SerializedMenuItem = {
  clickId?: string;
  submenu?: SerializedMenuItem[];
} & Omit<MenuItemTemplate, 'click' | 'submenu'>;

export type MessageBoxOptions = {
  type?: 'none' | 'info' | 'error' | 'question' | 'warning';
  message: string;
  detail?: string;
  buttons?: string[];
  defaultId?: number;
  cancelId?: number;
  checkboxLabel?: string;
  checkboxChecked?: boolean;
};

export type MessageBoxResult = {
  // Index of the clicked button
  response: number;
  checkboxChecked: boolean;
};

export type OpenDialogOptions = {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  filters?: Array<{name: string; extensions: string[]}>;
  properties?: Array<'openFile' | 'openDirectory' | 'multiSelections' | 'createDirectory' | 'showHiddenFiles'>;
};

export type OpenDialogResult = {
  canceled: boolean;
  filePaths: string[];
};

// Serializable snapshot of a plugin (was a live `InstalledPlugin` / `NpmPlugin` through `remote`)
export type PluginInfo = {
  name: string;
  prettyName: string;
  version?: string;
  description?: string;
  link?: string;
  repoUrl: string;
  kapVersion?: string;
  macosVersion?: string;
  isCompatible: boolean;
  isInstalled: boolean;
  // Installed plugins only
  isBuiltIn?: boolean;
  isSymLink?: boolean;
  hasConfig?: boolean;
  isValid?: boolean;
};

export type PluginConfigError = {
  // `.key`, same shape the old Ajv produced, so `dataPath.endsWith(key)` keeps working
  dataPath: string;
  message: string;
};

export type PluginConfigValidator = {
  title: string;
  description?: string;
  // JSON schema per config key (`title`, `description`, `type`, `enum`, `customType`, `required`, ...)
  config: Record<string, Record<string, any>>;
  // Validation errors of the current values
  errors: PluginConfigError[];
};

export type PluginConfigState = {
  pluginName: string;
  serviceTitle?: string;
  validators: PluginConfigValidator[];
  values: Record<string, unknown>;
};

// What the config window was opened for (was the `plugin` / `edit-service` messages)
export type ConfigWindowTarget = {
  pluginName: string;
  serviceTitle?: string;
};

export type PreferencesOptions = {
  category?: string;
  tab?: string;
  target?: {name: string; action: string};
};

// Was the `display` message of the cropper window
export type CropperDisplay = {
  id: number;
  isActive: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  // The saved cropper, only on the active display
  cropper?: Record<string, any>;
};

// Was the `select-app` message of the cropper window. Bounds are relative to the display.
export type CropperApp = {
  ownerName: string;
} & Rectangle;

// Was the `data` message of the dialog window
export type DialogWindowData = {
  title?: string;
  message?: string;
  detail?: string;
  buttons: Array<{label: string; activeLabel?: string}>;
  defaultId?: number;
  cancelId?: number;
};

export type SerializedError = {
  name?: string;
  message: string;
  stack?: string;
};

export type RemoteStateUpdate<State = any> = {
  id?: string;
  state: State;
};

// --- Wire protocol (used by main/preload.ts and main/bridge.ts, not by renderer code) ---

// Renderer -> main requests, sent with `ipcRenderer.invoke('rekap:invoke', method, ...args)`
export type MainMethods = {
  'settings.set': (key: keyof Settings, value: unknown) => void;
  'flags.set': (key: keyof Flags, value: boolean) => void;

  'window.ready': () => void;
  'window.close': () => void;
  'window.minimize': () => void;
  'window.zoom': () => void;
  'window.toggleFullScreen': () => void;
  'window.getBounds': () => Rectangle;
  'window.getCursorPosition': () => {x: number; y: number};
  'window.setBounds': (bounds: Partial<Rectangle>, animate?: boolean) => void;
  'window.setResizable': (resizable: boolean) => void;
  'window.setFullScreenable': (fullScreenable: boolean) => void;
  'window.setIgnoreMouseEvents': (ignore: boolean) => void;

  'menu.popup': (template: SerializedMenuItem[], position?: MenuPosition) => string | undefined;
  'menu.popupCog': (position?: MenuPosition) => void;
  'menu.popupApps': (selectedApp?: string, position?: MenuPosition) => void;

  'dialog.showMessageBox': (options: MessageBoxOptions) => MessageBoxResult;
  'dialog.showOpenDialog': (options: OpenDialogOptions) => OpenDialogResult;
  'dialogWindow.performAction': (index: number) => void;

  'recording.start': (options: StartRecordingOptions) => void;
  'recording.stop': () => void;
  'recording.pause': () => void;
  'recording.resume': () => void;

  'devices.getAudioDevices': () => AudioDevice[];
  'devices.getDefaultInputDevice': () => AudioDevice | undefined;
  'devices.getSelectedInputDeviceId': () => string | undefined;

  'permissions.hasMicrophoneAccess': () => boolean;
  'permissions.ensureMicrophone': () => boolean;
  'permissions.hasScreenCaptureAccess': () => boolean;
  'permissions.ensureScreenCapture': () => boolean;
  'permissions.openSystemPreferences': (pane: PrivacyPane) => void;

  'plugins.getInstalled': () => PluginInfo[];
  'plugins.getFromNpm': () => PluginInfo[];
  'plugins.install': (name: string) => PluginInfo | undefined;
  'plugins.uninstall': (name: string) => PluginInfo | undefined;
  'plugins.openConfig': (name: string) => void;
  'plugins.openFolder': () => void;
  'plugins.viewOnGithub': (name: string) => void;

  'pluginConfig.get': (target: ConfigWindowTarget) => PluginConfigState;
  'pluginConfig.set': (target: ConfigWindowTarget, key: string, value: unknown) => PluginConfigState;
  'pluginConfig.openInEditor': (pluginName: string) => void;

  'shortcuts.update': (setting: ShortcutName, shortcut: string | undefined) => void;
  'shortcuts.toggle': (enabled: boolean) => void;

  'app.getOpenAtLogin': () => boolean;
  'app.setOpenAtLogin': (openAtLogin: boolean) => void;

  'shell.openExternal': (url: string) => void;
  'shell.openRekapturesDir': () => void;
  'clipboard.writeText': (text: string) => void;

  'preferences.open': (options?: PreferencesOptions) => void;

  'exports.create': (options: CreateExportOptions) => string | undefined;
  'exports.startDrag': (exportId: string) => void;
  'exports.openWindow': () => void;

  'editor.saveSnapshot': (time: number) => void;
  'editor.getPoster': () => string | undefined;
  'editor.openEditConfig': (options: {pluginName: string; serviceTitle: string}) => void;

  'remoteState.subscribe': (name: string, id?: string) => string[];
  'remoteState.unsubscribe': (name: string, id?: string) => void;
  'remoteState.getState': (name: string, id?: string) => unknown;
  'remoteState.callAction': (name: string, action: {key: string; data: unknown[]; id?: string}) => unknown;

  'errors.show': (error: SerializedError, options?: {title?: string}) => void;
};

// Main -> renderer events, sent with `webContents.send('rekap:event', name, ...args)`
export type MainEvents = {
  'settings.changed': [key: keyof Settings, value: unknown];
  'flags.changed': [key: keyof Flags, value: boolean];
  'theme.changed': [theme: ThemeState];
  'window.focus': [];
  'window.blur': [];
  'window.state': [state: unknown];
  'cropper.active': [isActive: boolean];
  'cropper.selectApp': [app: CropperApp];
  'cropper.startRecording': [];
  'preferences.options': [options: PreferencesOptions];
  'remoteState.updated': [name: string, update: RemoteStateUpdate];
};

// Main -> renderer requests that expect an answer (`rekap:request` / `rekap:response`).
// The preload queues a request until the page has registered its handler.
export type RendererMethods = {
  'dialogWindow.data': (data: DialogWindowData) => {width: number; height: number};
};

// Returned synchronously to the preload when a window loads, so the renderer can read settings,
// theme and its own window arguments without a round trip.
export type BridgeBootstrap = {
  app: AppInfo;
  settings: Settings;
  flags: Flags;
  shortcuts: Record<ShortcutName, string>;
  theme: ThemeState;
  window: WindowInfo & {
    isFocused: boolean;
    // Per-kind arguments: `CropperDisplay`, `ConfigWindowTarget`, `PreferencesOptions`
    args?: unknown;
    // `RekapWindow` state (editor: `EditorWindowState`)
    state?: unknown;
  };
};

// --- The renderer API: `window.rekap` ---

export type RekapApi = {
  app: {
    // Synchronous
    getInfo: () => AppInfo;
    getOpenAtLogin: () => Promise<boolean>;
    setOpenAtLogin: (openAtLogin: boolean) => Promise<void>;
  };

  // Backed by a cache in the preload: reads are synchronous, writes are applied to the cache
  // immediately and persisted by main. `onChange` also fires for changes made by main or by
  // another window. A write main refuses (unknown key, invalid value) is undone in the cache,
  // `onChange` fires with the previous value and main shows the error.
  settings: {
    get: <Key extends keyof Settings>(key: Key) => Settings[Key];
    getAll: () => Settings;
    set: <Key extends keyof Settings>(key: Key, value: Settings[Key]) => void;
    onChange: <Key extends keyof Settings>(key: Key, callback: (value: Settings[Key]) => void) => Unsubscribe;
  };

  flags: {
    get: <Key extends keyof Flags>(key: Key) => Flags[Key];
    set: <Key extends keyof Flags>(key: Key, value: Flags[Key]) => void;
  };

  theme: {
    // Synchronous
    get: () => ThemeState;
    // Fires on dark mode, accent colour and tint changes
    onChange: (callback: (theme: ThemeState) => void) => Unsubscribe;
  };

  // The window this page lives in
  window: {
    // Synchronous
    getInfo: () => WindowInfo;
    isFocused: () => boolean;
    onFocus: (callback: () => void) => Unsubscribe;
    onBlur: (callback: () => void) => Unsubscribe;
    // The page has rendered and the window can be shown (was `rekap-window-mount` and `preferences-ready`)
    ready: () => Promise<void>;
    close: () => Promise<void>;
    minimize: () => Promise<void>;
    zoom: () => Promise<void>;
    toggleFullScreen: () => Promise<void>;
    getBounds: () => Promise<Rectangle>;
    /** The pointer's position relative to the top left of the window's content. */
    getCursorPosition: () => Promise<{x: number; y: number}>;
    setBounds: (bounds: Partial<Rectangle>, animate?: boolean) => Promise<void>;
    setResizable: (resizable: boolean) => Promise<void>;
    setFullScreenable: (fullScreenable: boolean) => Promise<void>;
    setIgnoreMouseEvents: (ignore: boolean) => Promise<void>;
    // `RekapWindow` state (was the `rekap-window-state` channel). `getState` is synchronous.
    getState: () => unknown;
    onStateChange: (callback: (state: unknown) => void) => Unsubscribe;
  };

  menu: {
    // Shows a native menu built in main. `click` callbacks run in the renderer. Resolves once the
    // menu has closed (after the clicked item's callback, if any, was called).
    popup: (template: MenuItemTemplate[], position?: MenuPosition) => Promise<void>;
    // The cog menu of the cropper's action bar
    popupCog: (position?: MenuPosition) => Promise<void>;
    // The list of applications of the cropper's action bar. Picking one makes main send `cropper.onSelectApp`.
    popupApps: (selectedApp?: string, position?: MenuPosition) => Promise<void>;
  };

  // Native dialogs attached to the current window. Asynchronous replacements for the `*Sync` calls.
  dialog: {
    showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxResult>;
    showOpenDialog: (options: OpenDialogOptions) => Promise<OpenDialogResult>;
  };

  // reKap's own dialog window (pages/dialog)
  dialogWindow: {
    // The handler receives the dialog content and answers with the measured size.
    // Requests that arrive before the handler is registered are queued.
    onData: (
      handler: (data: DialogWindowData) => Promise<{width: number; height: number}> | {width: number; height: number},
    ) => Unsubscribe;
    performAction: (index: number) => Promise<void>;
  };

  recording: {
    start: (options: StartRecordingOptions) => Promise<void>;
    stop: () => Promise<void>;
    pause: () => Promise<void>;
    resume: () => Promise<void>;
  };

  cropper: {
    // Synchronous. The display this cropper window covers.
    getDisplay: () => CropperDisplay | undefined;
    // Window focus / blur, already filtered while an application is being selected
    onActiveChange: (callback: (isActive: boolean) => void) => Unsubscribe;
    onSelectApp: (callback: (app: CropperApp) => void) => Unsubscribe;
    onStartRecording: (callback: () => void) => Unsubscribe;
  };

  devices: {
    getAudioDevices: () => Promise<AudioDevice[]>;
    getDefaultInputDevice: () => Promise<AudioDevice | undefined>;
    getSelectedInputDeviceId: () => Promise<string | undefined>;
  };

  permissions: {
    hasMicrophoneAccess: () => Promise<boolean>;
    ensureMicrophone: () => Promise<boolean>;
    hasScreenCaptureAccess: () => Promise<boolean>;
    ensureScreenCapture: () => Promise<boolean>;
    openSystemPreferences: (pane: PrivacyPane) => Promise<void>;
  };

  plugins: {
    getInstalled: () => Promise<PluginInfo[]>;
    getFromNpm: () => Promise<PluginInfo[]>;
    // Resolves with the installed plugin, or `undefined` when the installation failed (main shows the error)
    install: (name: string) => Promise<PluginInfo | undefined>;
    // Resolves with the plugin as it is now listed on npm
    uninstall: (name: string) => Promise<PluginInfo | undefined>;
    // Opens the config window, resolves when it is closed
    openConfig: (name: string) => Promise<void>;
    openFolder: () => Promise<void>;
    viewOnGithub: (name: string) => Promise<void>;
  };

  // Used by the config window (pages/config)
  pluginConfig: {
    // Synchronous. What this config window was opened for.
    getTarget: () => ConfigWindowTarget | undefined;
    get: (target: ConfigWindowTarget) => Promise<PluginConfigState>;
    // `value === undefined` deletes the key. Resolves with the new, re-validated state.
    set: (target: ConfigWindowTarget, key: string, value: unknown) => Promise<PluginConfigState>;
    openInEditor: (pluginName: string) => Promise<void>;
  };

  shortcuts: {
    // Synchronous. Setting name -> human readable description (was `shortcuts` of common/settings)
    getDefinitions: () => Record<ShortcutName, string>;
    update: (setting: ShortcutName, shortcut: string | undefined) => Promise<void>;
    toggle: (enabled: boolean) => Promise<void>;
  };

  shell: {
    // Http(s) and mailto URLs only
    openExternal: (url: string) => Promise<void>;
    openRekapturesDir: () => Promise<void>;
  };

  clipboard: {
    writeText: (text: string) => Promise<void>;
  };

  preferences: {
    open: (options?: PreferencesOptions) => Promise<void>;
    // Synchronous. The options the preferences window was created with.
    getInitialOptions: () => PreferencesOptions | undefined;
    // The window was already open and is asked to navigate (was the `options` message)
    onOptions: (callback: (options: PreferencesOptions) => void) => Unsubscribe;
  };

  exports: {
    // Resolves with the export id (was `create-export`)
    create: (options: CreateExportOptions) => Promise<string | undefined>;
    // Call from `onDragStart` after `event.preventDefault()` (was `ipcRenderer.send('drag-export', id)`)
    startDrag: (exportId: string) => void;
    openWindow: () => Promise<void>;
  };

  editor: {
    saveSnapshot: (time: number) => Promise<void>;
    // JPEG data URL of the first frame of the video of this editor window, to use as `poster`
    getPoster: () => Promise<string | undefined>;
    openEditConfig: (options: {pluginName: string; serviceTitle: string}) => Promise<void>;
  };

  media: {
    // Synchronous. URL for a local video or image file known to main, to use as `src`
    // (replaces `file://${filePath}`).
    url: (filePath: string) => string;
  };

  // Transport for hooks/use-remote-state
  remoteState: {
    // Resolves with the names of the available actions
    subscribe: (name: string, id?: string) => Promise<string[]>;
    // Once for every `subscribe`, when the state is no longer shown
    unsubscribe: (name: string, id?: string) => Promise<void>;
    getState: <State = unknown>(name: string, id?: string) => Promise<State>;
    callAction: (name: string, action: {key: string; data: unknown[]; id?: string}) => Promise<unknown>;
    onUpdate: <State = unknown>(name: string, callback: (update: RemoteStateUpdate<State>) => void) => Unsubscribe;
  };

  errors: {
    // Shows reKap's error dialog and writes the error to the log (was `remote.require('./utils/errors').showError`)
    show: (error: unknown, options?: {title?: string}) => Promise<void>;
  };
};

declare global {
  interface Window {
    rekap: RekapApi;
  }
}
