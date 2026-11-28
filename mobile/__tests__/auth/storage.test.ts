import fs from 'fs';
import path from 'path';

import { SecureStorageError, readSecure, writeSecure } from '../../src/auth/secureStorage';
import { clearSessionToken, getSessionToken, setSessionToken } from '../../src/auth/tokenStore';
import { failure, resetSecureStoreMock, secureStoreMock, store } from '../helpers/secureStoreMock';

jest.mock('expo-secure-store', () => require('../helpers/secureStoreMock').secureStoreMock);

const OPTIONS = { keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' };

describe('token store', () => {
  beforeEach(resetSecureStoreMock);

  it('stores the token under pingit.session_token with the accessibility option', async () => {
    await setSessionToken('tok-123');
    expect(secureStoreMock.setItemAsync).toHaveBeenCalledWith('pingit.session_token', 'tok-123', OPTIONS);
    expect([...store.keys()]).toEqual(['pingit.session_token']);
  });

  it('reads with the same option and returns null when nothing is stored', async () => {
    await expect(getSessionToken()).resolves.toBeNull();
    expect(secureStoreMock.getItemAsync).toHaveBeenCalledWith('pingit.session_token', OPTIONS);
    await setSessionToken('tok-123');
    await expect(getSessionToken()).resolves.toBe('tok-123');
  });

  it('clears the token', async () => {
    await setSessionToken('tok-123');
    await clearSessionToken();
    expect(secureStoreMock.deleteItemAsync).toHaveBeenCalledWith('pingit.session_token', OPTIONS);
    await expect(getSessionToken()).resolves.toBeNull();
  });

  it.each(['', '   '])('rejects an empty token (%j)', async (token) => {
    await expect(setSessionToken(token)).rejects.toThrow();
    expect(secureStoreMock.setItemAsync).not.toHaveBeenCalled();
  });

  it('does not use AsyncStorage anywhere in the auth sources', () => {
    const dir = path.join(__dirname, '..', '..', 'src', 'auth');
    for (const file of fs.readdirSync(dir)) {
      expect(fs.readFileSync(path.join(dir, file), 'utf8')).not.toMatch(/async-storage/i);
    }
  });
});

describe('secure storage errors', () => {
  beforeEach(resetSecureStoreMock);

  it('uses a fixed message that never contains the key, value or native text', async () => {
    failure.read = true;
    failure.write = true;
    const read = await readSecure('pingit.session_token').catch((e: unknown) => e);
    const write = await writeSecure('pingit.session_token', 'tok-SECRET').catch((e: unknown) => e);
    for (const err of [read, write]) {
      expect(err).toBeInstanceOf(SecureStorageError);
      const text = `${(err as Error).message} ${JSON.stringify(err)}`;
      expect(text).not.toContain('pingit');
      expect(text).not.toContain('tok-SECRET');
      expect(text).not.toContain('native');
    }
  });
});
