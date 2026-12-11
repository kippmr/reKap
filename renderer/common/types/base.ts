export type Rectangle = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export enum Format {
  gif = 'gif',
  hevc = 'hevc',
  mp4 = 'mp4',
  webm = 'webm',
  apng = 'apng',
  av1 = 'av1',
}

export enum Encoding {
  h264 = 'h264',
  hevc = 'hevc',

  proRes422 = 'proRes422',

  proRes4444 = 'proRes4444',
}

export type App = {
  url: string;
  isDefault: boolean;
  // PNG data URL
  icon: string;
  name: string;
};

// Options a recording was started with. All rectangles are in points with a
// top-left origin, relative to the display being recorded.
export type RecordingOptions = {
  fps: number;
  cropArea: Rectangle;
  showCursor: boolean;
  highlightClicks: boolean;
  screenId: number;
  audioDeviceId?: string;
  recordSystemAudio?: boolean;
  videoCodec?: Encoding;
};

/**
@deprecated Use `RecordingOptions`. Kept so plugins typed against the old name keep compiling.
*/
export type ApertureOptions = RecordingOptions;

export type StartRecordingOptions = {
  cropperBounds: Rectangle;
  screenBounds: {width: number; height: number};
  displayId: number;
};
