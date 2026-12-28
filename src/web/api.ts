/** Talks to the API of this site. The server decides what a person may see and do. */

export class Failed extends Error { constructor(message: string, readonly status: number, readonly code?: string) { super(message); } }
export const messageOf = (e: unknown) => (e instanceof Failed ? e.message : 'Something went wrong. Try again.');

export const ask = <T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
  call<T>(path, { method, ...(method !== 'GET' && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }) });
export const sendFile = <T>(path: string, file: Blob) => call<T>(path, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });

async function call<T>(path: string, request: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, request).catch(() => { throw new Failed('There is no connection. Try again.', 0); });
  const answer = await res.json().catch(() => undefined) as (T & { error?: string; code?: string }) | undefined;
  // A host that only serves files answers with a page.
  if (res.ok && !answer) throw new Failed('Something went wrong. Try again.', 404);
  if (!res.ok || !answer) throw new Failed(answer?.error ?? 'Something went wrong. Try again.', res.status, answer?.code);
  return answer;
}
/** For work of many requests. When the site asks to go slower, this waits and tries again. */
export async function patiently<T>(send: () => Promise<T>, wait = 20_000): Promise<T> {
  for (let tries = 0; ; tries++) {
    try { return await send(); } catch (e) { if (!(e instanceof Failed && e.code === 'slow') || tries === 4) throw e; }
    await new Promise((done) => { setTimeout(done, wait); });
  }
}
/** `undefined` for something that is not there for this person. The server gives one answer for hidden and missing pages. */
export const maybe = <T>(answer: Promise<T>): Promise<T | undefined> => answer.catch((e) => { if (e instanceof Failed && (e.status === 404 || e.status === 403)) return undefined; throw e; });

/** The browser closes its passkey window with the same error for "cancelled" and "took too long". */
async function device<T>(use: () => Promise<T | null>): Promise<T> {
  try {
    const made = await use();
    if (made) return made;
  } catch (e) {
    if ((e as Error).name === 'InvalidStateError') throw new Failed('This device already has a passkey for this account.', 0);
    if ((e as Error).name !== 'NotAllowedError') throw e;
  }
  throw new Failed('No passkey was used. Try again.', 0);
}
export async function register() {
  const options = await ask<PublicKeyCredentialCreationOptionsJSON>('GET', '/auth/passkey/generate-register-options');
  const made = await device(() => navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) })) as PublicKeyCredential;
  await ask('POST', '/auth/passkey/verify-registration', { response: made.toJSON() });
}
export async function authenticate() {
  const options = await ask<PublicKeyCredentialRequestOptionsJSON>('GET', '/auth/passkey/generate-authenticate-options');
  const used = await device(() => navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) })) as PublicKeyCredential;
  await ask('POST', '/auth/passkey/verify-authentication', { response: used.toJSON() });
}
/** Some changes need a recent sign-in, so an older session asks for the passkey first. */
export async function confirm() {
  if (!(await ask<{ fresh?: boolean }>('GET', '/session')).fresh) await authenticate();
}
