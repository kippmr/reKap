import path from 'node:path';

import type {Except} from 'type-fest';

import {getFormatExtension} from '../common/constants';
import {settings} from '../common/settings';
import {Encoding, type Format} from '../common/types';
import {plugins} from '../plugins';
import {EditServiceContext} from '../plugins/service-context';
import {cancelable, type CancelablePromise, throwIfCanceled} from '../utils/cancelable';
import {temporaryDirectory, temporaryFile} from '../utils/temp';
import formatConverters, {crop} from './formats';
import {convert} from './process';
import {type ConvertOptions} from './utils';

// Ffmpeg decodes all the encodings a recording can have, so they share the same
// converters. The encoding only decides whether the video stream can be copied as is.
const converters = new Map([
  [Encoding.h264, formatConverters],
  [Encoding.hevc, formatConverters],
  [Encoding.proRes422, formatConverters],
  [Encoding.proRes4444, formatConverters],
]);

type Converter = (options: ConvertOptions, signal: AbortSignal) => Promise<string>;

/**
Converts a recording. The returned promise has a `.cancel()` method: it kills the running process (ffmpeg, gifsicle), and the promise rejects with a `CancelError` (`error.isCanceled`).
*/
export const convertTo = (
  format: Format,
  options: Except<ConvertOptions, 'outputPath'> & {defaultFileName: string},
  encoding: Encoding = Encoding.h264,
): CancelablePromise<string> => {
  if (!converters.has(encoding)) {
    throw new Error(`Unsupported encoding: ${encoding}`);
  }

  const converter = converters.get(encoding)?.get(format);

  if (!converter) {
    throw new Error(`Unsupported file format for ${encoding}: ${format}`);
  }

  const conversionOptions = {
    outputPath: path.join(temporaryDirectory(), `${options.defaultFileName}.${getFormatExtension(format)}`),
    ...options,
  };

  return cancelable(async signal =>
    options.editService
      ? convertWithEditPlugin(
          {
            ...conversionOptions,
            format,
            croppingHandler: crop,
            converter,
          },
          signal,
        )
      : converter(conversionOptions, signal),
  );
};

const convertWithEditPlugin = async (
  options: ConvertOptions & {
    format: Format;
    converter: Converter;
    croppingHandler: Converter;
  },
  signal: AbortSignal,
) => {
  let croppedPath = options.inputPath;
  const duration = options.endTime - options.startTime;

  if (options.shouldCrop) {
    options.onProgress('Cropping', 0);

    // Resolves with the input itself when it already has the right size and duration, and
    // otherwise trims/resizes it without visible quality loss (it is re-encoded again below)
    croppedPath = await options.croppingHandler(
      {
        ...options,
        outputPath: temporaryFile({extension: path.extname(options.inputPath).slice(1)}),
      },
      signal,
    );

    throwIfCanceled(signal);
  }

  // Handed to the plugin as `context.convert()`. Plugins can call `.cancel()` on the result, and it is
  // canceled along with the conversion.
  const convertFunction = (arguments_: string[], text = 'Converting') =>
    cancelable(async processSignal => {
      await convert(
        '',
        {
          startTime: 0,
          endTime: duration,
          onProgress(progress, estimate) {
            options.onProgress(text, progress, estimate);
          },
          signal: processSignal,
        },
        arguments_,
      );
    }, signal);

  const editPath = temporaryFile({extension: path.extname(croppedPath).slice(1)});

  const editPlugin = plugins.editPlugins.find(plugin => plugin.name === options.editService?.pluginName);

  const editService = editPlugin?.editServices.find(service => service.title === options.editService?.serviceTitle);

  if (!editService || !editPlugin) {
    throw new Error(`Edit service ${options.editService?.serviceTitle} not found`);
  }

  const editProcess = editService.action(
    new EditServiceContext({
      plugin: editPlugin,
      onCancel: options.onCancel,
      onProgress: options.onProgress,
      convert: convertFunction,
      inputPath: croppedPath,
      outputPath: editPath,
      exportOptions: {
        width: options.width,
        height: options.height,
        format: options.format,
        fps: options.fps,
        duration,
        isMuted: options.shouldMute,
        loop: settings.get('loopExports'),
      },
    }),
  );

  const cancelEditProcess = () => {
    // Edit services can return a cancelable promise
    if ('cancel' in editProcess && typeof editProcess.cancel === 'function') {
      editProcess.cancel();
    }
  };

  signal.addEventListener('abort', cancelEditProcess, {once: true});

  try {
    await editProcess;
  } finally {
    signal.removeEventListener('abort', cancelEditProcess);
  }

  throwIfCanceled(signal);

  // The edited video is already trimmed and resized. It is an intermediate file, so
  // it is always encoded with the export settings instead of being copied as is.
  return options.converter(
    {
      ...options,
      shouldCrop: false,
      startTime: 0,
      endTime: duration,
      disableStreamCopy: true,
      inputPath: editPath,
    },
    signal,
  );
};
