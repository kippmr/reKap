import type {ThemeState} from 'common/bridge';
import {useSyncExternalStore} from 'react';

// `kap.theme.get()` returns a fresh copy on every call: keep one snapshot per change
let snapshot: ThemeState | undefined;

const subscribe = (listener: () => void) =>
  globalThis.kap.theme.onChange(theme => {
    snapshot = theme;
    listener();
  });

const getSnapshot = () => {
  snapshot ??= globalThis.kap.theme.get();
  return snapshot;
};

// Only for what CSS cannot express (`prefers-color-scheme` and `color-scheme` cover dark mode):
// the accent colour and the window button tint.
const useTheme = (): ThemeState => useSyncExternalStore(subscribe, getSnapshot);

export default useTheme;
