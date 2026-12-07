import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useAuth } from '../../auth/AuthProvider';
import { scopeFor } from '../../auth/scope';
import type { Reminder, ReminderDraft } from '../../types/reminders';
import { createSqliteReminderStore, type ReminderStore } from './reminderStore';

/**
 * The reminder list the screens use.
 *
 * Experience (who may see what):
 * - `guest`: the local guest list and the demo fixtures.
 * - `account`: only the signed-in account's own reminders. Demo fixtures are never shown.
 * - `hidden`: nothing is shown and nothing can be changed (pending logout, or no resolved session).
 *   An explicit `hidden` or `account` never falls back to guest.
 *
 * Persistent mode (`scope` given): the reminders of that scope are read from the local database and
 * every change is written there first. A scope is `guest` or a signed-in user id, and a reminder from
 * one scope is never visible in another. `scope: null` is hidden.
 *
 * Memory mode (no `scope`): the list lives in memory only. With no explicit experience it is the guest
 * experience, so tests and previews see the demo fixtures.
 *
 * Demo fixtures (`initialReminders`) are never stored or synced. They live in memory. Their edits last
 * for the current guest session and reset to the original fixtures when `sessionId` changes (sign-out).
 *
 * `ready` is false until the reminders of the current scope have loaded. Notification reconciliation
 * waits for it, so a launch cannot cancel notifications for reminders that have not been read yet.
 */

export type RemindersExperience = 'guest' | 'account' | 'hidden';

/** The experience a persistent scope gets by default: guest, an account, or hidden (null). */
export function experienceFor(scope: string | null): RemindersExperience {
  if (scope === null) return 'hidden';
  return scope === 'guest' ? 'guest' : 'account';
}

const MEMORY_SCOPE = '\u0000memory';

type RemindersContextValue = {
  reminders: readonly Reminder[];
  /** True once the reminders for the current scope are loaded (always true in memory mode). */
  ready: boolean;
  addReminder: (draft: ReminderDraft) => void;
  toggleCompleted: (id: string) => void;
  /** Idempotent: completing an already-completed reminder changes nothing. */
  completeReminder: (id: string) => void;
  /** Removes the reminder from the scope. Its notifications are cancelled on the next reconcile. */
  deleteReminder: (id: string) => void;
  /** Changes the due time (`YYYY-MM-DDTHH:mm`, or null for none). Validation is the caller's job. */
  updateDueAt: (id: string, dueAt: string | null) => void;
};

const RemindersContext = createContext<RemindersContextValue | null>(null);

type Loaded = { scope: string; list: Reminder[] | null };

