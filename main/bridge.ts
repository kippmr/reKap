import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  screen,
  shell,
  systemPreferences,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';

import {checkAccelerator} from './common/accelerator-validator';
import type {
  BridgeBootstrap,
  ConfigWindowTarget,
  MainMethods,
  PluginConfigState,
  PluginInfo,
  PrivacyPane,
  SerializedMenuItem,
  ThemeState,
} from './common/bridge';
import {flags, type Flags} from './common/flags';
import {settings, shortcuts, type Settings} from './common/settings';
import {
  ensureMicrophonePermissions,
  ensureScreenCapturePermissions,
  hasMicrophoneAccess,
  hasScreenCaptureAccess,
  openSystemPreferences,
} from './common/system-permissions';
import {createExport, startExportDrag} from './export';
import {toggleShortcuts, updateShortcut} from './global-accelerators';
import {getCogMenu} from './menus/cog';
import {plugins} from './plugins';
import {apps as openWithApps} from './plugins/built-in/open-with-plugin';
import type {InstalledPlugin, NpmPlugin} from './plugins/plugin';
import {pauseRecording, resumeRecording, startRecording, stopRecording} from './recorder';
import {callRemoteStateAction, getRemoteStateValue, subscribeToRemoteState} from './remote-states';
import {unsubscribeFromRemoteState} from './remote-states/setup-remote-state';
import {getAudioDevices, getDefaultInputDevice, getSelectedInputDeviceId} from './utils/devices';
import {showError} from './utils/errors';
import {saveSnapshot} from './utils/image-preview';
import {
  BOOTSTRAP_CHANNEL,
  broadcastEvent,
  getWindowRecord,
  INVOKE_CHANNEL,
  isTrustedSender,
  markWindowReady,
  setupRendererResponses,
} from './utils/ipc';
import {isDevelopment} from './utils/routes';
import {buildWindowsMenu} from './utils/windows';
import {windowManager} from './windows/manager';

// Main-process implementation of the renderer bridge (`window.rekap`, see common/bridge.ts).
// Every request from a page arrives here, is checked to come from one of our own windows, and
// is answered with plain serializable data.

type Context = {
  sender: WebContents;
  window: BrowserWindow;
};

type Handlers = {
  [Method in keyof MainMethods]: (
    context: Context,
    ...arguments_: Parameters<MainMethods[Method]>
  ) => ReturnType<MainMethods[Method]> | Promise<ReturnType<MainMethods[Method]>>;
};

// --- Theme ---

const systemColorNames = [
  'control-background',
  'control',
  'control-text',
  'disabled-control-text',
  'find-highlight',
  'grid',
  'header-text',
  'highlight',
  'keyboard-focus-indicator',
  'label',
  'link',
  'placeholder-text',
  'quaternary-label',
  'scrubber-textured-background',
  'secondary-label',
  'selected-content-background',
  'selected-control',
  'selected-control-text',
  'selected-menu-item-text',
  'selected-text-background',
  'selected-text',
  'separator',
  'shadow',
  'tertiary-label',
  'text-background',
  'text',
  'under-page-background',
  'unemphasized-selected-content-background',
  'unemphasized-selected-text-background',
  'unemphasized-selected-text',
  'window-background',
  'window-frame-text',
] as const;

const getTheme = (): ThemeState => ({
  isDarkMode: nativeTheme.shouldUseDarkColors,
  accentColor: systemPreferences.getAccentColor(),
  tint: systemPreferences.getUserDefault('AppleAquaColorVariant', 'string') === '6' ? 'graphite' : 'blue',
  systemColors: Object.fromEntries(systemColorNames.map(name => [name, systemPreferences.getColor(name)])),
});

const broadcastTheme = () => {
  broadcastEvent('theme.changed', getTheme());
};

const setupThemeEvents = () => {
  nativeTheme.on('updated', broadcastTheme);
  systemPreferences.on('accent-color-changed', broadcastTheme);
  systemPreferences.subscribeNotification('AppleAquaColorVariantChanged', broadcastTheme);
};

