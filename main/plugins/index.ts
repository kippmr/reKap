import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import {app, net} from 'electron';
import log from 'electron-log/main';
import {execa} from 'execa';

import {showError} from '../utils/errors';
import {notify} from '../utils/notifications';
import {windowManager} from '../windows/manager';
import * as copyToClipboardPlugin from './built-in/copy-to-clipboard-plugin';
import * as openWithPlugin from './built-in/open-with-plugin';
import * as saveFilePlugin from './built-in/save-file-plugin';
import {
  InstalledPlugin,
  NpmPlugin,
  isPluginName,
  pluginsDirectory,
  readPluginPackageJson,
  type PluginPackageJson,
} from './plugin';

type PackageJson = {
  dependencies: Record<string, string>;
};

const NPM_REGISTRY = 'https://registry.npmjs.org';

const fetchJson = async <T>(url: string): Promise<T> => {
  const response = await net.fetch(url, {headers: {accept: 'application/json'}});

  if (!response.ok) {
    throw new Error(`Request to ${url} failed with status ${response.status}`);
  }

  return response.json() as Promise<T>;
};

// The pnpm package ships a self-contained native executable. Inside a packaged app it is
// unpacked from the asar archive (see `asarUnpack` in electron-builder.yml).
const getPnpmPath = () =>
  path
    .join(app.getAppPath(), 'node_modules', 'pnpm', 'pnpm')
    .replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

export class Plugins extends EventEmitter {
  pluginsDir = pluginsDirectory();
  packageJsonPath = path.join(this.pluginsDir, 'package.json');
  installedPlugins: InstalledPlugin[] = [];
  builtInPlugins = [
    new InstalledPlugin('_copyToClipboard', copyToClipboardPlugin),
    new InstalledPlugin('_saveToDisk', saveFilePlugin),
    new InstalledPlugin('_openWith', openWithPlugin),
  ];

  constructor() {
    super();
    this.makePluginsDir();
    this.loadPlugins();
  }

  async install(name: string): Promise<InstalledPlugin | void> {
    if (!isPluginName(name)) {
      throw new Error(`“${String(name)}” is not a valid plugin name`);
    }

    this.modifyMainPackageJson(package_ => {
      package_.dependencies ||= {};
      package_.dependencies[name] = 'latest';
    });

    try {
      await this.installDependencies();

      const plugin = this.load(name);

      if (plugin.content.didInstall && typeof plugin.content.didInstall === 'function') {
        try {
          await plugin.content.didInstall?.(plugin.config);
        } catch (error) {
          showError(error as any, {plugin});
        }
      }

      const {isValid, hasConfig} = plugin;

      const openConfig = async () => plugin.openConfig();

      const options =
        isValid && !hasConfig
          ? {
              title: 'Plugin installed',
              body: `"${plugin.prettyName}" is ready for use`,
            }
          : {
              title: plugin.isValid ? 'Plugin installed' : 'Configure plugin',
              body: `"${plugin.prettyName}" ${plugin.isValid ? 'can be configured' : 'requires configuration'}`,
              click: openConfig,
              actions: [
                {type: 'button' as const, text: 'Configure', action: openConfig},
                {type: 'button' as const, text: 'Later'},
              ],
            };

      notify(options);

      const {validServices} = plugin.config;

      for (const service of plugin.recordServices) {
        if (!service.willEnable && validServices.includes(service.title)) {
          plugin.enableService(service);
        }
      }

      this.emit('installed', plugin);
      return plugin;
    } catch (error) {
      notify.simple(`Something went wrong while installing ${name}`);
      this.modifyMainPackageJson(package_ => {
        delete package_.dependencies[name];
      });
      showError(error as any);
    }
  }

  async uninstall(name: string): Promise<NpmPlugin | undefined> {
    if (!isPluginName(name)) {
      throw new Error(`“${String(name)}” is not a valid plugin name`);
    }

    const plugin = this.installedPlugins.find(plugin => plugin.name === name);
    const isListed = this.pluginNames.includes(name);

    if (isListed) {
      this.modifyMainPackageJson(package_ => {
        delete package_.dependencies[name];
      });
    }

    // Listed but never loaded (an interrupted installation): there is nothing more to undo
    if (!plugin) {
      if (isListed) {
        this.emit('uninstalled', name);
      }

      return undefined;
    }

    if (plugin.content.willUninstall && typeof plugin.content.willUninstall === 'function') {
      try {
        await plugin.content.willUninstall?.(plugin.config);
      } catch (error) {
        showError(error as any, {plugin});
      }
    }

    this.installedPlugins = this.installedPlugins.filter(plugin => plugin.name !== name);
    // Before clearing the config: the plugin has had its `willUninstall`, no `didConfigChange` after it
    plugin.dispose();
    plugin.config.clear();
    this.emit('uninstalled', name);

    // There is no `json` when the plugin's package.json could not be read
    const json = plugin.json ?? {name};

    return new NpmPlugin(json, {
      version: (json as any).kapVersion,
      ...(json as any).kap,
    });
  }

