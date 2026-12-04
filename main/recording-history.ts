import fs from 'node:fs';

import {shell, clipboard} from 'electron';
import Store from 'electron-store';
import type {SetOptional} from 'type-fest';

import type {RecordingOptions} from './common/types';
import {plugins} from './plugins';
import {exportVideo} from './utils/helper';
import {probeVideo} from './utils/probe';
import {temporaryFile} from './utils/temp';
import {generateTimestampedName} from './utils/timestamped-name';
import {Video} from './video';
import {windowManager} from './windows/manager';

export type PastRecording = {
  filePath: string;
  name: string;
  date: string;
};

export type ActiveRecording = {
  recordingOptions: RecordingOptions;
  plugins: Record<string, Record<string, any>>;
} & PastRecording;

export const recordingHistory = new Store<{
  activeRecording: ActiveRecording;
  recordings: PastRecording[];
}>({
  name: 'recording-history',
  schema: {
    activeRecording: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
        },
        name: {
          type: 'string',
        },
        date: {
          type: 'string',
        },
        recordingOptions: {
          type: 'object',
        },
        plugins: {
          type: 'object',
        },
      },
    },
    recordings: {
      type: 'array',
      default: [],
      items: {
        type: 'object',
        properties: {
          filePath: {
            type: 'string',
          },
          name: {
            type: 'string',
          },
          date: {
            type: 'string',
          },
        },
      },
    },
  },
});

export const setCurrentRecording = ({
  filePath,
  name = generateTimestampedName(),
  date = new Date().toISOString(),
  recordingOptions,
  plugins,
}: SetOptional<ActiveRecording, 'name' | 'date'>) => {
  recordingHistory.set('activeRecording', {
    filePath,
    name,
    date,
    recordingOptions,
    plugins,
  });
};

export const updatePluginState = (state: ActiveRecording['plugins']) => {
  recordingHistory.set('activeRecording.plugins', state);
};

export const stopCurrentRecording = (recordingName?: string) => {
  const activeRecording = recordingHistory.get('activeRecording');

  if (!activeRecording) {
    return;
  }

  const {filePath, name} = activeRecording;
  addRecording({
    filePath,
    name: recordingName ?? name,
    date: new Date().toISOString(),
  });
  recordingHistory.delete('activeRecording');
};

export const getPastRecordings = (): PastRecording[] => {
  const recordings = recordingHistory.get('recordings', []);
  const validRecordings = recordings.filter(({filePath}) => fs.existsSync(filePath));
  recordingHistory.set('recordings', validRecordings);
  return validRecordings;
};

export const addRecording = (newRecording: PastRecording): PastRecording[] => {
  const recordings = [newRecording, ...recordingHistory.get('recordings', [])];
  const validRecordings = recordings.filter(({filePath}) => fs.existsSync(filePath));
  recordingHistory.set('recordings', validRecordings);
  return validRecordings;
};

export const cleanPastRecordings = () => {
  // One file that cannot be deleted must not keep the others around
  for (const recording of getPastRecordings()) {
    fs.rmSync(recording.filePath, {force: true});
  }

  recordingHistory.set('recordings', []);
};

export const cleanUpRecordingPlugins = (usedPlugins: ActiveRecording['plugins']) => {
  const {recordingPlugins} = plugins;

  for (const pluginName of Object.keys(usedPlugins)) {
    const plugin = recordingPlugins.find(p => p.name === pluginName);
    for (const [serviceTitle, persistedState] of Object.entries(usedPlugins[pluginName])) {
      const service = plugin?.recordServices.find(s => s.title === serviceTitle);

      if (service?.cleanUp) {
        try {
          service.cleanUp(persistedState);
        } catch (error) {
          // A plugin that fails here must not get in the way of recovering the recording
          console.error(`The plugin “${pluginName}” failed to clean up after “${serviceTitle}”`, error);
        }
      }
    }
  }
};

