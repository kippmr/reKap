import type {BrowserWindow} from 'electron';

import editorOptions, {name as editorOptionsName} from './editor-options';
import exportsState, {name as exportsName} from './exports';
import exportsList, {name as exportsListName} from './exports-list';
import setupRemoteState, {type RemoteStateInstance} from './setup-remote-state';
import videoHistory, {name as videoHistoryName} from './video-history';

// Each remote state lives in main and is mirrored into the pages that subscribe to it through
// `rekap.remoteState` (see renderer/hooks/use-remote-state).
const remoteStates = new Map<string, RemoteStateInstance>();

export const setupRemoteStates = () => {
  remoteStates.set(editorOptionsName, setupRemoteState(editorOptionsName, editorOptions as any));
  remoteStates.set(exportsName, setupRemoteState(exportsName, exportsState as any));
  remoteStates.set(exportsListName, setupRemoteState(exportsListName, exportsList as any));
  remoteStates.set(videoHistoryName, setupRemoteState(videoHistoryName, videoHistory as any));
};

const getRemoteState = (name: string) => {
  const remoteState = remoteStates.get(name);

  if (!remoteState) {
    throw new Error(`Unknown remote state “${name}”`);
  }

  return remoteState;
};

export const subscribeToRemoteState = (name: string, window: BrowserWindow, id?: string) =>
  getRemoteState(name).subscribe(window, id);

export const getRemoteStateValue = async (name: string, window: BrowserWindow, id?: string) =>
  getRemoteState(name).getState(window, id);

export const callRemoteStateAction = async (
  name: string,
  window: BrowserWindow,
  action: {key: string; data: unknown[]; id?: string},
) => getRemoteState(name).callAction(window, action);
