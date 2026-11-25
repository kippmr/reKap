import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

import type {Except, SetOptional} from 'type-fest';
import {afterEach, expect, test, vi, type Mock} from 'vitest';

import {getFormatExtension} from '../main/common/constants';
import {Format} from '../main/common/types';
import {convertTo} from '../main/converters';
import type {ConvertOptions} from '../main/converters/utils';
import {almostEquals} from './helpers/assertions';
import {getVideoMetadata} from './helpers/video-utils';
import {settings} from './mocks/settings';

// Hoisted above the imports: main/ gets these instead of the real modules
vi.mock('../main/plugins/service-context', () => import('./mocks/service-context'));
vi.mock('../main/plugins', () => import('./mocks/plugins'));
vi.mock('../main/common/settings', () => import('./mocks/settings'));

const getRandomFileName = (extension: Format = Format.mp4) => `${randomUUID()}.${getFormatExtension(extension)}`;

const input = path.resolve(import.meta.dirname, 'fixtures', 'input.mp4');
const retinaInput = path.resolve(import.meta.dirname, 'fixtures', 'input@2x.mp4');

let outputPath: string | undefined;

afterEach(() => {
  if (outputPath && fs.existsSync(outputPath)) {
    fs.unlinkSync(outputPath);
  }

  outputPath = undefined;
});

const convert = (
  format: Format,
  options: SetOptional<Except<ConvertOptions, 'outputPath'>, 'onCancel' | 'onProgress' | 'shouldMute'>,
) =>
  convertTo(format, {
    defaultFileName: getRandomFileName(format),
    onProgress: vi.fn(),
    onCancel: vi.fn(),
    shouldMute: true,
    ...options,
  });

// `onProgress(action, progress)` and, once there is an estimate, `onProgress(action, progress, estimate)`
const expectProgress = (onProgress: Mock) => {
  const {calls} = onProgress.mock;

  expect(calls.some(([action, progress]) => typeof action === 'string' && typeof progress === 'number')).toBe(true);
  expect(
    calls.some(
      ([action, progress, estimate]) =>
        typeof action === 'string' && typeof progress === 'number' && typeof estimate === 'string',
    ),
  ).toBe(true);
};

// MP4

test('mp4: retina with sound', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.mp4, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 39,
    width: 469,
    height: 839,
    startTime: 30,
    endTime: 43.5,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  // Makes dimensions even
  expect(meta.size.width).toBe(470);
  expect(meta.size.height).toBe(840);

  expect(meta.fps).toBe(39);
  expect(almostEquals(meta.duration, 13.5)).toBe(true);
  expect(meta.encoding).toBe('h264');

  expect(meta.hasAudio).toBe(true);

  expectProgress(onProgress);
});

test('mp4: retina without sound', async () => {
  outputPath = await convert(Format.mp4, {
    shouldMute: true,
    inputPath: retinaInput,
    fps: 10,
    width: 46,
    height: 83,
    startTime: 0,
    endTime: 5,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.hasAudio).toBe(false);
});

test('mp4: non-retina', async () => {
  outputPath = await convert(Format.mp4, {
    shouldMute: false,
    inputPath: input,
    fps: 30,
    width: 255,
    height: 143,
    startTime: 11.5,
    endTime: 27,
    // Should resize even though this is false, because dimensions are odd
    shouldCrop: false,
  });

  const meta = await getVideoMetadata(outputPath);

  // Makes dimensions even
  expect(meta.size.width).toBe(256);
  expect(meta.size.height).toBe(144);

  expect(meta.fps).toBe(30);
  expect(almostEquals(meta.duration, 15.5)).toBe(true);
  expect(meta.encoding).toBe('h264');

  expect(meta.hasAudio).toBe(false);
});

// WEBM

test('webm: retina with sound', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.webm, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 39,
    width: 469,
    height: 839,
    startTime: 30,
    endTime: 43.5,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.size.width).toBe(470);
  expect(meta.size.height).toBe(840);

  expect(meta.fps).toBe(39);
  expect(almostEquals(meta.duration, 13.5)).toBe(true);
  expect(meta.encoding).toBe('vp9');

  expect(meta.hasAudio).toBe(true);

  expectProgress(onProgress);
});

