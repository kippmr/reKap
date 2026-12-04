import {app, clipboard} from 'electron';
import type Store from 'electron-store';

import {getFormatExtension} from '../common/constants';
import type {RecordingOptions, Format} from '../common/types';
import type {CancelablePromise} from '../utils/cancelable';
import {addPluginPromise} from '../utils/deep-linking';
import {notify} from '../utils/notifications';
import type {InstalledPlugin} from './plugin';
import {createRequest, type PluginRequest, type RequestFunction} from './request';

type ServiceContextOptions = {
  plugin: InstalledPlugin;
};

class ServiceContext {
  requests: PluginRequest[] = [];
  config: Store<any>;

  protected readonly plugin: InstalledPlugin;

  constructor(options: ServiceContextOptions) {
    this.plugin = options.plugin;
    this.config = this.plugin.config;
  }

  request: RequestFunction = (url, options) => {
    const request = createRequest(url, options);
    this.requests.push(request);
    return request;
  };

  /**
  Abort the requests the plugin started through this context.
  */
  cancelRequests = () => {
    for (const request of this.requests) {
      request.cancel();
    }
  };

  copyToClipboard = (text: string) => {
    clipboard.writeText(text);
  };

  notify = async (text: string, action?: () => any) =>
    notify({
      body: text,
      title: this.plugin.isBuiltIn ? app.name : this.plugin.prettyName,
      click: action,
    });

  openConfigFile = () => {
    this.config.openInEditor();
  };

  waitForDeepLink = async () =>
    new Promise(resolve => {
      addPluginPromise(this.plugin.name, resolve);
    });
}

type ShareServiceContextOptions = {
  onProgress: (text: string, percentage: number) => void;
  filePath: (options?: {fileType?: Format}) => Promise<string>;
  format: Format;
  prettyFormat: string;
  defaultFileName: string;
  onCancel: () => void;
} & ServiceContextOptions;

export class ShareServiceContext extends ServiceContext {
  isCanceled = false;

  private readonly options: ShareServiceContextOptions;

  constructor(options: ShareServiceContextOptions) {
    super(options);
    this.options = options;
  }

  get format() {
    return this.options.format;
  }

  get prettyFormat() {
    return this.options.prettyFormat;
  }

  get defaultFileName() {
    return `${this.options.defaultFileName}.${getFormatExtension(this.options.format)}`;
  }

  filePath = async (options?: {fileType?: Format}) => this.options.filePath(options);

  setProgress = (text: string, percentage: number) => {
    this.options.onProgress(text, percentage);
  };

  cancel = () => {
    this.isCanceled = true;
    this.options.onCancel();
    this.cancelRequests();
  };
}

type EditServiceContextOptions = {
  onProgress: (text: string, percentage: number) => void;
  inputPath: string;
  outputPath: string;
  exportOptions: {
    width: number;
    height: number;
    format: Format;
    fps: number;
    duration: number;
    isMuted: boolean;
    loop: boolean;
  };
  convert: (arguments_: string[], text?: string) => CancelablePromise<void>;
  onCancel: () => void;
} & ServiceContextOptions;

export class EditServiceContext extends ServiceContext {
  isCanceled = false;

  private readonly options: EditServiceContextOptions;

  constructor(options: EditServiceContextOptions) {
    super(options);
    this.options = options;
  }

  get inputPath() {
    return this.options.inputPath;
  }

  get outputPath() {
    return this.options.outputPath;
  }

  get exportOptions() {
    return this.options.exportOptions;
  }

  get convert() {
    return this.options.convert;
  }

  setProgress = (text: string, percentage: number) => {
    this.options.onProgress(text, percentage);
  };

  cancel = () => {
    this.isCanceled = true;
    this.options.onCancel();
    this.cancelRequests();
  };
}

export type RecordServiceState<PersistedState extends Record<string, unknown> = Record<string, unknown>> = {
  persistedState?: PersistedState;
};

export type RecordServiceContextOptions<State extends RecordServiceState> = {
  recordingOptions: RecordingOptions;
  state: State;
  setRecordingName: (name: string) => void;
} & ServiceContextOptions;

export class RecordServiceContext<State extends RecordServiceState> extends ServiceContext {
  private readonly options: RecordServiceContextOptions<State>;

  constructor(options: RecordServiceContextOptions<State>) {
    super(options);
    this.options = options;
  }

  get state() {
    return this.options.state;
  }

  get recordingOptions() {
    return this.options.recordingOptions;
  }

  /**
  Alias of `recordingOptions`, the name existing plugins use.
  */
  get apertureOptions() {
    return this.options.recordingOptions;
  }

  get setRecordingName() {
    return this.options.setRecordingName;
  }
}