// --- Settings and flags ---

const settingKeys = () => Object.keys(settings.store) as Array<keyof Settings>;

const isDirectory = (directory: unknown) => {
  try {
    return typeof directory === 'string' && path.isAbsolute(directory) && fs.statSync(directory).isDirectory();
  } catch {
    return false;
  }
};

// The store's schema only checks types. Values main acts on are also checked for that use.
const validateSetting = (key: keyof Settings, value: unknown) => {
  if (key === 'rekapturesDir' && !isDirectory(value)) {
    throw new Error('The folder for the recordings has to be an existing folder');
  }

  if (key === 'shortcuts') {
    if (typeof value !== 'object' || value === null) {
      throw new Error('Invalid shortcuts');
    }

    for (const [name, shortcut] of Object.entries(value)) {
      // Same rule as `shortcuts.update`
      if (
        !Object.hasOwn(shortcuts, name) ||
        typeof shortcut !== 'string' ||
        !(shortcut === '' || checkAccelerator(shortcut))
      ) {
        throw new Error(`Invalid shortcut “${String(shortcut)}” for “${name}”`);
      }
    }
  }
};

const assertPluginName: (name: unknown) => asserts name is string = name => {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new Error('A plugin name is required');
  }
};

const setupStoreEvents = () => {
  settings.onDidAnyChange((newValue, oldValue) => {
    const keys = new Set([...Object.keys(newValue ?? {}), ...Object.keys(oldValue ?? {})]) as Set<keyof Settings>;

    for (const key of keys) {
      if (!isDeepStrictEqual(newValue?.[key], oldValue?.[key])) {
        broadcastEvent('settings.changed', key, newValue?.[key]);
      }
    }
  });

  flags.onDidAnyChange((newValue, oldValue) => {
    for (const key of Object.keys(newValue ?? {}) as Array<keyof Flags>) {
      if (newValue?.[key] !== oldValue?.[key]) {
        broadcastEvent('flags.changed', key, newValue?.[key]);
      }
    }
  });
};

// --- Menus ---

const buildMenuTemplate = (
  items: SerializedMenuItem[],
  onClick: (clickId: string) => void,
): MenuItemConstructorOptions[] =>
  items.map(item => ({
    label: item.label,
    type: item.type,
    checked: item.checked,
    enabled: item.enabled,
    visible: item.visible,
    accelerator: item.accelerator,
    // Shown as a hint only: the page handles its own keyboard shortcuts
    registerAccelerator: false,
    icon: item.icon?.startsWith('data:image/')
      ? nativeImage.createFromDataURL(item.icon).resize({width: 16, height: 16})
      : undefined,
    submenu: item.submenu ? buildMenuTemplate(item.submenu, onClick) : undefined,
    click:
      item.clickId === undefined
        ? undefined
        : () => {
            onClick(item.clickId!);
          },
  }));

const getPopupPosition = (position?: {x?: number; y?: number}) =>
  typeof position?.x === 'number' && typeof position?.y === 'number'
    ? {x: Math.round(position.x), y: Math.round(position.y)}
    : {};

// --- Plugins ---

const serializePlugin = (plugin: InstalledPlugin | NpmPlugin): PluginInfo => ({
  name: plugin.name,
  prettyName: plugin.prettyName,
  version: plugin.version,
  description: plugin.description,
  link: plugin.link,
  repoUrl: plugin.repoUrl,
  kapVersion: plugin.kapVersion,
  macosVersion: plugin.macosVersion,
  isCompatible: plugin.isCompatible,
  isInstalled: plugin.isInstalled,
  ...('config' in plugin && {
    isBuiltIn: plugin.isBuiltIn,
    isSymLink: plugin.isSymLink,
    hasConfig: plugin.hasConfig,
    isValid: plugin.isValid,
  }),
});

const getInstalledPlugin = (name: string) => {
  const plugin = plugins.allPlugins.find(plugin => plugin.name === name);

  if (!plugin) {
    throw new Error(`The plugin “${name}” is not installed`);
  }

  return plugin;
};

