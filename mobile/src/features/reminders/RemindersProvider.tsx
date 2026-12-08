import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useAuth } from '../../auth/AuthProvider';
import { scopeFor } from '../../auth/scope';
import { createAccountWriter, type AccountWriter, type WriteFailure, type WriteResult } from '../../services/reminders';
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
 * Persistent mode (`scope` given): the reminders of that scope are read from the local database. A scope
 * is `guest` or a signed-in user id, and a reminder from one scope is never visible in another. `scope:
 * null` is hidden.
 *
 * Account writes (M2.6): for a signed-in account, every create, edit, completion, snooze and delete goes
 * to the backend first, through `writer`. SQLite is changed only after the server confirms the write, and
 * the row stored is the server's reminder (its id, lock version and fields). A refused or failed write
 * leaves SQLite and the list exactly as they were, and sets `writeFailure` for that account. There is no
 * offline queue.
 *
 * Account rules (M2.7): an account reminder needs a due time, and a completed account reminder cannot be
 * reopened, because the backend has no such operation. Guest behaviour for both is unchanged.
 *
 * Guest writes stay local, and demo fixtures stay in memory. Neither makes a network request.
 *
 * Memory mode (no `scope`): the list lives in memory only. With no explicit experience it is the guest
 * experience, so tests and previews see the demo fixtures.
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

/**
 * Cancelled reminders (a status the backend can send) are not shown as active reminders. They stay in
 * the store, so a later sync can still update or remove them.
 */
export function isDisplayable(reminder: Reminder): boolean {
  return reminder.status !== 'cancelled';
}

/** The editable fields of a reminder, as the Edit screen supplies them. */
export type ReminderEdit = { title: string; description: string; dueAt: string | null };

type RemindersContextValue = {
  reminders: readonly Reminder[];
  /** True once the reminders for the current scope are loaded (always true in memory mode). */
  ready: boolean;
  /**
   * Why the last account write for the current account was refused or failed. Null after a success, before
   * any write, and for any other scope. It holds a code only, never server detail.
   */
  writeFailure: WriteFailure | null;
  /** True while the current scope is a signed-in account, whose writes go to the server. */
  accountMode: boolean;
  /** Whether the reminder may be toggled. A completed account reminder cannot be reopened. */
  canToggle: (reminder: Reminder) => boolean;
  /**
   * Adds a reminder. Resolves to the failure code for an account write that was refused or failed, and to
   * null when the reminder was saved (or, for guest and memory lists, added).
   */
  addReminder: (draft: ReminderDraft) => Promise<WriteFailure | null>;
  toggleCompleted: (id: string) => void;
  /** Idempotent: completing an already-completed reminder changes nothing. */
  completeReminder: (id: string) => void;
  /** Removes the reminder from the scope. Its notifications are cancelled on the next reconcile. */
  deleteReminder: (id: string) => void;
  /** Changes the due time (`YYYY-MM-DDTHH:mm`, or null for none). Validation is the caller's job. */
  updateDueAt: (id: string, dueAt: string | null) => void;
  /** Changes the title, description and due time together. Validation is the caller's job. */
  updateReminder: (id: string, edit: ReminderEdit) => void;
  /** Snoozes an account reminder until `untilWallClock` (`YYYY-MM-DDTHH:mm`, the account's time). */
  snoozeReminder: (id: string, untilWallClock: string) => void;
  /** Re-reads the current scope from the local database (used after a committed sync page). */
  reload: () => void;
};

const RemindersContext = createContext<RemindersContextValue | null>(null);

type Loaded = { scope: string; list: Reminder[] | null };

