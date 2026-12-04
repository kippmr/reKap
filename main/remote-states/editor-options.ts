import Store from 'electron-store';

import {formats} from '../common/constants';
import {
  type EditorOptionsRemoteState,
  type ExportOptions,
  type ExportOptionsPlugin,
  Format,
  type RemoteStateHandler,
} from '../common/types';
import {maxGifFps} from '../converters/utils';
import {plugins} from '../plugins';
import {apps, openWithEvents} from '../plugins/built-in/open-with-plugin';
import {prettifyFormat} from '../utils/formats';

const exportUsageHistory = new Store<Record<Format, {lastUsed: number; plugins: Record<string, number>}>>({
  name: 'export-usage-history',
  defaults: {
    gif: {lastUsed: 6, plugins: {default: 1}},
    mp4: {lastUsed: 5, plugins: {default: 1}},
    webm: {lastUsed: 4, plugins: {default: 1}},
    hevc: {lastUsed: 3, plugins: {default: 1}},
    av1: {lastUsed: 2, plugins: {default: 1}},
    apng: {lastUsed: 1, plugins: {default: 1}},
  },
});

const fpsUsageHistory = new Store<Record<Format, number>>({
  name: 'fps-usage-history',
  schema: {
    apng: {
      type: 'number',
      minimum: 0,
      default: 60,
    },
    webm: {
      type: 'number',
      minimum: 0,
      default: 60,
    },
    mp4: {
      type: 'number',
      minimum: 0,
      default: 60,
    },
    gif: {
      type: 'number',
      minimum: 0,
      default: maxGifFps,
    },
    av1: {
      type: 'number',
      minimum: 0,
      default: 60,
    },
    hevc: {
      type: 'number',
      minimum: 0,
      default: 60,
    },
  },
});

// A value stored before GIFs were limited can be higher than what the converter does
const getFpsHistory = () => ({...fpsUsageHistory.store, gif: Math.min(fpsUsageHistory.get('gif'), maxGifFps)});

const getEditOptions = () =>
  plugins.editPlugins.flatMap(plugin =>
    plugin.editServices
      .filter(service => plugin.isCompatible && plugin.config.validServices.includes(service.title))
      .map(service => ({
        title: service.title,
        pluginName: plugin.name,
        pluginPath: plugin.pluginPath,
        hasConfig: Object.keys(service.config ?? {}).length > 0,
      })),
  );

const sortFunction = <T extends {lastUsed: number}>(a: T, b: T) => b.lastUsed - a.lastUsed;

const getExportOptions = () => {
  const installed = plugins.sharePlugins;

  const options = formats.map(format => ({
    format,
    prettyFormat: prettifyFormat(format),
    plugins: [] as ExportOptionsPlugin[],
    lastUsed: exportUsageHistory.get(format).lastUsed,
  }));

  for (const plugin of installed) {
    if (!plugin.isCompatible) {
      continue;
    }

    for (const service of plugin.shareServices) {
      for (const format of service.formats) {
        // "Open With" is only offered once an application is known for the format
        if (plugin.name === '_openWith' && !apps.has(format)) {
          continue;
        }

        options
          .find(option => option.format === format)
          ?.plugins.push({
            title: service.title,
            pluginName: plugin.name,
            pluginPath: plugin.pluginPath,
            apps: plugin.name === '_openWith' ? apps.get(format) : undefined,
            lastUsed: exportUsageHistory.get(format).plugins?.[plugin.name] ?? 0,
          });
      }
    }
  }

  for (const option of options) {
    option.plugins = option.plugins.toSorted(sortFunction);
  }

  return options.toSorted(sortFunction);
};

const editorOptionsRemoteState: RemoteStateHandler<EditorOptionsRemoteState> = sendUpdate => {
  const state: ExportOptions = {
    formats: getExportOptions(),
    editServices: getEditOptions(),
    fpsHistory: getFpsHistory(),
  };

  const updatePlugins = () => {
    state.formats = getExportOptions();
    state.editServices = getEditOptions();
    sendUpdate(state);
  };

  plugins.on('installed', updatePlugins);
  plugins.on('uninstalled', updatePlugins);
  plugins.on('config-changed', updatePlugins);
  openWithEvents.on('updated', updatePlugins);

  const actions = {
    updatePluginUsage(_: string, {format, plugin}: {format: Format; plugin: string}) {
      const usage = exportUsageHistory.get(format);
      const now = Date.now();

      usage.plugins[plugin] = now;
      usage.lastUsed = now;
      exportUsageHistory.set(format, usage);

      state.formats = getExportOptions();
      sendUpdate(state);
    },
    updateFpsUsage(_: string, {format, fps}: {format: Format; fps: number}) {
      fpsUsageHistory.set(format, format === Format.gif ? Math.min(fps, maxGifFps) : fps);
      state.fpsHistory = getFpsHistory();
      sendUpdate(state);
    },
  };

  return {
    actions,
    getState: () => state,
  };
};

export default editorOptionsRemoteState;
export const name = 'editor-options';
