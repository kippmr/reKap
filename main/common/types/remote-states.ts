import {type App, type Format} from './base';
import {type ExportStatus} from './conversion-options';

// eslint-disable-next-line @typescript-eslint/ban-types
export type RemoteState<State = any, Actions extends Record<string, (...arguments_: any[]) => any> = {}> = {
  actions: Actions;
  state: State;
};

export type RemoteStateHook<Base extends RemoteState> =
  Base extends RemoteState<infer State, infer Actions>
    ? Actions & {
        state: State;
        isLoading: boolean;
        refreshState: () => void;
      }
    : never;

export type RemoteStateHandler<Base extends RemoteState> =
  Base extends RemoteState<infer State, infer Actions>
    ? (sendUpdate: (state: State, id?: string) => void) => {
        actions: {
          [Key in keyof Actions]: Actions[Key] extends (...arguments_: any[]) => any
            ? (id: string, ...arguments_: Parameters<Actions[Key]>) => void
            : never;
        };
        getState: (id: string) => State | undefined;
      }
    : never;

export type ExportOptionsPlugin = {
  title: string;
  pluginName: string;
  pluginPath: string;
  apps?: App[];
  lastUsed: number;
};

export type ExportOptionsFormat = {
  plugins: ExportOptionsPlugin[];
  format: Format;
  prettyFormat: string;
  lastUsed: number;
};

export type ExportOptionsEditService = {
  title: string;
  pluginName: string;
  pluginPath: string;
  hasConfig: boolean;
};

export type ExportOptions = {
  formats: ExportOptionsFormat[];
  editServices: ExportOptionsEditService[];
  fpsHistory: Record<Format, number>;
};

export type EditorOptionsRemoteState = RemoteState<
  ExportOptions,
  {
    updatePluginUsage: ({format, plugin}: {format: Format; plugin: string}) => void;
    updateFpsUsage: ({format, fps}: {format: Format; fps: number}) => void;
  }
>;

export type ExportState = {
  id: string;
  title: string;
  description: string;
  message: string;
  progress?: number;
  image?: string;
  filePath?: string;
  error?: {name?: string; message: string; stack?: string};
  fileSize?: string;
  status: ExportStatus;
  canCopy: boolean;
  disableOutputActions: boolean;
  canPreviewExport: boolean;
  titleWithFormat: string;
};

export type ExportsRemoteState = RemoteState<
  ExportState,
  {
    copy: () => void;
    cancel: () => void;
    retry: () => void;
    openInEditor: () => void;
    showInFolder: () => void;
  }
>;

export type ExportsListRemoteState = RemoteState<string[]>;
