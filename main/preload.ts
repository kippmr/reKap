// Preload entry. Bundled by Vite (scripts/build-main.mjs) to dist-js/preload.cjs (CommonJS, because
// sandboxed preload scripts cannot be ES modules). Only `electron` may be imported at runtime;
// everything else here must be `import type`.
import {contextBridge, ipcRenderer} from 'electron';

import type {
  BridgeBootstrap,
  ConfigWindowTarget,
  CropperDisplay,
  RekapApi,
  MainEvents,
  MainMethods,
  MenuItemTemplate,
  PreferencesOptions,
  RendererMethods,
  SerializedMenuItem,
  Unsubscribe,
} from './common/bridge';

// Keep in sync with utils/ipc.ts (which cannot be imported here: it pulls in main-process code)
const INVOKE_CHANNEL = 'rekap:invoke';
const EVENT_CHANNEL = 'rekap:event';
const REQUEST_CHANNEL = 'rekap:request';
const RESPONSE_CHANNEL = 'rekap:response';
const BOOTSTRAP_CHANNEL = 'rekap:bootstrap';

const bootstrap = ipcRenderer.sendSync(BOOTSTRAP_CHANNEL) as BridgeBootstrap | undefined;

const invoke = async <Method extends keyof MainMethods>(
  method: Method,
  ...arguments_: Parameters<MainMethods[Method]>
): Promise<ReturnType<MainMethods[Method]>> => ipcRenderer.invoke(INVOKE_CHANNEL, method, ...arguments_);

// --- Events from main ---

type Listener = (...arguments_: any[]) => void;
const listeners = new Map<string, Set<Listener>>();

const on = <Name extends keyof MainEvents>(
  name: Name,
  listener: (...arguments_: MainEvents[Name]) => void,
): Unsubscribe => {
  let set = listeners.get(name);

  if (!set) {
    set = new Set();
    listeners.set(name, set);
  }

  set.add(listener);

  return () => {
    set.delete(listener);
  };
};

const emit = <Name extends keyof MainEvents>(name: Name, ...arguments_: MainEvents[Name]) => {
  for (const listener of listeners.get(name) ?? []) {
    try {
      listener(...arguments_);
    } catch (error) {
      console.error(error);
    }
  }
};

ipcRenderer.on(EVENT_CHANNEL, (_, name: keyof MainEvents, ...arguments_: unknown[]) => {
  emit(name, ...(arguments_ as MainEvents[typeof name]));
});

// --- Requests from main that expect an answer ---

type RequestHandler = (...arguments_: any[]) => unknown;
const requestHandlers = new Map<string, RequestHandler>();
const queuedRequests = new Map<string, Array<{requestId: number; args: unknown[]}>>();

const answerRequest = async (handler: RequestHandler, requestId: number, arguments_: unknown[]) => {
  try {
    ipcRenderer.send(RESPONSE_CHANNEL, requestId, await handler(...arguments_));
  } catch (error) {
    ipcRenderer.send(RESPONSE_CHANNEL, requestId, undefined, (error as Error)?.message ?? error);
  }
};

ipcRenderer.on(REQUEST_CHANNEL, (_, requestId: number, name: string, ...arguments_: unknown[]) => {
  const handler = requestHandlers.get(name);

  if (handler) {
    answerRequest(handler, requestId, arguments_);
  } else {
    const queue = queuedRequests.get(name) ?? [];
    queue.push({requestId, args: arguments_});
    queuedRequests.set(name, queue);
  }
});

const handleRequest = <Name extends keyof RendererMethods>(
  name: Name,
  handler: (
    ...arguments_: Parameters<RendererMethods[Name]>
  ) => ReturnType<RendererMethods[Name]> | Promise<ReturnType<RendererMethods[Name]>>,
): Unsubscribe => {
  requestHandlers.set(name, handler as RequestHandler);

  for (const {requestId, args} of queuedRequests.get(name) ?? []) {
    answerRequest(handler as RequestHandler, requestId, args);
  }

  queuedRequests.delete(name);

  return () => {
    if (requestHandlers.get(name) === handler) {
      requestHandlers.delete(name);
    }
  };
};

// --- Caches, so the page can read these synchronously ---

const settings = {...bootstrap?.settings} as BridgeBootstrap['settings'];
const flags = {...bootstrap?.flags} as BridgeBootstrap['flags'];
let theme = bootstrap?.theme ?? {
  isDarkMode: false,
  accentColor: '007affff',
  tint: 'blue' as const,
  systemColors: {},
};
let isFocused = bootstrap?.window.isFocused ?? false;
let windowState = bootstrap?.window.state;
let windowArguments = bootstrap?.window.args;
const windowKind = bootstrap?.window.kind;

