import {execFileSync} from 'node:child_process';
import path from 'node:path';

import {expect, test, vi} from 'vitest';

import {Encoding, ExportStatus, Format, type ExportState} from '../main/common/types';
import Export from '../main/export';
import type {InstalledPlugin} from '../main/plugins/plugin';
import type {ShareServiceContext} from '../main/plugins/service-context';
import {showError} from '../main/utils/errors';
import type {Video} from '../main/video';

// Hoisted above the imports: main/ gets these instead of the real modules
vi.mock('../main/plugins', () => import('./mocks/plugins'));
vi.mock('../main/windows/manager', () => import('./mocks/window-manager'));
vi.mock('../main/common/settings', () => import('./mocks/settings'));
vi.mock('../main/menus/utils', () => ({setExportMenuItemState: vi.fn()}));
vi.mock('../main/utils/errors', () => ({showError: vi.fn()}));

const retinaInput = path.resolve(import.meta.dirname, 'fixtures', 'input@2x.mp4');

const findProcesses = (pattern: string) => {
  try {
    return execFileSync('pgrep', ['-f', pattern], {encoding: 'utf8'}).split('\n').filter(Boolean);
  } catch {
    // `pgrep` exits with 1 when nothing matches
    return [];
  }
};

test('canceling an export mid-conversion ends as canceled, not failed', async () => {
  // Part of the output path, which is in the arguments of every process of the conversion
  const title = `export-cancel-${crypto.randomUUID()}`;

  const video = {
    title,
    filePath: retinaInput,
    encoding: Encoding.h264,
    generatePreviewImage: vi.fn(),
  } as unknown as Video;

  // What a share plugin does: wait for the converted file, then do something with it
  const afterConversion = vi.fn();
  const service = {
    title: 'Fake Service',
    formats: [Format.webm],
    async action(context: ShareServiceContext) {
      await context.filePath();
      afterConversion();
    },
  };

  const exportInstance = new Export(
    video,
    Format.webm,
    {startTime: 0, endTime: 43.5, width: 938, height: 1678, fps: 60, shouldCrop: true, shouldMute: false},
    {plugin: {name: 'kap-fake-plugin'} as unknown as InstalledPlugin, service, extras: {}},
  );

  const states: ExportState[] = [];
  exportInstance.on('updated', state => states.push(state));

  const finished = exportInstance.start();

  // The conversion is under way: ffmpeg is running and reporting progress
  await vi.waitFor(
    () => {
      expect(states.some(state => state.status === ExportStatus.inProgress && (state.progress ?? 0) > 0)).toBe(true);
    },
    {timeout: 60_000, interval: 25},
  );

  expect(findProcesses(title)).not.toHaveLength(0);

  exportInstance.cancel();
  expect(exportInstance.data.status).toBe(ExportStatus.canceled);

  await finished;

  // The rejection of the action is not reported as a failure
  expect(exportInstance.data).toMatchObject({status: ExportStatus.canceled, message: 'Export canceled'});
  expect(exportInstance.data.error).toBeUndefined();
  expect(states.every(state => state.status !== ExportStatus.failed && state.status !== ExportStatus.completed)).toBe(
    true,
  );
  expect(showError).not.toHaveBeenCalled();
  expect(afterConversion).not.toHaveBeenCalled();

  await vi.waitFor(
    () => {
      expect(findProcesses(title)).toHaveLength(0);
    },
    {timeout: 10_000, interval: 25},
  );
});
