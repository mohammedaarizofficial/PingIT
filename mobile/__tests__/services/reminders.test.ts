import { ApiError } from '../../src/services/http';
import { createAccountWriter, type AccountWriter } from '../../src/services/reminders';
import { accountWallClockToInstant } from '../../src/sync/mapping';
import type { Reminder } from '../../src/types/reminders';
import { createFakeReminderApi } from '../helpers/fakeReminderApi';

// Writes go through the real write service against the fake backend. The fake enforces the contract:
// lock_version checks (409), time reminders need scheduled_at (422), a cancelled reminder cannot be
// completed (409).

const TZ = 'Europe/Berlin';

function setup(timeZone = TZ) {
  const api = createFakeReminderApi();
  const spy = jest.fn(api.request);
  const writer: AccountWriter = createAccountWriter({ scope: 'user-a', request: spy as typeof api.request, timeZone });
  return { api, spy, writer };
}

/** A synced reminder as the write service returns it: a real server id and lock version. */
async function created(writer: AccountWriter, title = 'Call the bank', dueAt = '2026-12-09T10:30'): Promise<Reminder> {
  const result = await writer.create({ title, description: '', dueAt });
  if (!result.ok || !result.reminder) throw new Error(`create failed: ${result.ok ? 'no reminder' : result.failure}`);
  return result.reminder;
}

