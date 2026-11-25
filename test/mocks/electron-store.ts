import {vi} from 'vitest';

const mocks: Record<string, any> = {};
const store: Record<string, any> = {};

const getMock = vi.fn((key: string, defaultValue: any) => mocks[key] ?? store[key] ?? defaultValue);

const setMock = vi.fn((key: string, value: any) => {
  store[key] = value;
});

const deleteMock = vi.fn((key: string) => {
  delete store[key];
});

const clearMock = vi.fn(() => {
  for (const key of Object.keys(store)) {
    delete store[key];
  }
});

export default class Store {
  get = getMock;
  set = setMock;
  delete = deleteMock;
  clear = clearMock;

  get store() {
    return {
      ...store,
      ...mocks,
    };
  }

  static mockGet = (key: string, result: any) => {
    mocks[key] = result;
  };

  static clearMocks = () => {
    for (const key of Object.keys(mocks)) {
      delete mocks[key];
    }
  };

  static mocks = {
    get: getMock,
    set: setMock,
    delete: deleteMock,
    clear: clearMock,
  };
}
