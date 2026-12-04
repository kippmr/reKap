import type {AudioDevice, PluginInfo, PreferencesOptions, Settings, ShortcutName} from 'common/bridge';
import {defaultInputDeviceId} from 'common/constants';

import {Store} from '../utils/store';

type Target = NonNullable<PreferencesOptions['target']>;

export type PreferencesState = {
  category: string;
  tab: string;
  isMounted: boolean;
  openOnStartup?: boolean;
  pluginsInstalled?: PluginInfo[];
  pluginsFromNpm?: PluginInfo[];
  pluginBeingInstalled?: string;
  pluginBeingUninstalled?: string | undefined;
  onTransitionEnd?: (() => void) | undefined;
  npmError?: boolean;
  shortcutMap?: Record<ShortcutName, string>;
  audioDevices?: AudioDevice[];
  target?: Target;
} & Partial<Settings>;

const byName = (a: PluginInfo, b: PluginInfo) => a.prettyName.localeCompare(b.prettyName);

const byCompatibilityAndName = (a: PluginInfo, b: PluginInfo) =>
  a.isCompatible === b.isCompatible ? byName(a, b) : Number(b.isCompatible) - Number(a.isCompatible);

export default class PreferencesContainer extends Store<PreferencesState> {
  private setOverlay: (overlay: boolean) => void = () => {};

  constructor() {
    super({
      category: 'general',
      tab: 'discover',
      isMounted: false,
    });
  }

  mount = async (setOverlay: (overlay: boolean) => void) => {
    this.setOverlay = setOverlay;

    if (this.state.isMounted) {
      return;
    }

    const {rekap} = globalThis;
    const settings = rekap.settings.getAll();

    // Everything the first paint needs is available synchronously
    this.setState({
      ...settings,
      shortcuts: settings.shortcuts ?? {},
      pluginsInstalled: [],
      isMounted: true,
      shortcutMap: rekap.shortcuts.getDefinitions(),
    });

    this.fetchFromNpm();

    (async () => {
      this.setState({openOnStartup: await rekap.app.getOpenAtLogin()});
    })();

    this.refreshInstalled();

    if (settings.recordAudio) {
      this.getAudioDevices().catch(error => {
        console.warn('Could not list the audio devices', error);
      });
    }
  };

  refreshInstalled = async () => {
    const pluginsInstalled = await globalThis.rekap.plugins.getInstalled();
    this.setState({pluginsInstalled: pluginsInstalled.toSorted(byName)});
  };

  getAudioDevices = async () => {
    const {rekap} = globalThis;
    const audioInputDeviceId = rekap.settings.get('audioInputDeviceId');
    const [audioDevices, defaultDevice] = await Promise.all([
      rekap.devices.getAudioDevices(),
      rekap.devices.getDefaultInputDevice(),
    ]);
    const currentDefaultName = defaultDevice?.name;

    const updates: Partial<PreferencesState> = {
      audioDevices: [
        {name: `System Default${currentDefaultName ? ` (${currentDefaultName})` : ''}`, id: defaultInputDeviceId},
        ...audioDevices,
      ],
      audioInputDeviceId,
    };

    if (audioInputDeviceId !== defaultInputDeviceId && audioDevices.every(device => device.id !== audioInputDeviceId)) {
      updates.audioInputDeviceId = defaultInputDeviceId;
      rekap.settings.set('audioInputDeviceId', defaultInputDeviceId);
    }

    this.setState(updates);
  };

