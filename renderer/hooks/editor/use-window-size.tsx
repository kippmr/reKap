import {useEffect, useRef} from 'react';
import {resizeKeepingCenter} from 'utils/window';

const CONVERSION_WIDTH = 370;
const CONVERSION_HEIGHT = 392;
const DEFAULT_EDITOR_WIDTH = 768;
const DEFAULT_EDITOR_HEIGHT = 480;

export const useEditorWindowSizeEffect = (isConversionWindowState: boolean) => {
  const previousWindowSizeRef = useRef<{width: number; height: number} | undefined>(undefined);

  useEffect(() => {
    if (!previousWindowSizeRef.current) {
      previousWindowSizeRef.current = {
        width: DEFAULT_EDITOR_WIDTH,
        height: DEFAULT_EDITOR_HEIGHT,
      };
      return;
    }

    const previousSize = previousWindowSizeRef.current;
    const kapWindow = globalThis.kap.window;

    (async () => {
      const bounds = await kapWindow.getBounds();

      if (isConversionWindowState) {
        previousWindowSizeRef.current = {
          width: bounds.width,
          height: bounds.height,
        };

        await kapWindow.setBounds(
          resizeKeepingCenter(bounds, {width: CONVERSION_WIDTH, height: CONVERSION_HEIGHT}),
          true,
        );
        kapWindow.setResizable(false);
        kapWindow.setFullScreenable(false);
      } else {
        await kapWindow.setResizable(true);
        kapWindow.setFullScreenable(true);
        kapWindow.setBounds(resizeKeepingCenter(bounds, previousSize), true);
      }
    })();
  }, [isConversionWindowState]);
};
