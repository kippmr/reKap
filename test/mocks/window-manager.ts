import {vi} from 'vitest';

import * as dialogManager from './dialog';

export class MockWindowManager {
  editor = {
    open: vi.fn(),
    areAnyBlocking: () => false,
  };

  dialog = {
    open: dialogManager.showDialog,
    ...dialogManager,
  };
}

export const windowManager = new MockWindowManager();
