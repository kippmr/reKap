import fs from 'node:fs';
import process from 'node:process';

import log from 'electron-log/main';

import {defaultInputDeviceId} from './common/constants';
import {settings} from './common/settings';
import {ensureMicrophonePermissions, ensureScreenCapturePermissions} from './common/system-permissions';
import {Encoding, type RecordingOptions, type StartRecordingOptions} from './common/types';
import {setCropperShortcutAction} from './global-accelerators';
import {plugins} from './plugins';
import type {InstalledPlugin} from './plugins/plugin';
import type {RecordService, RecordServiceHook} from './plugins/service';
import {RecordServiceContext, type RecordServiceState} from './plugins/service-context';
import {setCurrentRecording, updatePluginState, stopCurrentRecording} from './recording-history';
import {setRecordingTray, setPausedTray, disableTray, resetTray} from './tray';
import {showError} from './utils/errors';
import {getHelperPath, HelperError, HelperProcess, type HelperEvent} from './utils/helper';
import {temporaryFile} from './utils/temp';
import {Recording} from './video';
import {closeRecordingCroppers} from './windows/cropper';
import {windowManager} from './windows/manager';

// Client of `rekap-helper record`: one long-lived child process per recording that reports
// JSON-line events on stdout and takes `pause` / `resume` / `stop` on stdin.

// Resolve the helper path at load, so spawning is the only latency when a recording starts
getHelperPath();

// How long the helper gets to report its first frame. Generous: the system may be showing its own
// screen recording prompt in the meantime.
const startTimeout = 30_000;
// How long the helper gets to answer `pause` / `resume`
const commandTimeout = 5000;

let recordingPlugins: Array<{plugin: InstalledPlugin; service: RecordService}> = [];
const serviceState = new Map<string, RecordServiceState>();
let recordingOptions: RecordingOptions;
let recordingName: string | undefined;

let helper: HelperProcess | undefined;
// Set from the moment a recording is requested until it has been stopped
let past: number | undefined;
// The helper has reported its first frame
let hasStarted = false;
let isPaused = false;
// True once we have asked the helper to stop (or killed it): whatever it reports next is expected
let isStopping = false;
// A `pause` / `resume` has been sent and not answered yet
let isCommandPending = false;
// Settles when the recording that is starting up is either running or over
let startup: Promise<void> | undefined;

// Recorded time, not counting pauses (shown in the tray menu)
let overallDuration = 0;
let currentDurationStart = 0;

export const getRecordingDuration = () =>
  currentDurationStart > 0 ? overallDuration + (Date.now() - currentDurationStart) : overallDuration;

const setRecordingName = (name: string) => {
  recordingName = name;
};

const serializeEditPluginState = () => {
  const result: Record<string, Record<string, Record<string, unknown> | undefined>> = {};

  for (const {plugin, service} of recordingPlugins) {
    result[plugin.name] ??= {};
    result[plugin.name][service.title] = serviceState.get(service.title)?.persistedState;
  }

  return result;
};

const callPlugins = async (method: RecordServiceHook) =>
  Promise.all(
    recordingPlugins.map(async ({plugin, service}) => {
      if (service[method] && typeof service[method] === 'function') {
        try {
          await service[method]?.(
            new RecordServiceContext({
              plugin,
              recordingOptions,
              state: serviceState.get(service.title) ?? {},
              setRecordingName,
            }),
          );
        } catch (error) {
          showError(error as any, {
            title: `Something went wrong while using the plugin “${plugin.prettyName}”`,
            plugin,
          });
        }
      }
    }),
  );

const cleanup = async () => {
  closeRecordingCroppers();
  resetTray();

  helper = undefined;
  past = undefined;
  hasStarted = false;
  isPaused = false;
  isStopping = false;
  isCommandPending = false;
  overallDuration = 0;
  currentDurationStart = 0;

  // The hooks are handed their state right here, synchronously. Everything else is reset before
  // they are awaited: the next recording may start while a hook is still busy, and must not have
  // its state or shortcut taken away when that hook is done.
  const hooks = callPlugins('didStopRecording');
  serviceState.clear();
  setCropperShortcutAction();

  await hooks;
};

const removeFile = (filePath: string) => {
  try {
    fs.rmSync(filePath, {force: true});
  } catch (error) {
    log.warn('Could not remove', filePath, error);
  }
};

const showRecordingError = (error: unknown) => {
  if (error instanceof HelperError && error.code === 'screen-permission') {
    ensureScreenCapturePermissions();
    return;
  }

  if (error instanceof HelperError && error.code === 'microphone-permission') {
    ensureMicrophonePermissions();
    return;
  }

  showError(error as Error, {title: 'Recording error', plugin: undefined});
};

