// The channel between a page and the app, over the message handler the app adds to its web
// views. It has the shape of Electron's `ipcRenderer` and `contextBridge`, which `window.rekap`
// (./index.ts) was written against when reKap was an Electron app.
// oxlint-disable-next-line typescript/no-explicit-any -- each channel has its own arguments, typed where it is listened to
type Listener = (event: unknown, ...arguments_: any[]) => void;

type ShellWindow = {
  webkit: {messageHandlers: {rekap: {postMessage: (message: string) => Promise<string | null>}}};
  // Set by the shell before this script runs
  __rekapBootstrap?: unknown;
  __rekapDragRegions?: string;
  // Called by the shell
  __rekapDispatch?: (channel: string, ...arguments_: unknown[]) => void;
} & Window &
  Record<string, unknown>;

const shell = globalThis as unknown as ShellWindow;
const listeners = new Map<string, Listener[]>();

// JSON in both directions: a message handler takes property lists, which have no `undefined`
const post = async (message: Record<string, unknown>): Promise<unknown> => {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WebKit's message handler, not `window.postMessage`
  const answer = await shell.webkit.messageHandlers.rekap.postMessage(JSON.stringify(message));
  return answer === null || answer === undefined ? undefined : ((JSON.parse(answer) as unknown) ?? undefined);
};

export const ipcRenderer = {
  sendSync: (_channel: string) => shell.__rekapBootstrap,
  // oxlint-disable-next-line typescript/no-explicit-any -- typed by the caller, per method
  invoke: async (_channel: string, method: string, ...arguments_: unknown[]): Promise<any> =>
    post({type: 'invoke', method, args: arguments_}),
  send(channel: string, ...arguments_: unknown[]) {
    void post({type: 'send', channel, args: arguments_});
  },
  on(channel: string, listener: Listener) {
    listeners.set(channel, [...(listeners.get(channel) ?? []), listener]);
  },
};

export const contextBridge = {
  // A WKWebView user script already runs in the page's world
  exposeInMainWorld(name: string, api: unknown) {
    shell[name] = api;
  },
};

shell.__rekapDispatch = (channel, ...arguments_) => {
  for (const listener of listeners.get(channel) ?? []) {
    listener({}, ...arguments_);
  }
};

// What goes wrong in the page is written to the shell's log
shell.addEventListener('error', event => {
  void post({type: 'log', args: ['error', event.message, event.filename, event.lineno]});
});
shell.addEventListener('unhandledrejection', event => {
  const reason = event.reason as {stack?: string} | undefined;
  void post({type: 'log', args: ['rejection', reason?.stack ?? JSON.stringify(reason)]});
});

// WebKit has no `-webkit-app-region`. The shell reads the selectors of the drag regions from the
// built CSS; pressing the mouse in one starts a window drag (and a double click zooms), and as in
// Chromium nothing inside a drag region gets the click.
shell.addEventListener(
  'mousedown',
  event => {
    const regions = shell.__rekapDragRegions;

    if (regions && event.button === 0 && event.target instanceof Element && event.target.closest(regions)) {
      void post({type: 'drag', args: [event.detail]});
    }
  },
  true,
);
