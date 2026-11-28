import * as SecureStore from 'expo-secure-store';

/**
 * Thin wrappers over expo-secure-store. Every entry is stored with
 * WHEN_UNLOCKED_THIS_DEVICE_ONLY (not backed up, not migrated to another device).
 * Failures are reported with a fixed message: never the key, the value or the
 * underlying exception text.
 */
export class SecureStorageError extends Error {
  constructor() {
    super('Secure storage is unavailable.');
    this.name = 'SecureStorageError';
  }
}

const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function readSecure(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key, options);
  } catch {
    throw new SecureStorageError();
  }
}

export async function writeSecure(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value, options);
  } catch {
    throw new SecureStorageError();
  }
}

export async function deleteSecure(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key, options);
  } catch {
    throw new SecureStorageError();
  }
}
