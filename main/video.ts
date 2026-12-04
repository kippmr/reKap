import fs from 'node:fs';
import path from 'node:path';

import {nativeImage, screen, type NativeImage} from 'electron';

import {Encoding, type RecordingOptions} from './common/types';
import {exportVideo} from './utils/helper';
import {generatePreviewImage} from './utils/image-preview';
import {probeVideo} from './utils/probe';
import {allowMediaPath} from './utils/protocol';
import {temporaryFile} from './utils/temp';
import {generateTimestampedName} from './utils/timestamped-name';
import {windowManager} from './windows/manager';

type VideoOptions = {
  filePath: string;
  title?: string;
  fps?: number;
  encoding?: Encoding;
  previewPath?: string;
  pixelDensity?: number;
  isNewRecording?: boolean;
};

// Chromium on macOS decodes both through VideoToolbox, so these play in the editor as they are
const playableEncodings = new Set<Encoding | undefined>([Encoding.h264, Encoding.hevc]);

export class Video {
  static all = new Map<string, Video>();

  filePath: string;
  title: string;
  fps?: number;
  encoding?: Encoding;
  pixelDensity: number;
  previewPath?: string;
  dragIcon?: NativeImage;
  isNewRecording = false;
  isReady = false;
  previewImage?: {path: string; data: string};

  private readonly readyPromise: Promise<void>;
  private readonly previewReadyPromise: Promise<string | undefined>;

  constructor(options: VideoOptions) {
    this.filePath = options.filePath;
    this.title = options.title ?? path.parse(this.filePath).name;
    this.fps = options.fps;
    this.encoding = options.encoding;
    this.pixelDensity = options.pixelDensity ?? 1;
    this.isNewRecording = options.isNewRecording ?? false;
    this.previewPath = options.previewPath;

    Video.all.set(this.filePath, this);
    allowMediaPath(this.filePath);
    allowMediaPath(this.previewPath);

    this.readyPromise = this.collectInfo();
    this.previewReadyPromise = this.readyPromise.then(async () => this.getPreviewPath());
  }

  static fromId(id: string) {
    return this.all.get(id);
  }

  static getOrCreate(options: VideoOptions) {
    return Video.fromId(options.filePath) ?? new Video(options);
  }

  async getFps() {
    await this.readyPromise;
    return this.fps;
  }

  async exists() {
    try {
      await fs.promises.access(this.filePath, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  async getEncoding() {
    await this.readyPromise;
    return this.encoding;
  }

  async getPreviewPath() {
    if (!(await this.exists())) {
      return undefined;
    }

    if (!this.previewPath) {
      if (playableEncodings.has(this.encoding)) {
        this.previewPath = this.filePath;
      } else {
        // ProRes and the like: transcode once (hardware decode to hardware encode) for the editor
        const previewPath = temporaryFile({extension: 'mp4'});
        await exportVideo(this.filePath, previewPath, {codec: 'h264'});
        this.previewPath = previewPath;
      }

      allowMediaPath(this.previewPath);
    }

    return this.previewPath;
  }

  async getDragIcon({width, height}: {width: number; height: number}) {
    const previewImagePath = (await this.generatePreviewImage())?.path;

    if (previewImagePath) {
      const resizeOptions = width > height ? {width: 64} : {height: 64};
      return nativeImage.createFromPath(previewImagePath).resize(resizeOptions);
    }

    return nativeImage.createEmpty();
  }

  async generatePreviewImage() {
    this.previewImage ??= await generatePreviewImage(this.filePath);
    return this.previewImage;
  }

  async whenReady() {
    return this.readyPromise;
  }

  async whenPreviewReady() {
    return this.previewReadyPromise;
  }

  async openEditorWindow() {
    return windowManager.editor?.open(this);
  }

  private async collectInfo() {
    // A new recording already knows what it was recorded with
    if (!this.fps || !this.encoding) {
      try {
        const info = await probeVideo(this.filePath);
        // The rate the frames come at while the picture moves (recordings are variable frame
        // rate, so not the average), and never 0: the editor exports at up to this rate.
        this.fps ||= Math.max(1, Math.round(info.fps) || 0);
        this.encoding ??= info.encoding;
      } catch {
        // Missing or unreadable file: stays not ready
        return;
      }
    } else if (!(await this.exists())) {
      return;
    }

    this.isReady = true;
  }
}

export class Recording extends Video {
  recordingOptions: RecordingOptions;

  constructor(options: VideoOptions & {recordingOptions: RecordingOptions}) {
    const displays = screen.getAllDisplays();
    const pixelDensity = displays.find(display => display.id === options.recordingOptions.screenId)?.scaleFactor;

    super({
      filePath: options.filePath,
      title: options.title ?? generateTimestampedName(),
      fps: options.recordingOptions.fps,
      encoding: options.recordingOptions.videoCodec ?? Encoding.h264,
      pixelDensity,
    });

    this.recordingOptions = options.recordingOptions;
    this.isNewRecording = true;
  }

  /**
  @deprecated Use `recordingOptions`.
  */
  get apertureOptions() {
    return this.recordingOptions;
  }
}
