import fs from 'node:fs';
import path from 'node:path';

import {shell} from 'electron';
import {afterAll, afterEach, beforeAll, beforeEach, expect, test, vi, type Mock} from 'vitest';

import * as recordingHistoryModule from '../main/recording-history';
import type {PastRecording} from '../main/recording-history';
import {temporaryFile} from '../main/utils/temp';
import type {Video} from '../main/video';
import * as dialog from './mocks/dialog';
import {plugins} from './mocks/plugins';
import {windowManager} from './mocks/window-manager';

// Hoisted above the imports: main/ gets these instead of the real modules
vi.mock('../main/windows/manager', () => import('./mocks/window-manager'));
vi.mock('../main/plugins', () => import('./mocks/plugins'));

const {
  getPastRecordings,
  hasActiveRecording,
  addRecording,
  setCurrentRecording,
  updatePluginState,
  stopCurrentRecording,
  cleanPastRecordings,
} = recordingHistoryModule;

// The tests store partial records on purpose
const recordingHistory = recordingHistoryModule.recordingHistory as unknown as {
  get: (key: string) => any;
  set: (key: string, value: unknown) => void;
  has: (key: string) => boolean;
  clear: () => void;
};

const incomplete = path.resolve(import.meta.dirname, 'fixtures', 'incomplete.mp4');
const corrupt = path.resolve(import.meta.dirname, 'fixtures', 'corrupt.mp4');

const now = new Date('2020-07-21T15:27:26.564Z');
let paths: string[] = [];

// Only the clock is faked: timers and microtasks have to keep running for the helper's child process
beforeAll(() => {
  vi.useFakeTimers({now, toFake: ['Date']});
});

afterAll(() => {
  vi.useRealTimers();
});

// Everything shares the recording history store and the dialog mock
beforeEach(() => {
  recordingHistory.clear();
});

afterEach(() => {
  for (const path of paths) {
    if (fs.existsSync(path)) {
      fs.unlinkSync(path);
    }
  }

  paths = [];
});

test('`getPastRecordings()`', () => {
  const existingPath = temporaryFile({extension: 'mp4'});
  const missingPath = temporaryFile({extension: 'mp4'});

  fs.writeFileSync(existingPath, 'data');
  paths = [existingPath];

  recordingHistory.set('recordings', [{filePath: existingPath}, {filePath: missingPath}]);

  expect(getPastRecordings()).toEqual([{filePath: existingPath} as PastRecording]);
  expect(recordingHistory.get('recordings')).toEqual([{filePath: existingPath} as PastRecording]);
});

test('`hasActiveRecording()` with no recording', async () => {
  expect(await hasActiveRecording()).toBe(false);
});

test('`hasActiveRecording()` with playable recording', async () => {
  const fakeService = {
    title: 'Fake Service',
    cleanUp: vi.fn(),
  };

  const fakePlugin = {
    name: 'kap-fake-plugin',
    recordServices: [fakeService],
  };

  plugins.recordingPlugins = [fakePlugin];

  recordingHistory.set('activeRecording', {
    filePath: incomplete,
    name: 'Incomplete',
    date: new Date().toISOString(),
    recordingOptions: {},
    plugins: {
      'kap-fake-plugin': {
        'Fake Service': {
          some: 'state',
        },
      },
    },
  });

  const checkPromise = hasActiveRecording();

  const dialogState = await dialog.waitForDialog();
  expect(dialogState.detail.includes('playable')).toBe(true);

  // Don't delete it until user is done interacting with the dialog
  expect(recordingHistory.has('activeRecording')).toBe(true);

  await dialog.fakeAction(dialogState.buttons.findIndex((b: any) => b.label?.toLowerCase().includes('editor')));

  const video = windowManager.editor.open.mock.lastCall?.[0] as Video;
  expect(video?.filePath).toEqual(incomplete);
  expect(video?.title).toBe('Incomplete');

  expect(await checkPromise).toBe(true);

  expect(recordingHistory.has('activeRecording')).toBe(false);
  expect(fakeService.cleanUp).toHaveBeenCalledExactlyOnceWith({some: 'state'});

  // A recovered recording is not deleted on quit
  expect(recordingHistory.get('recordings') ?? []).toEqual([]);
  cleanPastRecordings();
  expect(fs.existsSync(incomplete)).toBe(true);
});

test('`hasActiveRecording()` with known corrupt recording', async () => {
  recordingHistory.set('activeRecording', {
    filePath: corrupt,
    name: 'Corrupt',
    date: new Date().toISOString(),
    recordingOptions: {},
    plugins: {},
  });

  const checkPromise = hasActiveRecording();

  const dialogState = await dialog.waitForDialog();
  expect(dialogState.detail.includes('corrupt')).toBe(true);
  expect(dialogState.message).toBeTruthy();

  // Don't delete it until user is done interacting with the dialog
  expect(recordingHistory.has('activeRecording')).toBe(true);

  await dialog.fakeAction(dialogState.defaultId);

  const newDialogState = await dialog.getCurrentState();
  expect(newDialogState.message.includes('unable')).toBe(true);

  await dialog.fakeAction(newDialogState.defaultId);

  expect(shell.showItemInFolder as Mock).toHaveBeenCalledWith(corrupt);

  expect(await checkPromise).toBe(true);

  expect(recordingHistory.has('activeRecording')).toBe(false);
  expect(recordingHistory.get('recordings').length).toBe(0);
});

