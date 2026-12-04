import {setTimeout as delay} from 'node:timers/promises';

import type {BrowserWindow} from 'electron';

import {callRenderer, whenWindowReady} from '../utils/ipc';
import {createWindow} from './create-window';
import {windowManager} from './manager';

const DIALOG_MIN_WIDTH = 420;
const DIALOG_MIN_HEIGHT = 150;
// The page answers with its size right after it calls `rekap.window.ready()`
const SIZE_TIMEOUT = 500;

export type DialogButton =
  | string
  | {
      label: string;
      activeLabel?: string;
      action?: (cleanup: (value?: number) => void, updateUi: (options: DialogOptions) => Promise<void>) => unknown;
    };

export type DialogOptions = {
  title?: string;
  message?: string;
  detail?: string;
  buttons: DialogButton[];
  defaultId?: number;
  cancelId?: number;
};

// The handler of the dialog shown in each dialog window, for `rekap.dialogWindow.performAction()`
const actionHandlers = new Map<BrowserWindow, (index: number) => Promise<void>>();

const showDialog = async (options: DialogOptions) =>
  new Promise<number | void>(resolve => {
    const dialogWindow = createWindow('dialog', {
      width: 1,
      height: 1,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      vibrancy: 'window',
      alwaysOnTop: true,
      center: true,
      title: '',
      useContentSize: true,
    });

    let buttons: Array<Exclude<DialogButton, string>> = [];
    let wasActionTaken = false;
    let isDone = false;

    const cleanup = (value?: number) => {
      wasActionTaken = true;

      if (isDone) {
        return;
      }

      isDone = true;
      actionHandlers.delete(dialogWindow);

      if (!dialogWindow.isDestroyed()) {
        dialogWindow.close();
      }

      resolve(value);
    };

    const updateUi = async (newOptions: DialogOptions) => {
      wasActionTaken = true;
      buttons = newOptions.buttons.map(button => (typeof button === 'string' ? {label: button} : button));

      const cancelButton = buttons.findIndex(({label}) => label === 'Cancel');

      const {width, height} = await callRenderer(dialogWindow, 'dialogWindow.data', {
        cancelId: cancelButton === -1 ? undefined : cancelButton,
        ...options,
        ...newOptions,
        buttons: buttons.map(({label, activeLabel}) => ({label, activeLabel})),
      });

      if (dialogWindow.isDestroyed()) {
        return;
      }

      const bounds = dialogWindow.getBounds();
      const titleBarHeight = dialogWindow.getSize()[1] - dialogWindow.getContentSize()[1];

      dialogWindow.setBounds({
        width: Math.max(width, bounds.width, DIALOG_MIN_WIDTH),
        height: Math.max(height + titleBarHeight, bounds.height, DIALOG_MIN_HEIGHT),
      });
    };

    actionHandlers.set(dialogWindow, async (index: number) => {
      const button = buttons[index];

      if (!button) {
        cleanup();
        return;
      }

      if (button.action) {
        wasActionTaken = false;
        await button.action(cleanup, updateUi);

        if (!wasActionTaken) {
          cleanup(index);
        }
      } else {
        cleanup(index);
      }
    });

    // Closed with the title bar button
    dialogWindow.once('closed', () => {
      cleanup();
    });

    (async () => {
      // The preload holds the request until the page has registered its handler
      const sized = updateUi(options).catch(() => {});

      // The window is shown once it has its size. `whenWindowReady` only bounds the wait: it also
      // resolves for a page that never mounts, which is then shown as it is.
      await whenWindowReady(dialogWindow);
      await Promise.race([sized, delay(SIZE_TIMEOUT)]);

      if (dialogWindow.isDestroyed()) {
        return;
      }

      dialogWindow.center();
      dialogWindow.show();
    })();
  });

const performAction = async (window: BrowserWindow, index: number) => actionHandlers.get(window)?.(index);

windowManager.setDialog({
  open: showDialog,
  performAction,
});
