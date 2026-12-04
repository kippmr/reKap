import {execa} from 'execa';

import {settings} from '../common/settings';
import {assertBundledBinary} from '../utils/bundled-binary';
import {cancelReason, throwIfCanceled} from '../utils/cancelable';
import ffmpegPath, {gifsiclePath} from '../utils/ffmpeg-path';
import {temporaryFile} from '../utils/temp';
import {conditionalArgs as conditionalArguments, extractProgressFromStderr, getIntermediateExtension} from './utils';

export type ProcessOptions = {
  startTime?: number;
  endTime?: number;
  onProgress?: (progress: number, estimate?: string) => void;
  // Aborting it kills the process, and the promise rejects with a `CancelError`
  signal?: AbortSignal;
};

// Only the end of the output is useful in an error message, and
// ffmpeg prints a status line multiple times per second
const maxStderrLength = 16 * 1024;

const createProcess =
  (program: string) =>
  async (outputPath: string, options: ProcessOptions, arguments_: string[]): Promise<string> => {
    const {startTime = 0, endTime = 0, onProgress, signal} = options;

    throwIfCanceled(signal);
    assertBundledBinary(program);

    const runner = execa(program, arguments_, {
      cancelSignal: signal,
      // If the process ignores SIGTERM (ffmpeg flushes the output file first), SIGKILL it
      forceKillAfterDelay: 2000,
      // Failures are handled below from the result
      reject: false,
      // The output is consumed as a stream, don't keep it all in memory
      buffer: false,
      // Without stdin, ffmpeg can never block on an interactive prompt
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'pipe',
    });

    const conversionStartTime = Date.now();
    const durationMs = (endTime - startTime) * 1000;

    let stderr = '';
    // A status line can arrive in more than one chunk: only complete lines are parsed
    let pending = '';
    runner.stderr.setEncoding('utf8');
    runner.stderr.on('data', (data: string) => {
      stderr = (stderr + data).slice(-maxStderrLength);

      pending += data;
      const lineEnd = Math.max(pending.lastIndexOf('\r'), pending.lastIndexOf('\n'));

      if (lineEnd === -1) {
        return;
      }

      const lines = pending.slice(0, lineEnd);
      pending = pending.slice(lineEnd + 1);

      const progressData = extractProgressFromStderr(lines, conversionStartTime, durationMs);

      if (progressData) {
        onProgress?.(progressData.progress, progressData.estimate);
      }
    });

    // Settles once the process is gone
    const result = await runner;

    if (signal?.aborted) {
      throw cancelReason(signal);
    }

    if (result.failed) {
      const reason = result.exitCode === undefined ? result.shortMessage : `exited with code: ${result.exitCode}`;
      throw new Error(`${program} ${reason}\n\n${stderr}`);
    }

    return outputPath;
  };

export const convert = createProcess(ffmpegPath);
const compressFunction = createProcess(gifsiclePath);

// Measured with gifsicle 1.99 (our arm64 build) on the output of our ffmpeg GIF pipeline:
// - `-O2` shrinks the file a further 1-14% for about the cost of plainly rewriting it. `-O1` can
//   make files with a lot of motion bigger, and `-O3` takes 15-25% longer for at most 1% more.
// - `--lossy` on its own can end up bigger than a lossless `-O2`, so they are always combined.
// - `--lossy=80` gives the file sizes that `--lossy=50` gave with gifsicle 1.93 (whose lossy mode
//   was more aggressive for the same value), with less visible noise and 3x faster.
export const compress = async (outputPath: string, options: ProcessOptions, arguments_: string[]) => {
  const isUseLossy = settings.get('lossyCompression', false);

  return compressFunction(
    outputPath,
    options,
    conditionalArguments('-O2', {args: ['--lossy=80'], if: isUseLossy}, arguments_),
  );
};

export const mute = async (inputPath: string, signal?: AbortSignal) => {
  const mutedPath = temporaryFile({extension: getIntermediateExtension(inputPath)});

  return convert(mutedPath, {signal}, ['-y', '-i', inputPath, '-an', '-c:v', 'copy', mutedPath]);
};
