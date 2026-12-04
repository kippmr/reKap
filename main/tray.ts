import {Tray, type KeyboardEvent} from 'electron';

import {getCogMenu} from './menus/cog';
import {getRecordMenu} from './menus/record';
import {pauseRecording, resumeRecording, stopRecording} from './recorder';
import {openFiles} from './utils/open-files';
import {staticPath} from './utils/routes';
import {windowManager} from './windows/manager';

let tray: Tray;
let trayAnimation: NodeJS.Timeout | undefined;

const stopAnimation = () => {
  clearTimeout(trayAnimation);
  trayAnimation = undefined;
};

const openContextMenu = async () => {
  tray.popUpContextMenu(await getCogMenu());
};

const openRecordingContextMenu = async () => {
  tray.popUpContextMenu(await getRecordMenu(false));
};

const openPausedContextMenu = async () => {
  tray.popUpContextMenu(await getRecordMenu(true));
};

const openCropperWindow = async () => windowManager.cropper?.open();

export const initializeTray = () => {
  tray = new Tray(staticPath('menubarDefaultTemplate.png'));
  tray.on('click', openCropperWindow);
  tray.on('right-click', openContextMenu);
  tray.on('drop-files', (_, files) => {
    openFiles(...files);
  });

  return tray;
};

export const disableTray = () => {
  tray.removeListener('click', openCropperWindow);
  tray.removeListener('right-click', openContextMenu);
};

export const resetTray = () => {
  stopAnimation();

  tray.removeAllListeners('click');
  tray.removeAllListeners('right-click');

  tray.setImage(staticPath('menubarDefaultTemplate.png'));
  tray.on('click', openCropperWindow);
  tray.on('right-click', openContextMenu);
};

export const setRecordingTray = () => {
  stopAnimation();
  animateIcon();

  tray.removeAllListeners('click');
  tray.removeAllListeners('right-click');

  // Not `once`: a click the recorder ignores (it guards re-entry itself) must not leave the icon dead
  tray.on('click', onRecordingTrayClick);
  tray.on('right-click', openRecordingContextMenu);
};

export const setPausedTray = () => {
  stopAnimation();

  tray.removeAllListeners('click');
  tray.removeAllListeners('right-click');

  tray.setImage(staticPath('pauseTemplate.png'));
  tray.on('click', onPausedTrayClick);
  tray.on('right-click', openPausedContextMenu);
};

const onPausedTrayClick = () => {
  resumeRecording();
};

const onRecordingTrayClick = (event: KeyboardEvent) => {
  if (event.altKey) {
    pauseRecording();
    return;
  }

  stopRecording();
};

// Static/menubar-loading/loading_00000Template.png ... loading_00063Template.png
const LOADING_FRAMES = 64;

const animateIcon = () => {
  const interval = 20;
  let frame = 0;

  const next = () => {
    trayAnimation = setTimeout(() => {
      const filename = `loading_${String(frame++).padStart(5, '0')}Template.png`;
      tray.setImage(staticPath('menubar-loading', filename));

      if (frame < LOADING_FRAMES) {
        next();
      } else {
        trayAnimation = undefined;
      }
    }, interval);
  };

  next();
};
