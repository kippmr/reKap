import type {BrowserWindow} from 'electron';

import {sendEvent} from '../utils/ipc';
import type {RemoteState} from './utils';

export type RemoteStateInstance = {
  // Returns the names of the actions the renderer can call
  subscribe: (window: BrowserWindow, id?: string) => string[];
  unsubscribe: (window: BrowserWindow, id?: string) => void;
  getState: (window: BrowserWindow, id?: string) => Promise<unknown>;
  callAction: (window: BrowserWindow, action: {key: string; data: unknown[]; id?: string}) => Promise<unknown>;
};

type Subscription = {
  // A page can subscribe more than once (React strict mode, several hooks)
  count: number;
  // What the state's own `subscribe` returned
  release?: () => void;
};

const instances = new Map<string, RemoteStateInstance>();

// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
const setupRemoteState = <State, Actions extends Record<string, Function>>(
  name: string,
  callback: RemoteState<State, Actions>,
): RemoteStateInstance => {
  // Subscription id -> subscribed windows. Without a custom id, the window id is used.
  const renderersMap = new Map<string, Map<BrowserWindow, Subscription>>();
  // Windows that already have their `closed` listener
  const watchedWindows = new Set<BrowserWindow>();

  const sendUpdate = async (state?: State, id?: string) => {
    if (id) {
      for (const renderer of renderersMap.get(id)?.keys() ?? []) {
        sendEvent(renderer, 'remoteState.updated', name, {state, id});
      }

      return;
    }

    for (const [subscriptionId, renderers] of renderersMap) {
      for (const renderer of renderers.keys()) {
        if (!renderer.isDestroyed()) {
          sendEvent(renderer, 'remoteState.updated', name, {state: state ?? (await getState?.(subscriptionId))});
        }
      }
    }
  };

  const {getState, actions, subscribe} = callback(sendUpdate);

  const release = (window: BrowserWindow, id: string) => {
    const renderers = renderersMap.get(id);
    const subscription = renderers?.get(window);

    if (!renderers || !subscription) {
      return;
    }

    renderers.delete(window);

    if (renderers.size === 0) {
      renderersMap.delete(id);
    }

    subscription.release?.();
  };

  const instance: RemoteStateInstance = {
    subscribe(window, customId) {
      const id = customId ?? window.id.toString();
      let renderers = renderersMap.get(id);

      if (!renderers) {
        renderers = new Map();
        renderersMap.set(id, renderers);
      }

      let subscription = renderers.get(window);

      if (!subscription) {
        subscription = {count: 0};
        renderers.set(window, subscription);
      }

      subscription.count++;
      // Tried again by the next subscription when there was nothing to listen to yet
      subscription.release ??= subscribe?.(id);

      if (!watchedWindows.has(window)) {
        watchedWindows.add(window);

        window.once('closed', () => {
          watchedWindows.delete(window);

          for (const subscriptionId of renderersMap.keys()) {
            release(window, subscriptionId);
          }
        });
      }

      return Object.keys(actions);
    },
    unsubscribe(window, customId) {
      const id = customId ?? window.id.toString();
      const subscription = renderersMap.get(id)?.get(window);

      if (subscription && --subscription.count <= 0) {
        release(window, id);
      }
    },
    async getState(window, customId) {
      return getState(customId ?? window.id.toString());
    },
    async callAction(window, {key, data, id: customId}) {
      const id = customId ?? window.id.toString();

      // Only the state's own actions, not inherited properties
      if (!Object.hasOwn(actions, key)) {
        throw new Error(`Unknown action “${key}” for remote state “${name}”`);
      }

      return actions[key](id, ...data);
    },
  };

  instances.set(name, instance);
  return instance;
};

// Lives here, next to the instances, rather than in ./index.ts with the other entry points
export const unsubscribeFromRemoteState = (name: string, window: BrowserWindow, id?: string) => {
  instances.get(name)?.unsubscribe(window, id);
};

export default setupRemoteState;
