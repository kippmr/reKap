import {EventEmitter} from 'node:events';
import path from 'node:path';

import {dialog, app, type BrowserWindow, type WebContents} from 'electron';

import {type ConversionOptions, type ExportState, ExportStatus, Format, type CreateExportOptions} from './common/types';
import Conversion from './conversion';
import {setExportMenuItemState} from './menus/utils';
import {plugins} from './plugins';
import {askForTargetFilePath} from './plugins/built-in/save-file-plugin';
import {type InstalledPlugin} from './plugins/plugin';
import {type ServiceActionResult, type ShareService} from './plugins/service';
import {ShareServiceContext} from './plugins/service-context';
import {isCancelError} from './utils/cancelable';
import {showError} from './utils/errors';
import {prettifyFormat} from './utils/formats';
import {Video} from './video';
import {windowManager} from './windows/manager';

export type ExportOptions = {
  plugin: InstalledPlugin;
  service: ShareService;
  extras: Record<string, unknown>;
};

type ExportEvents = {
  updated: [state: ExportState];
};

type ExportsEvents = {
  added: [state: ExportState];
  updated: [state: ExportState];
};

export default class Export extends EventEmitter<ExportEvents> {
  static exportsMap = new Map<string, Export>();
  static events = new EventEmitter<ExportsEvents>();

  static get all() {
    return [...this.exportsMap.values()];
  }

  readonly createdAt: number = Date.now();
  conversion?: Conversion;
  status: ExportStatus = ExportStatus.inProgress;

  private text = 'Loading…';
  private percentage = 0;

  private readonly context: ShareServiceContext;
  // Aborted when the export is canceled. Every run (start, retry) gets its own.
  private abortController?: AbortController;
  private areOutputActionsDisabled = false;
  private error?: Error;
  private readonly description: string;

  constructor(
    public readonly video: Video,
    private readonly format: Format,
    private readonly conversionOptions: ConversionOptions,
    private readonly options: ExportOptions,
    private readonly title: string = video.title,
  ) {
    super();
    Export.addExport(this);
    video.generatePreviewImage();

    this.description = `${this.conversionOptions.width} x ${this.conversionOptions.height} at ${this.conversionOptions.fps} FPS`;

    this.context = new ShareServiceContext({
      plugin: options.plugin,
      format,
      prettyFormat: prettifyFormat(format),
      defaultFileName: video.title,
      filePath: this.filePath,
      onProgress: this.onProgress,
      onCancel: this.cancel,
    });

    // Used for built-in plugins like save-to-disk
    for (const [key, value] of Object.entries(options.extras)) {
      (this.context as any)[key] = value;
    }

    setExportMenuItemState(true);
  }

  static addExport = (newExport: Export) => {
    Export.exportsMap.set(newExport.id, newExport);
    Export.events.emit('added', newExport.data);

    newExport.on('updated', state => Export.events.emit('updated', state));
  };

  static fromId(id: string) {
    return this.exportsMap.get(id);
  }

  get id() {
    return this.createdAt.toString();
  }

  get canPreviewExport() {
    return [Format.gif, Format.apng].includes(this.format) && this.finalFilePath !== undefined;
  }

  get finalFilePath() {
    const filePath = this.conversion?.convertedFilePath;

    // If Save To Disk plugin is used, open the file in the final destination, not the temp one
    return filePath && ((this.options.extras.targetFilePath as string) ?? filePath);
  }

  get data(): ExportState {
    return {
      title: this.title,
      titleWithFormat: `${this.title}.${this.format}`,
      description: this.description,
      canCopy: this.conversion?.canCopy ?? false,
      status: this.status,
      message: this.text,
      progress: this.percentage ?? 0,
      image: this.video.previewImage?.data,
      id: this.id,
      filePath: this.conversion?.convertedFilePath,
      error: this.error && {name: this.error.name, message: this.error.message, stack: this.error.stack},
      fileSize: this.conversion?.finalSize,
      disableOutputActions: this.areOutputActionsDisabled,
      canPreviewExport: this.canPreviewExport,
    };
  }

  filePath = async ({fileType}: {fileType?: Format} = {}) => {
    if (fileType) {
      this.areOutputActionsDisabled = true;
    }

    const format = fileType ?? this.format;

    this.conversion = Conversion.getOrCreate(this.video, format, this.conversionOptions);
    this.setupConversionListeners();

    return this.conversion.filePath();
  };

