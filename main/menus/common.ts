import process from 'node:process';
import {setTimeout as delay} from 'node:timers/promises';

import {app, dialog} from 'electron';

import {supportedVideoExtensions} from '../common/constants';
import {openNewGitHubIssue} from '../utils/errors';
import {openFiles} from '../utils/open-files';
import {windowManager} from '../windows/manager';
import {getCurrentMenuItem, MenuItemId} from './utils';

export const getPreferencesMenuItem = () => ({
  id: MenuItemId.preferences,
  label: 'Preferences…',
  accelerator: 'Command+,',
  click: async () => windowManager.preferences?.open(),
});

export const getAboutMenuItem = () => ({
  id: MenuItemId.about,
  label: `About ${app.name}`,
  click() {
    windowManager.cropper?.close();
    app.focus({steal: true});
    app.showAboutPanel();
  },
});

export const getOpenFileMenuItem = () => ({
  id: MenuItemId.openVideo,
  label: 'Open Video…',
  accelerator: 'Command+O',
  async click() {
    windowManager.cropper?.close();

    await delay(200);

    app.focus({steal: true});
    const {canceled, filePaths} = await dialog.showOpenDialog({
      filters: [{name: 'Videos', extensions: supportedVideoExtensions}],
      properties: ['openFile', 'multiSelections'],
    });

    if (!canceled && filePaths) {
      openFiles(...filePaths);
    }
  },
});

export const getExportHistoryMenuItem = () => ({
  label: 'Export History',
  click: async () => windowManager.exports?.open(),
  enabled: getCurrentMenuItem(MenuItemId.exportHistory)?.enabled ?? false,
  id: MenuItemId.exportHistory,
});

export const getVideoHistoryMenuItem = () => ({
  id: MenuItemId.videoHistory,
  label: 'Video History',
  accelerator: 'Command+Y',
  click: async () => windowManager.history?.open(),
});

export const getSendFeedbackMenuItem = () => ({
  id: MenuItemId.sendFeedback,
  label: 'Send Feedback…',
  click() {
    openNewGitHubIssue({body: getIssueBody()});
  },
});

const getIssueBody = () => `
<!--
Thank you for helping us test reKap. Your feedback helps us make reKap better for everyone!

Before you continue; please make sure you've searched our existing issues to avoid duplicates. When you're ready to open a new issue, include as much information as possible. You can use the handy template below for bug reports.

Step to reproduce:    If applicable, provide steps to reproduce the issue you're having.
Current behavior:     A description of how reKap is currently behaving.
Expected behavior:    How you expected reKap to behave.
Workaround:           A workaround for the issue if you've found on. (this will help others experiencing the same issue!)
-->

**macOS version:**    ${process.getSystemVersion()}
**reKap version:**      ${app.getVersion()}

#### Steps to reproduce

#### Current behavior

#### Expected behavior

#### Workaround

<!-- If you have additional information, enter it below. -->
`;
