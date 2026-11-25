import {execa} from 'execa';

import ffmpegPath from '../../main/utils/ffmpeg-path';

const getDuration = (text: string): number => {
  // `hh:mm:ss.SS`
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(text) ?? [];
  return Number(hours) * 60 * 60 + Number(minutes) * 60 + Number(seconds);
};

const getEncoding = (text: string) => /Stream.*Video: (.*?)[ ,]/.exec(text)?.[1];

const getFps = (text: string) => {
  const fpsString = /([\d.]*) fps/.exec(text)?.[1];
  return Number.parseFloat(fpsString!);
};

const getSize = (text: string) => {
  const sizeText = /Video:.*?, (\d*x\d*)/.exec(text)?.[1];
  const parts = sizeText!.split('x');
  return {
    width: Number.parseFloat(parts[0]),
    height: Number.parseFloat(parts[1]),
  };
};

const getHasAudio = (text: string) => /Stream #.*: Audio/.test(text);

export const getVideoMetadata = async (
  path: string,
): Promise<{
  duration: number;
  encoding: string;
  fps: number;
  size: {width: number; height: number};
  hasAudio: boolean;
}> => {
  try {
    await execa(ffmpegPath, ['-i', path]);
  } catch (error) {
    const {stderr} = error as any;
    return {
      duration: getDuration(stderr),
      encoding: getEncoding(stderr)!,
      fps: getFps(stderr),
      size: getSize(stderr),
      hasAudio: getHasAudio(stderr),
    };
  }

  // `ffmpeg -i` without an output always exits with an error after printing the metadata
  throw new Error(`Could not read the metadata of ${path}`);
};
