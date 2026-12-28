/**
 * An answer other than "yes". 401: sign in first. 403: visible, but not allowed. 404: missing or hidden, which look the
 * same. 409: changed meanwhile. 422: not acceptable. 429: too many attempts, or with the code `slow` too many requests.
 * 503: the site is closed for now.
 */
export class Refusal extends Error {
  constructor(readonly status: 401 | 403 | 404 | 409 | 422 | 429 | 503, message: string, readonly code?: string) { super(message); }
}

export const missing = () => new Refusal(404, 'Not found.');
export const denied = () => new Refusal(403, 'You do not have permission to do this.');
export const changed = () => new Refusal(409, 'This was changed by someone else. Load it again.');
export const invalid = (message: string) => new Refusal(422, message);
