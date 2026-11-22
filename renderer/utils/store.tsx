import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';

type Listener = () => void;

/**
A tiny external store (replaces the class containers of `unstated`).

- `state` is always the latest value. Store methods read and write it synchronously.
- `setState` publishes the new state to React (`useSyncExternalStore`).
- `setTransient` updates `state` without telling React. It is meant for values that change on every
  pointer event (the cropper rectangle while it is dragged): components that draw them subscribe
  with `subscribeFrame` and write to the DOM themselves. The next `setState` or `commit` publishes
  everything to React.
*/
export class Store<State extends Record<string, unknown>> {
  state: State;
  private snapshot: State;
  private readonly listeners = new Set<Listener>();
  private readonly frameListeners = new Set<Listener>();

  constructor(initialState: State) {
    this.state = initialState;
    this.snapshot = initialState;
  }

  setState(updates: Partial<State>) {
    this.state = {...this.state, ...updates};
    this.commit(true);
  }

  setTransient(updates: Partial<State>) {
    this.state = {...this.state, ...updates};
    this.emit(this.frameListeners);
  }

  commit(force = false) {
    if (!force && this.snapshot === this.state) {
      return;
    }

    this.snapshot = this.state;
    this.emit(this.frameListeners);
    this.emit(this.listeners);
  }

  readonly getSnapshot = () => this.snapshot;

  readonly subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // Called for every change, transient or not. Listeners are expected to be cheap (schedule a frame).
  readonly subscribeFrame = (listener: Listener) => {
    this.frameListeners.add(listener);
    return () => {
      this.frameListeners.delete(listener);
    };
  };

  private emit(listeners: Set<Listener>) {
    // oxlint-disable-next-line unicorn/no-useless-spread -- iterate over a snapshot: listeners subscribe and unsubscribe while being notified
    for (const listener of [...listeners]) {
      listener();
    }
  }
}

type AnyStore = Store<any>;
type StoreClass<S extends AnyStore = AnyStore> = abstract new (...arguments_: any[]) => S;

const StoreContext = createContext<Map<unknown, AnyStore>>(new Map());

export const Provider = ({inject, children}: {inject: AnyStore[]; children?: ReactNode}) => {
  const parent = useContext(StoreContext);

  const stores = useMemo(() => {
    const map = new Map(parent);

    for (const store of inject) {
      map.set(store.constructor, store);
    }

    return map;
  }, [parent, inject]);

  return <StoreContext.Provider value={stores}>{children}</StoreContext.Provider>;
};

export const useStore = <S extends AnyStore>(storeClass: StoreClass<S>): S => {
  const store = useContext(StoreContext).get(storeClass);

  if (!store) {
    throw new Error(`No ${storeClass.name} was provided`);
  }

  return store as S;
};

export const shallowEqual = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  if (a === b) {
    return true;
  }

  const keys = Object.keys(a);

  return keys.length === Object.keys(b).length ? keys.every(key => Object.is(a[key], b[key])) : false;
};

// Subscribes to the part of the store picked by `selector`. The component only renders again when
// the selected values change (shallow comparison).
export const useSelector = <S extends AnyStore, Selected extends Record<string, unknown>>(
  store: S,
  selector: (state: S['state']) => Selected,
): Selected => {
  const cache = useRef<{state: unknown; selected: Selected} | undefined>(undefined);

  const getSnapshot = () => {
    const state = store.getSnapshot();

    const previous = cache.current;

    if (previous && previous.state === state) {
      return previous.selected;
    }

    const selected = selector(state);

    if (previous && shallowEqual(previous.selected, selected)) {
      cache.current = {state, selected: previous.selected};
      return previous.selected;
    }

    cache.current = {state, selected};
    return selected;
  };

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
};

type MapState = (...states: any[]) => Record<string, unknown>;
type MapActions = (...stores: any[]) => Record<string, unknown>;

const noProps = {};

// Same signature as the old `connect` HOC built on `<Subscribe>`, so components keep their
// `mapStateToProps` / `mapActionsToProps`. Unlike the old one it skips renders when the mapped
// props did not change.
export const connect =
  (storeClasses: StoreClass[], mapStateToProps?: MapState, mapActionsToProps?: MapActions) =>
  (Component: ComponentType<any>) => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- false positive: it renders `Component` and reads the `connect` arguments
    const Connected = (props: Record<string, unknown>) => {
      const context = useContext(StoreContext);

      const {stores, subscribe, actionProps} = useMemo(() => {
        const stores = storeClasses.map(storeClass => {
          const store = context.get(storeClass);

          if (!store) {
            throw new Error(`No ${storeClass.name} was provided`);
          }

          return store;
        });

        return {
          stores,
          subscribe: (listener: Listener) => {
            const unsubscribers = stores.map(store => store.subscribe(listener));
            return () => {
              for (const unsubscribe of unsubscribers) {
                unsubscribe();
              }
            };
          },
          actionProps: mapActionsToProps ? mapActionsToProps(...stores) : noProps,
        };
      }, [context]);

      const cache = useRef<{states: unknown[]; props: Record<string, unknown>} | undefined>(undefined);

      const getSnapshot = () => {
        const states = stores.map(store => store.getSnapshot());
        const previous = cache.current;

        if (previous && states.every((state, index) => state === previous.states[index])) {
          return previous.props;
        }

        const next = mapStateToProps ? mapStateToProps(...states) : noProps;
        const stateProps = previous && shallowEqual(previous.props, next) ? previous.props : next;
        cache.current = {states, props: stateProps};
        return stateProps;
      };

      const stateProps = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

      return <Component {...props} {...stateProps} {...actionProps} />;
    };

    Connected.displayName = `connect(${Component.displayName ?? Component.name ?? 'Component'})`;

    return Connected;
  };
