import {Menu} from 'electron';

import {getRecordingDuration, pauseRecording, resumeRecording, stopRecording} from '../recorder';
import formatTime from '../utils/format-time';
import {MenuItemId, type MenuOptions} from './utils';

const getDurationLabel = () => formatTime(getRecordingDuration() / 1000);

const getDurationMenuItem = () => ({
  id: MenuItemId.duration,
  label: getDurationLabel(),
  enabled: false,
});

const getStopRecordingMenuItem = () => ({
  id: MenuItemId.stopRecording,
  label: 'Stop',
  click: stopRecording,
});

const getPauseRecordingMenuItem = () => ({
  id: MenuItemId.pauseRecording,
  label: 'Pause',
  click: pauseRecording,
});

const getResumeRecordingMenuItem = () => ({
  id: MenuItemId.resumeRecording,
  label: 'Resume',
  click: resumeRecording,
});

export const getRecordMenuTemplate = (isPaused: boolean): MenuOptions => [
  getDurationMenuItem(),
  {
    type: 'separator',
  },
  isPaused ? getResumeRecordingMenuItem() : getPauseRecordingMenuItem(),
  getStopRecordingMenuItem(),
  {
    type: 'separator',
  },
  {
    role: 'quit',
    accelerator: 'Command+Q',
  },
];

export const getRecordMenu = async (isPaused: boolean) => Menu.buildFromTemplate(getRecordMenuTemplate(isPaused));
