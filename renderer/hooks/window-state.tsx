import {createContext, useContext, useState, useEffect, type ReactNode} from 'react';

const WindowStateContext = createContext<any>(undefined);

export const WindowStateProvider = (props: {children: ReactNode}) => {
  // Available synchronously: the preload received it with the window
  const [windowState, setWindowState] = useState<unknown>(() => globalThis.rekap.window.getState());

  useEffect(() => globalThis.rekap.window.onStateChange(setWindowState), []);

  return <WindowStateContext.Provider value={windowState}>{props.children}</WindowStateContext.Provider>;
};

// Should not be used directly
// Each page should export its own typed hook

const useWindowState = (): unknown => useContext(WindowStateContext);

export default useWindowState;
