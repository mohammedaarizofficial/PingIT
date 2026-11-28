import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

import { DEMO_REMINDERS } from '../../demo/reminderFixtures';
import type { Reminder, ReminderDraft } from '../../types/reminders';

/**
 * In-memory reminder store (DEMO: initial state is DEMO_REMINDERS; no persistence, no network).
 * This is the seam for API-backed data later: keep `useReminders()` and replace the state
 * here with server data.
 */
type RemindersContextValue = {
  reminders: readonly Reminder[];
  addReminder: (draft: ReminderDraft) => void;
  toggleCompleted: (id: string) => void;
};

const RemindersContext = createContext<RemindersContextValue | null>(null);

export function RemindersProvider({
  children,
  initialReminders = DEMO_REMINDERS,
}: {
  children: ReactNode;
  initialReminders?: readonly Reminder[];
}) {
  const [reminders, setReminders] = useState<readonly Reminder[]>(initialReminders);
  const counter = useRef(0);

  const addReminder = useCallback((draft: ReminderDraft) => {
    counter.current += 1;
    const reminder: Reminder = {
      id: `user-${counter.current}`,
      title: draft.title,
      description: draft.description,
      dueAt: draft.dueAt,
      completed: false,
      source: 'user',
    };
    setReminders((current) => [reminder, ...current]);
  }, []);

  const toggleCompleted = useCallback((id: string) => {
    setReminders((current) => current.map((r) => (r.id === id ? { ...r, completed: !r.completed } : r)));
  }, []);

  const value = useMemo(
    () => ({ reminders, addReminder, toggleCompleted }),
    [reminders, addReminder, toggleCompleted],
  );
  return <RemindersContext.Provider value={value}>{children}</RemindersContext.Provider>;
}

export function useReminders(): RemindersContextValue {
  const context = useContext(RemindersContext);
  if (!context) throw new Error('useReminders must be used inside RemindersProvider.');
  return context;
}