on('settings.changed', (key, value) => {
  (settings as unknown as Record<string, unknown>)[key] = value;
});

on('flags.changed', (key, value) => {
  flags[key] = value;
});

on('theme.changed', newTheme => {
  theme = newTheme;
});

on('window.focus', () => {
  isFocused = true;
});

on('window.blur', () => {
  isFocused = false;
});

on('window.state', state => {
  windowState = state;
});

on('preferences.options', options => {
  windowArguments = options;
});

// --- Menus ---

const serializeMenu = (template: MenuItemTemplate[], clicks: Map<string, () => void>): SerializedMenuItem[] =>
  template.map(({click, submenu, ...item}) => {
    const serialized: SerializedMenuItem = {...item};

    if (typeof click === 'function') {
      serialized.clickId = String(clicks.size);
      clicks.set(serialized.clickId, click);
    }

    if (submenu) {
      serialized.submenu = serializeMenu(submenu, clicks);
    }

    return serialized;
  });

const serializeError = (error: unknown) => {
  if (error && typeof error === 'object') {
    const {name, message, stack} = error as Error;
    return {name, message: message ?? error, stack};
  }

  return {message: String(error)};
};

// For the calls the page does not wait for: main shows the error instead of it getting lost
const reportError = (reason: unknown) => {
  console.error(reason);
  invoke('errors.show', serializeError(reason)).catch(() => {});
};

