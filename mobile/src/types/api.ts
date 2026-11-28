/** Response of GET /api/health. */
export type HealthResponse = {
  status: 'ok';
  service: string;
};

/** `user` object of GET /api/v1/me (API_SPEC section 3). */
export type User = {
  id: string;
  email: string;
  display_name: string;
  timezone: string;
  locale: string;
  reminder_device_id: string | null;
};
