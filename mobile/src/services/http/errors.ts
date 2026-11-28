export type ApiErrorKind =
  | 'config'
  | 'network'
  | 'http'
  | 'unauthorized'
  | 'rate_limited'
  | 'invalid_response';

export type ApiErrorInfo = {
  /** HTTP status of a non-2xx response. */
  status?: number;
  /** `Retry-After` seconds of a 429 response, when the header is a non-negative integer. */
  retryAfterSeconds?: number;
  /** `error.code` from the API error envelope, when present. */
  code?: string;
  /**
   * Sanitised `error.details`: field name to messages. Values may echo user input:
   * never log or display them.
   */
  details?: Record<string, string[]>;
};

/**
 * Typed API failure. Messages never contain tokens, headers, URLs with secrets
 * or the raw response body.
 */
export class ApiError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly retryAfterSeconds?: number;
  readonly details?: Record<string, string[]>;

  constructor(
    public readonly kind: ApiErrorKind,
    message: string,
    info: ApiErrorInfo = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = info.status;
    this.code = info.code;
    this.retryAfterSeconds = info.retryAfterSeconds;
    this.details = info.details;
  }
}
