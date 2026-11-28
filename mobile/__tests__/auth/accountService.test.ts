import fs from 'fs';
import path from 'path';

import { AccountServiceNotConnectedError, login, register } from '../../src/auth/accountService';

describe('accountService (not connected)', () => {
  it('login throws the not-connected error with the fixed message', async () => {
    const err = await login({ email: 'a@b.co', password: 'secret-password-1' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AccountServiceNotConnectedError);
    expect((err as Error).message).toBe('Live sign-in is not connected yet.');
    expect((err as Error).message).not.toContain('secret-password-1');
  });

  it('register throws the not-connected error', async () => {
    await expect(register({ displayName: 'A', email: 'a@b.co', password: 'secret-password-1' })).rejects.toBeInstanceOf(
      AccountServiceNotConnectedError,
    );
  });

  it('makes no network call', async () => {
    const original = globalThis.fetch;
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      await login({ email: 'a@b.co', password: 'x' }).catch(() => undefined);
      await register({ displayName: 'A', email: 'a@b.co', password: 'x' }).catch(() => undefined);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('does not import the request core', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'auth', 'accountService.ts'), 'utf8');
    expect(source).not.toMatch(/^import .*services\/http/m);
  });
});
