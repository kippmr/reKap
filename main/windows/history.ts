import {windowManager} from './manager';
import {nativeWindowOptions, setupNativeWindow} from './native-window';
import RekapWindow from './rekap-window';

let historyRekapWindow: RekapWindow | undefined;

const openHistoryWindow = async () => {
  windowManager.cropper?.close();

  if (historyRekapWindow) {
    const {browserWindow} = historyRekapWindow;

    if (browserWindow.isMinimized()) {
      browserWindow.restore();
    }

    browserWindow.show();
    return browserWindow;
  }

  const rekapWindow = new RekapWindow({
    title: 'Video History',
    route: 'history',
    ...nativeWindowOptions({width: 680, height: 560, minimum: {width: 520, height: 360}}),
  });

  historyRekapWindow = rekapWindow;
  setupNativeWindow(rekapWindow.browserWindow);

  rekapWindow.browserWindow.on('close', () => {
    if (historyRekapWindow === rekapWindow) {
      historyRekapWindow = undefined;
    }
  });

  await rekapWindow.whenReady();

  return rekapWindow.browserWindow;
};

windowManager.setHistory({
  open: openHistoryWindow,
  get: () => historyRekapWindow?.browserWindow,
});
