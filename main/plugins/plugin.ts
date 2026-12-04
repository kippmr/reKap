import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import process from 'node:process';

import {app, shell} from 'electron';
import Store from 'electron-store';
import semver from 'semver';

import {KAP_PLUGIN_API_VERSION} from '../common/constants';
import {showError} from '../utils/errors';
import {windowManager} from '../windows/manager';
import PluginConfig from './config';
import type {RecordService, ShareService, EditService} from './service';

export const pluginsDirectory = () => path.join(app.getPath('userData'), 'plugins');

/**
Whether `name` is a valid name for a plugin: an unscoped npm package name with the `kap-` prefix, which is also what the npm listing accepts. It is used as a directory and file name, so nothing else may get through.
*/
export const isPluginName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= 214 && /^kap-[\w~-][\w.~-]*$/.test(name);

const pluginRequire = () => createRequire(path.join(pluginsDirectory(), 'package.json'));

// Forget the modules of a plugin, so the next `require` loads what is on disk now
const clearRequireCache = (pluginPath: string) => {
  let realPath = pluginPath;

  try {
    realPath = fs.realpathSync(pluginPath);
  } catch {}

  const {cache} = pluginRequire();

  for (const directory of new Set([pluginPath, realPath])) {
    for (const modulePath of Object.keys(cache)) {
      if (modulePath.startsWith(directory + path.sep)) {
        delete cache[modulePath];
      }
    }
  }
};

export const recordPluginServiceState = new Store<Record<string, boolean>>({
  name: 'record-plugin-state',
  defaults: {},
});

// The fields of a plugin's package.json (or of an npm search result) that are used
export type PluginPackageJson = {
  name: string;
  version?: string;
  description?: string;
  homepage?: string;
  repository?: string | {url?: string};
  [key: string]: unknown;
};

