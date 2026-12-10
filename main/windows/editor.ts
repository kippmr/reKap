import fs from 'node:fs';

import {dialog, type BrowserWindow} from 'electron';

import {Format, type EditorWindowState} from '../common/types';
import {MenuItemId} from '../menus/utils';
import {probeVideo} from '../utils/probe';
import type {Video} from '../video';
import {addSavedVideo} from '../video-history';
import {windowManager} from './manager';
import RekapWindow from './rekap-window';

const OPTIONS_BAR_HEIGHT = 48;
const VIDEO_ASPECT = 9 / 16;
const MIN_VIDEO_WIDTH = 900;
const MIN_VIDEO_HEIGHT = MIN_VIDEO_WIDTH * VIDEO_ASPECT;
const MIN_WINDOW_HEIGHT = MIN_VIDEO_HEIGHT + OPTIONS_BAR_HEIGHT;

const editors = new Map<string, BrowserWindow>();
const editorsWithNotSavedDialogs = new Map<string, boolean>();
// Editor window -> the video it shows, for requests coming from the page (snapshots)
const videos = new WeakMap<BrowserWindow, Video>();

const open = async (video: Video) => {
  const existingEditor = editors.get(video.filePath);

  if (existingEditor) {
    existingEditor.show();
    return;
  }

  // H264 and HEVC play as they are, anything else is transcoded once for the preview
  const previewPath = await video.whenPreviewReady();

  if (!previewPath) {
    throw new Error(`The video could not be opened: ${video.filePath}`);
  }

  // Two calls for the same video may have been waiting for the preview
  if (editors.has(video.filePath)) {
    editors.get(video.filePath)?.show();
    return;
  }

  const editorRekapWindow = new RekapWindow<EditorWindowState>({
    title: video.title,
    // TODO: Return those to the original values when we are able to resize below min size
    // Upstream issue: https://github.com/electron/electron/issues/27025
    // minWidth: MIN_VIDEO_WIDTH,
    // minHeight: MIN_WINDOW_HEIGHT,
    minWidth: 360,
    minHeight: 392,
    width: MIN_VIDEO_WIDTH,
    height: MIN_WINDOW_HEIGHT,
    backgroundColor: '#222222',
    frame: false,
    transparent: true,
    vibrancy: 'window',
    route: 'editor',
    initialState: {
      previewFilePath: previewPath,
      filePath: video.filePath,
      fps: video.fps!,
      title: video.title,
    },
    menu(defaultMenu) {
      if (!video.isNewRecording) {
        return;
      }

      const fileMenu = defaultMenu.find(item => item.id === MenuItemId.file);

      if (fileMenu) {
        const submenu = fileMenu.submenu as Electron.MenuItemConstructorOptions[];

        const index = submenu.findIndex(item => item.id === MenuItemId.openVideo);

        if (index !== -1) {
          submenu.splice(
            index + 1,
            0,
            {
              type: 'separator',
            },
            {
              label: 'Save Original…',
              id: MenuItemId.saveOriginal,
              accelerator: 'Command+S',
              click: async () => saveOriginal(video, editorWindow),
            },
          );
        }
      }
    },
  });

  const editorWindow = editorRekapWindow.browserWindow;

  editors.set(video.filePath, editorWindow);
  videos.set(editorWindow, video);

  if (video.isNewRecording) {
    editorWindow.setDocumentEdited(true);
    editorWindow.on('close', (event: any) => {
      editorsWithNotSavedDialogs.set(video.filePath, true);
      const buttonIndex = dialog.showMessageBoxSync(editorWindow, {
        type: 'question',
        buttons: ['Discard', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        message: 'Are you sure that you want to discard this recording?',
        detail: 'You will no longer be able to edit and export the original recording.',
      });

      if (buttonIndex === 1) {
        event.preventDefault();
      }

      editorsWithNotSavedDialogs.delete(video.filePath);
    });
  }

  editorWindow.on('closed', () => {
    editors.delete(video.filePath);
  });
};

const saveOriginal = async (video: Video, window: BrowserWindow) => {
  const {filePath} = await dialog.showSaveDialog(window, {
    defaultPath: `${video.title}.mp4`,
  });

  if (filePath) {
    await fs.promises.copyFile(video.filePath, filePath, fs.constants.COPYFILE_FICLONE);

    try {
      const {width, height, fps, duration} = await probeVideo(filePath);
      await addSavedVideo({
        filePath,
        format: Format.mp4,
        width,
        height,
        fps: Math.round(fps),
        duration,
        source: {filePath: video.filePath, time: 0},
      });
    } catch (error) {
      // The file itself was saved
      console.warn('Could not add the recording to the video history', error);
    }
  }
};

const areAnyBlocking = () => {
  if (editorsWithNotSavedDialogs.size > 0) {
    const [path] = editorsWithNotSavedDialogs.keys();
    editors.get(path)?.focus();
    return true;
  }

  return false;
};

const getVideo = (window: BrowserWindow) => videos.get(window);

windowManager.setEditor({
  open,
  areAnyBlocking,
  getVideo,
});
