import type {BrowserWindow} from 'electron';

import {sendEvent} from '../utils/ipc';
import type {RemoteState} from './utils';

export type RemoteStateInstance = {
  // Returns the names of the actions the renderer can call
  subscribe: (window: BrowserWindow, id?: string) => string[];
  getState: (window: BrowserWindow, id?: string) => Promise<unknown>;
  callAction: (window: BrowserWindow, action: {key: string; data: unknown[]; id?: string}) => Promise<unknown>;
};

// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
const setupRemoteState = <State, Actions extends Record<string, Function>>(
  name: string,
  callback: RemoteState<State, Actions>,
): RemoteStateInstance => {
  // Subscription id -> subscribed windows. Without a custom id, the window id is used.
  const renderersMap = new Map<string, Set<BrowserWindow>>();

  const sendUpdate = async (state?: State, id?: string) => {
    if (id) {
      for (const renderer of renderersMap.get(id) ?? []) {
        sendEvent(renderer, 'remoteState.updated', name, {state, id});
      }

      return;
    }

    for (const [subscriptionId, renderers] of renderersMap) {
      for (const renderer of renderers) {
        if (renderer.isDestroyed()) {
          renderers.delete(renderer);
        } else {
          sendEvent(renderer, 'remoteState.updated', name, {state: state ?? (await getState?.(subscriptionId))});
        }
      }
    }
  };

  const {getState, actions, subscribe} = callback(sendUpdate);

  return {
    subscribe(window, customId) {
      const id = customId ?? window.id.toString();
      let renderers = renderersMap.get(id);

      if (!renderers) {
        renderers = new Set();
        renderersMap.set(id, renderers);
      }

      // A page can subscribe more than once (React strict mode, several hooks)
      if (!renderers.has(window)) {
        renderers.add(window);
        const unsubscribe = subscribe?.(id);

        window.once('closed', () => {
          renderersMap.get(id)?.delete(window);
          unsubscribe?.();
        });
      }

      return Object.keys(actions);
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
};

export default setupRemoteState;
