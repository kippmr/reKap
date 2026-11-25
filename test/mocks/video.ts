import {vi} from 'vitest';

const mocks = {
  open: vi.fn(),
  constructor: vi.fn(),
  getOrCreate: vi.fn(() => new Video()),
};

export default class Video {
  static getOrCreate = mocks.getOrCreate;
  openEditorWindow = mocks.open;

  constructor(...arguments_: any[]) {
    mocks.constructor(...arguments_);
  }

  static mocks = mocks;
}
