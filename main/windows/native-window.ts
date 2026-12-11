import {nativeTheme, type BrowserWindow, type BrowserWindowConstructorOptions} from 'electron';

import {TOOLBAR_HEIGHT, WINDOW_BACKGROUND, WINDOW_BUTTONS_POSITION} from '../common/native-chrome';

type NativeWindowSize = {
  width: number;
  height: number;
  // A window that can be resized, down to this size
  minimum?: {width: number; height: number};
};

const getBackgroundColor = () => (nativeTheme.shouldUseDarkColors ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light);

/**
`BrowserWindow` options of a window with the macOS 27 chrome: no title bar of its own, the system's window buttons centred in the toolbar that the page draws (see `NativeWindow` in the renderer).
*/
export const nativeWindowOptions = ({width, height, minimum}: NativeWindowSize): BrowserWindowConstructorOptions => ({
  width,
  height,
  minWidth: minimum?.width,
  minHeight: minimum?.height,
  resizable: minimum !== undefined,
  maximizable: minimum !== undefined,
  fullscreenable: false,
  titleBarStyle: 'hidden',
  trafficLightPosition: WINDOW_BUTTONS_POSITION,
  backgroundColor: getBackgroundColor(),
});

/**
`BrowserWindow` options of a sheet: a window that comes out from under the toolbar of `parent` and keeps it from being used until it is closed (see `Sheet` in the renderer).
*/
export const nativeSheetOptions = ({
  width,
  height,
  parent,
}: {
  width: number;
  height: number;
  parent: BrowserWindow;
}): BrowserWindowConstructorOptions => ({
  width,
  height,
  parent,
  modal: true,
  resizable: false,
  movable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  titleBarStyle: 'hiddenInset',
  backgroundColor: getBackgroundColor(),
});

/**
What the options cannot express. Call once, with the window just created.
*/
export const setupNativeWindow = (window: BrowserWindow) => {
  // Sheets (native dialogs attached to the window) come out from under the toolbar
  window.setSheetOffset(TOOLBAR_HEIGHT);

  const updateBackground = () => {
    window.setBackgroundColor(getBackgroundColor());
  };

  nativeTheme.on('updated', updateBackground);

  window.once('closed', () => {
    nativeTheme.off('updated', updateBackground);
  });
};