/** A failure, tagged with the account scope it belongs to. */
type Failure = { scope: string | null; code: WriteFailure };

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
  writer = null,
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
  /** Server writes for the account in `scope`. Only used when `writer.scope` equals `scope`. */
  writer?: AccountWriter | null;
}) {
  const persistent = scope !== undefined;
  const resolved: RemindersExperience = experience ?? (scope === undefined ? 'guest' : experienceFor(scope));
  const key = persistent ? scope : MEMORY_SCOPE; // null means "show nothing"
  const reminderStore = useMemo<ReminderStore | null>(() => {
    if (!persistent) return null;
    return store ?? createSqliteReminderStore();
  }, [persistent, store]);

  /** An account scope: writes go to the server. Guest, memory and hidden never do. */
  const accountScope = persistent && scope !== null && scope !== undefined && scope !== 'guest' ? scope : null;
  const accountWriter = accountScope !== null && writer !== null && writer.scope === accountScope ? writer : null;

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
  const [failure, setFailure] = useState<Failure | null>(null);
  // Shown only for the account it belongs to, so a failure never appears under another account.
  const writeFailure = failure !== null && failure.scope === accountScope ? failure.code : null;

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
    const userList = ready && loaded.scope === key ? (loaded.list ?? []).filter(isDisplayable) : [];
    return resolved === 'guest' ? [...userList, ...demo] : userList;
  }, [resolved, persistent, scope, ready, loaded, key, demo]);

  /** Re-reads the current scope from the database. A no-op in memory mode or while hidden. */
  const reload = useCallback(() => {
    if (!persistent || !reminderStore || scope === null || scope === undefined) return;
    const target = scope;
    reminderStore
      .list(target)
      .then((list) => setLoaded({ scope: target, list }))
      .catch(() => undefined); // a failed read keeps what is shown; nothing is guessed
  }, [persistent, reminderStore, scope]);

  /** Applies a change to a guest or memory reminder, persisting it first. Other scopes are never touched. */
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

  /** The account reminder with this id, from the list that is loaded for the account scope. */
  const accountReminder = useCallback(
    (id: string): Reminder | undefined => {
      const current = loadedRef.current;
      if (accountScope === null || current.scope !== accountScope || !current.list) return undefined;
      return current.list.find((r) => r.id === id);
    },
    [accountScope],
  );

  /** Stores a server-confirmed reminder for the account and shows it. Called only after success. */
  const commitServerReminder = useCallback(
    (confirmed: Reminder) => {
      if (accountScope === null || !reminderStore) return;
      reminderStore
        .saveServer(accountScope, confirmed, Date.now())
        .then(() =>
          setLoaded((prev) => {
            if (prev.scope !== accountScope || !prev.list) return prev;
            const others = prev.list.filter((r) => r.id !== confirmed.id);
            const exists = prev.list.some((r) => r.id === confirmed.id);
            return {
              ...prev,
              list: exists ? prev.list.map((r) => (r.id === confirmed.id ? confirmed : r)) : [confirmed, ...others],
            };
          }),
        )
        .catch(() => setFailure({ scope: accountScope, code: 'failed' }));
    },
    [accountScope, reminderStore],
  );

  /** Removes an account reminder after the server confirmed its deletion. */
  const removeServerReminder = useCallback(
    (id: string) => {
      if (accountScope === null || !reminderStore) return;
      reminderStore
        .remove(accountScope, id)
        .then(() =>
          setLoaded((prev) =>
            prev.scope === accountScope && prev.list ? { ...prev, list: prev.list.filter((r) => r.id !== id) } : prev,
          ),
        )
        .catch(() => setFailure({ scope: accountScope, code: 'failed' }));
    },
    [accountScope, reminderStore],
  );

  /**
   * Runs one server write for an account reminder. The local state changes only on success. Resolves to the
   * failure code, or to null on success. The failure is also recorded for this account.
   */
  const serverWrite = useCallback(
    (
      run: (w: AccountWriter) => Promise<WriteResult>,
      onOk: (r: Reminder | null) => void,
    ): Promise<WriteFailure | null> => {
      if (accountWriter === null) {
        setFailure({ scope: accountScope, code: 'unavailable' });
        return Promise.resolve('unavailable');
      }
      setFailure(null);
      return run(accountWriter)
        .then((result): WriteFailure | null => {
          if (result.ok) {
            onOk(result.reminder);
            return null;
          }
          setFailure({ scope: accountScope, code: result.failure });
          return result.failure;
        })
        .catch((): WriteFailure => {
          setFailure({ scope: accountScope, code: 'failed' });
          return 'failed';
        });
    },
    [accountScope, accountWriter],
  );

  const addReminder = useCallback(
    (draft: ReminderDraft): Promise<WriteFailure | null> => {
      if (!ready || key === null || resolved === 'hidden') {
        // Silent for guest and hidden lists, as before. An account that is not ready reports why.
        return Promise.resolve(accountScope !== null ? 'unavailable' : null);
      }
      if (accountScope !== null) {
        return serverWrite(
          (w) => w.create(draft),
          (confirmed) => {
            if (confirmed) commitServerReminder(confirmed);
          },
        );
      }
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
        return Promise.resolve(null);
      }
      return reminderStore
        .insert(scope, reminder, Date.now())
        .then((): WriteFailure | null => {
          commit();
          return null;
        })
        .catch((): WriteFailure | null => null);
    },
    [accountScope, commitServerReminder, key, persistent, ready, reminderStore, resolved, scope, serverWrite],
  );

  // Demo rows can only be changed while they are visible (the guest experience). Their edits are in memory.
  const isVisibleDemo = useCallback(
    (id: string) => resolved === 'guest' && demo.some((r) => r.id === id),
    [resolved, demo],
  );

  /** Whether a reminder may be toggled. The backend cannot reopen a completed account reminder. */
  const canToggle = useCallback(
    (reminder: Reminder) => !(accountScope !== null && reminder.completed),
    [accountScope],
  );

  /** Completes an account reminder on the server. Already completed reminders need no request. */
  const completeOnServer = useCallback(
    (target: Reminder) => {
      if (target.completed) return;
      void serverWrite(
        (w) => w.complete(target),
        (confirmed) => {
          if (confirmed) commitServerReminder(confirmed);
        },
      );
    },
    [commitServerReminder, serverWrite],
  );

  const toggleCompleted = useCallback(
    (id: string) => {
      if (isVisibleDemo(id)) {
        setDemo((current) => current.map((r) => (r.id === id ? { ...r, completed: !r.completed } : r)));
        return;
      }
      if (accountScope !== null) {
        const target = accountReminder(id);
        if (!target) return;
        // The backend has no way to reopen a completed reminder, so this is refused without a request.
        if (target.completed) {
          setFailure({ scope: accountScope, code: 'not_reversible' });
          return;
        }
        completeOnServer(target);
        return;
      }
      changeUser(id, (r) => ({ ...r, completed: !r.completed }));
    },
    [accountReminder, accountScope, changeUser, completeOnServer, isVisibleDemo],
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
      if (accountScope !== null) {
        const target = accountReminder(id);
        if (target) completeOnServer(target);
        return;
      }
      changeUser(id, (r) => (r.completed ? r : { ...r, completed: true }));
    },
    [accountReminder, accountScope, changeUser, completeOnServer, isVisibleDemo],
  );

  const deleteReminder = useCallback(
    (id: string) => {
      if (isVisibleDemo(id)) {
        setDemo((current) => current.filter((r) => r.id !== id));
        return;
      }
      if (accountScope !== null) {
        const target = accountReminder(id);
        if (!target) return;
        void serverWrite(
          (w) => w.remove(target),
          () => removeServerReminder(id),
        );
        return;
      }
      changeUser(id, () => null);
    },
    [accountReminder, accountScope, changeUser, isVisibleDemo, removeServerReminder, serverWrite],
  );

  const updateReminder = useCallback(
    (id: string, edit: ReminderEdit) => {
      if (isVisibleDemo(id)) {
        setDemo((current) => current.map((r) => (r.id === id ? { ...r, ...edit } : r)));
        return;
      }
      if (accountScope !== null) {
        const target = accountReminder(id);
        if (!target) return;
        if (target.title === edit.title && target.description === edit.description && target.dueAt === edit.dueAt) return;
        void serverWrite(
          (w) => w.update(target, edit),
          (confirmed) => {
            if (confirmed) commitServerReminder(confirmed);
          },
        );
        return;
      }
      changeUser(id, (r) =>
        r.title === edit.title && r.description === edit.description && r.dueAt === edit.dueAt ? r : { ...r, ...edit },
      );
    },
    [accountReminder, accountScope, changeUser, commitServerReminder, isVisibleDemo, serverWrite],
  );

  const updateDueAt = useCallback(
    (id: string, dueAt: string | null) => {
      if (isVisibleDemo(id)) {
        setDemo((current) => current.map((r) => (r.id === id ? { ...r, dueAt } : r)));
        return;
      }
      if (accountScope !== null) {
        const target = accountReminder(id);
        if (!target || target.dueAt === dueAt) return;
        void serverWrite(
          (w) => w.update(target, { title: target.title, description: target.description, dueAt }),
          (confirmed) => {
            if (confirmed) commitServerReminder(confirmed);
          },
        );
        return;
      }
      changeUser(id, (r) => (r.dueAt === dueAt ? r : { ...r, dueAt }));
    },
    [accountReminder, accountScope, changeUser, commitServerReminder, isVisibleDemo, serverWrite],
  );

  const snoozeReminder = useCallback(
    (id: string, untilWallClock: string) => {
      // Snooze is an account feature. Guest reminders have no server state to snooze.
      if (accountScope === null) return;
      const target = accountReminder(id);
      if (!target) return;
      void serverWrite(
        (w) => w.snooze(target, untilWallClock),
        (confirmed) => {
          if (confirmed) commitServerReminder(confirmed);
        },
      );
    },
    [accountReminder, accountScope, commitServerReminder, serverWrite],
  );

  const value = useMemo(
    () => ({
      reminders: visible,
      ready,
      writeFailure,
      accountMode: accountScope !== null,
      canToggle,
      addReminder,
      toggleCompleted,
      completeReminder,
      deleteReminder,
      updateDueAt,
      updateReminder,
      snoozeReminder,
      reload,
    }),
    [
      visible,
      ready,
      writeFailure,
      accountScope,
      canToggle,
      addReminder,
      toggleCompleted,
      completeReminder,
      deleteReminder,
      updateDueAt,
      updateReminder,
      snoozeReminder,
      reload,
    ],
  );
  return <RemindersContext.Provider value={value}>{children}</RemindersContext.Provider>;
}

/**
 * The app's reminder list, scoped to the current account. A pending logout shows nothing. While the
 * session is loading or unreachable, the previous scope is kept, and account writes are refused until
 * the session is confirmed. Must sit inside `AuthProvider`.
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
  const { status, user, authRequest } = useAuth();
  const next = scopeFor(status, user?.id);
  const userId = user?.id;
  const timeZone = user?.timezone;
  // Server writes exist only for a confirmed, signed-in account, with that account's timezone.
  const writer = useMemo<AccountWriter | null>(
    () =>
      status === 'signed-in' && userId !== undefined && timeZone !== undefined
        ? createAccountWriter({ scope: userId, request: authRequest, timeZone })
        : null,
    [status, userId, timeZone, authRequest],
  );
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
      writer={writer}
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