describe('create', () => {
  it('sends the account-local time as a UTC instant with an explicit Z, and stores the server reminder', async () => {
    const { spy, writer } = setup();

    const reminder = await created(writer);

    expect(spy).toHaveBeenCalledWith('/api/v1/reminders', {
      method: 'POST',
      body: { task: 'Call the bank', notes: null, trigger_type: 'time', scheduled_at: '2026-12-09T09:30:00.000Z' },
    });
    expect(reminder).toMatchObject({
      id: expect.stringMatching(/^srv-/),
      title: 'Call the bank',
      dueAt: '2026-12-09T10:30',
      lockVersion: 1,
      triggerType: 'time',
      status: 'active',
    });
  });

  it('uses the account timezone, not the device timezone', async () => {
    const { spy, writer } = setup('Asia/Tokyo');

    await created(writer, 'Tokyo item', '2026-12-09T10:30');

    expect(spy.mock.calls[0][1]).toMatchObject({ body: { scheduled_at: '2026-12-09T01:30:00.000Z' } });
  });

  it('refuses an undated reminder before any request, because the backend needs a time', async () => {
    const { spy, writer } = setup();

    await expect(writer.create({ title: 'No time', description: '', dueAt: null })).resolves.toEqual({
      ok: false,
      failure: 'due_time_required',
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses an invalid date before any request', async () => {
    const { spy, writer } = setup();

    for (const dueAt of ['2026-02-30T10:00', '2026-13-01T10:00', 'tomorrow', '2026-03-29T02:30']) {
      await expect(writer.create({ title: 'x', description: '', dueAt })).resolves.toEqual({
        ok: false,
        failure: 'invalid_date',
      });
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('maps a server 422 to a validation failure', async () => {
    const { writer } = setup();
    // The fake refuses a missing title with 422.
    await expect(writer.create({ title: '', description: '', dueAt: '2026-12-09T10:30' })).resolves.toEqual({
      ok: false,
      failure: 'validation',
    });
  });

  it('maps offline and unauthorised responses without throwing', async () => {
    const offline = createAccountWriter({
      scope: 'user-a',
      timeZone: TZ,
      request: async () => {
        throw new ApiError('network', 'Could not reach the server.');
      },
    });
    await expect(offline.create({ title: 'x', description: '', dueAt: '2026-12-09T10:30' })).resolves.toEqual({
      ok: false,
      failure: 'offline',
    });

    const expired = createAccountWriter({
      scope: 'user-a',
      timeZone: TZ,
      request: async () => {
        throw new ApiError('unauthorized', 'Authentication failed.', { status: 401 });
      },
    });
    await expect(expired.create({ title: 'x', description: '', dueAt: '2026-12-09T10:30' })).resolves.toEqual({
      ok: false,
      failure: 'unauthorized',
    });
  });

  it('refuses a response that is not a reminder', async () => {
    const writer = createAccountWriter({ scope: 'user-a', timeZone: TZ, request: async () => ({ nope: true }) as never });
    await expect(writer.create({ title: 'x', description: '', dueAt: '2026-12-09T10:30' })).resolves.toEqual({
      ok: false,
      failure: 'invalid_response',
    });
  });
});

describe('update', () => {
  it('sends the lock version and the instant, and returns the new server version', async () => {
    const { spy, writer } = setup();
    const reminder = await created(writer);

    const result = await writer.update(reminder, { title: 'Renamed', description: 'Bring card', dueAt: '2026-12-09T11:00' });

    expect(spy).toHaveBeenLastCalledWith(`/api/v1/reminders/${reminder.id}`, {
      method: 'PATCH',
      body: {
        lock_version: 1,
        task: 'Renamed',
        notes: 'Bring card',
        scheduled_at: '2026-12-09T10:00:00.000Z',
      },
    });
    expect(result).toMatchObject({ ok: true, reminder: { title: 'Renamed', lockVersion: 2 } });
  });

  it('returns a conflict and writes nothing when the server version has moved on', async () => {
    const { api, writer } = setup();
    const reminder = await created(writer);
    api.bumpVersion(reminder.id);

    await expect(writer.update(reminder, { title: 'Late edit', description: '', dueAt: '2026-12-09T10:30' })).resolves.toEqual({
      ok: false,
      failure: 'conflict',
    });
    expect(api.serverRows()[0]).toMatchObject({ task: 'Call the bank', lock_version: 2 });
  });

  it('refuses a reminder that has no server identity, without a request', async () => {
    const { spy, writer } = setup();
    const local: Reminder = { id: 'r-local', title: 'Local', description: '', dueAt: null, completed: false, source: 'user' };

    await expect(writer.update(local, { title: 'x', description: '', dueAt: '2026-12-09T10:30' })).resolves.toEqual({
      ok: false,
      failure: 'not_synced',
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses to remove the due time of a time reminder', async () => {
    const { spy, writer } = setup();
    const reminder = await created(writer);
    spy.mockClear();

    await expect(writer.update(reminder, { title: 'x', description: '', dueAt: null })).resolves.toEqual({
      ok: false,
      failure: 'due_time_required',
    });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('complete, snooze and delete', () => {
  it('completes an active reminder on the server and returns its completed form', async () => {
    const { writer } = setup();
    const reminder = await created(writer);

    const result = await writer.complete(reminder);

    expect(result).toMatchObject({ ok: true, reminder: { completed: true, status: 'completed', lockVersion: 2 } });
  });

  it('does not send a request to complete an already completed reminder', async () => {
    const { spy, writer } = setup();
    const reminder = await created(writer);
    const done = await writer.complete(reminder);
    spy.mockClear();

    await writer.complete(done.ok && done.reminder ? done.reminder : reminder);

    expect(spy).not.toHaveBeenCalled();
  });

  it('snoozes with the instant and the lock version, and returns the new version', async () => {
    const { spy, writer } = setup();
    const reminder = await created(writer);

    const result = await writer.snooze(reminder, '2026-12-09T11:00');

    expect(spy).toHaveBeenLastCalledWith(`/api/v1/reminders/${reminder.id}/snooze`, {
      method: 'POST',
      body: { snooze_until: '2026-12-09T10:00:00.000Z', lock_version: 1 },
    });
    expect(result).toMatchObject({ ok: true, reminder: { snoozeUntil: '2026-12-09T10:00:00.000Z', lockVersion: 2 } });
  });

  it('deletes with the lock version in the query, and reports success without a reminder', async () => {
    const { api, spy, writer } = setup();
    const reminder = await created(writer);

    const result = await writer.remove(reminder);

    expect(spy).toHaveBeenLastCalledWith(`/api/v1/reminders/${reminder.id}?lock_version=1`, { method: 'DELETE' });
    expect(result).toEqual({ ok: true, reminder: null });
    expect(api.serverRows()).toEqual([]);
  });

  it('a stale delete is a conflict, and the server keeps the reminder', async () => {
    const { api, writer } = setup();
    const reminder = await created(writer);
    api.bumpVersion(reminder.id);

    await expect(writer.remove(reminder)).resolves.toEqual({ ok: false, failure: 'conflict' });
    expect(api.serverRows()).toHaveLength(1);
  });
});

describe('wall-clock to UTC conversion', () => {
  it('converts a winter time in the account timezone', () => {
    expect(accountWallClockToInstant('2026-12-09T10:30', 'Europe/Berlin')).toEqual({
      ok: true,
      value: '2026-12-09T09:30:00.000Z',
    });
  });

  it('converts a summer time (daylight saving) to the summer offset', () => {
    expect(accountWallClockToInstant('2026-07-01T14:00', 'Europe/Berlin')).toEqual({
      ok: true,
      value: '2026-07-01T12:00:00.000Z',
    });
  });

  it('accepts the first valid local time after the spring-forward gap', () => {
    expect(accountWallClockToInstant('2026-03-29T03:30', 'Europe/Berlin')).toEqual({
      ok: true,
      value: '2026-03-29T01:30:00.000Z',
    });
  });

  it('refuses a local time inside the spring-forward gap, which does not exist', () => {
    expect(accountWallClockToInstant('2026-03-29T02:30', 'Europe/Berlin')).toEqual({
      ok: false,
      reason: 'invalid_timestamp',
    });
  });

  it('resolves a repeated local time (fall-back) to the earlier instant, deterministically', () => {
    // 02:30 happens twice on 2026-10-25 in Berlin: once at +02:00 and again at +01:00. The first is kept.
    expect(accountWallClockToInstant('2026-10-25T02:30', 'Europe/Berlin')).toEqual({
      ok: true,
      value: '2026-10-25T00:30:00.000Z',
    });
  });

  it('crosses a day boundary in the account timezone', () => {
    expect(accountWallClockToInstant('2027-01-01T00:30', 'Asia/Tokyo')).toEqual({
      ok: true,
      value: '2026-12-31T15:30:00.000Z',
    });
  });

  it('refuses impossible calendar values and invalid timezones', () => {
    expect(accountWallClockToInstant('2026-02-29T10:00', 'Europe/Berlin').ok).toBe(false);
    expect(accountWallClockToInstant('2026-12-09T24:00', 'Europe/Berlin').ok).toBe(false);
    expect(accountWallClockToInstant('2026-12-09 10:30', 'Europe/Berlin').ok).toBe(false);
    expect(accountWallClockToInstant('2026-12-09T10:30', 'Mars/Olympus')).toEqual({ ok: false, reason: 'invalid_timezone' });
  });
});
