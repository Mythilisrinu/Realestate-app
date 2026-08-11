import type { ApiFieldIssue } from './types';

/**
 * The client-side mirror of the API's error envelope.
 *
 * Every failed request becomes one of these, so UI code branches on a typed
 * `code` and can bind `fieldErrors` straight onto form inputs instead of
 * parsing message strings.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ApiFieldIssue[];
  readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details: ApiFieldIssue[] = [],
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** `{ email: 'Must be a valid email address.' }` — ready for form binding. */
  get fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.details.map((issue) => [issue.field, issue.message]));
  }

  get isAuthError(): boolean {
    return this.status === 401;
  }

  /** Distinguishes a transient failure from a request the client must change. */
  get isRetryable(): boolean {
    return this.status >= 500 || this.status === 429;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** A message safe and useful to render directly to a user. */
export function toUserMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status >= 500) {
      return 'Something went wrong on our end. Please try again in a moment.';
    }
    return error.message;
  }
  if (error instanceof TypeError) {
    // `fetch` rejects with TypeError when the network itself failed.
    return 'Could not reach the server. Check your connection and try again.';
  }
  return 'An unexpected error occurred.';
}
