import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useAuth } from '../../auth/AuthProvider';
import { scopeFor } from '../../auth/scope';
import type { Reminder, ReminderDraft } from '../../types/reminders';
import { createSqliteReminderStore, type ReminderStore } from './reminderStore';

/**
 * The reminder list the screens use.
 *
 * Persistent mode (`scope` given): the reminders of that scope are read from the local database and
 * every change is written there first. A scope is `guest` or a signed-in user id, and a reminder from
 * one scope is never visible in another. `scope: null` shows nothing and changes nothing.
 *
 * Memory mode (no `scope`): the list lives in memory only. Tests and previews use it.
 *
 * Demo fixtures (`initialReminders`) are never stored. They stay in memory and can be shown in any
 * persistent scope when the build enables them.
 *
 * `ready` is false until the reminders of the current scope have loaded. Notification reconciliation
 * waits for it, so a launch cannot cancel notifications for reminders that have not been read yet.
 */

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
}: {
  children: ReactNode;
  /** Demo fixtures, shown in memory only. */
  initialReminders?: readonly Reminder[];
  /** The data scope. Omit for memory mode. */
  scope?: string | null;
  /** Override for tests. Defaults to the app database. */
  store?: ReminderStore;
}) {
  const persistent = scope !== undefined;
  const key = persistent ? scope : MEMORY_SCOPE; // null means "show nothing"
  const reminderStore = useMemo<ReminderStore | null>(() => {
    if (!persistent) return null;
    return store ?? createSqliteReminderStore();
  }, [persistent, store]);

  const [demo, setDemo] = useState<readonly Reminder[]>(initialReminders);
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
    if (persistent && scope === null) return [];
    const userList = ready && loaded.scope === key ? (loaded.list ?? []) : [];
    return [...userList, ...demo];
  }, [persistent, scope, ready, loaded, key, demo]);

  /** Applies a change to a user reminder, persisting it first. Other scopes are never touched. */
  const changeUser = useCallback(
    (id: string, change: (reminder: Reminder) => Reminder | null) => {
      const current = loadedRef.current;
      if (key === null || current.scope !== key || !current.list) return;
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
    [key, persistent, reminderStore, scope],
  );

  const addReminder = useCallback(
    (draft: ReminderDraft) => {
      if (!ready || key === null) return;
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
    [key, persistent, ready, reminderStore, scope],
  );

  const toggleCompleted = useCallback(
    (id: string) => {
      if (demo.some((r) => r.id === id)) {
        setDemo((current) => current.map((r) => (r.id === id ? { ...r, completed: !r.completed } : r)));
        return;
      }
      changeUser(id, (r) => ({ ...r, completed: !r.completed }));
    },
    [demo, changeUser],
  );

  const completeReminder = useCallback(
    (id: string) => {
      if (demo.some((r) => r.id === id)) {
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
    [demo, changeUser],
  );

  const deleteReminder = useCallback(
    (id: string) => {
      if (demo.some((r) => r.id === id)) {
        setDemo((current) => current.filter((r) => r.id !== id));
        return;
      }
      changeUser(id, () => null);
    },
    [demo, changeUser],
  );

  const updateDueAt = useCallback(
    (id: string, dueAt: string | null) => {
      if (demo.some((r) => r.id === id)) {
        setDemo((current) => current.map((r) => (r.id === id ? { ...r, dueAt } : r)));
        return;
      }
      changeUser(id, (r) => (r.dueAt === dueAt ? r : { ...r, dueAt }));
    },
    [demo, changeUser],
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
  // Hidden (null) until the first resolved state. Later loading or unreachable states keep the scope.
  // Derived state: the scope is stored when it changes, during render, so no effect sets state.
  const [scope, setScope] = useState<string | null>(null);
  if (next !== undefined && next !== scope) setScope(next);
  return (
    <RemindersProvider initialReminders={initialReminders} scope={scope}>
      {children}
    </RemindersProvider>
  );
}

export function useReminders(): RemindersContextValue {
  const context = useContext(RemindersContext);
  if (!context) throw new Error('useReminders must be used inside RemindersProvider.');
  return context;
}
