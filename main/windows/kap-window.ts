import {app, type BrowserWindow, Menu, type BrowserWindowConstructorOptions} from 'electron';

import type {WindowKind} from '../common/bridge';
import {
  customApplicationMenu as customAppMenu,
  defaultApplicationMenu as defaultAppMenu,
  type MenuModifier,
} from '../menus/application';
import {sendEvent, whenWindowReady} from '../utils/ipc';
import {createWindow} from './create-window';

type KapWindowOptions<State> = {
  route: WindowKind;
  // Show the window when the page calls `kap.window.ready()` instead of when it has loaded
  waitForMount?: boolean;
  initialState?: State;
  menu?: MenuModifier;
} & BrowserWindowConstructorOptions;

// Windows that are not a KapWindow (preferences, config, dialogs) get the default menu
app.on('browser-window-focus', (_, window) => {
  if (!KapWindow.fromId(window.id)) {
    Menu.setApplicationMenu(Menu.buildFromTemplate(defaultAppMenu()));
  }
});

export default class KapWindow<State = any> {
  static defaultOptions = {
    waitForMount: true,
    menu: (defaultMenu => defaultMenu) as MenuModifier,
  };

  private static readonly windows = new Map<number, KapWindow>();

  browserWindow: BrowserWindow;
  state?: State;
  menu: Electron.Menu = Menu.buildFromTemplate(defaultAppMenu());
  readonly id: number;

  private readonly readyPromise: Promise<void>;
  private readonly options: KapWindowOptions<State> & typeof KapWindow.defaultOptions;

  constructor(props: KapWindowOptions<State>) {
    const {route, waitForMount: _waitForMount, initialState, menu: _menu, ...rest} = props;

    this.options = {
      ...KapWindow.defaultOptions,
      ...props,
    };

    this.state = initialState;

    this.browserWindow = createWindow(route, rest, {
      // The page reads this with `kap.window.getState()`
      getState: () => this.state,
    });

    this.id = this.browserWindow.id;
    KapWindow.windows.set(this.id, this);

    this.generateMenu();
    this.readyPromise = this.setupWindow();
  }

  static getAllWindows() {
    return [...this.windows.values()];
  }

  static fromId(id: number) {
    return this.windows.get(id);
  }

  get webContents() {
    return this.browserWindow.webContents;
  }

  cleanup = () => {
    KapWindow.windows.delete(this.id);
  };

  setState = (partialState: Partial<State>) => {
    this.state = {
      ...this.state,
      ...partialState,
    } as State;

    sendEvent(this.browserWindow, 'window.state', this.state);
  };

  whenReady = async () => this.readyPromise;

  private readonly generateMenu = () => {
    this.menu = Menu.buildFromTemplate(customAppMenu(this.options.menu));
  };

  private async setupWindow() {
    const {browserWindow} = this;

    browserWindow.on('closed', this.cleanup);

    browserWindow.on('focus', () => {
      this.generateMenu();
      Menu.setApplicationMenu(this.menu);
    });

    if (this.options.waitForMount) {
      await whenWindowReady(browserWindow);
    } else {
      await new Promise<void>(resolve => {
        browserWindow.once('ready-to-show', resolve);
        browserWindow.once('closed', resolve);
      });
    }

    if (!browserWindow.isDestroyed() && !browserWindow.isVisible()) {
      browserWindow.show();
    }
  }
}
