/**
 * An answer other than "yes". 401: sign in first. 403: visible, but not allowed. 404: missing or hidden, which look the
 * same. 409: changed meanwhile. 422: not acceptable. 429: too many attempts.
 */
export class Refusal extends Error {
  constructor(readonly status: 401 | 403 | 404 | 409 | 422 | 429, message: string, readonly code?: string) { super(message); }
}
