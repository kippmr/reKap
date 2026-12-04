import fs from 'node:fs';
import os from 'node:os';

import {settings} from '../common/settings';
import {Format} from '../common/types';
import {throwIfCanceled} from '../utils/cancelable';
import {temporaryFile} from '../utils/temp';
import {probe, type VideoInfo} from './probe';
import {compress, convert} from './process';
import {areDimensionsEven, type ConvertOptions, formatSeconds, makeEven, maxGifFps} from './utils';

// Notes on the choices in this file. Everything was measured with our own arm64 ffmpeg build
// (scripts/build-ffmpeg.sh: ffmpeg 9.1, x264 core 165, x265 4.2, libvpx 1.17.0, SVT-AV1 4.3.0) on an
// M5 Max (18 cores), on Retina H.264/HEVC screen recordings. Encoder defaults change between
// releases: re-check the sizes when a version in that script is bumped.
//
// - `-ss` is always an input option: ffmpeg seeks to the keyframe before the start and only decodes
//   from there (still frame accurate when re-encoding), instead of decoding everything from 0.
// - `-hwaccel videotoolbox` is not used: multithreaded software decoding of screen content was
//   2-10x faster than the hardware decoder in every test (H.264 and HEVC, up to 3456x2234@60).
// - The VideoToolbox encoders top out around 1 gigapixel/s (≈150 fps at 3358x1874) and running
//   multiple sessions in parallel does not scale. `hevc_videotoolbox` is still ~3x faster than
//   libx265, but libx264 `veryfast` beats `h264_videotoolbox` when there are enough cores.
// - Frames are dropped (`fps`) before they are scaled, never the other way around.

const cpuCount = os.availableParallelism();

// 2.5-3.3x faster than `h264_videotoolbox` at full Retina resolution with 18 cores, at the same
// file size. With fewer cores the hardware encoder wins (and keeps the CPU free).
const isPreferSoftwareH264 = cpuCount >= 12;

// `-stats_period`: more frequent progress updates, most conversions only take a few seconds
const globalArguments = ['-hide_banner', '-y', '-stats_period', '0.25'];

type Encoder = string[];

