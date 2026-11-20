import type {Format} from '../common/types';
import type {Schema} from '../utils/ajv';
import type {EditServiceContext, RecordServiceContext, ShareServiceContext} from './service-context';

// An action may return a promise with a `.cancel()` method, which is called when the export is canceled
export type ServiceActionResult = PromiseLike<void> & {cancel?: () => void};

export type Service<Config = any> = {
  title: string;
  configDescription?: string;
  config?: {[P in keyof Config]: Schema};
};

export type ShareService<Config = any> = {
  formats: Format[];
  action: (context: ShareServiceContext) => ServiceActionResult;
} & Service<Config>;

export type EditService<Config = any> = {
  action: (context: EditServiceContext) => ServiceActionResult;
} & Service<Config>;

export type RecordServiceHook = 'willStartRecording' | 'didStartRecording' | 'didStopRecording';

export type RecordService<Config = any> = Service<Config> &
  Record<RecordServiceHook, ((context: RecordServiceContext<any>) => PromiseLike<void>) | undefined> & {
    willEnable?: () => PromiseLike<boolean>;
    cleanUp?: (persistedState: Record<string, unknown>) => void;
  };
