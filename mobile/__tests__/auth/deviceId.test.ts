import { randomUUID } from 'expo-crypto';

import { failure, resetSecureStoreMock, secureStoreMock, store } from '../helpers/secureStoreMock';

jest.mock('expo-secure-store', () => require('../helpers/secureStoreMock').secureStoreMock);
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const randomUUIDMock = randomUUID as jest.Mock;
const KEY = 'pingit.device_id';
const GOOD = '3f0c7a52-5c5e-4d3a-9b1e-0a1b2c3d4e5f';
const OTHER = '9b2f6d10-1c2d-4e3f-8a4b-5c6d7e8f9a0b';

// Each test loads a fresh module so the in-module memo starts empty.
function load(): typeof import('../../src/auth/deviceId') {
  let mod!: typeof import('../../src/auth/deviceId');
  jest.isolateModules(() => {
    // A fresh registry would otherwise create a second copy of the in-memory store.
    jest.doMock('expo-secure-store', () => secureStoreMock);
    jest.doMock('expo-crypto', () => ({ randomUUID: randomUUIDMock }));
    mod = require('../../src/auth/deviceId');
  });
  return mod;
}

describe('getDeviceId', () => {
  beforeEach(() => {
    resetSecureStoreMock();
    randomUUIDMock.mockReset();
  });

  it('generates once, stores it with the accessibility option, and reuses it', async () => {
    randomUUIDMock.mockReturnValue(GOOD);
    const { getDeviceId } = load();
    await expect(getDeviceId()).resolves.toBe(GOOD);
    expect(secureStoreMock.setItemAsync).toHaveBeenCalledWith(KEY, GOOD, {
      keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    });
    await expect(getDeviceId()).resolves.toBe(GOOD);
    expect(randomUUIDMock).toHaveBeenCalledTimes(1);
    expect(secureStoreMock.getItemAsync).toHaveBeenCalledTimes(1); // memoised
  });

  it('reuses a valid stored value without generating', async () => {
    store.set(KEY, GOOD);
    const { getDeviceId } = load();
    await expect(getDeviceId()).resolves.toBe(GOOD);
    expect(randomUUIDMock).not.toHaveBeenCalled();
    expect(secureStoreMock.setItemAsync).not.toHaveBeenCalled();
  });

  it('regenerates when the stored value is malformed', async () => {
    store.set(KEY, 'not-a-uuid');
    randomUUIDMock.mockReturnValue(OTHER);
    const { getDeviceId } = load();
    await expect(getDeviceId()).resolves.toBe(OTHER);
    expect(store.get(KEY)).toBe(OTHER);
  });

  it('rejects a stored UUID that is not version 4', async () => {
    store.set(KEY, '3f0c7a52-5c5e-1d3a-9b1e-0a1b2c3d4e5f');
    randomUUIDMock.mockReturnValue(OTHER);
    const { getDeviceId } = load();
    await expect(getDeviceId()).resolves.toBe(OTHER);
  });

  it('throws, and stores nothing, when the generated value is not a UUIDv4', async () => {
    randomUUIDMock.mockReturnValue('definitely-not-valid');
    const { getDeviceId } = load();
    await expect(getDeviceId()).rejects.toThrow();
    expect(secureStoreMock.setItemAsync).not.toHaveBeenCalled();
  });

  it('is stable across concurrent calls', async () => {
    randomUUIDMock.mockReturnValue(GOOD);
    const { getDeviceId } = load();
    const ids = await Promise.all([getDeviceId(), getDeviceId(), getDeviceId()]);
    expect(ids).toEqual([GOOD, GOOD, GOOD]);
    expect(randomUUIDMock).toHaveBeenCalledTimes(1);
  });

  it('does not replace the id when the read fails', async () => {
    store.set(KEY, GOOD);
    failure.read = true;
    randomUUIDMock.mockReturnValue(OTHER);
    const { getDeviceId } = load();
    await expect(getDeviceId()).rejects.toThrow();
    expect(randomUUIDMock).not.toHaveBeenCalled();
    expect(store.get(KEY)).toBe(GOOD);
  });
});
