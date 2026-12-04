import prettyMilliseconds from 'pretty-ms';

export type ConvertOptions = {
  inputPath: string;
  outputPath: string;
  shouldCrop: boolean;
  startTime: number;
  endTime: number;
  width: number;
  height: number;
  fps: number;
  shouldMute: boolean;
  onCancel: () => void;
  onProgress: (action: string, progress: number, estimate?: string) => void;
  editService?: {
    pluginName: string;
    serviceTitle: string;
  };
  // Always re-encode, even when the input could be stream-copied into the output container.
  // Used when the input is an intermediate file (edit plugins) instead of the original recording.
  disableStreamCopy?: boolean;
};

// A GIF frame lasts a whole number of hundredths of a second. Above 50 FPS some frames get a delay
// of 0.01 s, which browsers play as 0.1 s: the GIF ends up slower, not smoother.
export const maxGifFps = 50;

// The container of intermediate files (edit plugins). Our ffmpeg build only has the MOV/MP4,
// Matroska and WebM muxers, so the extension of the input (`.m4v`) cannot always be reused.
export const getIntermediateExtension = (inputPath: string) => (/\.mov$/i.test(inputPath) ? 'mov' : 'mp4');

export const makeEven = (number: number) => 2 * Math.round(number / 2);

export const areDimensionsEven = ({width, height}: {width: number; height: number}) =>
  width % 2 === 0 && height % 2 === 0;

// Formats a number of seconds for ffmpeg without floating point noise (`13.500000000000002`)
export const formatSeconds = (seconds: number) => (Math.round(Math.max(seconds, 0) * 1000) / 1000).toString();

const parseTimestampMs = (timestamp: string) => {
  const [hours = 0, minutes = 0, seconds = 0] = timestamp.split(':').map(part => Number.parseFloat(part));
  return (hours * 60 * 60 + minutes * 60 + seconds) * 1000;
};

const lastMatch = (regex: RegExp, text: string) => {
  let result: string | undefined;

  for (const match of text.matchAll(regex)) {
    result = match[1];
  }

  return result;
};

export const extractProgressFromStderr = (stderr: string, conversionStartTime: number, durationMs: number) => {
  const conversionDuration = Date.now() - conversionStartTime;
  const data = stderr.trim();

  // A chunk can contain multiple status lines, the last one is the most recent
  const speed = Number.parseFloat(lastMatch(/speed=\s*(-?\d+(?:,\d+)*(?:\.\d+)?(?:e[+-]?\d+)?)/g, data) ?? '0');
  const time = lastMatch(/time=\s*(\d+:\d\d:\d\d(?:\.\d+)?)/g, data);

  // Without a time (`time=N/A`, or not a status line) there is nothing to report: not 0%
  if (time !== undefined && speed > 0 && durationMs > 0) {
    const processedMs = parseTimestampMs(time);
    const progress = processedMs / durationMs;

    // Wait 2 seconds in the conversion for speed to be stable
    // Either 2 seconds of the video or 15 seconds real time (for super slow conversion like AV1)
    if (processedMs > 2 * 1000 || conversionDuration > 15 * 1000) {
      const msRemaining = (durationMs - processedMs) / speed;

      return {
        progress,
        estimate: prettyMilliseconds(Math.max(msRemaining, 1000), {compact: true}),
      };
    }

    return {progress};
  }

  return undefined;
};

type ArgumentType = string[] | string | {args: string[]; if: boolean};

// Resolve conditional args
//
// conditionalArgs(['default', 'args'], {args: ['ignore', 'these'], if: false});
// => ['default', 'args']
export const conditionalArgs = (...arguments_: ArgumentType[]): string[] =>
  arguments_.flatMap(argument => {
    if (typeof argument === 'string') {
      return [argument];
    }

    if (Array.isArray(argument)) {
      return argument;
    }

    return argument.if ? argument.args : [];
  });
