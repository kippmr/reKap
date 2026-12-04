import {useEffect, useRef} from 'react';
import {resizeKeepingCenter} from 'utils/window';

const CONVERSION_WIDTH = 370;
const CONVERSION_HEIGHT = 392;
const DEFAULT_EDITOR_WIDTH = 768;
const DEFAULT_EDITOR_HEIGHT = 480;

export const useEditorWindowSizeEffect = (isConversionWindowState: boolean) => {
  const previousWindowSizeRef = useRef({width: DEFAULT_EDITOR_WIDTH, height: DEFAULT_EDITOR_HEIGHT});
  const appliedStateRef = useRef(isConversionWindowState);

  useEffect(() => {
    // Only when the state changes: not on mount, and not when strict mode runs the effect again
    if (appliedStateRef.current === isConversionWindowState) {
      return;
    }

    appliedStateRef.current = isConversionWindowState;

    const previousSize = previousWindowSizeRef.current;
    const rekapWindow = globalThis.rekap.window;

    (async () => {
      const bounds = await rekapWindow.getBounds();

      if (isConversionWindowState) {
        previousWindowSizeRef.current = {
          width: bounds.width,
          height: bounds.height,
        };

        await rekapWindow.setBounds(
          resizeKeepingCenter(bounds, {width: CONVERSION_WIDTH, height: CONVERSION_HEIGHT}),
          true,
        );
        rekapWindow.setResizable(false);
        rekapWindow.setFullScreenable(false);
      } else {
        await rekapWindow.setResizable(true);
        rekapWindow.setFullScreenable(true);
        rekapWindow.setBounds(resizeKeepingCenter(bounds, previousSize), true);
      }
    })();
  }, [isConversionWindowState]);
};
