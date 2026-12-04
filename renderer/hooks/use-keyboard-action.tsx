import {type DependencyList, useEffect, useMemo} from 'react';

export const useKeyboardAction = (
  keyOrFilter: string | ((key: string, eventType: string) => boolean),
  action: () => void,
  dependencies: DependencyList = [],
) => {
  const isArgumentFilter = typeof keyOrFilter === 'function';
  const filter = useMemo(
    () => (typeof keyOrFilter === 'function' ? keyOrFilter : (key: string) => key === keyOrFilter),
    [keyOrFilter],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (filter(event.key, event.type)) {
        action();
      }
    };

    if (isArgumentFilter) {
      document.addEventListener('keyup', handler);
      document.addEventListener('keydown', handler);
      document.addEventListener('keypress', handler);

      return () => {
        document.removeEventListener('keyup', handler);
        document.removeEventListener('keypress', handler);
        document.removeEventListener('keydown', handler);
      };
    }

    // A key acts when it is released, but only if it was pressed in this page: a key that closes
    // a native dialog (Escape) is pressed there and released here, which would run the action again
    let isPressed = false;

    const onKeyDown = (event: KeyboardEvent) => {
      if (filter(event.key, event.type)) {
        isPressed = true;
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (isPressed && filter(event.key, event.type)) {
        isPressed = false;
        action();
      }
    };

    const reset = () => {
      isPressed = false;
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', reset);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', reset);
    };
  }, [...dependencies, filter, action]);
};
