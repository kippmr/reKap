import {BrowserWindow, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents} from 'electron';

import type {MainEvents, RendererMethods, WindowKind} from '../common/bridge';
import {isRendererUrl} from './routes';

// Main-process side of the transport described in common/bridge.ts. The renderer-facing
// handlers themselves live in ../bridge.ts.

export const INVOKE_CHANNEL = 'rekap:invoke';
export const EVENT_CHANNEL = 'rekap:event';
export const REQUEST_CHANNEL = 'rekap:request';
export const RESPONSE_CHANNEL = 'rekap:response';
export const BOOTSTRAP_CHANNEL = 'rekap:bootstrap';

type WindowRecord = {
  kind: WindowKind;
  args?: unknown;
  getState?: () => unknown;
  isReady: boolean;
  readyCallbacks: Array<() => void>;
};

// Keyed by webContents id, which stays readable after the window is destroyed
const windows = new Map<number, WindowRecord>();

export const registerWindow = (
  window: BrowserWindow,
  options: {kind: WindowKind; args?: unknown; getState?: () => unknown},
) => {
  const {id} = window.webContents;
  windows.set(id, {...options, isReady: false, readyCallbacks: []});

  window.once('closed', () => {
    windows.delete(id);
  });
};

export const getWindowRecord = (webContents: WebContents) => windows.get(webContents.id);

export const getWindowKind = (window: BrowserWindow) =>
  window.isDestroyed() ? undefined : windows.get(window.webContents.id)?.kind;

export const setWindowArgs = (window: BrowserWindow, arguments_: unknown) => {
  const record = windows.get(window.webContents.id);

  if (record) {
    record.args = arguments_;
  }
};

export const markWindowReady = (webContents: WebContents) => {
  const record = windows.get(webContents.id);

  if (!record || record.isReady) {
    return;
  }

  record.isReady = true;

  for (const callback of record.readyCallbacks.splice(0)) {
    callback();
  }
};

// How long to wait for the page to call `rekap.window.ready()` after it has loaded. If it never
// does (for example because it crashed while rendering) the window is shown anyway.
const READY_TIMEOUT = 3000;
// The same, counted from the moment the window is waited for: covers a page that neither finishes
// nor fails loading. Callers keep their window hidden until then, so nobody could close it.
const LOAD_TIMEOUT = 15_000;

/**
Resolves when the page has called `rekap.window.ready()`, or when it is clear that it never will.
*/
export const whenWindowReady = async (window: BrowserWindow) =>
  new Promise<void>(resolve => {
    const {webContents} = window;
    const record = windows.get(webContents.id);

    if (!record || record.isReady) {
      resolve();
      return;
    }

    const timeouts: NodeJS.Timeout[] = [];

    const done = () => {
      for (const timeout of timeouts) {
        clearTimeout(timeout);
      }

      resolve();
    };

    const giveUp = () => {
      if (!window.isDestroyed()) {
        markWindowReady(webContents);
      }
    };

    const giveUpIn = (milliseconds: number) => {
      timeouts.push(setTimeout(giveUp, milliseconds));
    };

    record.readyCallbacks.push(done);
    window.once('closed', done);

    giveUpIn(LOAD_TIMEOUT);

    const startTimeout = () => {
      giveUpIn(READY_TIMEOUT);
    };

    webContents.once('did-finish-load', startTimeout);
    webContents.once('did-fail-load', startTimeout);
    // The renderer process crashed or was killed: the page will not call anything anymore
    webContents.once('render-process-gone', giveUp);
  });

// Only pages of our own renderer may talk to the bridge
export const isTrustedSender = (event: IpcMainEvent | IpcMainInvokeEvent) =>
  windows.has(event.sender.id) &&
  event.senderFrame !== null &&
  event.senderFrame === event.sender.mainFrame &&
  isRendererUrl(event.senderFrame.url);

type EventTarget = BrowserWindow | WebContents | undefined;

const getWebContents = (target: EventTarget) => {
  if (!target || target.isDestroyed()) {
    return undefined;
  }

  const webContents = target instanceof BrowserWindow ? target.webContents : target;
  return webContents.isDestroyed() ? undefined : webContents;
};

export const sendEvent = <Name extends keyof MainEvents>(
  target: EventTarget,
  name: Name,
  ...arguments_: MainEvents[Name]
) => {
  getWebContents(target)?.send(EVENT_CHANNEL, name, ...arguments_);
};

export const broadcastEvent = <Name extends keyof MainEvents>(name: Name, ...arguments_: MainEvents[Name]) => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (windows.has(window.webContents.id)) {
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- false positive: Electron types its own windows as the base `Electron.BrowserWindow`
      sendEvent(window, name, ...arguments_);
    }
  }
};

let nextRequestId = 0;
const pendingRequests = new Map<
  number,
  {
    webContentsId: number;
    resolve: (value: any) => void;
    reject: (error: Error) => void;
  }
>();

/**
Ask the page for something and wait for its answer (what `ipc.callRenderer` did). The preload
queues the request until the page has registered a handler for it.
*/
export const callRenderer = async <Name extends keyof RendererMethods>(
  target: EventTarget,
  name: Name,
  ...arguments_: Parameters<RendererMethods[Name]>
): Promise<ReturnType<RendererMethods[Name]>> =>
  new Promise((resolve, reject) => {
    const webContents = getWebContents(target);

    if (!webContents) {
      reject(new Error(`Cannot call “${name}”: the window is gone`));
      return;
    }

    const requestId = nextRequestId++;
    pendingRequests.set(requestId, {webContentsId: webContents.id, resolve, reject});

    webContents.once('destroyed', () => {
      if (pendingRequests.delete(requestId)) {
        reject(new Error(`The window was closed before it answered “${name}”`));
      }
    });

    webContents.send(REQUEST_CHANNEL, requestId, name, ...arguments_);
  });

export const setupRendererResponses = () => {
  ipcMain.on(RESPONSE_CHANNEL, (event, requestId: number, result: unknown, errorMessage?: string) => {
    const request = pendingRequests.get(requestId);

    if (!request || request.webContentsId !== event.sender.id || !isTrustedSender(event)) {
      return;
    }

    pendingRequests.delete(requestId);

    if (errorMessage === undefined) {
      request.resolve(result);
    } else {
      request.reject(new Error(errorMessage));
    }
  });
};