// `user/repo`, `github:user/repo` and any kind of git URL of the hosts npm knows about
const getRepositoryHomepage = (repository: PluginPackageJson['repository']) => {
  const url = typeof repository === 'string' ? repository : repository?.url;

  if (typeof url !== 'string') {
    return undefined;
  }

  const shorthand = /^(?:(github|gitlab|bitbucket):)?([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(url);
  const hosted = /(github\.com|gitlab\.com|bitbucket\.org)[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[#/?].*)?$/.exec(url);

  if (shorthand) {
    const [, host = 'github', user, name] = shorthand;
    return `https://${host === 'bitbucket' ? 'bitbucket.org' : `${host}.com`}/${user}/${name}#readme`;
  }

  if (hosted) {
    const [, host, user, name] = hosted;
    return `https://${host}/${user}/${name}#readme`;
  }

  return undefined;
};

// Reads the package.json of an installed plugin, with the two normalizations plugins rely on:
// a clean version (`v1.0.0` → `1.0.0`) and a homepage derived from the repository when there is none
export const readPluginPackageJson = (pluginPath: string): PluginPackageJson => {
  const json: unknown = JSON.parse(fs.readFileSync(path.join(pluginPath, 'package.json'), 'utf8'));

  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new TypeError(`Invalid package.json in ${pluginPath}`);
  }

  const packageJson = json as PluginPackageJson;
  const homepage = typeof packageJson.homepage === 'string' ? packageJson.homepage : undefined;

  return {
    ...packageJson,
    version:
      typeof packageJson.version === 'string'
        ? (semver.clean(packageJson.version, {loose: true}) ?? packageJson.version)
        : undefined,
    description: typeof packageJson.description === 'string' ? packageJson.description : undefined,
    homepage: homepage ?? getRepositoryHomepage(packageJson.repository),
  };
};

class BasePlugin {
  name: string;
  kapVersion?: string;
  macosVersion?: string;
  link?: string;
  json?: PluginPackageJson;

  constructor(pluginName: string) {
    this.name = pluginName;
  }

  get prettyName() {
    return this.name.replace(/^kap-/, '');
  }

  get isCompatible() {
    return (
      semver.satisfies(KAP_PLUGIN_API_VERSION, this.kapVersion ?? '*') &&
      semver.satisfies(semver.coerce(process.getSystemVersion()) ?? '0.0.0', this.macosVersion ?? '*')
    );
  }

  get repoUrl() {
    if (!this.link) {
      return '';
    }

    try {
      const url = new URL(this.link);
      url.hash = '';
      return url.href;
    } catch {
      return '';
    }
  }

  get version() {
    return this.json?.version;
  }

  get description() {
    return this.json?.description;
  }

  viewOnGithub() {
    if (this.link && /^https?:/.test(this.link)) {
      shell.openExternal(this.link);
    }
  }
}

const getLink = (json: PluginPackageJson) => (json.homepage ?? (json as any).links?.homepage) as string | undefined;

export type KapPlugin<Config extends Record<string, any> = any> = {
  shareServices?: Array<ShareService<Config>>;
  editServices?: Array<EditService<Config>>;
  recordServices?: Array<RecordService<Config>>;

  didConfigChange?: (
    newValue: Readonly<any> | undefined,
    oldValue: Readonly<any> | undefined,
    config: Store<Config>,
  ) => void | Promise<void>;
  didInstall?: (config: Store<Config>) => void | Promise<void>;
  willUninstall?: (config: Store<Config>) => void | Promise<void>;
};

export class InstalledPlugin extends BasePlugin {
  isInstalled = true;

  pluginPath: string;
  content: KapPlugin;
  config: PluginConfig;
  hasConfig: boolean;
  isBuiltIn: boolean;

  private stopWatchingConfig?: () => void;

  /**
  @param pluginName
  @param builtIn - Built-in plugins are part of the app bundle and are passed in directly. Everything else is loaded from the plugins directory in `userData`.
  */
  constructor(pluginName: string, builtIn?: KapPlugin) {
    super(pluginName);

    // The name ends up in paths (the plugin directory, the config file): never leave the plugins directory
    if (!builtIn && (path.basename(pluginName) !== pluginName || pluginName === '.' || pluginName === '..')) {
      throw new Error(`Invalid plugin name “${pluginName}”`);
    }

    this.isBuiltIn = Boolean(builtIn);
    this.pluginPath = builtIn ? '' : path.join(pluginsDirectory(), 'node_modules', pluginName);

    try {
      if (builtIn) {
        this.content = builtIn;
      } else {
        this.json = readPluginPackageJson(this.pluginPath);
        this.link = getLink(this.json);

        // Keeping for backwards compatibility
        this.kapVersion = (this.json as any).kap?.version ?? (this.json as any).kapVersion;
        this.macosVersion = (this.json as any).kap?.macosVersion;

        // Plugins are CommonJS packages living outside the (ESM) app bundle. A plugin that is
        // installed again or upgraded while the app runs must not come from the module cache.
        clearRequireCache(this.pluginPath);
        this.content = pluginRequire()(this.pluginPath) as KapPlugin;
      }

      this.config = new PluginConfig(pluginName, this.allServices);
      this.hasConfig = this.allServices.some(({config = {}}) => Object.keys(config).length > 0);

      if (this.content.didConfigChange && typeof this.content.didConfigChange === 'function') {
        this.stopWatchingConfig = this.config.onDidAnyChange(async (newValue, oldValue) =>
          this.content.didConfigChange?.(newValue, oldValue, this.config),
        );
      }
    } catch (error) {
      showError(error as any, {title: `Something went wrong while loading “${pluginName}”`, plugin: this});

      this.content = {};
      this.config = new PluginConfig(pluginName, []);
      this.hasConfig = false;
    }
  }

  /**
  Call when the plugin is uninstalled or replaced by a newer copy: stops calling its `didConfigChange` and forgets its modules.
  */
  dispose() {
    this.stopWatchingConfig?.();
    this.stopWatchingConfig = undefined;

    if (!this.isBuiltIn) {
      clearRequireCache(this.pluginPath);
    }
  }

  get isSymLink() {
    try {
      return !this.isBuiltIn && fs.lstatSync(this.pluginPath).isSymbolicLink();
    } catch {
      return false;
    }
  }

  get shareServices() {
    return this.content.shareServices ?? [];
  }

  get editServices() {
    return this.content.editServices ?? [];
  }

  get recordServices() {
    return this.content.recordServices ?? [];
  }

  get allServices() {
    return [...this.shareServices, ...this.editServices, ...this.recordServices];
  }

  get isValid() {
    return this.config.isValid;
  }

  get recordServicesWithStatus() {
    return this.recordServices.map(service => ({
      ...service,
      isEnabled: recordPluginServiceState.get(this.getRecordServiceKey(service), false),
      setEnabled: this.getSetEnableFunction(service),
    }));
  }

  enableService = (service: RecordService) => {
    recordPluginServiceState.set(this.getRecordServiceKey(service), true);
  };

  openConfig = async () => windowManager.config?.open(this.name);

  openConfigInEditor = async () => this.config.openInEditor();

  private readonly getSetEnableFunction = (service: RecordService) => async (enabled: boolean) => {
    const isEnabled = recordPluginServiceState.get(this.getRecordServiceKey(service), false);

    if (isEnabled === enabled) {
      return;
    }

    if (!enabled) {
      recordPluginServiceState.set(this.getRecordServiceKey(service), false);
      return;
    }

    if (!this.config.validServices.includes(service.title)) {
      windowManager.preferences?.open({target: {name: this.name, action: 'configure'}});
      return;
    }

    if (service.willEnable && typeof service.willEnable === 'function') {
      try {
        const canEnable = await service.willEnable();

        if (canEnable) {
          recordPluginServiceState.set(this.getRecordServiceKey(service), true);
        }
      } catch (error) {
        showError(error as any, {title: `Something went wrong while enabling "${service.title}`, plugin: this});
      }
    } else {
      recordPluginServiceState.set(this.getRecordServiceKey(service), true);
    }
  };

  private readonly getRecordServiceKey = (service: RecordService) => `${this.name}-${service.title}`;
}

export class NpmPlugin extends BasePlugin {
  isInstalled = false;

  constructor(json: PluginPackageJson, kap: {version?: string; macosVersion?: string} = {}) {
    super(json.name);

    this.json = json;
    this.kapVersion = kap.version;
    this.macosVersion = kap.macosVersion;
    this.link = getLink(json);
  }
}
