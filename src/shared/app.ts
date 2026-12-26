import { Hono, type Context } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { CLAIM, cookie, FRESH, PATHS, SESSION, signIn, type Settings } from './auth';
import { content } from './content';
import { during, members, reasonFor, type Members, type Person } from './members';
import { pagesApi, type Reads } from './pages-api';
import type { Db } from './ports';
import { Refusal } from './refusal';

/** What a deployment provides. Without a database, an address or a long secret, only `/health` answers. */
export interface Services extends Partial<Settings> {
  db?: Db;
  /** Allows making the first admin. Remove it afterwards. */
  setup?: string;
  /** The network address of the caller, from a header that the caller cannot set. */
  caller?: (request: Request) => string | undefined;
}

/** What needs no session, or only reads. A change by a signed-in person with one of these is a type error: use `signedIn`. */
type People = Pick<Members, 'active' | 'attempt' | 'spent' | 'tidy' | 'open' | 'recover' | 'setup' | 'claimed' | 'destination' | 'finish' | 'keepSession' | 'passkeys' | 'codesLeft' | 'invitations'>;
type Pages = Reads & Pick<ReturnType<typeof content>, 'accounts'>;

const MAX_JSON = 64 * 1024;
type Input = Record<string, unknown>;

/** One home network has many IPv6 addresses, but one prefix: the first 64 bits, whichever way the address is shortened. */
function network(address = 'unknown') {
  const old = address.match(/^::ffff:(\d+(?:\.\d+){3})$/i)?.[1];
  if (old || !address.includes(':')) return old ?? address;
  const [start, end] = address.split('::').map((part) => part.split(':').filter(Boolean));
  const groups = end ? [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end] : start;
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}
const tooLarge = () => new Refusal(422, 'This is too large.');
/** Stops reading at `most` bytes, so a large body costs no memory. */
async function read(request: Request, most: number) {
  if (Number(request.headers.get('content-length') ?? 0) > most) throw tooLarge();
  const reader = request.body?.getReader(), decoder = new TextDecoder();
  let all = '', size = 0;
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    size += part.value.length;
    if (size > most) { await reader!.cancel(); throw tooLarge(); }
    all += decoder.decode(part.value, { stream: true });
  }
  return all + decoder.decode();
}
const text = (value: unknown) => { if (typeof value !== 'string' || value.length > 1000) throw new Refusal(422, 'Something is missing or too long.'); return value; };