test('`hasActiveRecording()` with unknown corrupt recording', async () => {
  const filePath = temporaryFile();
  fs.writeFileSync(filePath, 'data');
  paths = [filePath];

  recordingHistory.set('activeRecording', {
    filePath,
    name: 'Bad',
    date: new Date().toISOString(),
    recordingOptions: {},
    plugins: {},
  });

  const checkPromise = hasActiveRecording();

  const dialogState = await dialog.waitForDialog();
  expect(dialogState.detail.includes('corrupt')).toBe(true);
  expect(dialogState.message).toBeTruthy();

  // Don't delete it until user is done interacting with the dialog
  expect(recordingHistory.has('activeRecording')).toBe(true);

  // Attempt to fix: there is nothing to recover from this file
  await dialog.fakeAction(dialogState.defaultId);

  const newDialogState = await dialog.getCurrentState();
  expect(newDialogState.message.includes('unable')).toBe(true);

  await dialog.fakeAction(newDialogState.defaultId);

  expect(shell.showItemInFolder as Mock).toHaveBeenCalledWith(filePath);

  expect(await checkPromise).toBe(true);

  expect(recordingHistory.has('activeRecording')).toBe(false);
  expect(recordingHistory.get('recordings').length).toBe(0);
});

test('`hasActiveRecording()` with missing recording', async () => {
  recordingHistory.set('activeRecording', {
    filePath: temporaryFile({extension: 'mp4'}),
    name: 'Missing',
    date: new Date().toISOString(),
    recordingOptions: {},
    plugins: {},
  });

  const checkPromise = hasActiveRecording();

  const dialogState = await dialog.waitForDialog();
  expect(dialogState.detail.includes('could not be found')).toBe(true);
  expect(dialogState.buttons).toEqual(['Close']);

  await dialog.fakeAction(0);

  expect(await checkPromise).toBe(true);
  expect(recordingHistory.has('activeRecording')).toBe(false);
});

test('`setCurrentRecording()`', () => {
  setCurrentRecording({
    filePath: 'some/path',
    recordingOptions: {some: 'options'} as any,
    plugins: {some: 'plugins'} as any,
  });

  expect(recordingHistory.get('activeRecording')).toEqual({
    filePath: 'some/path',
    name: 'reKapture 2020-07-21 at 11.27.26',
    date: now.toISOString(),
    recordingOptions: {some: 'options'} as any,
    plugins: {some: 'plugins'} as any,
  });
});

test('`updatePluginState()`', () => {
  recordingHistory.set('activeRecording', {
    name: 'Some name',
    plugins: {
      plugin1: {
        service1: {some: 'state'},
      },
      plugin2: {
        service2: {},
      },
    },
  });

  updatePluginState({
    plugin1: {
      service1: {some: 'state'},
    },
    plugin2: {
      service2: {some: 'other state'},
    },
  });

  expect(recordingHistory.get('activeRecording.plugins')).toEqual({
    plugin1: {
      service1: {some: 'state'},
    },
    plugin2: {
      service2: {some: 'other state'},
    },
  });
});

test('`stopCurrentRecording()`', () => {
  const filePath = temporaryFile({extension: 'mp4'});
  fs.writeFileSync(filePath, 'data');
  paths = [filePath];

  recordingHistory.set('activeRecording', {
    filePath,
    name: 'some name',
  });

  stopCurrentRecording();

  expect(recordingHistory.has('activeRecording')).toBe(false);
  expect(recordingHistory.get('recordings')).toEqual([{filePath, name: 'some name', date: now.toISOString()}]);

  recordingHistory.set('activeRecording', {
    filePath,
    name: 'some name',
  });

  stopCurrentRecording('new name');

  expect(recordingHistory.has('activeRecording')).toBe(false);
  expect(recordingHistory.get('recordings')).toEqual([
    {filePath, name: 'new name', date: now.toISOString()},
    {filePath, name: 'some name', date: now.toISOString()},
  ]);
});

test('`cleanPastRecordings()`', () => {
  const filePath = temporaryFile({extension: 'mp4'});
  fs.writeFileSync(filePath, 'data');
  paths = [filePath];

  recordingHistory.set('recordings', [
    {filePath},
    // Should ignore file that doesn't exist
    {filePath: temporaryFile({extension: 'mp4'})},
  ]);

  cleanPastRecordings();

  expect(fs.existsSync(filePath)).toBe(false);
  expect(recordingHistory.get('recordings')).toEqual([]);
});

test('`addRecording()`', () => {
  const filePath = temporaryFile({extension: 'mp4'});

  addRecording({filePath} as PastRecording);

  expect(recordingHistory.get('recordings').length).toBe(0);

  fs.writeFileSync(filePath, 'data');
  paths = [filePath];

  addRecording({filePath} as PastRecording);

  expect(recordingHistory.get('recordings')).toEqual([{filePath} as PastRecording]);
});
