import type {ConfigWindowTarget, PluginConfigState, PluginConfigValidator} from 'common/bridge';

import {Store} from '../utils/store';

export type ConfigState = {
  selectedTab: number;
  validators?: PluginConfigValidator[];
  values?: Record<string, unknown>;
  pluginName?: string;
  serviceTitle?: string;
};

// The plugin, its config store and the validation live in main: this is a view of `rekap.pluginConfig`
export default class ConfigContainer extends Store<ConfigState> {
  private target?: ConfigWindowTarget;
  // Config changes are applied in order, the state of the last one wins
  private queue: Promise<unknown> = Promise.resolve();

  constructor() {
    super({selectedTab: 0});
  }

  load = async (target: ConfigWindowTarget) => {
    this.target = target;
    this.apply(await globalThis.rekap.pluginConfig.get(target));
  };

  closeWindow = () => {
    globalThis.rekap.window.close();
  };

  openConfig = () => {
    if (this.target) {
      globalThis.rekap.pluginConfig.openInEditor(this.target.pluginName);
    }
  };

  viewOnGithub = () => {
    if (this.target) {
      globalThis.rekap.plugins.viewOnGithub(this.target.pluginName);
    }
  };

  onChange = (key: string, value: unknown) => {
    const {target} = this;

    if (!target) {
      return;
    }

    // Show the new value right away (text inputs are controlled), validation follows from main
    const values = {...this.state.values};

    if (value === undefined) {
      delete values[key];
    } else {
      values[key] = value;
    }

    this.setState({values});

    const previous = this.queue;

    this.queue = (async () => {
      await previous;

      try {
        const state = await globalThis.rekap.pluginConfig.set(target, key, value);
        this.setState({validators: state.validators});
      } catch (error) {
        globalThis.rekap.errors.show(error);
      }
    })();
  };

  selectTab = (selectedTab: number) => {
    this.setState({selectedTab});
  };

  private apply({validators, values, pluginName, serviceTitle}: PluginConfigState) {
    this.setState({
      validators,
      values,
      pluginName,
      serviceTitle,
    });
  }
}