  /**
  Bring the installed plugins up to date. Runs in the background after launch: the plugins that
  are already on disk were loaded in the constructor. The ones that changed on disk (a new
  version, or an interrupted installation that is now complete) are loaded again.
  */
  async upgrade() {
    if (this.pluginNames.length === 0) {
      return;
    }

    await this.installDependencies();

    for (const name of this.pluginNames) {
      if (!this.isOnDisk(name)) {
        continue;
      }

      const current = this.installedPlugins.find(plugin => plugin.name === name);

      // Linked plugins are not touched by the install: their owner reloads them by restarting
      if (current && (current.isSymLink || current.version === this.readVersion(name))) {
        continue;
      }

      this.emit('installed', this.load(name));
    }
  }

  async getFromNpm() {
    const {objects} = await fetchJson<{objects: Array<{package: PluginPackageJson}>}>(
      `${NPM_REGISTRY}/-/v1/search?text=keywords:kap-plugin&size=250`,
    );
    // The plugins that are loaded, not the ones listed in package.json: a plugin whose
    // installation was interrupted is listed without being installed, and must stay installable
    const installed = new Set(this.installedPlugins.map(plugin => plugin.name));

    const plugins = await Promise.all(
      objects
        .map(x => x.package)
        .filter(x => isPluginName(x.name))
        .filter(x => !installed.has(x.name)) // Filter out installed plugins
        .map(async x => {
          try {
            // The search result does not include custom fields like `kap`
            const {kap, kapVersion, deprecated} = await fetchJson<any>(
              `${NPM_REGISTRY}/${encodeURIComponent(x.name)}/latest`,
            );

            if (deprecated) {
              return undefined;
            }

            return new NpmPlugin(x, {
              // Keeping for backwards compatibility
              version: kapVersion,
              ...kap,
            });
          } catch {
            return undefined;
          }
        }),
    );

    return plugins.filter(plugin => plugin !== undefined);
  }

  get allPlugins() {
    return [...this.installedPlugins, ...this.builtInPlugins];
  }

  get sharePlugins() {
    return this.allPlugins.filter(plugin => plugin.shareServices.length > 0);
  }

  get editPlugins() {
    return this.allPlugins.filter(plugin => plugin.editServices.length > 0);
  }

  get recordingPlugins() {
    return this.allPlugins.filter(plugin => plugin.recordServices.length > 0);
  }

  openPluginConfig = async (pluginName: string) => windowManager.config?.open(pluginName);

  private makePluginsDir() {
    if (fs.existsSync(this.packageJsonPath)) {
      return;
    }

    fs.mkdirSync(this.pluginsDir, {recursive: true});
    fs.writeFileSync(this.packageJsonPath, JSON.stringify({dependencies: {}}, null, 2));
  }

  private modifyMainPackageJson(modifier: (package_: PackageJson) => void) {
    const package_ = JSON.parse(fs.readFileSync(this.packageJsonPath, 'utf8')) as PackageJson;
    modifier(package_);
    fs.writeFileSync(this.packageJsonPath, JSON.stringify(package_, null, 2));
  }

  private get pluginNames() {
    const package_ = fs.readFileSync(this.packageJsonPath, 'utf8');
    // The names become paths: whatever else ended up in the file is not a plugin
    return Object.keys((JSON.parse(package_) as PackageJson).dependencies || {}).filter(name => isPluginName(name));
  }

  private async installDependencies() {
    // Plugins are installed as `latest`: without a lockfile every install re-resolves them
    await fs.promises.rm(path.join(this.pluginsDir, 'pnpm-lock.yaml'), {force: true});

    const {stderr} = await execa(
      getPnpmPath(),
      [
        'install',
        '--prod',
        // A flat node_modules with real directories, like npm and yarn produce. Plugins are
        // loaded from `node_modules/<name>` and a symlink there means "linked for development".
        '--node-linker',
        'hoisted',
        '--ignore-workspace',
        '--store-dir',
        path.join(this.pluginsDir, '.pnpm-store'),
        '--registry',
        NPM_REGISTRY,
        '--yes',
        '--reporter',
        'append-only',
      ],
      {
        cwd: this.pluginsDir,
        env: {
          CI: 'true',
          NODE_ENV: 'development',
        },
      },
    );

    if (stderr) {
      log.info('pnpm:', stderr);
    }
  }

  private isOnDisk(name: string) {
    return fs.existsSync(path.join(this.pluginsDir, 'node_modules', name, 'package.json'));
  }

  private readVersion(name: string) {
    try {
      return readPluginPackageJson(path.join(this.pluginsDir, 'node_modules', name)).version;
    } catch {
      return undefined;
    }
  }

  // Loads the plugin from disk, in place of the copy that is loaded already (if any)
  private load(name: string) {
    this.installedPlugins.find(plugin => plugin.name === name)?.dispose();

    const plugin = new InstalledPlugin(name);
    this.installedPlugins = [...this.installedPlugins.filter(plugin => plugin.name !== name), plugin];
    return plugin;
  }

  private loadPlugins() {
    this.installedPlugins = this.pluginNames
      // A dependency can be listed but missing on disk when an installation was interrupted
      .filter(name => this.isOnDisk(name))
      .map(name => new InstalledPlugin(name));
  }
}

export const plugins = new Plugins();