test('webm: retina without sound', async () => {
  outputPath = await convert(Format.webm, {
    shouldMute: true,
    inputPath: retinaInput,
    fps: 10,
    width: 46,
    height: 83,
    startTime: 0,
    endTime: 5,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.hasAudio).toBe(false);
});

test('webm: non-retina', async () => {
  outputPath = await convert(Format.webm, {
    shouldMute: false,
    inputPath: input,
    fps: 30,
    width: 255,
    height: 143,
    startTime: 11.5,
    endTime: 27,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.size.width).toBe(256);
  expect(meta.size.height).toBe(144);

  expect(meta.fps).toBe(30);
  expect(almostEquals(meta.duration, 15.5)).toBe(true);
  expect(meta.encoding).toBe('vp9');

  expect(meta.hasAudio).toBe(false);
});

// APNG

test('apng: retina', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.apng, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 15,
    width: 469,
    height: 839,
    startTime: 30,
    endTime: 43.5,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.size.width).toBe(469);
  expect(meta.size.height).toBe(839);

  expect(meta.fps).toBe(15);
  expect(meta.encoding).toBe('apng');

  expect(meta.hasAudio).toBe(false);

  expectProgress(onProgress);
});

test('apng: non-retina', async () => {
  outputPath = await convert(Format.apng, {
    shouldMute: false,
    inputPath: input,
    fps: 15,
    width: 255,
    height: 143,
    startTime: 11.5,
    endTime: 27,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.size.width).toBe(255);
  expect(meta.size.height).toBe(143);

  expect(meta.fps).toBe(15);
  expect(meta.encoding).toBe('apng');

  expect(meta.hasAudio).toBe(false);
});

// GIF

test('gif: retina', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.gif, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 10,
    width: 236,
    height: 420,
    startTime: 0,
    endTime: 8.5,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.size.width).toBe(236);
  expect(meta.size.height).toBe(420);

  // Gifsicle merges identical consecutive frames, so the average frame rate can be lower than requested
  expect(meta.fps > 0 && meta.fps <= 10).toBe(true);
  expect(almostEquals(meta.duration, 8.5)).toBe(true);
  expect(meta.encoding).toBe('gif');

  expect(meta.hasAudio).toBe(false);

  expectProgress(onProgress);
});

test('gif: non-retina', async () => {
  outputPath = await convert(Format.gif, {
    shouldMute: false,
    inputPath: input,
    fps: 15,
    width: 255,
    height: 143,
    startTime: 11.5,
    endTime: 27,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.size.width).toBe(255);
  expect(meta.size.height).toBe(143);

  // Gifsicle merges identical consecutive frames, so the average frame rate can be lower than requested
  expect(meta.fps > 0 && meta.fps <= 15).toBe(true);
  expect(almostEquals(meta.duration, 15.5)).toBe(true);
  expect(meta.encoding).toBe('gif');

  expect(meta.hasAudio).toBe(false);
});

test('gif: lossy', async () => {
  settings.setMock('lossyCompression', false);

  const regular = await convert(Format.gif, {
    inputPath: input,
    fps: 20,
    width: 510,
    height: 286,
    startTime: 1,
    endTime: 10,
    shouldCrop: true,
  });

  settings.setMock('lossyCompression', true);

  const lossy = await convert(Format.gif, {
    inputPath: input,
    fps: 20,
    width: 510,
    height: 286,
    startTime: 1,
    endTime: 10,
    shouldCrop: true,
  });

  expect(fs.statSync(regular).size >= fs.statSync(lossy).size).toBe(true);
});

// AV1

test('av1: retina with sound', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.av1, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 15,
    width: 235,
    height: 420,
    startTime: 30,
    endTime: 35.5,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  // Makes dimensions even
  expect(meta.size.width).toBe(236);
  expect(meta.size.height).toBe(420);

  expect(meta.fps).toBe(15);
  expect(almostEquals(meta.duration, 5.5)).toBe(true);
  expect(meta.encoding).toBe('av1');

  expect(meta.hasAudio).toBe(true);

  expectProgress(onProgress);
});

