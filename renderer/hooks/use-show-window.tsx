import {useEffect} from 'react';

// Windows are created hidden: tell main the page has something to show
export const useShowWindow = (show: boolean) => {
  useEffect(() => {
    if (show) {
      globalThis.rekap.window.ready();
    }
  }, [show]);
};
