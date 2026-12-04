import log from 'electron-log/main';

import {windowManager} from '../windows/manager';

const pluginPromises = new Map<string, (path: string) => void>();

// `suffix` is the query string and fragment of the link, where OAuth providers put their answer
const handlePluginsDeepLink = (path: string, suffix: string) => {
  const [plugin, ...rest] = path.split('/');

  if (pluginPromises.has(plugin)) {
    pluginPromises.get(plugin)?.(rest.join('/') + suffix);
    pluginPromises.delete(plugin);
    return;
  }

  log.error(`Received link for plugin “${plugin}” but there was no registered listener.`);
};

export const addPluginPromise = (plugin: string, resolveFunction: (path: string) => void) => {
  pluginPromises.set(plugin, resolveFunction);
};

const triggerPluginAction = (action: string) => async (name: string) =>
  windowManager.preferences?.open({target: {name, action}});

const routes = new Map([
  ['plugins', handlePluginsDeepLink],
  ['install-plugin', triggerPluginAction('install')],
  ['configure-plugin', triggerPluginAction('configure')],
]);

export const handleDeepLink = (url: string) => {
  const {host, pathname, search, hash} = new URL(url);

  if (routes.has(host)) {
    return routes.get(host)?.(pathname.slice(1), search + hash);
  }

  log.error(`Route not recognized: ${host} (${url}).`);
};