// Every way a recording can end goes through here, exactly once
const endRecording = async ({
  filePath,
  error,
  openEditor,
}: {
  filePath?: string;
  error?: unknown;
  openEditor: boolean;
}) => {
  const name = recordingName;
  const options = recordingOptions;
  const wasRecording = hasStarted;

  // Resets the state synchronously, then runs the plugins' `didStopRecording` hooks
  const cleanupPromise = cleanup();

  if (error) {
    showRecordingError(error);
  }

  try {
    if (filePath && openEditor) {
      const recording = new Recording({
        filePath,
        title: name,
        recordingOptions: options,
      });

      await recording.openEditorWindow();
    }
  } finally {
    if (wasRecording) {
      // Moves the file (if there is one) from "active" to the list of past recordings
      stopCurrentRecording(name);
    }

    await cleanupPromise;
  }
};

type StoppedEvent = {
  path: string | undefined;
  reason:
    | 'command'
    | 'signal'
    | 'stdin-closed'
    | 'user-stopped'
    | 'system-stopped'
    | 'insufficient-storage'
    | 'stream-error';
  error?: string;
} & HelperEvent;

// The helper ended the recording on its own: the user clicked the system's "Stop Sharing"
// control, the display went away, the disk is full, or it crashed.
const watchHelper = (recorder: HelperProcess) => {
  const isCurrent = () => recorder === helper && !isStopping;

  recorder.on('event', event => {
    if (!isCurrent()) {
      return;
    }

    if (event.event === 'stopped') {
      const {reason, path, error} = event as StoppedEvent;
      log.info(`Recording stopped by the helper: ${reason}`);

      // The file is finalized in every case, so it still opens in the editor
      endRecording({
        filePath: path ?? undefined,
        error: reason === 'user-stopped' ? undefined : new Error(error ?? `The recording was stopped (${reason})`),
        openEditor: true,
      });
    } else if (event.event === 'error') {
      const error = new HelperError(event);
      endRecording({filePath: error.path, error, openEditor: true});
    }
  });

  recorder.on('exit', () => {
    if (isCurrent()) {
      endRecording({error: new Error('The recorder quit unexpectedly'), openEditor: false});
    }
  });
};

const start = async (options: StartRecordingOptions) => {
  const startedAt = Date.now();
  past = startedAt;
  recordingName = undefined;

  windowManager.preferences?.close();
  windowManager.cropper?.disable();
  disableTray();

  const {cropperBounds, displayId} = options;

  const {record60fps, recordHevc, showCursor, highlightClicks, recordAudio, recordSystemAudio} = settings.store;

  // Rectangles are in points with a top-left origin, relative to the display: exactly what the
  // cropper works in, so no conversion is needed.
  recordingOptions = {
    fps: record60fps ? 60 : 30,
    cropArea: cropperBounds,
    showCursor,
    highlightClicks,
    screenId: displayId,
    recordSystemAudio,
    videoCodec: recordHevc ? Encoding.hevc : Encoding.h264,
  };

  if (recordAudio) {
    const audioInputDeviceId = settings.get('audioInputDeviceId') ?? defaultInputDeviceId;
    // The helper resolves `default` to the current system input device itself
    recordingOptions.audioDeviceId = audioInputDeviceId === defaultInputDeviceId ? 'default' : audioInputDeviceId;
  }

  recordingPlugins = plugins.recordingPlugins.flatMap(plugin => {
    if (!plugin.isCompatible) {
      return [];
    }

    const {validServices} = plugin.config;
    return (
      plugin.recordServicesWithStatus
        // Make sure service is valid and enabled
        .filter(({title, isEnabled}) => isEnabled && validServices.includes(title))
        .map(service => ({plugin, service}))
    );
  });

  for (const {service} of recordingPlugins) {
    serviceState.set(service.title, {persistedState: {}});
  }

  await callPlugins('willStartRecording');

  // The app started quitting while the hooks were running
  if (isStopping) {
    await endRecording({openEditor: false});
    return;
  }

  const outputPath = temporaryFile({extension: 'mp4'});

  const recorder = new HelperProcess([
    'record',
    '--options',
    JSON.stringify({
      outputPath,
      displayId: recordingOptions.screenId,
      cropRect: recordingOptions.cropArea,
      fps: recordingOptions.fps,
      showCursor: recordingOptions.showCursor,
      highlightClicks: recordingOptions.highlightClicks,
      microphoneDeviceId: recordingOptions.audioDeviceId,
      systemAudio: recordingOptions.recordSystemAudio,
      codec: recordingOptions.videoCodec,
      // Keep reKap's own windows (the cropper overlay) out of the recording
      excludePids: [process.pid],
    }),
  ]);

  helper = recorder;

  let started: HelperEvent | undefined;
  let startError: unknown;

  try {
    started = await recorder.waitForWithin(startTimeout, 'started');
  } catch (error) {
    startError = error;
  }

  // `isStopping` means the app is quitting and told the helper to quit before it got going. The
  // helper may still have reported its first frame on the way out: that is not a recording.
  if (!started || isStopping) {
    const wasCanceled = isStopping;
    await recorder.terminate();
    removeFile(outputPath);
    await endRecording({error: wasCanceled ? undefined : startError, openEditor: false});
    return;
  }

  // The helper falls back to HEVC when H264 cannot encode the size, and clamps the frame rate
  recordingOptions.videoCodec = started.codec === 'hevc' ? Encoding.hevc : Encoding.h264;
  recordingOptions.fps = started.fps as number;

  hasStarted = true;
  overallDuration = 0;
  currentDurationStart = Date.now();

  setCurrentRecording({
    filePath: started.path as string,
    name: recordingName,
    recordingOptions,
    plugins: serializeEditPluginState(),
  });

  watchHelper(recorder);

  log.info(`Started recording after ${(Date.now() - startedAt) / 1000}s`);
  windowManager.cropper?.setRecording();
  setRecordingTray();
  setCropperShortcutAction(stopRecording);
  past = Date.now();

  await callPlugins('didStartRecording');

  // The recording may already be over if a plugin hook took its time
  if (helper === recorder) {
    updatePluginState(serializeEditPluginState());
  }
};