let idCounter = 0;
/** A reminder id that is unique across restarts (no counter reset to `user-1`). */
function newReminderId(): string {
  idCounter += 1;
  return `r-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function RemindersProvider({
  children,
  initialReminders = [],
  scope,
  store,
  experience,
  sessionId = 0,
}: {
  children: ReactNode;
  /** Demo fixtures, shown in memory only, and only in the guest experience. */
  initialReminders?: readonly Reminder[];
  /** The data scope. Omit for memory mode. */
  scope?: string | null;
  /** Override for tests. Defaults to the app database. */
  store?: ReminderStore;
  /** Who is looking. Defaults to the experience of `scope` (guest in memory mode). */
  experience?: RemindersExperience;
  /** Changes when the user signs out. A change resets the demo fixtures to their originals. */
  sessionId?: number;
}) {
  const persistent = scope !== undefined;
  const resolved: RemindersExperience = experience ?? (scope === undefined ? 'guest' : experienceFor(scope));
  const key = persistent ? scope : MEMORY_SCOPE; // null means "show nothing"
  const reminderStore = useMemo<ReminderStore | null>(() => {
    if (!persistent) return null;
    return store ?? createSqliteReminderStore();
  }, [persistent, store]);

  const [demo, setDemo] = useState<readonly Reminder[]>(initialReminders);
  const [demoSession, setDemoSession] = useState(sessionId);
  if (sessionId !== demoSession) {
    // Sign-out: the demo fixtures return to their originals. Derived state, set during render.
    setDemoSession(sessionId);
    setDemo(initialReminders);
  }
  const [loaded, setLoaded] = useState<Loaded>({ scope: MEMORY_SCOPE, list: [] });
  const loadedRef = useRef(loaded);
  useEffect(() => {
    loadedRef.current = loaded;
  }, [loaded]);

  useEffect(() => {
    if (!persistent || scope === null || scope === undefined || !reminderStore) return;
    let cancelled = false;
    reminderStore
      .list(scope)
      .then((list) => {
        if (!cancelled) setLoaded({ scope, list });
      })
      .catch(() => {
        // A failed read leaves the list not ready. Nothing is shown or scheduled from a guess.
        if (!cancelled) setLoaded({ scope, list: null });
      });
    return () => {
      cancelled = true;
    };
  }, [persistent, scope, reminderStore]);

  const ready = !persistent || scope === null || (loaded.scope === scope && loaded.list !== null);
  // Memoised: consumers (notification sync) depend on this array's identity.
  const visible = useMemo<readonly Reminder[]>(() => {
    if (resolved === 'hidden' || (persistent && scope === null)) return [];
    const userList = ready && loaded.scope === key ? (loaded.list ?? []) : [];
    return resolved === 'guest' ? [...userList, ...demo] : userList;
  }, [resolved, persistent, scope, ready, loaded, key, demo]);

  /** Applies a change to a user reminder, persisting it first. Other scopes are never touched. */
  const changeUser = useCallback(
    (id: string, change: (reminder: Reminder) => Reminder | null) => {
      const current = loadedRef.current;
      if (resolved === 'hidden' || key === null || current.scope !== key || !current.list) return;
      const target = current.list.find((r) => r.id === id);
      if (!target) return;
      const next = change(target);
      if (next === target) return; // nothing changed: nothing to write
      const apply = (value: Reminder | null) =>
        setLoaded((prev) => {
          if (prev.scope !== key || !prev.list) return prev;
          const list =
            value === null
              ? prev.list.filter((r) => r.id !== id)
              : prev.list.map((r) => (r.id === id ? value : r));
          return { ...prev, list };
        });
      if (!persistent || !reminderStore || scope === null || scope === undefined) {
        apply(next);
        return;
      }
      const write = next === null ? reminderStore.remove(scope, id) : reminderStore.update(scope, next);
      write.then(() => apply(next)).catch(() => undefined); // a failed write leaves the list as it was
    },
    [resolved, key, persistent, reminderStore, scope],
  );

  const addReminder = useCallback(
    (draft: ReminderDraft) => {
      if (!ready || key === null || resolved === 'hidden') return;
      const reminder: Reminder = {
        id: newReminderId(),
        title: draft.title,
        description: draft.description,
        dueAt: draft.dueAt,
        completed: false,
        source: 'user',
      };
      const commit = () =>
        setLoaded((prev) => (prev.scope === key && prev.list ? { ...prev, list: [reminder, ...prev.list] } : prev));
      if (!persistent || !reminderStore || scope === null || scope === undefined) {
        setLoaded((prev) => ({ ...prev, scope: key, list: [reminder, ...(prev.list ?? [])] }));
        return;
      }
      reminderStore
        .insert(scope, reminder, Date.now())
        .then(commit)
        .catch(() => undefined);
    },
    [key, persistent, ready, reminderStore, resolved, scope],
  );

  // Demo rows can only be changed while they are visible (the guest experience). Their edits are in memory.
  const isVisibleDemo = useCallback(
    (id: string) => resolved === 'guest' && demo.some((r) => r.id === id),
    [resolved, demo],
  );

  const toggleCompleted = useCallback(
    (id: string) => {
      if (isVisibleDemo(id)) {
        setDemo((current) => current.map((r) => (r.id === id ? { ...r, completed: !r.completed } : r)));
        return;
      }
      changeUser(id, (r) => ({ ...r, completed: !r.completed }));
    },
    [isVisibleDemo, changeUser],
  );

  const completeReminder = useCallback(
    (id: string) => {
      if (isVisibleDemo(id)) {
        // Returns the same array when nothing changes, so consumers keep their reference.
        setDemo((current) =>
          current.some((r) => r.id === id && !r.completed)
            ? current.map((r) => (r.id === id ? { ...r, completed: true } : r))
            : current,
        );
        return;
      }
      changeUser(id, (r) => (r.completed ? r : { ...r, completed: true }));
    },
    [isVisibleDemo, changeUser],
  );

  const deleteReminder = useCallback(
    (id: string) => {
      if (isVisibleDemo(id)) {
        setDemo((current) => current.filter((r) => r.id !== id));
        return;
      }
      changeUser(id, () => null);
    },
    [isVisibleDemo, changeUser],
  );

  const updateDueAt = useCallback(
    (id: string, dueAt: string | null) => {
      if (isVisibleDemo(id)) {
        setDemo((current) => current.map((r) => (r.id === id ? { ...r, dueAt } : r)));
        return;
      }
      changeUser(id, (r) => (r.dueAt === dueAt ? r : { ...r, dueAt }));
    },
    [isVisibleDemo, changeUser],
  );

  const value = useMemo(
    () => ({
      reminders: visible,
      ready,
      addReminder,
      toggleCompleted,
      completeReminder,
      deleteReminder,
      updateDueAt,
    }),
    [visible, ready, addReminder, toggleCompleted, completeReminder, deleteReminder, updateDueAt],
  );
  return <RemindersContext.Provider value={value}>{children}</RemindersContext.Provider>;
}

/**
 * The app's reminder list, scoped to the current account. A pending logout shows nothing. While the
 * session is loading or unreachable, the previous scope is kept. Must sit inside `AuthProvider`.
 *
 * A transition into the guest scope from an account, or from a pending logout, is a sign-out. It advances
 * `sessionId`, which resets the demo fixtures.
 */
export function ScopedRemindersProvider({
  children,
  initialReminders = [],
}: {
  children: ReactNode;
  initialReminders?: readonly Reminder[];
}) {
  const { status, user } = useAuth();
  const next = scopeFor(status, user?.id);
  // Null (hidden) until the first resolved state. Later loading or unreachable states keep the scope.
  // Derived state: stored during render when it changes, so no effect sets state.
  const [current, setCurrent] = useState<{ scope: string | null; session: number }>({ scope: null, session: 0 });
  if (next !== undefined && next !== current.scope) {
    const signedOut = next === 'guest' && current.scope !== 'guest';
    setCurrent({ scope: next, session: signedOut ? current.session + 1 : current.session });
  }
  return (
    <RemindersProvider
      initialReminders={initialReminders}
      scope={current.scope}
      experience={experienceFor(current.scope)}
      sessionId={current.session}
    >
      {children}
    </RemindersProvider>
  );
}

export function useReminders(): RemindersContextValue {
  const context = useContext(RemindersContext);
  if (!context) throw new Error('useReminders must be used inside RemindersProvider.');
  return context;
}
