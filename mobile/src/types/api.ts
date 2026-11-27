/** Response of GET /api/health. */
export type HealthResponse = {
  status: 'ok';
  service: string;
};
