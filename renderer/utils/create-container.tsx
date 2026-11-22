import {createContext, useContext, type ReactNode} from 'react';

/**
Shares the value of a hook with the components below its `Provider` (replaces `unstated-next`).

The hook runs once, in the `Provider`. Components read its value with `useContainer`.
*/
export const createContainer = <Value,>(useHook: () => Value) => {
  const Context = createContext<Value | undefined>(undefined);

  const Provider = ({children}: {children?: ReactNode}) => {
    const value = useHook();
    return <Context.Provider value={value}>{children}</Context.Provider>;
  };

  const useContainer = (): Value => {
    const value = useContext(Context);

    if (value === undefined) {
      throw new Error('Component must be wrapped with <Container.Provider>');
    }

    return value;
  };

  return {Provider, useContainer};
};