export function createApp({ db, origin, secret, setup, caller }: Services = {}) {
  const app = new Hono().basePath('/api');
  const headers = secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    strictTransportSecurity: 'max-age=31536000',
  });
  app.use(headers);
  // Answers depend on who asks, so nothing may keep them (T9).
  app.use(async (c, next) => { await next(); c.header('Cache-Control', 'no-store'); });
  app.notFound((c) => c.json({ error: 'Not found.' }, 404));
  /** The session that a request started with. */
  const started = new WeakMap<Context, { account: string; session: string }>();
  app.onError(async (e, c) => {
    const by = started.get(c);
    if (by && e instanceof Refusal) e = await reasonFor(db!, by.account, by.session, e).catch((fault: Error) => fault);
    if (e instanceof Refusal) return c.json({ error: e.message, ...(e.code && { code: e.code }) }, e.status);
    // The cause goes to the log of the server only.
    console.error(e);
    return c.json({ error: 'Something went wrong. Try again.' }, 500);
  });
  app.get('/health', (c) => c.json({ status: 'ok' }));
  if (!db || !origin || !secret || secret.length < 32) return app;

  const site = new URL(origin).origin, people: People = members(db), store: Pages = content(db), auth = signIn(db, people, { origin, secret });
  /** `most` attempts in ten minutes for one network. The secret keeps the stored key from being turned back into an address. */
  const from = (c: Context, kind: string) => `${secret}:${kind}:${network(caller?.(c.req.raw))}`;
  const limit = async (c: Context, kind: string, most: number) => people.attempt(from(c, kind), most, 600);
  /** The session of this request, with the account as it is now. */
  async function session(c: Context): Promise<{ person: Person; id: string; fresh: boolean } | undefined> {
    if (!cookie(c.req.raw.headers, SESSION)) return undefined;
    const found = await auth.api.getSession({ headers: c.req.raw.headers, query: { disableRefresh: true } });
    const person = found && await people.active(found.user.id);
    return person ? { person, id: found.session.id, fresh: Date.now() - new Date(found.session.createdAt).getTime() < FRESH * 1000 } : undefined;
  }
  async function signedIn(c: Context, fresh = false) {
    const now = await session(c);
    if (!now) throw new Refusal(401, 'Sign in first.', 'sign-in');
    started.set(c, { account: now.person.id, session: now.id });
    // A session left open on a shared computer must not be enough to add a way in (T14).
    if (fresh && !now.fresh) throw new Refusal(403, 'Confirm with your passkey first.', 'confirm');
    // Writes go through these two, which stop when the session ends.
    const mine = during(db!, now.person.id, now.id);
    return { ...now, people: members(mine), store: content(mine) };
  }
  async function body(c: Context, most = MAX_JSON): Promise<Input> {
    if (!/^application\/json\b/i.test(c.req.header('content-type') ?? '')) throw new Refusal(422, 'Send JSON.');
    const raw = await read(c.req.raw, most);
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new Refusal(422, 'Send JSON.'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Refusal(422, 'Send JSON.');
    return value as Input;
  }
  const claim = (c: Context, value: string) => { c.header('Set-Cookie', `${CLAIM}=${value}; Path=/; Max-Age=${value ? 600 : 0}; HttpOnly; Secure; SameSite=Strict`, { append: true }); };

  // A change must come from this site itself. Another site can send a form here, but not with this header (T13).
  app.use(async (c, next) => {
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== site) throw new Refusal(403, 'This request did not come from the site.');
    await next();
  });

  app.on(['GET', 'POST'], '/auth/*', async (c) => {
    const path = new URL(c.req.url).pathname.slice('/api/auth'.length);
    if (PATHS[path as keyof typeof PATHS] !== c.req.method) return c.notFound();
    const checks = path.includes('/verify-'), registers = path.endsWith('register-options') || path === '/passkey/verify-registration';
    if (path.endsWith('-options')) {
      // Another site can cause a GET in someone's browser. It must not use up the limit of their network (T15).
      if ((c.req.header('sec-fetch-site') ?? 'same-origin') !== 'same-origin') throw new Refusal(403, 'This request did not come from the site.');
      await limit(c, 'options', 200);
    }
    // Only failures count, so a busy office can sign in. Signing out always works.
    if (checks) await people.spent(from(c, 'sign-in'), 60);
    // Better Auth gets the passkey answer and nothing else that the caller sends, such as a name to store.
    const request = new Request(`${site}/api/auth${path}`, {
      method: c.req.method, headers: c.req.raw.headers,
      ...(c.req.method === 'POST' && { body: JSON.stringify(checks ? { response: (await body(c)).response } : {}) }),
    });
    request.headers.delete('content-length');
    if (c.req.method === 'POST') request.headers.set('content-type', 'application/json');
    if (registers) {
      if (cookie(request.headers, CLAIM)) {
        // The claim decides whose passkey this is, not a session that happens to be open on this device.
        request.headers.set('cookie', (request.headers.get('cookie') ?? '').split(';').filter((x) => !x.trim().startsWith(`${SESSION}=`)).join(';'));
      } else await signedIn(c, true);
    }
    const answer = await auth.handler(request), done = new Response(answer.ok ? answer.body : JSON.stringify({ error: (await answer.json().catch(() => null) as { message?: string } | null)?.message ?? 'That did not work. Try again.' }), answer);
    if (!answer.ok) { done.headers.set('content-type', 'application/json'); done.headers.delete('content-length'); done.headers.delete('set-cookie'); }
    if (checks && !answer.ok) await limit(c, 'sign-in', 60);
    if (checks && answer.ok) {
      // The browser needs only to know that it worked. The session token stays in its cookie.
      const plain = new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
      for (const value of answer.headers.getSetCookie()) plain.headers.append('set-cookie', value);
      if (cookie(c.req.raw.headers, CLAIM)) plain.headers.append('set-cookie', `${CLAIM}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
      await people.tidy();
      return plain;
    }
    return done;
  });

  app.get('/session', async (c) => {
    const now = await session(c);
    if (!now) return c.json({ person: null });
    // Only this route makes the session last longer.
    const answer = await auth.api.getSession({ headers: c.req.raw.headers, asResponse: true });
    for (const value of answer.headers.getSetCookie()) c.header('Set-Cookie', value, { append: true });
    return c.json({ person: { ...now.person, admin: !!now.person.admin }, fresh: now.fresh });
  });

  // Each of these gives a claim: ten minutes to register one passkey.
  app.post('/join', async (c) => {
    await limit(c, 'claim', 10);
    const { token, email, name } = await body(c);
    claim(c, await people.open(text(token), text(email), name === undefined ? undefined : text(name)));
    return c.json({ ok: true });
  });
  app.post('/recover', async (c) => {
    await limit(c, 'claim', 10);
    const { email, code } = await body(c);
    claim(c, await people.recover(text(email), text(code)));
    return c.json({ ok: true });
  });
  app.post('/setup', async (c) => {
    await limit(c, 'claim', 10);
    const { secret: given, email, name } = await body(c);
    claim(c, await people.setup(setup, text(given), text(email), text(name)));
    return c.json({ ok: true });
  });

  app.get('/account', async (c) => {
    const { person } = await signedIn(c);
    return c.json({ passkeys: await people.passkeys(person.id), codes: await people.codesLeft(person.id) });
  });
  app.delete('/account/passkeys/:id', async (c) => { const now = await signedIn(c, true); await now.people.removePasskey(now.person.id, c.req.param('id'), now.id); return c.json({ ok: true }); });
  app.post('/account/codes', async (c) => { const now = await signedIn(c, true); return c.json({ codes: await now.people.renewCodes(now.person.id) }); });
  app.post('/account/sessions/end-others', async (c) => { const now = await signedIn(c); return c.json({ ended: await now.people.endOtherSessions(now.person.id, now.id) }); });

  app.get('/invitations', async (c) => c.json({ invitations: await people.invitations((await signedIn(c)).person.id) }));
  app.post('/invitations', async (c) => {
    const now = await signedIn(c, true), { email, kind, admin } = await body(c);
    return c.json(await now.people.invite(now.person.id, email, kind as 'member' | 'guest', admin === true), 201);
  });
  app.delete('/invitations/:id', async (c) => { const now = await signedIn(c); await now.people.withdraw(now.person.id, c.req.param('id')); return c.json({ ok: true }); });
  app.get('/accounts', async (c) => c.json({ accounts: await store.accounts((await signedIn(c)).person.id) }));
  app.post('/accounts/:id/reset', async (c) => { const now = await signedIn(c, true); return c.json(await now.people.reset(now.person.id, c.req.param('id')), 201); });
  app.patch('/accounts/:id', async (c) => {
    const now = await signedIn(c, true), { disabled, admin } = await body(c), id = c.req.param('id');
    if ((typeof disabled === 'boolean') === (typeof admin === 'boolean')) throw new Refusal(422, 'Change one thing at a time.');
    if (typeof disabled === 'boolean') await now.store.setDisabled(now.person.id, id, disabled);
    else await now.store.setAdmin(now.person.id, id, admin as boolean);
    return c.json({ ok: true });
  });
  pagesApi(app, store, {
    viewer: async (c) => (await session(c))?.person.id ?? null,
    member: async (c, fresh) => { const now = await signedIn(c, fresh); return { who: now.person.id, store: now.store }; },
    body,
  });
  return app;
}
