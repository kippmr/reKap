import {Encoding} from '../common/types';
import {runJson} from './helper';

export type VideoProbe = {
  // Sample-description fourcc (`avc1`, `hvc1`, ...)
  codec: string;
  encoding?: Encoding;
  fps: number;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  hasVideo: boolean;
  fileSize: number;
};

const encodings = new Map<string, Encoding>([
  ['avc1', Encoding.h264],
  ['avc3', Encoding.h264],
  ['hvc1', Encoding.hevc],
  ['hev1', Encoding.hevc],
  ['apcn', Encoding.proRes422],
  ['apch', Encoding.proRes422],
  ['apcs', Encoding.proRes422],
  ['apco', Encoding.proRes422],
  ['ap4h', Encoding.proRes4444],
  ['ap4x', Encoding.proRes4444],
]);

/**
Everything reKap needs to know about a movie, from a single `rekap-helper probe` call.

Throws a `HelperError` when the file is missing or cannot be opened.
*/
export const probeVideo = async (filePath: string): Promise<VideoProbe> => {
  const result = await runJson<Omit<VideoProbe, 'encoding'>>(['probe', filePath]);
  return {...result, encoding: encodings.get(result.codec)};
};