const getPluginConfigState = ({pluginName, serviceTitle}: ConfigWindowTarget): PluginConfigState => {
  const {config} = getInstalledPlugin(pluginName);
  const values = config.store;

  return {
    pluginName,
    serviceTitle,
    values,
    validators: config.validators
      .filter(({title}) => serviceTitle === undefined || title === serviceTitle)
      .map(({title, description, config: schema, validate}) => {
        validate(values);

        return {
          title,
          description,
          config: schema,
          errors: (validate.errors ?? []).map(error => ({
            dataPath:
              error.keyword === 'required'
                ? `.${String(error.params.missingProperty)}`
                : error.instancePath.replaceAll('/', '.'),
            message: error.message ?? 'is invalid',
          })),
        };
      }),
  };
};

const privacyPanes = new Set<PrivacyPane>([
  'Privacy_Microphone',
  'Privacy_ScreenCapture',
  'Privacy_Accessibility',
  'Privacy_AudioCapture',
]);

// --- Handlers ---

const handlers: Handlers = {
  'settings.set'(_, key, value) {
    if (!settingKeys().includes(key)) {
      throw new Error(`Unknown setting “${key}”`);
    }

    validateSetting(key, value);
    settings.set(key, value as never);
  },
  'flags.set'(_, key, value) {
    if (!Object.hasOwn(flags.store, key)) {
      throw new Error(`Unknown flag “${key}”`);
    }

    flags.set(key, value);
  },

  'window.ready'({sender}) {
    markWindowReady(sender);
  },
  'window.close'({window}) {
    window.close();
  },
  'window.minimize'({window}) {
    window.minimize();
  },
  'window.zoom'({window}) {
    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }
  },
  'window.toggleFullScreen'({window}) {
    window.setFullScreen(!window.isFullScreen());
  },
  'window.getBounds': ({window}) => window.getBounds(),
  'window.getCursorPosition'({window}) {
    const cursor = screen.getCursorScreenPoint();
    const content = window.getContentBounds();
    return {x: cursor.x - content.x, y: cursor.y - content.y};
  },
  'window.setBounds'({window}, bounds, animate) {
    window.setBounds(bounds, Boolean(animate));
  },
  'window.setResizable'({window}, resizable) {
    window.setResizable(resizable);
  },
  'window.setFullScreenable'({window}, fullScreenable) {
    window.setFullScreenable(fullScreenable);
  },
  'window.setIgnoreMouseEvents'({window}, ignore) {
    window.setIgnoreMouseEvents(ignore);
  },

  'menu.popup': async ({window}, template, position) =>
    new Promise<string | undefined>(resolve => {
      const menu = Menu.buildFromTemplate(buildMenuTemplate(template, resolve));

      menu.popup({
        window,
        ...getPopupPosition(position),
        callback() {
          // The menu can report that it closed before the clicked item's handler runs
          setTimeout(() => {
            resolve(undefined);
          }, 50);
        },
      });
    }),
  async 'menu.popupCog'({window}, position) {
    const menu = await getCogMenu();
    menu.popup({window, ...getPopupPosition(position)});
  },
  async 'menu.popupApps'({window}, selectedApp, position) {
    const menu = await buildWindowsMenu(selectedApp);
    menu.popup({window, ...getPopupPosition(position)});
  },

  async 'dialog.showMessageBox'({window}, options) {
    const {response, checkboxChecked} = await dialog.showMessageBox(window, {
      type: options.type,
      message: options.message,
      detail: options.detail,
      buttons: options.buttons,
      defaultId: options.defaultId,
      cancelId: options.cancelId,
      checkboxLabel: options.checkboxLabel,
      checkboxChecked: options.checkboxChecked,
    });

    return {response, checkboxChecked};
  },
  async 'dialog.showOpenDialog'({window}, options) {
    const {canceled, filePaths} = await dialog.showOpenDialog(window, {
      title: options.title,
      defaultPath: options.defaultPath,
      buttonLabel: options.buttonLabel,
      filters: options.filters,
      properties: options.properties,
    });

    return {canceled, filePaths};
  },
  async 'dialogWindow.performAction'({window}, index) {
    await windowManager.dialog?.performAction(window, index);
  },

  async 'recording.start'(_, options) {
    await startRecording(options);
  },
  async 'recording.stop'() {
    await stopRecording();
  },
  async 'recording.pause'() {
    await pauseRecording();
  },
  async 'recording.resume'() {
    await resumeRecording();
  },

  'devices.getAudioDevices': async () => getAudioDevices(),
  'devices.getDefaultInputDevice': async () => getDefaultInputDevice(),
  'devices.getSelectedInputDeviceId': async () => getSelectedInputDeviceId(),

  'permissions.hasMicrophoneAccess': () => hasMicrophoneAccess(),
  'permissions.ensureMicrophone': async () => ensureMicrophonePermissions(),
  'permissions.hasScreenCaptureAccess': () => hasScreenCaptureAccess(),
  'permissions.ensureScreenCapture': async () => ensureScreenCapturePermissions(),
  async 'permissions.openSystemPreferences'(_, pane) {
    if (!privacyPanes.has(pane)) {
      throw new Error(`Unknown settings pane “${pane}”`);
    }

    await openSystemPreferences(pane);
  },

  'plugins.getInstalled': () => plugins.installedPlugins.map(plugin => serializePlugin(plugin)),
  async 'plugins.getFromNpm'() {
    const npmPlugins = await plugins.getFromNpm();
    return npmPlugins.map(plugin => serializePlugin(plugin));
  },
  async 'plugins.install'(_, name) {
    assertPluginName(name);
    const plugin = await plugins.install(name);
    return plugin ? serializePlugin(plugin) : undefined;
  },
  async 'plugins.uninstall'(_, name) {
    assertPluginName(name);
    const plugin = await plugins.uninstall(name);
    return plugin ? serializePlugin(plugin) : undefined;
  },
  async 'plugins.openConfig'(_, name) {
    await plugins.openPluginConfig(name);
    plugins.emit('config-changed');
  },
  async 'plugins.openFolder'() {
    await shell.openPath(plugins.pluginsDir);
  },
  'plugins.viewOnGithub'(_, name) {
    getInstalledPlugin(name).viewOnGithub();
  },

  'pluginConfig.get': (_, target) => getPluginConfigState(target),
  'pluginConfig.set'(_, target, key, value) {
    const {config} = getInstalledPlugin(target.pluginName);

    if (config.validators.every(validator => !Object.hasOwn(validator.config, key))) {
      throw new Error(`Unknown config key “${key}” for the plugin “${target.pluginName}”`);
    }

    if (value === undefined) {
      config.delete(key);
    } else {
      config.set(key, value);
    }

    plugins.emit('config-changed');
    return getPluginConfigState(target);
  },
  async 'pluginConfig.openInEditor'(_, pluginName) {
    await getInstalledPlugin(pluginName).openConfigInEditor();
  },

  'shortcuts.update'(_, setting, shortcut) {
    if (!Object.hasOwn(shortcuts, setting)) {
      throw new Error(`Unknown shortcut “${setting}”`);
    }

    if (shortcut !== undefined && shortcut !== '' && !checkAccelerator(shortcut)) {
      throw new Error(`Invalid shortcut “${shortcut}”`);
    }

    updateShortcut(setting, shortcut || undefined);
  },
  'shortcuts.toggle'(_, enabled) {
    toggleShortcuts(enabled);
  },

  'app.getOpenAtLogin': () => app.getLoginItemSettings().openAtLogin,
  'app.setOpenAtLogin'(_, openAtLogin) {
    app.setLoginItemSettings({openAtLogin});
  },

  async 'shell.openExternal'(_, url) {
    if (!/^(https?|mailto):/i.test(url)) {
      throw new Error('Only http, https and mailto links can be opened');
    }

    await shell.openExternal(url);
  },
  async 'shell.openRekapturesDir'() {
    const directory = settings.get('rekapturesDir');

    // `shell.openPath` launches whatever it is given: only ever hand it a folder
    if (!isDirectory(directory)) {
      throw new Error(`The folder for the recordings does not exist: ${directory}`);
    }

    await shell.openPath(directory);
  },
  'clipboard.writeText'(_, text) {
    clipboard.writeText(text);
  },

  async 'preferences.open'(_, options) {
    await windowManager.preferences?.open(options);
  },

  async 'exports.create'({window}, options) {
    const app = options?.plugins?.share?.app;

    // The application is launched by its URL: only the ones main offered for this format
    if (app !== undefined && !openWithApps.get(options.format)?.some(({url}) => url === app?.url)) {
      throw new Error('Unknown application to open the export with');
    }

    return createExport(options, window);
  },
  async 'exports.startDrag'({sender}, exportId) {
    await startExportDrag(sender, exportId);
  },
  async 'exports.openWindow'() {
    await windowManager.exports?.open();
  },

  async 'editor.saveSnapshot'({window}, time) {
    const video = windowManager.editor?.getVideo(window);

    if (video && Number.isFinite(time)) {
      await saveSnapshot(video, time, window);
    }
  },
  async 'editor.getPoster'({window}) {
    const image = await windowManager.editor?.getVideo(window)?.generatePreviewImage();
    return image?.data || undefined;
  },
  async 'editor.openEditConfig'({window}, {pluginName, serviceTitle}) {
    await windowManager.config?.openForEditService(pluginName, serviceTitle, window);
    plugins.emit('config-changed');
  },

  'remoteState.subscribe': ({window}, name, id) => subscribeToRemoteState(name, window, id),
  'remoteState.unsubscribe'({window}, name, id) {
    unsubscribeFromRemoteState(name, window, id);
  },
  'remoteState.getState': async ({window}, name, id) => getRemoteStateValue(name, window, id),
  'remoteState.callAction': async ({window}, name, action) => callRemoteStateAction(name, window, action),

  async 'errors.show'(_, error, options) {
    const reconstructed = new Error(error?.message ?? 'Unknown error');
    reconstructed.name = error?.name ?? 'Error';
    reconstructed.stack = error?.stack ?? reconstructed.stack;
    await showError(reconstructed, {title: options?.title});
  },
};

