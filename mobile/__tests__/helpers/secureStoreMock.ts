// In-memory stand-in for expo-secure-store, used through jest.mock in the auth tests.
export const store = new Map<string, string>();

export const failure = { read: false, write: false, delete: false };

export function resetSecureStoreMock() {
  store.clear();
  failure.read = false;
  failure.write = false;
  failure.delete = false;
  secureStoreMock.getItemAsync.mockClear();
  secureStoreMock.setItemAsync.mockClear();
  secureStoreMock.deleteItemAsync.mockClear();
}

export const secureStoreMock = {
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (key: string, _options?: unknown) => {
    if (failure.read) throw new Error(`native read failure for ${key}`);
    return store.get(key) ?? null;
  }),
  setItemAsync: jest.fn(async (key: string, value: string, _options?: unknown) => {
    if (failure.write) throw new Error(`native write failure for ${key}=${value}`);
    store.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string, _options?: unknown) => {
    if (failure.delete) throw new Error(`native delete failure for ${key}`);
    store.delete(key);
  }),
};
