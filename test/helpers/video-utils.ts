import fs from 'node:fs';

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

/**
The duration of what is actually stored in the audio track, in seconds: the edit list of the file is ignored, so packets it hides (before the start of the video) are counted too.
*/
export const getStoredAudioDuration = async (path: string) => {
  const {stderr} = await execa(ffmpegPath, [
    '-hide_banner',
    '-ignore_editlist',
    '1',
    '-i',
    path,
    '-map',
    '0:a',
    '-c',
    'copy',
    '-f',
    'null',
    '-',
  ]);

  const [, hours, minutes, seconds] = [...stderr.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].at(-1) ?? [];
  return Number(hours) * 60 * 60 + Number(minutes) * 60 + Number(seconds);
};

/**
The delay of every frame of a GIF, in hundredths of a second.
*/
export const getGifFrameDelays = (path: string) => {
  const data = fs.readFileSync(path);
  const delays: number[] = [];

  // Graphic control extension: 0x21 0xF9 0x04 <flags> <delay, little endian> <transparent color> 0x00
  for (let index = data.indexOf('21f904', 0, 'hex'); index !== -1; index = data.indexOf('21f904', index + 1, 'hex')) {
    if (data[index + 7] === 0) {
      delays.push(data.readUInt16LE(index + 4));
    }
  }

  return delays;
};
