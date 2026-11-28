import { randomUUID } from 'expo-crypto';

import { readSecure, writeSecure } from './secureStorage';

const DEVICE_ID_KEY = 'pingit.device_id';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let memo: string | null = null;
let pending: Promise<string> | null = null;

async function load(): Promise<string> {
  const stored = await readSecure(DEVICE_ID_KEY);
  if (stored && UUID_V4.test(stored)) return stored;
  const generated = randomUUID();
  if (!UUID_V4.test(generated)) throw new Error('Could not generate a valid device id.');
  await writeSecure(DEVICE_ID_KEY, generated);
  return generated;
}

/**
 * Per-install UUIDv4, created once and reused for every request. It is never rotated
 * on logout. A failed read is propagated (never replaced by a new id).
 */
export function getDeviceId(): Promise<string> {
  if (memo) return Promise.resolve(memo);
  if (!pending) {
    pending = load()
      .then((id) => {
        memo = id;
        return id;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}