export const handleIncompleteRecording = async (recording: ActiveRecording) => {
  cleanUpRecordingPlugins(recording.plugins);

  // Recordings are written as fragmented MP4, so after a crash the file is normally playable
  // up to the last completed fragment. Reading its header is enough to know.
  try {
    const info = await probeVideo(recording.filePath);

    if (!info.hasVideo || info.duration <= 0) {
      throw new Error('The file does not contain any video');
    }
  } catch (error) {
    return handleCorruptRecording(recording, (error as Error).message);
  }

  return handleRecording(recording);
};

const handleRecording = async (recording: ActiveRecording) => {
  // Not added to the past recordings: those are deleted when reKap quits, and this one may be
  // all the user has left. It stays in the temporary directory for them to save or export.
  return windowManager.dialog?.open({
    title: "reKap didn't shut down correctly.",
    detail:
      'Looks like reKap crashed during a recording. reKap was able to locate the file and it appears to be playable.',
    buttons: [
      'Close',
      {
        label: 'Show in Finder',
        action() {
          shell.showItemInFolder(recording.filePath);
        },
      },
      {
        label: 'Show in Editor',
        action: async () =>
          Video.getOrCreate({
            filePath: recording.filePath,
            title: recording.name,
            isNewRecording: true,
          }).openEditorWindow(),
      },
    ],
  });
};

// Copy the samples that can be read into a new, well-formed file
const repairRecording = async (filePath: string): Promise<string | undefined> => {
  const outputPath = temporaryFile({extension: 'mp4'});

  try {
    await exportVideo(filePath, outputPath);
    return outputPath;
  } catch {
    return undefined;
  }
};

const handleCorruptRecording = async (recording: ActiveRecording, error: string) => {
  const failedButtons = [
    'Close',
    {
      label: 'Copy Error',
      action() {
        clipboard.writeText(error);
      },
    },
    {
      label: 'Show in Finder',
      action() {
        shell.showItemInFolder(recording.filePath);
      },
    },
  ];

  if (!fs.existsSync(recording.filePath)) {
    return windowManager.dialog?.open({
      title: "reKap didn't shut down correctly.",
      detail: 'Looks like reKap crashed during a recording. Unfortunately, the recording could not be found.',
      buttons: ['Close'],
    });
  }

  return windowManager.dialog?.open({
    title: "reKap didn't shut down correctly.",
    detail: `Looks like reKap crashed during a recording. We were able to locate the file. Unfortunately, it appears to be corrupt.\n\n${error}`,
    message: 'We can attempt to repair the recording.',
    cancelId: 0,
    defaultId: 3,
    buttons: [
      ...failedButtons,
      {
        label: 'Attempt to Fix',
        activeLabel: 'Attempting to Fix…',
        async action(_: unknown, updateUi: (options: any) => void) {
          const outputPath = await repairRecording(recording.filePath);

          if (!outputPath) {
            return updateUi({
              message: 'reKap was unable to repair the recording.',
              defaultId: 2,
              buttons: failedButtons,
            });
          }

          // Like the recording itself, the repaired copy is not deleted on quit
          return updateUi({
            message: 'The recording was successfully repaired.',
            defaultId: 2,
            buttons: [
              'Close',
              {
                label: 'Show in Finder',
                action() {
                  shell.showItemInFolder(outputPath);
                },
              },
              {
                label: 'Show in Editor',
                action: async () =>
                  Video.getOrCreate({
                    filePath: outputPath,
                    title: recording.name,
                    isNewRecording: true,
                  }).openEditorWindow(),
              },
            ],
          });
        },
      },
    ],
  });
};

export const hasActiveRecording = async () => {
  const activeRecording = recordingHistory.get('activeRecording');

  if (activeRecording) {
    try {
      // Resolves when its dialog is closed, which can be much later
      await handleIncompleteRecording(activeRecording);
    } finally {
      // Not the entry of a recording that was started in the meantime
      if (recordingHistory.get('activeRecording')?.filePath === activeRecording.filePath) {
        recordingHistory.delete('activeRecording');
      }
    }

    return true;
  }

  return false;
};
