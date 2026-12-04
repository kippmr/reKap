import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';

import {app} from 'electron';
import prettyBytes from 'pretty-bytes';

import {settings} from './common/settings';
import {type ConversionOptions, Format} from './common/types';
import {convertTo} from './converters';
import {plugins} from './plugins';
import {type CancelablePromise, cancelReason, throwIfCanceled} from './utils/cancelable';
import {copyFilesToClipboard} from './utils/clipboard';
import {showError} from './utils/errors';
import {notify} from './utils/notifications';
import {allowMediaPath} from './utils/protocol';
import {type Video} from './video';

type ConversionEvents = {
  progress: [text: string, percentage: number];
  // An edit plugin canceled the conversion (`context.cancel()`)
  cancel: [];
};

// JSON with the keys of every object sorted, so equal values always give the same string
const stableStringify = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

// The settings that change the converted file, on top of the conversion options
const getOutputSettings = (format: Format, options: ConversionOptions) => ({
  loop: [Format.gif, Format.apng].includes(format) ? settings.get('loopExports') : undefined,
  lossy: format === Format.gif ? settings.get('lossyCompression', false) : undefined,
  editConfig: options.editService
    ? (plugins.editPlugins.find(plugin => plugin.name === options.editService?.pluginName)?.config?.store as unknown)
    : undefined,
});

// Identifies a conversion while the app is running, it is never persisted. Two exports only share
// a conversion when they would get the exact same file.
const getConversionId = (video: Video, format: Format, options: ConversionOptions) =>
  createHash('sha1')
    .update(stableStringify({filePath: video.filePath, format, options, settings: getOutputSettings(format, options)}))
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
  // Settles with the conversion process, after the bookkeeping that every waiter relies on
  private result?: Promise<string>;
  // The number of `filePath()` calls that are still waiting for the result
  private waiterCount = 0;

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

  /**
  Resolves with the path of the converted file, converting the video first when needed.

  Aborting `signal` rejects this call with a `CancelError`. The conversion itself is only canceled once nobody else is waiting for it: exports with the same options share it.
  */
  filePath = async (signal?: AbortSignal) => {
    throwIfCanceled(signal);

    const convertedFilePath = this.convertedFilePath;

    // The temporary file is gone (the system cleans up its temporary folder): convert again
    if (convertedFilePath && !(await this.filePathExists()) && this.convertedFilePath === convertedFilePath) {
      this.convertedFilePath = undefined;
      this.finalSize = undefined;
      this.conversionProcess = undefined;
      this.result = undefined;
    }

    throwIfCanceled(signal);

    const result = this.result ?? this.start();
    const process = this.conversionProcess;
    const {promise: aborted, reject} = Promise.withResolvers<never>();
    const onAbort = () => {
      reject(cancelReason(signal!));
    };

    signal?.addEventListener('abort', onAbort, {once: true});
    this.waiterCount++;

    try {
      return await Promise.race([result, aborted]);
    } finally {
      signal?.removeEventListener('abort', onAbort);
      this.waiterCount--;

      if (signal?.aborted && this.waiterCount === 0) {
        process?.cancel();
      }
    }
  };

  cancel = () => {
    if (!this.convertedFilePath) {
      this.conversionProcess?.cancel();
    }
  };

  private readonly onConversionProgress = (action: string, progress: number, estimate?: string) => {
    const text = estimate ? `${action} — ${estimate} remaining` : `${action}…`;
    this.emit('progress', text, Math.max(Math.min(progress, 1), 0));
  };

  private readonly calculateFileSize = async (filePath: string) => {
    try {
      const {size} = await fs.promises.stat(filePath);
      this.finalSize = prettyBytes(size);
    } catch {}
  };

  private readonly start = () => {
    const process = convertTo(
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

    const result = (async () => {
      try {
        const filePath = await process;
        await this.calculateFileSize(filePath);
        allowMediaPath(filePath);
        this.convertedFilePath = filePath;
        return filePath;
      } catch (error) {
        // Ensure we re-try the conversion if it fails
        if (this.conversionProcess === process) {
          this.conversionProcess = undefined;
          this.result = undefined;
        }

        throw error;
      }
    })();

    this.conversionProcess = process;
    this.result = result;
    return result;
  };
}
