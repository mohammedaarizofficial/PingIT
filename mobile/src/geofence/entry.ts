import { notifyGeofenceReminderEntered } from '../notifications';
import { createSqliteReminderStore } from '../features/reminders/reminderStore';
import { getDatabase, type Db } from '../storage/database';
import type { Reminder } from '../types/reminders';

import { isMonitorableLocationReminder } from '../places/reminderPlaces';
import { recordDiagnostic } from './diagnostics';
import { loadStoredRegions, readActiveScope } from './store';

/**
 * Handles one region entry, from the background task or a foreground check. It runs without React, so it works on
 * a headless launch.
 *
 * Steps: resolve the region from SQLite, take the scope the regions belong to, re-read each linked reminder's
 * CURRENT state (status, completion, snooze), then deliver through `notifyGeofenceReminderEntered`. That handler
 * applies the per-reminder cooldown, so a second entry within the window does not notify again.
 *
 * Privacy: this path uses no coordinates. It does no place discovery and makes no network request. Diagnostics hold
 * fixed codes only.
 */

export type EntryOutcome = {
  status: 'delivered' | 'no-match' | 'unknown-region' | 'no-scope';
  delivered: number;
  skipped: number;
};

export type EntryDeps = {
  getDb?: () => Promise<Db>;
  loadReminders?: (scope: string) => Promise<Reminder[]>;
  notify?: typeof notifyGeofenceReminderEntered;
  now?: () => number;
};

const EMPTY: Omit<EntryOutcome, 'status'> = { delivered: 0, skipped: 0 };

export async function handleRegionEntry(regionId: string, deps: EntryDeps = {}): Promise<EntryOutcome> {
  const db = await (deps.getDb ?? getDatabase)();
  const region = (await loadStoredRegions(db)).find((r) => r.id === regionId);
  if (!region) {
    // An obsolete region (removed since the OS was told) is not an error. Nothing is delivered.
    recordDiagnostic('unknown-region');
    return { status: 'unknown-region', ...EMPTY };
  }

  const scope = await readActiveScope(db);
  if (scope === null) {
    recordDiagnostic('no-scope');
    return { status: 'no-scope', ...EMPTY };
  }

  const loadReminders = deps.loadReminders ?? ((s: string) => createSqliteReminderStore().list(s));
  const reminders = await loadReminders(scope);
  const byId = new Map(reminders.map((r) => [r.id, r] as const));
  const now = (deps.now ?? Date.now)();
  const notify = deps.notify ?? notifyGeofenceReminderEntered;

  let delivered = 0;
  let skipped = 0;
  for (const reminderId of region.reminderIds) {
    const reminder = byId.get(reminderId);
    // Re-checked now, not when the region was planned: a reminder may have been completed or snoozed since.
    const eligible =
      reminder !== undefined &&
      isMonitorableLocationReminder(reminder, now) &&
      (reminder.placeCategories ?? []).some((c) => region.categories.includes(c));
    if (!eligible) {
      skipped += 1;
      continue;
    }
    const outcome = await notify(reminderId, region.placeId, { reminders, scope });
    if (outcome.status === 'delivered') delivered += 1;
    else skipped += 1;
  }

  if (delivered === 0) recordDiagnostic('nothing-delivered');
  return { status: delivered > 0 ? 'delivered' : 'no-match', delivered, skipped };
}
