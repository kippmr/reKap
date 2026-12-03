import {app, BrowserWindow} from 'electron';

import {getWindowKind} from './ipc';

// reKap lives in the menu bar: it only shows up in the Dock (and gets an application menu) while
// one of its regular windows is visible. The cropper overlay does not count.
let currentPolicy: 'regular' | 'accessory' | undefined;

export const updateDockVisibility = () => {
  const hasRegularWindow = BrowserWindow.getAllWindows().some(
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- false positive: Electron types its own windows as the base `Electron.BrowserWindow`
    window => !window.isDestroyed() && window.isVisible() && getWindowKind(window) !== 'cropper',
  );

  const policy = hasRegularWindow ? 'regular' : 'accessory';

  if (policy === currentPolicy) {
    return;
  }

  currentPolicy = policy;
  app.setActivationPolicy(policy);
};
