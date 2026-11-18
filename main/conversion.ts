import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';

import {app} from 'electron';
import prettyBytes from 'pretty-bytes';

import {type ConversionOptions, Format} from './common/types';
import {convertTo} from './converters';
import {type CancelablePromise, isCancelError} from './utils/cancelable';
import {copyFilesToClipboard} from './utils/clipboard';
import {showError} from './utils/errors';
import {notify} from './utils/notifications';
import {allowMediaPath} from './utils/protocol';
import {type Video} from './video';

type ConversionEvents = {
  progress: [text: string, percentage: number];
  error: [error: Error];
  cancel: [];
  completed: [];
  'file-size': [size: string];
};

// JSON with the keys of every object sorted, so equal values always give the same string
const stableStringify = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

// Identifies a conversion while the app is running, it is never persisted
const getConversionId = (video: Video, format: Format, options: ConversionOptions) =>
  createHash('sha1')
    .update(stableStringify({filePath: video.filePath, format, options}))
    .digest('hex');

// A conversion object describes the process of converting a video or recording
// using ffmpeg that can then be shared multiple times using Share plugins
export default class Conversion extends EventEmitter<ConversionEvents> {
  static conversionMap = new Map<string, Conversion>();

  static get all() {
    return [...this.conversionMap.values()];
  }

  readonly id: string;
  finalSize?: string;
  convertedFilePath?: string;

  get canCopy() {
    return Boolean(this.convertedFilePath && [Format.gif, Format.apng, Format.mp4].includes(this.format));
  }

  private conversionProcess?: CancelablePromise<string>;

  constructor(
    public readonly video: Video,
    public readonly format: Format,
    public readonly options: ConversionOptions,
  ) {
    super();

    this.id = getConversionId(video, format, options);

    Conversion.conversionMap.set(this.id, this);
  }

  static fromId(id: string) {
    return this.conversionMap.get(id);
  }

  static getOrCreate(video: Video, format: Format, options: ConversionOptions) {
    const id = getConversionId(video, format, options);

    return this.fromId(id) ?? new Conversion(video, format, options);
  }

  copy = () => {
    copyFilesToClipboard([this.convertedFilePath!]).catch(error => {
      showError(error as Error, {title: 'Could not copy the file to the clipboard'});
    });
    notify({
      body: 'The file has been copied to the clipboard',
      title: app.name,
    });
  };

  async filePathExists() {
    if (!this.convertedFilePath) {
      return false;
    }

    try {
      await fs.promises.access(this.convertedFilePath, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  filePath = async () => {
    if (!this.conversionProcess) {
      this.start();
    }

    try {
      this.convertedFilePath = await this.conversionProcess;
      allowMediaPath(this.convertedFilePath);
      this.emit('completed');
      this.calculateFileSize(this.convertedFilePath);
      return this.convertedFilePath!;
    } catch (error) {
      // Ensure we re-try the conversion if it fails
      this.conversionProcess = undefined;
      if (!isCancelError(error)) {
        this.emit('error', error as any);
      }

      throw error;
    }
  };

  cancel = () => {
    if (!this.conversionProcess?.isCanceled && !this.convertedFilePath) {
      this.conversionProcess?.cancel();
    }
  };

  private readonly onConversionProgress = (action: string, progress: number, estimate?: string) => {
    const text = estimate ? `${action} — ${estimate} remaining` : `${action}…`;
    this.emit('progress', text, Math.max(Math.min(progress, 1), 0));
  };

  private readonly calculateFileSize = async (filePath?: string) => {
    if (!filePath) {
      return;
    }

    try {
      const {size} = await fs.promises.stat(filePath);
      this.finalSize = prettyBytes(size);
      this.emit('file-size', this.finalSize);
    } catch {}
  };

  private readonly start = () => {
    this.conversionProcess = convertTo(
      this.format,
      {
        ...this.options,
        defaultFileName: this.video.title,
        inputPath: this.video.filePath,
        onProgress: this.onConversionProgress,
        onCancel: () => {
          this.emit('cancel');
        },
      },
      this.video.encoding,
    );
  };
}