const api: RekapApi = {
  app: {
    getInfo: () => bootstrap?.app ?? {name: 'reKap', version: '', isDevelopment: false},
    getOpenAtLogin: async () => invoke('app.getOpenAtLogin'),
    setOpenAtLogin: async openAtLogin => invoke('app.setOpenAtLogin', openAtLogin),
  },

  settings: {
    get: key => settings[key],
    getAll: () => ({...settings}),
    set(key, value) {
      const previousValue = settings[key];
      settings[key] = value;

      invoke('settings.set', key, value).catch((error: unknown) => {
        // Main refused the value: unless it was overwritten since, the page gets the old one back
        if (settings[key] === value) {
          emit('settings.changed', key, previousValue);
        }

        reportError(error);
      });
    },
    onChange: (key, callback) =>
      on('settings.changed', (changedKey, value) => {
        if (changedKey === key) {
          callback(value as never);
        }
      }),
  },

  flags: {
    get: key => flags[key],
    set(key, value) {
      const previousValue = flags[key];
      flags[key] = value;

      invoke('flags.set', key, value).catch((error: unknown) => {
        if (flags[key] === value) {
          flags[key] = previousValue;
        }

        reportError(error);
      });
    },
  },

  theme: {
    get: () => theme,
    onChange: callback => on('theme.changed', callback),
  },

  window: {
    getInfo: () => ({
      id: bootstrap?.window.id ?? -1,
      kind: bootstrap?.window.kind ?? 'dialog',
      closable: bootstrap?.window.closable ?? true,
      minimizable: bootstrap?.window.minimizable ?? true,
      maximizable: bootstrap?.window.maximizable ?? true,
    }),
    isFocused: () => isFocused,
    onFocus: callback => on('window.focus', callback),
    onBlur: callback => on('window.blur', callback),
    ready: async () => invoke('window.ready'),
    close: async () => invoke('window.close'),
    minimize: async () => invoke('window.minimize'),
    zoom: async () => invoke('window.zoom'),
    toggleFullScreen: async () => invoke('window.toggleFullScreen'),
    getBounds: async () => invoke('window.getBounds'),
    getCursorPosition: async () => invoke('window.getCursorPosition'),
    setBounds: async (bounds, animate) => invoke('window.setBounds', bounds, animate),
    setResizable: async resizable => invoke('window.setResizable', resizable),
    setFullScreenable: async fullScreenable => invoke('window.setFullScreenable', fullScreenable),
    setIgnoreMouseEvents: async ignore => invoke('window.setIgnoreMouseEvents', ignore),
    getState: () => windowState,
    onStateChange: callback =>
      on('window.state', state => {
        callback(state);
      }),
  },

  menu: {
    async popup(template, position) {
      const clicks = new Map<string, () => void>();
      const clickId = await invoke('menu.popup', serializeMenu(template, clicks), position);

      if (clickId !== undefined) {
        clicks.get(clickId)?.();
      }
    },
    popupCog: async position => invoke('menu.popupCog', position),
    popupApps: async (selectedApp, position) => invoke('menu.popupApps', selectedApp, position),
  },

  dialog: {
    showMessageBox: async options => invoke('dialog.showMessageBox', options),
    showOpenDialog: async options => invoke('dialog.showOpenDialog', options),
  },

  dialogWindow: {
    onData: handler => handleRequest('dialogWindow.data', handler),
    performAction: async index => invoke('dialogWindow.performAction', index),
  },

  recording: {
    start: async options => invoke('recording.start', options),
    stop: async () => invoke('recording.stop'),
    pause: async () => invoke('recording.pause'),
    resume: async () => invoke('recording.resume'),
  },

  cropper: {
    getDisplay: () => (windowKind === 'cropper' ? (windowArguments as CropperDisplay) : undefined),
    onActiveChange: callback => on('cropper.active', callback),
    onSelectApp: callback => on('cropper.selectApp', callback),
    onStartRecording: callback => on('cropper.startRecording', callback),
  },

  devices: {
    getAudioDevices: async () => invoke('devices.getAudioDevices'),
    getDefaultInputDevice: async () => invoke('devices.getDefaultInputDevice'),
    getSelectedInputDeviceId: async () => invoke('devices.getSelectedInputDeviceId'),
  },

  permissions: {
    hasMicrophoneAccess: async () => invoke('permissions.hasMicrophoneAccess'),
    ensureMicrophone: async () => invoke('permissions.ensureMicrophone'),
    hasScreenCaptureAccess: async () => invoke('permissions.hasScreenCaptureAccess'),
    ensureScreenCapture: async () => invoke('permissions.ensureScreenCapture'),
    openSystemPreferences: async pane => invoke('permissions.openSystemPreferences', pane),
  },

  plugins: {
    getInstalled: async () => invoke('plugins.getInstalled'),
    getFromNpm: async () => invoke('plugins.getFromNpm'),
    install: async name => invoke('plugins.install', name),
    uninstall: async name => invoke('plugins.uninstall', name),
    openConfig: async name => invoke('plugins.openConfig', name),
    openFolder: async () => invoke('plugins.openFolder'),
    viewOnGithub: async name => invoke('plugins.viewOnGithub', name),
  },

  pluginConfig: {
    getTarget: () => (windowKind === 'config' ? (windowArguments as ConfigWindowTarget) : undefined),
    get: async target => invoke('pluginConfig.get', target),
    set: async (target, key, value) => invoke('pluginConfig.set', target, key, value),
    openInEditor: async pluginName => invoke('pluginConfig.openInEditor', pluginName),
  },

  shortcuts: {
    getDefinitions: () => ({...bootstrap?.shortcuts}) as BridgeBootstrap['shortcuts'],
    update: async (setting, shortcut) => invoke('shortcuts.update', setting, shortcut),
    toggle: async enabled => invoke('shortcuts.toggle', enabled),
  },

  shell: {
    openExternal: async url => invoke('shell.openExternal', url),
    openRekapturesDir: async () => invoke('shell.openRekapturesDir'),
  },

  clipboard: {
    writeText: async text => invoke('clipboard.writeText', text),
  },

  preferences: {
    open: async options => invoke('preferences.open', options),
    getInitialOptions: () => (windowKind === 'preferences' ? (windowArguments as PreferencesOptions) : undefined),
    onOptions: callback => on('preferences.options', callback),
  },

  exports: {
    create: async options => invoke('exports.create', options),
    startDrag(exportId) {
      invoke('exports.startDrag', exportId).catch(reportError);
    },
    openWindow: async () => invoke('exports.openWindow'),
  },

  editor: {
    saveSnapshot: async time => invoke('editor.saveSnapshot', time),
    getPoster: async () => invoke('editor.getPoster'),
    openEditConfig: async options => invoke('editor.openEditConfig', options),
  },

  media: {
    // Same encoding as `getMediaUrl` in utils/protocol.ts
    url: filePath =>
      `rekap-media://local${filePath
        .split('/')
        .map(segment => encodeURIComponent(segment))
        .join('/')}`,
  },

  remoteState: {
    subscribe: async (name, id) => invoke('remoteState.subscribe', name, id),
    unsubscribe: async (name, id) => invoke('remoteState.unsubscribe', name, id),
    getState: async (name, id) => invoke('remoteState.getState', name, id) as Promise<never>,
    callAction: async (name, action) => invoke('remoteState.callAction', name, action),
    onUpdate: (name, callback) =>
      on('remoteState.updated', (updatedName, update) => {
        if (updatedName === name) {
          callback(update);
        }
      }),
  },

  errors: {
    show: async (error, options) => invoke('errors.show', serializeError(error), options),
  },
};

contextBridge.exposeInMainWorld('rekap', api);
