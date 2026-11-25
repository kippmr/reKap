import {vi} from 'vitest';

const mocks: Record<string, any> = {};

const mockGet = vi.fn((key: string, defaultValue: any) => mocks[key] || defaultValue);

export const settings = {
  get: mockGet,
  set: vi.fn(),
  delete: vi.fn(),
  setMock(key: string, value: any) {
    mocks[key] = value;
  },
};
