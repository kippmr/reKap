import {windowManager} from './manager';
import RekapWindow from './rekap-window';

let exportsRekapWindow: RekapWindow | undefined;

const openExportsWindow = async () => {
  if (exportsRekapWindow) {
    exportsRekapWindow.browserWindow.focus();
  } else {
    exportsRekapWindow = new RekapWindow({
      title: 'Exports',
      width: 320,
      height: 360,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      titleBarStyle: 'hiddenInset',
      frame: false,
      transparent: true,
      vibrancy: 'window',
      route: 'exports',
    });

    const exportsWindow = exportsRekapWindow.browserWindow;

    const titleBarHeight = 37;
    exportsWindow.setSheetOffset(titleBarHeight);

    exportsWindow.on('close', () => {
      exportsRekapWindow = undefined;
    });

    await exportsRekapWindow.whenReady();
  }

  return exportsRekapWindow.browserWindow;
};

const getExportsWindow = () => exportsRekapWindow?.browserWindow;

windowManager.setExports({
  open: openExportsWindow,
  get: getExportsWindow,
});
