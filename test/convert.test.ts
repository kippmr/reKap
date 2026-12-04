import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

import type {Except, SetOptional} from 'type-fest';
import {afterEach, expect, test, vi, type Mock} from 'vitest';

import {getFormatExtension} from '../main/common/constants';
import {Format} from '../main/common/types';
import {convertTo} from '../main/converters';
import {parseVideoInfo} from '../main/converters/probe';
import {type ConvertOptions, extractProgressFromStderr, getIntermediateExtension} from '../main/converters/utils';
import {almostEquals} from './helpers/assertions';
import {getGifFrameDelays, getStoredAudioDuration, getVideoMetadata} from './helpers/video-utils';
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
  // The audio before the start is not in the file either (it would only be hidden by the edit list)
  expect(almostEquals(await getStoredAudioDuration(outputPath), 13.5)).toBe(true);

  expectProgress(onProgress);
});

// The video stream is copied: nothing is encoded, so there is no progress
test('mp4: copies the video when only the end is trimmed', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.mp4, {
    inputPath: input,
    fps: 60,
    width: 2560,
    height: 1440,
    startTime: 0,
    endTime: 10,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.size).toEqual({width: 2560, height: 1440});
  expect(almostEquals(meta.duration, 10, 0.2)).toBe(true);
  expect(meta.encoding).toBe('h264');
  expect(onProgress).not.toHaveBeenCalled();
});

// A copy of this recording cut at 10 s is 13 s long (packets are cut on their decoding timestamp)
test('mp4: encodes when the copy does not have the requested duration', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.mp4, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 60,
    width: 3358,
    height: 1874,
    startTime: 0,
    endTime: 10,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(almostEquals(meta.duration, 10, 0.2)).toBe(true);
  expect(meta.hasAudio).toBe(true);
  expect(onProgress).toHaveBeenCalled();
});

test('mp4: encodes when the start is trimmed', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.mp4, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 60,
    width: 3358,
    height: 1874,
    startTime: 33.3,
    endTime: 36.3,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(almostEquals(meta.duration, 3)).toBe(true);
  expect(almostEquals(await getStoredAudioDuration(outputPath), 3)).toBe(true);
  expect(onProgress).toHaveBeenCalled();
});

// The recording has a variable frame rate: 57.73 FPS on average, with frames 1/60 s apart
test('mp4: encodes when the frame rate is below the highest one of the recording', async () => {
  const onProgress = vi.fn();

  outputPath = await convert(Format.mp4, {
    inputPath: retinaInput,
    fps: 58,
    width: 3358,
    height: 1874,
    startTime: 0,
    endTime: 3,
    shouldCrop: true,
    onProgress,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.fps).toBe(58);
  expect(onProgress).toHaveBeenCalled();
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
  const options = {
    inputPath: input,
    fps: 20,
    width: 510,
    height: 286,
    startTime: 1,
    endTime: 10,
    shouldCrop: true,
  };

  let regular: string | undefined;

  try {
    settings.setMock('lossyCompression', false);
    regular = await convert(Format.gif, options);

    settings.setMock('lossyCompression', true);
    outputPath = await convert(Format.gif, options);

    expect(fs.statSync(outputPath).size).toBeLessThan(fs.statSync(regular).size);
  } finally {
    settings.setMock('lossyCompression', false);

    if (regular) {
      fs.rmSync(regular, {force: true});
    }
  }
});

// Browsers play a frame with a delay of 0.01 s for 0.1 s, which is what 60 FPS gives every third frame
test('gif: is limited to 50 FPS', async () => {
  outputPath = await convert(Format.gif, {
    inputPath: retinaInput,
    fps: 60,
    width: 236,
    height: 420,
    startTime: 30,
    endTime: 32,
    shouldCrop: true,
  });

  const delays = getGifFrameDelays(outputPath);

  expect(delays.length).toBeGreaterThan(1);
  expect(Math.min(...delays)).toBeGreaterThanOrEqual(2);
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
  expect(almostEquals(meta.duration, 13.5)).toBe(true);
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
  expect(almostEquals(meta.duration, 15.5)).toBe(true);
  expect(meta.encoding).toBe('hevc');

  expect(meta.hasAudio).toBe(false);
});

test('HEVC: with sound, trimmed', async () => {
  outputPath = await convert(Format.hevc, {
    shouldMute: false,
    inputPath: retinaInput,
    fps: 15,
    width: 470,
    height: 840,
    startTime: 33.3,
    endTime: 36.3,
    shouldCrop: true,
  });

  const meta = await getVideoMetadata(outputPath);

  expect(meta.encoding).toBe('hevc');
  expect(meta.hasAudio).toBe(true);
  expect(almostEquals(meta.duration, 3)).toBe(true);
  expect(almostEquals(await getStoredAudioDuration(outputPath), 3)).toBe(true);
});

// Parsing

test('probe: frame rates and audio channels', () => {
  const info = parseVideoInfo(`
  Duration: 00:01:24.52, start: 0.000000, bitrate: 1271 kb/s
  Stream #0:0[0x1](und): Video: h264 (Main) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 3358x1874 [SAR 1:1 DAR 1679:937], 1044 kb/s, 57.73 fps, 60 tbr, 6k tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 126 kb/s (default)
`);

  expect(info).toMatchObject({
    videoCodec: 'h264',
    audioCodec: 'aac',
    width: 3358,
    height: 1874,
    fps: 57.73,
    maxFps: 60,
    audioChannels: 1,
    duration: 84.52,
  });

  expect(parseVideoInfo('Stream #0:1: Audio: opus, 48000 Hz, stereo, fltp').audioChannels).toBe(2);
  expect(parseVideoInfo('Stream #0:1: Audio: ac3, 48000 Hz, 5.1(side), fltp, 448 kb/s').audioChannels).toBe(6);
  expect(parseVideoInfo('').audioChannels).toBeUndefined();
});

test('progress: a status line without a time is not 0%', () => {
  const start = Date.now();

  expect(extractProgressFromStderr('frame=  10 time=00:00:05.00 bitrate=N/A speed=2x', start, 10_000)).toEqual({
    progress: 0.5,
    estimate: expect.any(String),
  });
  expect(extractProgressFromStderr('bitrate=N/A speed=2x', start, 10_000)).toBeUndefined();
  expect(extractProgressFromStderr('frame=  0 time=N/A bitrate=N/A speed=N/A', start, 10_000)).toBeUndefined();
});

test('intermediate files use a container ffmpeg can write', () => {
  expect(getIntermediateExtension('/a/b.m4v')).toBe('mp4');
  expect(getIntermediateExtension('/a/b.mp4')).toBe('mp4');
  expect(getIntermediateExtension('/a/b.MOV')).toBe('mov');
});

// Cancellation

// The files a conversion with this name left in the temporary folder
const findOutputFiles = (fileName: string) => {
  const root = fs.realpathSync(os.tmpdir());

  return fs
    .readdirSync(root)
    .filter(name => name.startsWith('rekap-'))
    .flatMap(name => {
      try {
        return fs.readdirSync(path.join(root, name)).filter(file => file.startsWith(fileName));
      } catch {
        return [];
      }
    });
};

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
  expect(findOutputFiles(defaultFileName)).not.toHaveLength(0);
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

  // The partial output is removed
  await vi.waitFor(
    () => {
      expect(findOutputFiles(defaultFileName)).toHaveLength(0);
    },
    {timeout: 5000, interval: 25},
  );
});
