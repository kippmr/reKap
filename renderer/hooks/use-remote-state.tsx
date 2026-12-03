import {useState, useEffect, useRef} from 'react';

import type {RemoteState, RemoteStateHook} from '../common/types';

const createRemoteStateHook =
  <Callback extends RemoteState>(
    name: string,
    initialState?: Callback extends RemoteState<infer State> ? State : never,
  ): ((id?: string) => RemoteStateHook<Callback>) =>
  (id?: string) => {
    const [state, setState] = useState(initialState);
    const [isLoading, setIsLoading] = useState(true);
    const actionsRef = useRef<any>({});

    useEffect(() => {
      const {remoteState} = globalThis.rekap;
      let isSubscribed = true;

      const cleanup = remoteState.onUpdate<typeof state>(name, update => {
        if (update.id === id) {
          setState(update.state);
        }
      });

      (async () => {
        const actionKeys = await remoteState.subscribe(name, id);

        const actions = Object.fromEntries(
          actionKeys.map(key => [key, async (...data: unknown[]) => remoteState.callAction(name, {key, data, id})]),
        );

        const getState = async () => {
          const newState = await remoteState.getState<typeof state>(name, id);

          if (isSubscribed) {
            setState(newState);
          }
        };

        actionsRef.current = {
          ...actions,
          refreshState: getState,
        };

        await getState();

        if (isSubscribed) {
          setIsLoading(false);
        }
      })();

      return () => {
        isSubscribed = false;
        cleanup();
      };
    }, []);

    return {
      ...actionsRef.current,
      isLoading,
      state,
    };
  };

export default createRemoteStateHook;