  start = async () => {
    const abortController = new AbortController();
    const {signal} = abortController;
    this.abortController = abortController;

    this.error = undefined;
    this.text = 'Loading…';
    this.context.isCanceled = false;

    try {
      const action: ServiceActionResult = this.options.service.action(this.context);

      signal.addEventListener(
        'abort',
        () => {
          // Share services can return a cancelable promise
          if (typeof action.cancel === 'function') {
            action.cancel();
          }
        },
        {once: true},
      );

      await action;

      // Once canceled, the export stays canceled whatever the outcome of the action is
      if (signal.aborted) {
        return;
      }

      this.status = ExportStatus.completed;
      this.text = 'Export completed';
      this.emit('updated', this.data);
    } catch (error) {
      if (!signal.aborted) {
        this.captureError(error as Error);
      }
    }
  };

  onProgress = (text: string, percentage: number) => {
    if (this.status !== ExportStatus.inProgress) {
      return;
    }

    this.text = text;
    this.percentage = percentage;
    this.emit('updated', this.data);
  };

  cancel = () => {
    this.status = ExportStatus.canceled;
    this.text = 'Export canceled';
    this.context.isCanceled = true;
    this.abortController?.abort();
    this.conversion?.cancel();
    this.emit('updated', this.data);
  };

  retry = () => {
    this.status = ExportStatus.inProgress;
    this.error = undefined;
    this.text = '';
    this.start();
    this.emit('updated', this.data);
  };

  private readonly captureError = (error: Error, fromConversion = false) => {
    if (isCancelError(error)) {
      this.text = 'Export canceled';
      this.status = ExportStatus.canceled;
    } else {
      this.text = 'Export failed';
      this.status = ExportStatus.failed;

      if (!this.error) {
        this.error = error;
        showError(error, fromConversion ? undefined : {plugin: this.options.plugin});
      }
    }

    this.emit('updated', this.data);
  };

  private readonly captureConversionError = (error: Error) => this.captureError(error, true);

  private readonly setupConversionListeners = () => {
    this.conversion?.once('file-size', () => this.emit('updated', this.data));

    this.conversion?.on('cancel', this.cancel);
    this.conversion?.on('progress', this.onProgress);
    this.conversion?.on('error', this.captureConversionError);
    this.conversion?.on('completed', this.cleanConversionListeners);
  };

  private readonly cleanConversionListeners = () => {
    this.conversion?.removeListener('cancel', this.cancel);
    this.conversion?.removeListener('progress', this.onProgress);
    this.conversion?.removeListener('error', this.captureConversionError);
  };
}

export const startExportDrag = async (sender: WebContents, id: string) => {
  const exportInstance = Export.exportsMap.get(id);
  const conversion = exportInstance?.conversion;

  if (conversion && (await conversion.filePathExists()) && exportInstance?.status === ExportStatus.completed) {
    const file = exportInstance.finalFilePath ?? conversion.convertedFilePath;

    if (file && !sender.isDestroyed()) {
      sender.startDrag({
        file,
        icon: await conversion.video.getDragIcon(conversion.options),
      });
    }
  }
};

export const createExport = async (
  {filePath, conversionOptions, format, plugins: pluginOptions}: CreateExportOptions,
  window: BrowserWindow | undefined,
) => {
  const video = Video.fromId(filePath);
  const extras: Record<string, any> = {
    appUrl: pluginOptions.share.app?.url,
  };

  if (!video) {
    return undefined;
  }

  if (pluginOptions.share.pluginName === '_saveToDisk') {
    const targetFilePath = await askForTargetFilePath(window, format, video.title);

    if (targetFilePath) {
      extras.targetFilePath = targetFilePath;
    } else {
      return undefined;
    }
  }

  const exportPlugin = plugins.sharePlugins.find(plugin => plugin.name === pluginOptions.share.pluginName);
  const exportService = exportPlugin?.shareServices.find(service => service.title === pluginOptions.share.serviceTitle);

  if (!exportPlugin || !exportService) {
    return undefined;
  }

  const newExport = new Export(
    video,
    format,
    conversionOptions,
    {
      plugin: exportPlugin,
      service: exportService,
      extras,
    },
    extras.targetFilePath && path.parse(extras.targetFilePath as string).name,
  );

  newExport.start();

  return newExport.id;
};

export const setUpExportsListeners = () => {
  app.on('before-quit', event => {
    if (Export.all.every(exp => exp.status !== ExportStatus.inProgress)) {
      return;
    }

    windowManager.exports?.open();
    app.focus({steal: true});

    const buttonIndex = dialog.showMessageBoxSync({
      type: 'question',
      buttons: ['Continue', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      message: 'Do you want to continue exporting?',
      detail: 'reKap is currently exporting files. If you quit, the export task will be canceled.',
    });

    if (buttonIndex === 0) {
      event.preventDefault();
    }
  });
};
