import type {Promisable} from 'type-fest';

// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export type RemoteState<State, Actions extends Record<string, Function>> = (
  sendUpdate: (state?: State, id?: string) => void,
) => {
  getState: (id?: string) => Promisable<State>;
  actions: Actions;
  subscribe?: (id?: string) => undefined | (() => void);
};