  scrollIntoView = (tabId: string, pluginId: string) => {
    const plugin = document.querySelector(`#${CSS.escape(tabId)} #${CSS.escape(pluginId)}`)?.parentElement;

    plugin?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
      inline: 'nearest',
    });
  };

  openTarget = async (target: Target) => {
    const isInstalled = this.state.pluginsInstalled?.some(plugin => plugin.name === target.name);
    const isFromNpm = this.state.pluginsFromNpm?.some(plugin => plugin.name === target.name);

    if (target.action === 'install') {
      if (isInstalled) {
        this.scrollIntoView(this.state.tab, target.name);
        this.setState({category: 'plugins'});
      } else if (isFromNpm) {
        this.scrollIntoView('discover', target.name);
        this.setState({category: 'plugins', tab: 'discover'});

        const {response} = await globalThis.rekap.dialog.showMessageBox({
          type: 'question',
          buttons: ['Install', 'Cancel'],
          defaultId: 0,
          cancelId: 1,
          message: `Do you want to install the “${target.name}” plugin?`,
        });

        if (response === 0) {
          this.install(target.name);
        }
      } else {
        this.setState({category: 'plugins'});
      }
    } else if (target.action === 'configure' && isInstalled) {
      this.openPluginsConfig(target.name);
    } else {
      this.setState({category: 'plugins'});
    }
  };

  setNavigation = ({category, tab, target}: PreferencesOptions) => {
    if (target) {
      // Plugins are listed asynchronously: `fetchFromNpm` opens the target once they are known
      if (this.state.isMounted && this.state.pluginsFromNpm) {
        this.openTarget(target);
      } else {
        this.setState({target});
      }
    } else {
      this.setState({
        category: category ?? this.state.category,
        tab: tab ?? this.state.tab,
      });
    }
  };

  fetchFromNpm = async () => {
    try {
      const [plugins] = await Promise.all([globalThis.rekap.plugins.getFromNpm(), this.refreshInstalled()]);

      this.setState({
        npmError: false,
        pluginsFromNpm: plugins.toSorted(byCompatibilityAndName),
      });
    } catch {
      this.setState({npmError: true});
    }

    const {target} = this.state;

    if (!target) {
      return;
    }

    this.setState({target: undefined});
    this.openTarget(target);
  };

  togglePlugin = (plugin: PluginInfo) => {
    if (plugin.isInstalled) {
      this.uninstall(plugin.name);
    } else {
      this.install(plugin.name);
    }
  };

  install = async (name: string) => {
    this.setState({pluginBeingInstalled: name});
    let result: PluginInfo | undefined;

    try {
      result = await globalThis.rekap.plugins.install(name);
    } catch (error) {
      globalThis.rekap.errors.show(error);
    }

    const {pluginsInstalled = [], pluginsFromNpm = []} = this.state;

    if (result) {
      this.setState({
        pluginBeingInstalled: undefined,
        pluginsFromNpm: pluginsFromNpm.filter(p => p.name !== name),
        pluginsInstalled: [result, ...pluginsInstalled.filter(p => p.name !== name)].toSorted(byName),
      });
    } else {
      this.setState({
        pluginBeingInstalled: undefined,
      });
    }
  };

  uninstall = async (name: string) => {
    // The plugin has a switch in both tabs, and each one ends its transition: uninstall once
    let hasStarted = false;

    const onTransitionEnd = async () => {
      if (hasStarted) {
        return;
      }

      hasStarted = true;

      try {
        const plugin = await globalThis.rekap.plugins.uninstall(name);
        const {pluginsInstalled = [], pluginsFromNpm = []} = this.state;

        this.setState({
          pluginsInstalled: pluginsInstalled.filter(p => p.name !== name),
          pluginsFromNpm: plugin
            ? [plugin, ...pluginsFromNpm.filter(p => p.name !== name)].toSorted(byName)
            : pluginsFromNpm,
        });
      } catch (error) {
        globalThis.rekap.errors.show(error);
      } finally {
        // Also when it failed: the switches are disabled while a plugin is being uninstalled
        this.setState({pluginBeingUninstalled: undefined, onTransitionEnd: undefined});
      }
    };

    this.setState({pluginBeingUninstalled: name, onTransitionEnd});
  };

  openPluginsConfig = async (name: string) => {
    this.scrollIntoView('installed', name);
    this.setState({category: 'plugins'});
    this.setOverlay(true);

    try {
      await globalThis.rekap.plugins.openConfig(name);
      // Plugin snapshots do not update themselves: fetch the new `isValid`
      await this.refreshInstalled();
    } finally {
      this.setOverlay(false);
    }
  };

  openPluginsFolder = () => {
    globalThis.rekap.plugins.openFolder();
  };

  selectCategory = (category: string) => {
    this.setState({category});
  };

  selectTab = (tab: string) => {
    this.setState({tab});
  };

  toggleSetting = <Key extends keyof Settings>(setting: Key, value?: Settings[Key]) => {
    const newValue = (value === undefined ? !this.state[setting] : value) as Settings[Key];

    this.setState({[setting]: newValue});
    globalThis.rekap.settings.set(setting, newValue);
  };

  toggleRecordAudio = async () => {
    const isNewValue = !this.state.recordAudio;

    if (isNewValue && !(await globalThis.rekap.permissions.ensureMicrophone())) {
      return;
    }

    if (isNewValue) {
      try {
        await this.getAudioDevices();
      } catch (error) {
        globalThis.rekap.errors.show(error);
      }
    }

    this.setState({recordAudio: isNewValue});
    globalThis.rekap.settings.set('recordAudio', isNewValue);
  };

  toggleShortcuts = async () => {
    const isNewValue = !this.state.enableShortcuts;
    this.toggleSetting('enableShortcuts', isNewValue);
    await globalThis.rekap.shortcuts.toggle(isNewValue);
  };

  updateShortcut = async (setting: ShortcutName, shortcut?: string) => {
    try {
      await globalThis.rekap.shortcuts.update(setting, shortcut);
      this.setState({
        shortcuts: {
          ...this.state.shortcuts!,
          [setting]: shortcut ?? '',
        },
      });
    } catch (error) {
      console.warn('Error updating shortcut', error);
    }
  };

  setOpenOnStartup = (value?: unknown) => {
    const isOpenOnStartup = typeof value === 'boolean' ? value : !this.state.openOnStartup;
    this.setState({openOnStartup: isOpenOnStartup});
    globalThis.rekap.app.setOpenAtLogin(isOpenOnStartup);
  };

  pickRekapturesDir = async () => {
    const {canceled, filePaths} = await globalThis.rekap.dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
    });

    if (!canceled && filePaths[0]) {
      this.toggleSetting('rekapturesDir', filePaths[0]);
    }
  };

  setAudioInputDeviceId = (id: string) => {
    this.setState({audioInputDeviceId: id});
    globalThis.rekap.settings.set('audioInputDeviceId', id);
  };
}