const getBootstrap = (sender: WebContents): BridgeBootstrap | undefined => {
  const window = BrowserWindow.fromWebContents(sender);
  const record = getWindowRecord(sender);

  if (!window || !record) {
    return undefined;
  }

  return {
    app: {
      name: app.name,
      version: app.getVersion(),
      isDevelopment,
    },
    settings: settings.store,
    flags: flags.store,
    shortcuts,
    theme: getTheme(),
    window: {
      id: window.id,
      kind: record.kind,
      closable: window.isClosable(),
      minimizable: window.isMinimizable(),
      maximizable: window.isMaximizable(),
      isFocused: window.isFocused(),
      args: record.args,
      state: record.getState?.(),
    },
  };
};

export const setupBridge = () => {
  // Synchronous on purpose: the preload needs settings, theme and window arguments before the
  // page's first render. It is a single message per window load.
  ipcMain.on(BOOTSTRAP_CHANNEL, event => {
    event.returnValue = isTrustedSender(event) ? getBootstrap(event.sender) : undefined;
  });

  ipcMain.handle(INVOKE_CHANNEL, async (event, method: keyof MainMethods, ...arguments_: unknown[]) => {
    const window = BrowserWindow.fromWebContents(event.sender);

    if (!isTrustedSender(event) || !window) {
      throw new Error('Request from an unknown sender');
    }

    if (!Object.hasOwn(handlers, method)) {
      throw new Error(`Unknown method “${method}”`);
    }

    const handler = handlers[method] as (context: Context, ...arguments__: unknown[]) => unknown;
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- false positive: `BrowserWindow.fromWebContents` is typed as the base `Electron.BrowserWindow`
    return handler({sender: event.sender, window}, ...arguments_);
  });

  setupRendererResponses();
  setupThemeEvents();
  setupStoreEvents();
};

export {type ShortcutName} from './common/settings';