const encoders = {
  // `-q:v` is constant quality on Apple Silicon. Below ~65 the H.264 encoder visibly loses detail
  // on text without the files getting smaller
  h264Hardware: ['-c:v', 'h264_videotoolbox', '-q:v', '70', '-pix_fmt', 'yuv420p'],
  h264Software: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p'],
  // Visually lossless, for intermediate files that get re-encoded later on
  h264HardwareIntermediate: ['-c:v', 'h264_videotoolbox', '-q:v', '85', '-pix_fmt', 'yuv420p'],
  h264SoftwareIntermediate: ['-c:v', 'libx264', '-preset', 'superfast', '-crf', '14', '-pix_fmt', 'yuv420p'],
  // No `-pix_fmt`, so 10-bit recordings stay 10-bit. `hvc1` is needed for QuickTime/Safari
  hevcHardware: ['-c:v', 'hevc_videotoolbox', '-q:v', '60', '-tag:v', 'hvc1'],
  hevcSoftware: ['-c:v', 'libx265', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1'],
  // SVT-AV1 4.x only uses its screen content tools up to preset 6: presets 7-10 are 1.5-3x faster,
  // but lose 12-20 dB of PSNR on screen recordings without the files getting any smaller (and the
  // encoder warns about visual artifacts at 10). `-crf 38` matches the quality that `-preset 10
  // -crf 35` had with SVT-AV1 1.4, in files that are 25-35% smaller.
  av1Svt: ['-c:v', 'libsvtav1', '-preset', '6', '-crf', '38', '-pix_fmt', 'yuv420p'],
  av1Aom: ['-c:v', 'libaom-av1', '-crf', '34', '-b:v', '0', '-cpu-used', '8', '-row-mt', '1', '-pix_fmt', 'yuv420p'],
  // https://trac.ffmpeg.org/wiki/Encode/VP9
  vp9: [
    '-c:v',
    'libvpx-vp9',
    // Small files matter most for WebM: `-deadline realtime` is ~4x faster but the files are 4-8x bigger.
    // Constrained quality (`-crf` with a `-b:v` cap) keeps the size at or below what `-b:v 1M` alone gives.
    '-deadline',
    'good',
    '-cpu-used',
    '4',
    '-row-mt',
    '1',
    // Tiles are encoded independently of each other, which costs 4-42% in size on screen recordings
    // (most at 4K) for no gain in speed: `-row-mt` already uses all the threads
    '-tile-columns',
    '0',
    '-threads',
    // libvpx warns above 16 threads, and does not use them (the output is identical)
    Math.min(cpuCount, 16).toString(),
    '-crf',
    '32',
    '-b:v',
    '1M',
    '-pix_fmt',
    'yuv420p',
  ],
} satisfies Record<string, Encoder>;

// The hardware H.264 encoder does not support everything (for example anything over 4096x2304),
// so the software encoder is always there as a fallback
const h264Encoders = isPreferSoftwareH264 ? [encoders.h264Software] : [encoders.h264Hardware, encoders.h264Software];
const h264IntermediateEncoders = isPreferSoftwareH264
  ? [encoders.h264SoftwareIntermediate]
  : [encoders.h264HardwareIntermediate, encoders.h264SoftwareIntermediate];
const hevcEncoders = [encoders.hevcHardware, encoders.hevcSoftware];
// SVT-AV1 used to reject videos smaller than 64x64 (4.x no longer does), libaom takes anything
const av1Encoders = [encoders.av1Svt, encoders.av1Aom];

// Runs tasks one after the other with the signal of the conversion: aborting it kills the
// process of the current task, and no other task is started
const createRunner = (signal: AbortSignal) => ({
  signal,
  get isCanceled() {
    return signal.aborted;
  },
  async run<T>(create: (signal: AbortSignal) => Promise<T>) {
    throwIfCanceled(signal);
    return create(signal);
  },
});

type Runner = ReturnType<typeof createRunner>;

// Tries each of the attempts until one succeeds
const runWithFallback = async (runner: Runner, attempts: Array<(signal: AbortSignal) => Promise<string>>) => {
  let lastError: unknown;

  for (const attempt of attempts) {
    try {
      return await runner.run(attempt);
    } catch (error) {
      if (runner.isCanceled) {
        throw error;
      }

      lastError = error;
    }
  }

  throw lastError;
};

const frameDuration = (options: ConvertOptions, info: VideoInfo) => 1 / Math.max(info.fps ?? options.fps, 1);

const getPlan = (
  options: ConvertOptions,
  info: VideoInfo,
  {evenDimensions, scaleFlags}: {evenDimensions: boolean; scaleFlags: string},
) => {
  // When this is false, the video is exported in its entirety at its original size
  const shouldTransform = options.shouldCrop || (evenDimensions && !areDimensionsEven(options));
  const requestedDuration = Math.max(options.endTime - options.startTime, 0);

  let width = shouldTransform ? options.width : info.width;
  let height = shouldTransform ? options.height : info.height;

  if (evenDimensions && width !== undefined && height !== undefined) {
    width = makeEven(width);
    height = makeEven(height);
  }

  const isNeedsScale = width !== undefined && height !== undefined && !(info.width === width && info.height === height);
  const startTime = shouldTransform ? Math.max(options.startTime, 0) : 0;
  const duration = shouldTransform ? requestedDuration : (info.duration ?? requestedDuration);
  const isTrimsEnd =
    shouldTransform &&
    (info.duration === undefined || !(options.endTime >= info.duration - frameDuration(options, info)));

  // Input option: seeks to the closest keyframe and decodes from there up to the exact frame
  const seekArguments = startTime > 0 ? ['-ss', formatSeconds(startTime)] : [];
  // Output option: as an input option, the video can end up longer than the audio for some files
  const durationArguments = shouldTransform ? ['-t', formatSeconds(duration)] : [];

  // `setsar`: the size is what was asked for, don't let players correct the aspect ratio by a fraction of a pixel
  const scaleFilter = isNeedsScale ? `scale=${width!}:${height!}:flags=${scaleFlags},setsar=1` : undefined;
  // Drop the frames that are not needed before scaling them
  const filters = [`fps=${options.fps}`, ...(scaleFilter ? [scaleFilter] : [])].join(',');

  return {
    shouldTransform,
    seekArgs: seekArguments,
    durationArgs: durationArguments,
    filters,
    scaleFilter,
    needsScale: isNeedsScale,
    startTime,
    duration,
    trimsEnd: isTrimsEnd,
    // Used for the progress, which is relative to the output
    processOptions: {startTime: 0, endTime: duration},
  };
};

type Plan = ReturnType<typeof getPlan>;

// A copied audio stream can only be cut on a packet, and with `-ss` ffmpeg keeps every packet from
// the video keyframe before the start (seconds of audio), hidden behind an edit list. What the user
// trimmed off must not be in the exported file, so the audio is only copied when the start is kept.
const canCopyAudio = (plan: Plan) => plan.startTime < 0.001;

// Screen recordings are mostly static, so at the libopus defaults (64k mono, 96k stereo) the audio
// is several times bigger than the VP9/AV1 video next to it. These are
// the top of the range Opus recommends for full-band speech (mono) and the bottom of the one for
// stereo music. With more channels, libopus picks the bitrate.
const getOpusBitrate = (channels?: number) =>
  channels === 1 ? ['-b:a', '48k'] : channels === 2 ? ['-b:a', '64k'] : [];

const getAudioArguments = (options: ConvertOptions, info: VideoInfo, plan: Plan, codec: 'aac' | 'opus') => {
  if (options.shouldMute) {
    return ['-an'];
  }

  // No need to lose quality (and time) re-encoding the audio when it already has the right codec
  if (info.audioCodec === codec && canCopyAudio(plan)) {
    return ['-c:a', 'copy'];
  }

  return codec === 'aac' ? ['-c:a', 'aac_at'] : ['-c:a', 'libopus', ...getOpusBitrate(info.audioChannels)];
};

const isCloseTo = (a: number | undefined, b: number, tolerance: number) =>
  a !== undefined && Math.abs(a - b) <= tolerance;

// Copies the video stream into the output without re-encoding it. This takes a fraction of a second
// whatever the length of the recording, and is lossless.
//
// It is only possible when the output is the same codec, size and frame rate as the input (its
// highest frame rate: a recording with a variable frame rate has bursts above its average), and when
// the start is not trimmed: a stream can only be cut on a keyframe, so ffmpeg would keep everything
// from the previous keyframe and hide it with an edit list. Frames the user trimmed off would still
// be in the exported file, which is not acceptable for a screen recorder.
const tryStreamCopy = async (
  runner: Runner,
  options: ConvertOptions,
  info: VideoInfo,
  plan: Plan,
  {codec, videoArgs: videoArguments = [], audioArgs}: {codec: string; videoArgs?: string[]; audioArgs: string[]},
) => {
  const canStreamCopy =
    !options.disableStreamCopy &&
    info.videoCodec === codec &&
    info.maxFps !== undefined &&
    options.fps >= Math.round(info.maxFps) &&
    !plan.needsScale &&
    plan.startTime < 0.001;

  if (!canStreamCopy) {
    return false;
  }

  try {
    await runner.run(() =>
      convert(options.outputPath, {signal: runner.signal}, [
        ...globalArguments,
        '-i',
        options.inputPath,
        ...(plan.trimsEnd ? plan.durationArgs : []),
        '-c:v',
        'copy',
        ...videoArguments,
        ...audioArgs,
        '-movflags',
        '+faststart',
        options.outputPath,
      ]),
    );

    if (!plan.trimsEnd) {
      return true;
    }

    // Packets are cut on their decoding timestamp, which can be off by a few frames (or by a lot
    // for unusual files). Make sure the result is what was asked for, or re-encode instead.
    const result = await probe(options.outputPath);
    return isCloseTo(result.duration, plan.duration, Math.max(0.1, 4 * frameDuration(options, info)));
  } catch (error) {
    if (runner.isCanceled) {
      throw error;
    }

    return false;
  }
};

const convertVideo = async (
  runner: Runner,
  options: ConvertOptions,
  plan: Plan,
  {
    encoders,
    audioArgs,
    outputArgs: outputArguments = [],
  }: {encoders: Encoder[]; audioArgs: string[]; outputArgs?: string[]},
) =>
  runWithFallback(
    runner,
    encoders.map(
      encoder => () =>
        convert(
          options.outputPath,
          {
            onProgress(progress, estimate) {
              options.onProgress('Converting', progress, estimate);
            },
            ...plan.processOptions,
            signal: runner.signal,
          },
          [
            ...globalArguments,
            ...plan.seekArgs,
            '-i',
            options.inputPath,
            ...plan.durationArgs,
            '-vf',
            plan.filters,
            ...encoder,
            ...audioArgs,
            ...outputArguments,
            options.outputPath,
          ],
        ),
    ),
  );

const mp4OutputArguments = ['-movflags', '+faststart'];

const convertToMp4 = async (options: ConvertOptions, signal: AbortSignal) => {
  const runner = createRunner(signal);
  const info = await probe(options.inputPath);
  const plan = getPlan(options, info, {evenDimensions: true, scaleFlags: 'bicubic'});
  const audioArguments = getAudioArguments(options, info, plan, 'aac');

  return (await tryStreamCopy(runner, options, info, plan, {codec: 'h264', audioArgs: audioArguments}))
    ? options.outputPath
    : convertVideo(runner, options, plan, {
        encoders: h264Encoders,
        audioArgs: audioArguments,
        outputArgs: mp4OutputArguments,
      });
};

const convertToHevc = async (options: ConvertOptions, signal: AbortSignal) => {
  const runner = createRunner(signal);
  const info = await probe(options.inputPath);
  const plan = getPlan(options, info, {evenDimensions: true, scaleFlags: 'bicubic'});
  const audioArguments = getAudioArguments(options, info, plan, 'aac');

  return (await tryStreamCopy(runner, options, info, plan, {
    codec: 'hevc',
    videoArgs: ['-tag:v', 'hvc1'],
    audioArgs: audioArguments,
  }))
    ? options.outputPath
    : convertVideo(runner, options, plan, {
        encoders: hevcEncoders,
        audioArgs: audioArguments,
        outputArgs: mp4OutputArguments,
      });
};

const convertToAv1 = async (options: ConvertOptions, signal: AbortSignal) => {
  const runner = createRunner(signal);
  const info = await probe(options.inputPath);
  const plan = getPlan(options, info, {evenDimensions: true, scaleFlags: 'bicubic'});

  return convertVideo(runner, options, plan, {
    encoders: av1Encoders,
    audioArgs: getAudioArguments(options, info, plan, 'opus'),
    outputArgs: mp4OutputArguments,
  });
};

const convertToWebm = async (options: ConvertOptions, signal: AbortSignal) => {
  const runner = createRunner(signal);
  const info = await probe(options.inputPath);
  const plan = getPlan(options, info, {evenDimensions: true, scaleFlags: 'bicubic'});

  return convertVideo(runner, options, plan, {
    encoders: [encoders.vp9],
    audioArgs: getAudioArguments(options, info, plan, 'opus'),
  });
};

// For the conversion to RGB that ffmpeg inserts when the output is a GIF or an APNG and the size
// does not change. The default (NEON) conversion rounds less accurately, and that noise makes
// the files 5-10% bigger. It costs no time, and changes nothing when the video is also resized.
const rgbScalerFlags = 'bicubic+accurate_rnd';

const convertToApng = async (options: ConvertOptions, signal: AbortSignal) => {
  const runner = createRunner(signal);
  const info = await probe(options.inputPath);
  const plan = getPlan(options, info, {evenDimensions: false, scaleFlags: 'lanczos'});

  return runner.run(() =>
    convert(
      options.outputPath,
      {
        onProgress(progress, estimate) {
          options.onProgress('Converting', progress, estimate);
        },
        ...plan.processOptions,
        signal,
      },
      [
        ...globalArguments,
        ...plan.seekArgs,
        '-i',
        options.inputPath,
        ...plan.durationArgs,
        '-vf',
        plan.filters,
        '-sws_flags',
        rgbScalerFlags,
        // Strange for APNG instead of -loop it uses -plays see: https://stackoverflow.com/questions/43795518/using-ffmpeg-to-create-looping-apng
        '-plays',
        settings.get('loopExports') ? '0' : '1', // 0 == forever; 1 == no loop
        '-an',
        options.outputPath,
      ],
    ),
  );
};

// `diff_mode=rectangle` only re-encodes the part of the frame that changed, which is both faster
// and smaller for screen recordings. The default palette statistics and dithering gave the best
// quality for the size: `bayer` is a little faster, but the files are 1.5-3x bigger.
const paletteGen = 'palettegen=stats_mode=full';
const paletteUse = 'paletteuse=dither=sierra2_4a:diff_mode=rectangle';

// In the single pass GIF conversion, ffmpeg has to hold on to all the (scaled, 32-bit) frames until
// the palette is ready. Above this, the palette is generated in a separate pass instead.
const maxGifBufferSize = Math.min(os.totalmem() / 8, 2 * 1024 * 1024 * 1024);

const convertToGif = async (requestedOptions: ConvertOptions, signal: AbortSignal) => {
  const options = {...requestedOptions, fps: Math.min(requestedOptions.fps, maxGifFps)};
  const runner = createRunner(signal);
  const info = await probe(options.inputPath);
  const plan = getPlan(options, info, {evenDimensions: false, scaleFlags: 'lanczos'});

  const processOptions = {
    onProgress(progress: number, estimate?: string) {
      options.onProgress('Converting', progress, estimate);
    },
    ...plan.processOptions,
    signal,
  };

  const inputArguments = [...globalArguments, ...plan.seekArgs, '-i', options.inputPath];
  // The palette is only generated once its input ends. `-t` is an output option, so the end has to be
  // trimmed in the filter graph as well, or ffmpeg would read (and buffer) the rest of the recording.
  const filters = plan.shouldTransform ? `trim=duration=${formatSeconds(plan.duration)},${plan.filters}` : plan.filters;
  const outputArguments = [
    ...plan.durationArgs,
    '-loop',
    settings.get('loopExports') ? '0' : '-1', // 0 == forever; -1 == no loop
    options.outputPath,
  ];

  const width = options.shouldCrop ? options.width : (info.width ?? options.width);
  const height = options.shouldCrop ? options.height : (info.height ?? options.height);
  const bufferSize = Math.ceil(plan.duration * options.fps) * width * height * 4;

  // The video is decoded only once: the frames are split between the palette generation and the encoding
  // `time ffmpeg -ss 5 -t 10 -i original.mp4 -filter_complex '[0:v]fps=30,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse' output.gif`
  const singlePass = () =>
    convert(options.outputPath, processOptions, [
      ...inputArguments,
      '-filter_complex',
      `sws_flags=${rgbScalerFlags};[0:v]${filters},split[frames][stats];[stats]${paletteGen}[palette];[frames][palette]${paletteUse}`,
      ...outputArguments,
    ]);

  // `time ffmpeg -ss 5 -t 10 -i original.mp4 -vf fps=30,scale=480:-1:flags=lanczos,palettegen palette.png`
  // `time ffmpeg -ss 5 -t 10 -i original.mp4 -i palette.png -filter_complex '[0:v]fps=30,scale=480:-1:flags=lanczos[x];[x][1:v]paletteuse' output.gif`
  const twoPasses = async () => {
    const palettePath = temporaryFile({extension: 'png'});

    try {
      await convert(palettePath, {signal}, [
        ...inputArguments,
        ...plan.durationArgs,
        '-vf',
        `${filters},${paletteGen}`,
        '-sws_flags',
        rgbScalerFlags,
        palettePath,
      ]);

      return await convert(options.outputPath, processOptions, [
        ...inputArguments,
        '-i',
        palettePath,
        '-filter_complex',
        `sws_flags=${rgbScalerFlags};[0:v]${filters}[frames];[frames][1:v]${paletteUse}`,
        ...outputArguments,
      ]);
    } finally {
      fs.rm(palettePath, {force: true}, () => {});
    }
  };

  // Last resort if the palette could not be generated, uses the default palette
  const withoutPalette = () =>
    convert(options.outputPath, processOptions, [
      ...inputArguments,
      '-vf',
      filters,
      '-sws_flags',
      rgbScalerFlags,
      ...outputArguments,
    ]);

  await runWithFallback(runner, [bufferSize <= maxGifBufferSize ? singlePass : twoPasses, withoutPalette]);

  await runner.run(() =>
    compress(
      options.outputPath,
      {
        onProgress(progress, estimate) {
          options.onProgress('Compressing', progress, estimate);
        },
        ...plan.processOptions,
        signal,
      },
      ['--batch', options.outputPath],
    ),
  );

  return options.outputPath;
};

// Trims and resizes the recording before it is handed to an edit plugin. Resolves with the path
// of the file the plugin should use, which is the input itself when there is nothing to do.
//
// The result is re-encoded again after the plugin is done, so this must not lose any quality:
// - Nothing to trim or resize: no file is created at all
// - Only the end is trimmed: the streams are copied, which is lossless and instant
// - Otherwise: a single fast, visually lossless encode
export const crop = async (options: ConvertOptions, signal: AbortSignal) => {
  const runner = createRunner(signal);
  const info = await probe(options.inputPath);
  // The frame rate is left untouched
  const cropOptions = {
    ...options,
    shouldCrop: true,
    disableStreamCopy: false,
    fps: Math.ceil(info.maxFps ?? options.fps),
  };
  const plan = getPlan(cropOptions, info, {evenDimensions: true, scaleFlags: 'bicubic'});
  // When it cannot be copied, the audio is encoded once more at a bitrate where that is not audible
  const audioArguments = canCopyAudio(plan) ? ['-c:a', 'copy'] : ['-c:a', 'aac_at', '-b:a', '256k'];

  if (!plan.needsScale && !plan.trimsEnd && plan.startTime < 0.001) {
    return options.inputPath;
  }

  if (
    info.videoCodec &&
    (await tryStreamCopy(runner, cropOptions, info, plan, {codec: info.videoCodec, audioArgs: audioArguments}))
  ) {
    return options.outputPath;
  }

  return runWithFallback(
    runner,
    h264IntermediateEncoders.map(
      encoder => () =>
        convert(
          options.outputPath,
          {
            onProgress(progress, estimate) {
              options.onProgress('Cropping', progress, estimate);
            },
            ...plan.processOptions,
            signal,
          },
          [
            ...globalArguments,
            ...plan.seekArgs,
            '-i',
            options.inputPath,
            ...plan.durationArgs,
            ...(plan.scaleFilter ? ['-vf', plan.scaleFilter] : []),
            ...encoder,
            ...audioArguments,
            options.outputPath,
          ],
        ),
    ),
  );
};

export default new Map([
  [Format.gif, convertToGif],
  [Format.mp4, convertToMp4],
  [Format.hevc, convertToHevc],
  [Format.webm, convertToWebm],
  [Format.apng, convertToApng],
  [Format.av1, convertToAv1],
]);
