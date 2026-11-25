import type {PartialDeep, Writable} from 'type-fest';

import type {Plugins} from '../../main/plugins';

export const plugins: PartialDeep<Writable<Plugins>> = {
  recordingPlugins: [],
  sharePlugins: [],
  editPlugins: [],
};