export const startRecording = async (options: StartRecordingOptions) => {
  if (past) {
    return;
  }

  // Sets `past` before it first yields
  const starting = start(options);
  startup = starting;

  try {
    await starting;
  } finally {
    if (startup === starting) {
      startup = undefined;
    }
  }
};

const finishRecording = async ({openEditor}: {openEditor: boolean}) => {
  // Ensure we only stop recording once
  if (!past || isStopping) {
    return;
  }

  const recorder = helper;

  if (!recorder || !hasStarted) {
    // Still starting up. Only quitting the app interrupts that: `start` notices `isStopping` and
    // ends the recording itself, which is what we wait for.
    if (!openEditor) {
      isStopping = true;

      try {
        await Promise.all([recorder?.terminate(), startup]);
      } catch (error) {
        log.error(error);
      }
    }

    return;
  }

  isStopping = true;

  let filePath: string | undefined;
  let error: unknown;

  try {
    // Wait until the helper has finalized the file
    const stoppedPromise = recorder.waitFor<StoppedEvent>('stopped');
    recorder.send('stop');
    const stopped = await stoppedPromise;
    filePath = stopped.path ?? undefined;

    if (!filePath) {
      error = new Error(stopped.error ?? 'Nothing was recorded');
    }
  } catch (error_) {
    error = error_;
    filePath = error_ instanceof HelperError ? error_.path : undefined;
  }

  await endRecording({filePath, error, openEditor});
};

export const stopRecording = async () => finishRecording({openEditor: true});

export const stopRecordingWithNoEdit = async () => finishRecording({openEditor: false});

const sendCommand = async (command: 'pause' | 'resume', answer: 'paused' | 'resumed') => {
  const recorder = helper!;
  isCommandPending = true;

  try {
    const answered = recorder.waitForWithin(commandTimeout, answer);
    recorder.send(command);
    await answered;
  } catch (error) {
    // If the helper ended the recording in the meantime, `watchHelper` has already dealt with it
    if (helper === recorder && !isStopping) {
      if (error instanceof HelperError && error.code === 'timeout') {
        // The recording itself is fine: leave it running, the command can be given again
        log.warn(`The recorder did not answer “${command}”`);
      } else {
        await endRecording({error, openEditor: false});
      }
    }

    return false;
  } finally {
    if (helper === recorder) {
      isCommandPending = false;
    }
  }

  // The recording may have been stopped while the helper was answering
  return helper === recorder && !isStopping;
};

export const pauseRecording = async () => {
  // Ensure we only pause if there's a recording in progress and if it's currently not paused
  if (!past || !hasStarted || isPaused || isStopping || isCommandPending) {
    return;
  }

  if (!(await sendCommand('pause', 'paused'))) {
    return;
  }

  isPaused = true;
  overallDuration += Date.now() - currentDurationStart;
  currentDurationStart = 0;
  setPausedTray();
};

export const resumeRecording = async () => {
  // Ensure we only resume if there's a recording in progress and if it's currently paused
  if (!past || !hasStarted || !isPaused || isStopping || isCommandPending) {
    return;
  }

  if (!(await sendCommand('resume', 'resumed'))) {
    return;
  }

  isPaused = false;
  currentDurationStart = Date.now();
  setRecordingTray();
};
