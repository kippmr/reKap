import fs from 'node:fs';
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
import {type ConvertOptions, getIntermediateExtension} from './utils';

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

  // Only holds the files of this conversion
  const outputDirectory = temporaryDirectory();
  const conversionOptions = {
    outputPath: path.join(outputDirectory, `${options.defaultFileName}.${getFormatExtension(format)}`),
    ...options,
  };

  return cancelable(async signal => {
    try {
      return await (options.editService
        ? convertWithEditPlugin(
            {
              ...conversionOptions,
              format,
              croppingHandler: crop,
              converter,
            },
            signal,
          )
        : converter(conversionOptions, signal));
    } catch (error) {
      // Canceled or failed: the processes are gone by now, don't leave a partial file behind
      await fs.promises.rm(outputDirectory, {recursive: true, force: true}).catch(() => {});
      throw error;
    }
  });
};

const removeFile = async (filePath: string) => fs.promises.rm(filePath, {force: true}).catch(() => {});

const convertWithEditPlugin = async (
  options: ConvertOptions & {
    format: Format;
    converter: Converter;
    croppingHandler: Converter;
  },
  signal: AbortSignal,
) => {
  const duration = options.endTime - options.startTime;
  // Intermediate files, removed once the conversion is over (whatever the outcome)
  const croppedOutputPath = temporaryFile({extension: getIntermediateExtension(options.inputPath)});
  const editPath = temporaryFile({extension: getIntermediateExtension(options.inputPath)});

  try {
    return await runEditPlugin(options, signal, {duration, croppedOutputPath, editPath});
  } finally {
    await Promise.all([removeFile(croppedOutputPath), removeFile(editPath)]);
  }
};

const runEditPlugin = async (
  options: ConvertOptions & {
    format: Format;
    converter: Converter;
    croppingHandler: Converter;
  },
  signal: AbortSignal,
  {duration, croppedOutputPath, editPath}: {duration: number; croppedOutputPath: string; editPath: string},
) => {
  let croppedPath = options.inputPath;

  if (options.shouldCrop) {
    options.onProgress('Cropping', 0);

    // Resolves with the input itself when it already has the right size and duration, and
    // otherwise trims/resizes it without visible quality loss (it is re-encoded again below)
    croppedPath = await options.croppingHandler(
      {
        ...options,
        outputPath: croppedOutputPath,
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
    // Edit services can return a cancelable promise (or nothing at all, when they are not async)
    const cancel = (editProcess as {cancel?: unknown} | undefined)?.cancel;

    if (typeof cancel === 'function') {
      cancel.call(editProcess);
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
