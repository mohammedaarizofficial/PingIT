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
};

/** What the Record screen hands to the store. */
export type ReminderDraft = {
  title: string;
  description: string;
  dueAt: string | null;
};
