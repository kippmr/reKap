import {useSyncExternalStore} from 'react';

const subscribe = (listener: () => void) => {
  const {window: rekapWindow} = globalThis.rekap;
  const unsubscribers = [rekapWindow.onFocus(listener), rekapWindow.onBlur(listener)];

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
};

const getSnapshot = () => globalThis.rekap.window.isFocused();

// Whether this window is the one the user is working in
const useWindowFocus = (): boolean => useSyncExternalStore(subscribe, getSnapshot);

export default useWindowFocus;
