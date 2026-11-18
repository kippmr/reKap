import {execa} from 'execa';

import ffmpegPath from '../utils/ffmpeg-path';

export type VideoInfo = {
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  // Average frame rate
  fps?: number;
  // Duration in seconds
  duration?: number;
};

const toNumber = (value?: string) => {
  const number = Number.parseFloat(value ?? '');
  return Number.isFinite(number) ? number : undefined;
};

export const parseVideoInfo = (stderr: string): VideoInfo => {
  const videoStream = /Stream #.*: Video: .*/.exec(stderr)?.[0] ?? '';
  const audioStream = /Stream #.*: Audio: .*/.exec(stderr)?.[0] ?? '';
  const size = /, (\d{2,})x(\d{2,})[\s,]/.exec(videoStream);
  const duration = /Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(stderr);

  return {
    videoCodec: /Video: (\w+)/.exec(videoStream)?.[1],
    audioCodec: /Audio: (\w+)/.exec(audioStream)?.[1],
    width: toNumber(size?.[1]),
    height: toNumber(size?.[2]),
    fps: toNumber(/([\d.]+) fps/.exec(videoStream)?.[1]) ?? toNumber(/([\d.]+) tbr/.exec(videoStream)?.[1]),
    duration: duration ? Number(duration[1]) * 60 * 60 + Number(duration[2]) * 60 + Number(duration[3]) : undefined,
  };
};

// Our ffmpeg build does not include ffprobe, but `ffmpeg -i` prints everything we need
// (and exits with an error because no output file is specified). This only reads the container
// header, so it takes a few milliseconds. It never throws: when the file cannot be probed, the
// result is empty and the converters fall back to the safe path (always scale and re-encode).
export const probe = async (inputPath: string): Promise<VideoInfo> => {
  try {
    const {stderr} = await execa(ffmpegPath, ['-hide_banner', '-i', inputPath], {
      reject: false,
      stdin: 'ignore',
      stdout: 'ignore',
    });

    return parseVideoInfo(typeof stderr === 'string' ? stderr : '');
  } catch {
    return {};
  }
};