test('av1: retina without sound', async () => {
  outputPath = await convert(Format.av1, {
    shouldMute: true,
    inputPath: retinaInput,
    fps: 10,
    width: 100,
    height: 200,
    startTime: 0,
    endTime: 4,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.hasAudio).toBe(false);
});

test('av1: non-retina', async () => {
  outputPath = await convert(Format.av1, {
    shouldMute: false,
    inputPath: input,
    fps: 10,
    width: 255,
    height: 143,
    startTime: 11.5,
    endTime: 16,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  // Makes dimensions even
  expect(meta.size.width).toBe(256);
  expect(meta.size.height).toBe(144);

  expect(meta.fps).toBe(10);
  expect(almostEquals(meta.duration, 4.5)).toBe(true);
  expect(meta.encoding).toBe('av1');

  expect(meta.hasAudio).toBe(false);
});

// HEVC

test('HEVC: retina', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.hevc, {
    shouldMute: true,
    inputPath: retinaInput,
    fps: 15,
    width: 469,
    height: 839,
    startTime: 30,
    endTime: 43.5,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  // Makes dimensions even
  expect(meta.size.width).toBe(470);
  expect(meta.size.height).toBe(840);

  expect(meta.fps).toBe(15);
  expect(meta.encoding).toBe('hevc');

  expect(meta.hasAudio).toBe(false);

  expectProgress(onProgress);
});

test('HEVC: non-retina', async () => {
  outputPath = await convert(Format.hevc, {
    shouldMute: true,
    inputPath: input,
    fps: 15,
    width: 255,
    height: 143,
    startTime: 11.5,
    endTime: 27,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  // Makes dimensions even
  expect(meta.size.width).toBe(256);
  expect(meta.size.height).toBe(144);

  expect(meta.fps).toBe(15);
  expect(meta.encoding).toBe('hevc');

  expect(meta.hasAudio).toBe(false);
});

// Cancellation

const findProcesses = (pattern: string) => {
  try {
    return execFileSync('pgrep', ['-f', pattern], {encoding: 'utf8'}).split('\n').filter(Boolean).map(Number);
  } catch {
    // `pgrep` exits with 1 when nothing matches
    return [];
  }
};

test('cancel: rejects as canceled and kills ffmpeg', async () => {
  // Part of the output path, which is in the arguments of every process of this conversion
  const defaultFileName = `cancel-${randomUUID()}`;
  const onProgress = vi.fn();

  // Slow enough (several seconds) to be canceled mid-way
  const conversion = convertTo(Format.webm, {
    defaultFileName,
    inputPath: retinaInput,
    fps: 60,
    width: 938,
    height: 1678,
    startTime: 0,
    endTime: 43.5,
    shouldCrop: true,
    shouldMute: false,
    onProgress,
    onCancel: vi.fn(),
  });

  const outcome = conversion.then(
    () => 'completed',
    (error: unknown) => error,
  );

  // The conversion is under way: ffmpeg is running and reporting progress
  await vi.waitFor(
    () => {
      expect(onProgress).toHaveBeenCalled();
    },
    {timeout: 60_000, interval: 25},
  );

  const pids = findProcesses(defaultFileName);
  expect(pids).not.toHaveLength(0);
  expect(conversion.isCanceled).toBe(false);

  const canceledAt = Date.now();
  conversion.cancel();

  const error = await outcome;
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({name: 'CancelError', isCanceled: true});
  expect(conversion.isCanceled).toBe(true);

  // Nothing is left running, and no fallback encoder is started after the cancellation
  await vi.waitFor(
    () => {
      expect(findProcesses(defaultFileName)).toHaveLength(0);
    },
    {timeout: 10_000, interval: 25},
  );

  expect(Date.now() - canceledAt).toBeLessThan(5000);

  await delay(500);
  expect(findProcesses(defaultFileName)).toHaveLength(0);

  for (const pid of pids) {
    expect(() => process.kill(pid, 0)).toThrow();
  }
});
