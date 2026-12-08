export type ReminderSource = 'demo' | 'user';

export type ReminderCategory = 'Shopping' | 'Work' | 'Personal';

export type Reminder = {
  id: string;
  title: string;
  description: string;
  /** Wall-clock time `YYYY-MM-DDTHH:mm` (API_SPEC section 1), not a timezone-aware instant. */
  dueAt: string | null;
  completed: boolean;
  /** Optional: reminders from the API (or typed in the demo) may have no category. */
  category?: ReminderCategory;
  source: ReminderSource;

  // Backend-backed fields (M2.4). Present only for reminders that came from the server. Local-only
  // reminders leave them undefined. Instants are UTC ISO 8601 strings, as the backend sends them.
  /** `time` or `location`, as the backend stores it. */
  triggerType?: 'time' | 'location';
  /** Backend place categories (location reminders). */
  placeCategories?: string[];
  radiusM?: number;
  /** Backend status. `completed` also sets `completed`; `cancelled` leaves it false. */
  status?: 'active' | 'completed' | 'cancelled';
  snoozeUntil?: string | null;
  completedAt?: string | null;
  /** Server optimistic-lock version. */
  lockVersion?: number;
  /** Server sync position. */
  changeSeq?: number;
};

/** What the Record screen hands to the store. */
export type ReminderDraft = {
  title: string;
  description: string;
  dueAt: string | null;
};
