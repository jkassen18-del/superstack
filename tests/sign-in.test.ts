import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/shared/app';
import { during } from '../src/shared/members';
import { device } from './support/authenticator';
import { sqlite } from './support/sqlite';

const ORIGIN = 'https://docs.example.com', SECRET = 'a-secret-only-for-these-tests-0123456789', SETUP = 'first-admin-secret-for-tests';
const SESSION = '__Host-superstack.session_token', CLAIM = '__Host-superstack.claim';
type Device = Awaited<ReturnType<typeof device>>;

let db: ReturnType<typeof sqlite>, app: ReturnType<typeof createApp>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T09:00:00Z') });
  db = sqlite();
  app = createApp({ db, origin: ORIGIN, secret: SECRET, setup: SETUP, caller: (r) => r.headers.get('x-test-address') ?? '192.0.2.1' });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

/** A browser: it keeps cookies and sends its origin. */
function browser(address = '192.0.2.1') {
  const jar = new Map<string, string>(), cookies: string[] = [];
  const self = {
    jar, cookies,
    async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
      const res = await app.request(`${ORIGIN}/api${path}`, {
        method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { 'x-test-address': address, ...(method !== 'GET' && { origin: ORIGIN, 'content-type': 'application/json' }), ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }), ...headers },
      });
      for (const line of res.headers.getSetCookie()) {
        cookies.push(line);
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
        if (/max-age=0/i.test(line)) jar.delete(name); else jar.set(name, value);
      }
      return { status: res.status, body: await res.json().catch(() => null) as any, headers: res.headers };
    },
    async register(key: Device, from?: string) {
      const options = await self.send('GET', '/auth/passkey/generate-register-options');
      if (options.status !== 200) return options;
      return self.send('POST', '/auth/passkey/verify-registration', { response: key.register(options.body.challenge, from) });
    },
    async signIn(key: Device, from?: string) {
      const options = await self.send('GET', '/auth/passkey/generate-authenticate-options');
      return self.send('POST', '/auth/passkey/verify-authentication', { response: await key.sign(options.body.challenge, from) });
    },
    me: async () => (await self.send('GET', '/session')).body.person,
  };
  return self;
}
async function firstAdmin() {
  const b = browser(), key = await device(ORIGIN);
  expect((await b.send('POST', '/setup', { secret: SETUP, email: 'ana@example.com', name: 'Ana Lima' })).status).toBe(200);
  expect((await b.register(key)).status).toBe(200);
  return { b, key };
}
async function joined(admin: ReturnType<typeof browser>, email = 'ben@example.com', kind = 'member') {
  const { body } = await admin.send('POST', '/invitations', { email, kind });
  const b = browser('192.0.2.2'), key = await device(ORIGIN);
  expect((await b.send('POST', '/join', { token: body.token, email, name: 'Ben Okoro' })).status).toBe(200);
  expect((await b.register(key)).status).toBe(200);
  return { b, key, token: body.token as string, id: (await b.me()).id as string };
}
const actions = async () => (await db.query<{ action: string }>('SELECT action FROM audit ORDER BY at, rowid')).map((x) => x.action);

describe('the first admin', () => {
  it('needs the secret, registers a passkey and is signed in', async () => {
    const { b, key } = await firstAdmin();
    expect(await b.me()).toMatchObject({ name: 'Ana Lima', email: 'ana@example.com', kind: 'member', admin: true });
    expect(b.jar.has(CLAIM)).toBe(false);
    const other = browser();
    expect(await other.me()).toBeNull();
    expect((await other.signIn(key)).body).toEqual({ ok: true });
    expect((await other.me()).name).toBe('Ana Lima');
    expect(await actions()).toEqual(['account.join']);
  });

  it('can be made once, and only with the right secret', async () => {
    const wrong = await browser('192.0.2.9').send('POST', '/setup', { secret: 'x'.repeat(28), email: 'eve@example.com', name: 'Eve' });
    expect(wrong.status).toBe(404);
    // Two people start at the same time. The second finish loses.
    const one = browser('192.0.2.3'), two = browser('192.0.2.4');
    for (const [i, b] of [one, two].entries()) expect((await b.send('POST', '/setup', { secret: SETUP, email: `p${i}@example.com`, name: 'P' })).status).toBe(200);
    expect((await one.register(await device(ORIGIN))).status).toBe(200);
    expect((await two.register(await device(ORIGIN))).status).toBe(404);
    expect(await two.me()).toBeNull();
    expect(await db.query('SELECT 1 FROM accounts')).toHaveLength(1);
    expect(await db.query('SELECT 1 FROM passkeys')).toHaveLength(1);
    expect((await browser('192.0.2.5').send('POST', '/setup', { secret: SETUP, email: 'late@example.com', name: 'L' })).status).toBe(404);
  });

  it('is not offered without a long setup secret', async () => {
    for (const setup of [undefined, '', 'short']) {
      app = createApp({ db, origin: ORIGIN, secret: SECRET, setup });
      expect((await browser().send('POST', '/setup', { secret: setup ?? '', email: 'eve@example.com', name: 'Eve' })).status).toBe(404);
    }
  });
});

describe('invitations', () => {
  it('lets one person in, once, as what the admin chose', async () => {
    const { b: admin } = await firstAdmin(), ben = await joined(admin, 'ben@example.com', 'guest');
    expect(await ben.b.me()).toMatchObject({ name: 'Ben Okoro', kind: 'guest', admin: false });
    expect((await browser('192.0.2.7').send('POST', '/join', { token: ben.token, email: 'ben@example.com', name: 'Ben' })).status).toBe(404);
    expect((await admin.send('GET', '/invitations')).body.invitations).toEqual([]);
  });

  it('stores no secret in a readable form', async () => {
    const { b: admin } = await firstAdmin(), { body } = await admin.send('POST', '/invitations', { email: 'ben@example.com', kind: 'member' });
    const guest = browser('192.0.2.2');
    await guest.send('POST', '/join', { token: body.token, email: 'ben@example.com', name: 'Ben' });
    const { codes } = (await admin.send('POST', '/account/codes')).body;
    const all = JSON.stringify(await Promise.all(['invitations', 'codes', 'attempts', 'audit', 'challenges'].map((t) => db.query(`SELECT * FROM ${t}`))));
    for (const value of [body.token, guest.jar.get(CLAIM)!, ...codes, codes[0].replaceAll('-', ''), '192.0.2.']) expect(all.includes(value)).toBe(false);
  });

  it('answers the same for a wrong link, a wrong address, an old link and one that was withdrawn', async () => {
    const { b: admin } = await firstAdmin();
    const invite = async (email: string) => (await admin.send('POST', '/invitations', { email, kind: 'member' })).body;
    const open = (token: string, email: string, address: string) => browser(address).send('POST', '/join', { token, email, name: 'X' });
    const a = await invite('a@example.com'), w = await invite('w@example.com');
    await admin.send('DELETE', `/invitations/${w.id}`);
    const answers = [await open('0'.repeat(64), 'a@example.com', '192.0.2.20'), await open(a.token, 'b@example.com', '192.0.2.21'), await open(w.token, 'w@example.com', '192.0.2.22')];
    later(7 * 24 * 60 + 1);
    answers.push(await open(a.token, 'a@example.com', '192.0.2.23'));
    for (const x of answers) expect([x.status, x.body]).toEqual([404, answers[0].body]);
  });

  it('ends after five wrong addresses', async () => {
    const { b: admin } = await firstAdmin(), { body } = await admin.send('POST', '/invitations', { email: 'ben@example.com', kind: 'member' });
    for (let i = 0; i < 5; i++) await browser(`192.0.2.${30 + i}`).send('POST', '/join', { token: body.token, email: `x${i}@example.com`, name: 'X' });
    expect((await browser('192.0.2.40').send('POST', '/join', { token: body.token, email: 'ben@example.com', name: 'Ben' })).status).toBe(404);
  });

  it('ends when the admin who made it loses the role, even if it is already open', async () => {
    const { b: admin } = await firstAdmin(), ben = await joined(admin);
    await admin.send('PATCH', `/accounts/${ben.id}`, { admin: true });
    const { body } = await ben.b.send('POST', '/invitations', { email: 'cara@example.com', kind: 'member' });
    const cara = browser('192.0.2.50');
    expect((await cara.send('POST', '/join', { token: body.token, email: 'cara@example.com', name: 'Cara' })).status).toBe(200);
    // Changed in the database only, because the API also deletes the invitation. This is the second line of defence.
    await db.batch([{ sql: 'UPDATE accounts SET admin = 0 WHERE id = ?', params: [ben.id] }]);
    expect((await cara.register(await device(ORIGIN))).status).toBe(404);
    expect(await db.query('SELECT 1 FROM accounts')).toHaveLength(2);
  });

  it('is for admins, and hides that from guests', async () => {
    const { b: admin } = await firstAdmin(), member = await joined(admin), guest = await joined(admin, 'gus@example.com', 'guest');
    for (const [who, status] of [[member.b, 403], [guest.b, 404], [browser('192.0.2.60'), 401]] as const) {
      expect((await who.send('POST', '/invitations', { email: 'x@example.com', kind: 'member' })).status).toBe(status);
      expect((await who.send('GET', '/invitations')).status).toBe(status);
      expect((await who.send('GET', '/accounts')).status).toBe(status);
      expect((await who.send('POST', `/accounts/${member.id}/reset`)).status).toBe(status);
      expect((await who.send('PATCH', `/accounts/${member.id}`, { admin: true })).status).toBe(status);
    }
    expect((await admin.send('POST', '/invitations', { email: 'x@example.com', kind: 'guest', admin: true })).status).toBe(422);
    expect((await admin.send('POST', '/invitations', { email: 'BEN@example.com ', kind: 'member' })).status).toBe(422);
  });
});

describe('passkeys', () => {
  it('refuses another origin, a replay, an unverified person and an unknown key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { b, key } = await firstAdmin(), thief = browser('192.0.2.70');
    expect((await thief.signIn(key, 'https://docs.example.com.evil.example')).status).toBe(400);
    expect((await thief.signIn(await device(ORIGIN))).status).toBe(401);
    // The same answer twice: the challenge is used up.
    const options = await thief.send('GET', '/auth/passkey/generate-authenticate-options'), response = await key.sign(options.body.challenge), jar = new Map(thief.jar);
    expect((await thief.send('POST', '/auth/passkey/verify-authentication', { response })).status).toBe(200);
    thief.jar.clear(); for (const [k, v] of jar) thief.jar.set(k, v);
    expect((await thief.send('POST', '/auth/passkey/verify-authentication', { response })).status).toBe(400);
    expect(await thief.me()).toBeNull();
    // A device that did not ask for a PIN, fingerprint or face.
    expect((await b.register(await device(ORIGIN, false))).status).toBe(400);
  });

  it('refuses to sign in with a known passkey when the device did not check the person', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { key } = await firstAdmin(), b = browser('192.0.2.71');
    key.verified = false;
    expect((await b.signIn(key)).status).toBe(400);
    expect(await b.me()).toBeNull();
    key.verified = true;
    expect((await b.signIn(key)).status).toBe(200);
  });

  it('refuses an old challenge', async () => {
    const { key } = await firstAdmin(), b = browser();
    const { body } = await b.send('GET', '/auth/passkey/generate-authenticate-options');
    later(6);
    expect((await b.send('POST', '/auth/passkey/verify-authentication', { response: await key.sign(body.challenge) })).status).toBe(400);
  });

  it('needs a recent sign-in to change how someone signs in', async () => {
    const { b, key } = await firstAdmin(), second = await device(ORIGIN);
    expect((await b.register(second)).status).toBe(200);
    const { passkeys } = (await b.send('GET', '/account')).body;
    expect(passkeys).toHaveLength(2);
    expect(Object.keys(passkeys[0]).sort()).toEqual(['backed_up', 'created', 'id', 'name']);
    later(11);
    for (const x of [await b.register(await device(ORIGIN)), await b.send('POST', '/account/codes'), await b.send('DELETE', `/account/passkeys/${passkeys[0].id}`), await b.send('POST', '/invitations', { email: 'x@example.com', kind: 'member' })]) expect([x.status, x.body.code]).toEqual([403, 'confirm']);
    expect((await b.signIn(key)).status).toBe(200);
    expect((await b.send('DELETE', `/account/passkeys/${passkeys[0].id}`)).status).toBe(200);
    expect((await b.send('DELETE', `/account/passkeys/${passkeys[1].id}`)).status).toBe(422);
    expect(await actions()).toEqual(['account.join', 'passkey.add', 'passkey.remove']);
  });

  it('does not remove a passkey of someone else', async () => {
    const { b: admin } = await firstAdmin(), ben = await joined(admin);
    await admin.register(await device(ORIGIN));
    const [mine] = (await admin.send('GET', '/account')).body.passkeys;
    expect((await ben.b.send('DELETE', `/account/passkeys/${mine.id}`)).status).toBe(404);
    expect((await admin.send('GET', '/account')).body.passkeys).toHaveLength(2);
  });
});

describe('recovery', () => {
  it('uses each code once, replaces the passkeys and ends the sessions', async () => {
    const { b, key } = await firstAdmin(), { codes } = (await b.send('POST', '/account/codes')).body as { codes: string[] };
    expect(new Set(codes).size).toBe(8);
    expect(codes[0]).toMatch(/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/);
    // An assistant that someone may have connected with the lost passkey.
    await db.batch([{ sql: "INSERT INTO connections (id, account, client, name, drafts, created, expires) SELECT 'c', id, 'https://claude.ai/x', 'Claude', 1, '', '9' FROM accounts" }]);
    const lost = browser('192.0.2.80');
    expect((await lost.send('POST', '/recover', { email: 'ben@example.com', code: codes[0] })).status).toBe(404);
    expect((await lost.send('POST', '/recover', { email: 'Ana@Example.com', code: codes[0].toUpperCase().replaceAll('-', ' ') })).status).toBe(200);
    // Until the new passkey exists nothing else has changed.
    expect((await b.me()).name).toBe('Ana Lima');
    const fresh = await device(ORIGIN);
    expect((await lost.register(fresh)).status).toBe(200);
    expect((await lost.me()).admin).toBe(true);
    expect(await b.me()).toBeNull();
    expect(await db.query('SELECT 1 FROM connections')).toEqual([]);
    expect((await browser('192.0.2.81').signIn(key)).status).toBe(401);
    expect((await browser('192.0.2.82').send('POST', '/recover', { email: 'ana@example.com', code: codes[0] })).status).toBe(404);
    // The other codes may be in the same wrong hands, so they end too.
    expect((await lost.send('GET', '/account')).body.codes).toBe(0);
    expect((await browser('192.0.2.83').send('POST', '/recover', { email: 'ana@example.com', code: codes[1] })).status).toBe(404);
    expect(await db.query('SELECT 1 FROM notices')).not.toHaveLength(0);
  });

  it('lets an admin send a reset link, which works for one day', async () => {
    const { b: admin } = await firstAdmin(), ben = await joined(admin);
    const { body } = await admin.send('POST', `/accounts/${ben.id}/reset`);
    const again = browser('192.0.2.90');
    expect((await again.send('POST', '/join', { token: body.token, email: 'ben@example.com' })).status).toBe(200);
    expect((await again.register(await device(ORIGIN))).status).toBe(200);
    expect((await again.me()).id).toBe(ben.id);
    expect((await browser('192.0.2.91').signIn(ben.key)).status).toBe(401);
    const next = await admin.send('POST', `/accounts/${ben.id}/reset`);
    later(24 * 60 + 1);
    expect((await browser('192.0.2.92').send('POST', '/join', { token: next.body.token, email: 'ben@example.com' })).status).toBe(404);
  });
});

describe('after the passkeys are replaced', () => {
  const recover = (address: string, code: string) => { const b = browser(address); return b.send('POST', '/recover', { email: 'ben@example.com', code }).then((x) => ({ b, status: x.status })); };
  const useLink = async (address: string, token: string) => { const b = browser(address), { status } = await b.send('POST', '/join', { token, email: 'ben@example.com' }); return { b, status }; };
  async function start() {
    const { b: admin } = await firstAdmin(), ben = await joined(admin), { codes } = (await ben.b.send('POST', '/account/codes')).body as { codes: string[] };
    return { admin, ben, codes, reset: async () => (await admin.send('POST', `/accounts/${ben.id}/reset`)).body.token as string };
  }

  it('by a reset link, no older code or open recovery works', async () => {
    const { ben, codes, reset } = await start(), token = await reset();
    const thief = await recover('192.0.2.110', codes[0]), owner = await useLink('192.0.2.111', token);
    expect(thief.status).toBe(200);
    expect((await owner.b.register(await device(ORIGIN))).status).toBe(200);
    expect((await thief.b.register(await device(ORIGIN))).status).toBe(401);
    expect((await recover('192.0.2.112', codes[1])).status).toBe(404);
    expect((await owner.b.me()).id).toBe(ben.id);
  });

  it('by a recovery code, no older reset link or other open recovery works', async () => {
    const { ben, codes, reset } = await start(), token = await reset();
    const owner = await recover('192.0.2.113', codes[0]), other = await recover('192.0.2.114', codes[1]), opened = await useLink('192.0.2.115', token);
    expect((await owner.b.register(await device(ORIGIN))).status).toBe(200);
    for (const x of [other, opened]) { expect(x.status).toBe(200); expect((await x.b.register(await device(ORIGIN))).status).toBe(401); }
    expect((await useLink('192.0.2.116', token)).status).toBe(404);
    expect((await owner.b.me()).id).toBe(ben.id);
  });

  it('leaves the codes and links of other people alone', async () => {
    const { admin, ben, codes } = await start(), dan = await joined(admin, 'dan@example.com'), mine = (await admin.send('POST', '/account/codes')).body.codes as string[];
    const link = (await admin.send('POST', `/accounts/${dan.id}/reset`)).body.token, { body } = await admin.send('POST', '/invitations', { email: 'cara@example.com', kind: 'member' });
    const owner = await recover('192.0.2.117', codes[0]);
    expect((await owner.b.register(await device(ORIGIN))).status).toBe(200);
    expect((await owner.b.me()).id).toBe(ben.id);
    expect((await browser('192.0.2.118').send('POST', '/recover', { email: 'ana@example.com', code: mine[0] })).status).toBe(200);
    expect((await browser('192.0.2.119').send('POST', '/join', { token: link, email: 'dan@example.com' })).status).toBe(200);
    expect((await browser('192.0.2.120').send('POST', '/join', { token: body.token, email: 'cara@example.com', name: 'Cara' })).status).toBe(200);
  });

  it('or the account was disabled, no older code or link works when it is enabled again', async () => {
    const { admin, ben, codes, reset } = await start(), token = await reset(), open = await recover('192.0.2.121', codes[0]);
    for (const disabled of [true, false]) expect((await admin.send('PATCH', `/accounts/${ben.id}`, { disabled })).status).toBe(200);
    expect((await open.b.register(await device(ORIGIN))).status).toBe(401);
    expect((await recover('192.0.2.122', codes[1])).status).toBe(404);
    expect((await useLink('192.0.2.123', token)).status).toBe(404);
    // The passkey itself still works.
    expect((await browser('192.0.2.124').signIn(ben.key)).status).toBe(200);
  });
});

describe('the invitations and reset links that an admin made', () => {
  /** Ben is an admin who invites someone and resets Cara. Ana, another admin, does the same. */
  async function start() {
    const { b: ana } = await firstAdmin(), ben = await joined(ana), cara = await joined(ana, 'cara@example.com');
    await ana.send('PATCH', `/accounts/${ben.id}`, { admin: true });
    const make = async (b: typeof ana, email: string) => (await b.send('POST', '/invitations', { email, kind: 'member', admin: true })).body.token as string;
    const link = async (b: typeof ana) => (await b.send('POST', `/accounts/${cara.id}/reset`)).body.token as string;
    return { ana, ben, make, link };
  }
  let last = 140;
  const use = async (token: string, email: string) => (await browser(`192.0.2.${last++}`).send('POST', '/join', { token, email, name: 'Someone' })).status;

  it('end when their passkeys are replaced by a reset link', async () => {
    const { ana, ben, make, link } = await start(), bad = await make(ben.b, 'bad@example.com'), reset = await link(ben.b), good = await make(ana, 'good@example.com');
    const { body } = await ana.send('POST', `/accounts/${ben.id}/reset`), owner = browser('192.0.2.134');
    await owner.send('POST', '/join', { token: body.token, email: 'ben@example.com' });
    // Nothing ends before the new passkey exists.
    expect((await ana.send('GET', '/invitations')).body.invitations).toHaveLength(4);
    expect((await owner.register(await device(ORIGIN))).status).toBe(200);
    expect([await use(bad, 'bad@example.com'), await use(reset, 'cara@example.com'), await use(good, 'good@example.com')]).toEqual([404, 404, 200]);
  });

  it('end when they use a recovery code', async () => {
    const { ana, ben, make } = await start(), bad = await make(ben.b, 'bad@example.com'), good = await make(ana, 'good@example.com');
    const { codes } = (await ben.b.send('POST', '/account/codes')).body, owner = browser('192.0.2.135');
    await owner.send('POST', '/recover', { email: 'ben@example.com', code: codes[0] });
    expect((await owner.register(await device(ORIGIN))).status).toBe(200);
    expect([await use(bad, 'bad@example.com'), await use(good, 'good@example.com')]).toEqual([404, 200]);
  });

  it('end when they lose the role, and do not come back with it', async () => {
    for (const change of ['admin', 'kind']) {
      db = sqlite(); app = createApp({ db, origin: ORIGIN, secret: SECRET, setup: SETUP, caller: (r) => r.headers.get('x-test-address') ?? '192.0.2.1' });
      const { ana, ben, make, link } = await start(), bad = await make(ben.b, 'bad@example.com'), good = await make(ana, 'good@example.com'), reset = await link(ben.b);
      const { codes } = (await ben.b.send('POST', '/account/codes')).body, own = browser(`192.0.2.${last++}`);
      expect((await own.send('POST', '/recover', { email: 'ben@example.com', code: codes[0] })).status).toBe(200);
      if (change === 'kind') for (const kind of ['guest', 'member']) expect((await ana.send('PUT', `/accounts/${ben.id}/kind`, { kind })).status).toBe(200);
      else expect((await ana.send('PATCH', `/accounts/${ben.id}`, { admin: false })).status).toBe(200);
      expect((await ana.send('PATCH', `/accounts/${ben.id}`, { admin: true })).status).toBe(200);
      expect([change, await use(bad, 'bad@example.com'), await use(reset, 'cara@example.com'), await use(good, 'good@example.com')]).toEqual([change, 404, 404, 200]);
      // Losing a role does not stop them from recovering their own account.
      expect((await own.register(await device(ORIGIN))).status).toBe(200);
    }
  });

  it('end when they are disabled, and do not come back', async () => {
    const { ana, ben, make, link } = await start(), bad = await make(ben.b, 'bad@example.com'), good = await make(ana, 'good@example.com'), reset = await link(ben.b);
    for (const disabled of [true, false]) expect((await ana.send('PATCH', `/accounts/${ben.id}`, { disabled })).status).toBe(200);
    expect([await use(bad, 'bad@example.com'), await use(reset, 'cara@example.com'), await use(good, 'good@example.com')]).toEqual([404, 404, 200]);
  });
});

describe('a request that runs while the passkeys are replaced', () => {
  /** Runs `first` just before the first write that contains `text`, when every check before that write has passed. */
  function before(text: string, first: () => Promise<unknown>) {
    const batch = db.batch;
    db.batch = async (all) => {
      if (all.some(({ sql }) => sql.includes(text))) { db.batch = batch; await first(); }
      return batch(all);
    };
  }
  async function start() {
    const { b: admin } = await firstAdmin(), ben = await joined(admin), { body } = await admin.send('POST', `/accounts/${ben.id}/reset`), owner = browser('192.0.2.130'), key = await device(ORIGIN);
    await owner.send('POST', '/join', { token: body.token, email: 'ben@example.com' });
    return { admin, ben, owner, key, reset: async () => expect((await owner.register(key)).status).toBe(200) };
  }
  const count = async (table: string, account: string) => (await db.query(`SELECT 1 FROM ${table} WHERE account = ?`, [account])).length;

  it('makes no recovery codes', async () => {
    const { ben, reset } = await start();
    before('INSERT INTO codes', reset);
    expect((await ben.b.send('POST', '/account/codes')).status).toBe(401);
    expect(await count('codes', ben.id)).toBe(0);
  });

  it('adds no passkey', async () => {
    const { ben, key, reset } = await start(), extra = await device(ORIGIN);
    before('INSERT INTO passkeys', reset);
    expect((await ben.b.register(extra)).status).toBe(401);
    expect(await db.query('SELECT credential FROM passkeys WHERE account = ?', [ben.id])).toEqual([{ credential: key.id }]);
  });

  it('makes no invitation and no reset link', async () => {
    for (const kind of ['invitation', 'link']) {
      db = sqlite(); app = createApp({ db, origin: ORIGIN, secret: SECRET, setup: SETUP, caller: (r) => r.headers.get('x-test-address') ?? '192.0.2.1' });
      const { admin, ben, reset } = await start(), [{ id: ana }] = await db.query<{ id: string }>("SELECT id FROM accounts WHERE name = 'Ana Lima'");
      await admin.send('PATCH', `/accounts/${ben.id}`, { admin: true });
      before('INSERT INTO invitations', reset);
      const late = kind === 'link' ? await ben.b.send('POST', `/accounts/${ana}/reset`) : await ben.b.send('POST', '/invitations', { email: 'bad@example.com', kind: 'member', admin: true });
      expect([kind, late.status, late.body.code]).toEqual([kind, 401, 'sign-in']);
      expect((await admin.send('GET', '/invitations')).body.invitations).toEqual([]);
    }
  });

  it('changes no role when its body arrives after the reset', async () => {
    const { admin, ben, reset } = await start(), cara = await joined(admin, 'cara@example.com');
    await admin.send('PATCH', `/accounts/${ben.id}`, { admin: true });
    let send = (_: string) => {}, asked = () => {};
    const waiting = new Promise<void>((done) => { asked = done; });
    const body = new ReadableStream({ start: (to) => { send = (text) => { to.enqueue(new TextEncoder().encode(text)); to.close(); }; }, pull: () => asked() }, { highWaterMark: 0 });
    const held = app.request(new Request(`${ORIGIN}/api/accounts/${cara.id}`, { method: 'PATCH', body, duplex: 'half', headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: [...ben.b.jar].map(([k, v]) => `${k}=${v}`).join('; ') } } as RequestInit));
    await waiting;
    await reset();
    send('{"admin":true}');
    expect((await held).status).toBe(401);
    expect(await db.query('SELECT admin FROM accounts WHERE id = ?', [cara.id])).toEqual([{ admin: 0 }]);
  });

  it('undoes every statement when the session expired, belongs to someone else or its account is disabled', async () => {
    const { b } = await firstAdmin(), { id } = await b.me(), [{ id: session }] = await db.query<{ id: string }>('SELECT id FROM sessions');
    const rename = (account = id) => during(db, account, session).batch([{ sql: "UPDATE accounts SET name = name || '!'" }]), name = async () => (await db.query<{ name: string }>('SELECT name FROM accounts'))[0].name;
    expect(await rename()).toEqual([1]);
    await expect(rename('someone-else')).rejects.toMatchObject({ status: 401 });
    await db.batch([{ sql: 'UPDATE accounts SET disabled = 1' }]);
    await expect(rename()).rejects.toMatchObject({ status: 401 });
    await db.batch([{ sql: 'UPDATE accounts SET disabled = 0' }]);
    // Another fault is not blamed on the session.
    await expect(during(db, id, session).batch([{ sql: 'UPDATE accounts SET name = NULL' }])).rejects.toThrow(/NOT NULL/);
    expect(await rename()).toEqual([1]);
    later(7 * 24 * 60 + 1);
    await expect(rename()).rejects.toMatchObject({ status: 401 });
    expect(await name()).toBe('Ana Lima!!');
  });

  it('gives the true reason when the role ends before an invitation is saved', async () => {
    const { admin, ben } = await start();
    await admin.send('PATCH', `/accounts/${ben.id}`, { admin: true });
    before('INSERT INTO invitations', () => admin.send('PATCH', `/accounts/${ben.id}`, { admin: false }));
    expect((await ben.b.send('POST', '/invitations', { email: 'free@example.com', kind: 'member' })).status).toBe(403);
  });

  it('starts no session with an old passkey', async () => {
    const { ben, owner, reset } = await start(), thief = browser('192.0.2.131');
    before('INSERT INTO sessions', reset);
    const refused = await thief.signIn(ben.key);
    expect([refused.status, refused.headers.getSetCookie()]).toEqual([401, []]);
    expect(await thief.me()).toBeNull();
    expect(await count('sessions', ben.id)).toBe(1);
    expect((await owner.me()).id).toBe(ben.id);
  });

  it('starts no session with a new passkey that was replaced again', async () => {
    const { admin, ben, owner, key } = await start(), next = browser('192.0.2.132'), last = await device(ORIGIN);
    before('INSERT INTO sessions', async () => {
      const { body } = await admin.send('POST', `/accounts/${ben.id}/reset`);
      await next.send('POST', '/join', { token: body.token, email: 'ben@example.com' });
      expect((await next.register(last)).status).toBe(200);
    });
    expect((await owner.register(key)).status).toBe(401);
    expect(await owner.me()).toBeNull();
    expect((await next.me()).id).toBe(ben.id);
    expect(await count('sessions', ben.id)).toBe(1);
  });

  it('leaves no session behind when the account is disabled in between', async () => {
    const { admin, ben } = await start(), late = browser('192.0.2.133');
    before('INSERT INTO sessions', () => admin.send('PATCH', `/accounts/${ben.id}`, { disabled: true }));
    expect((await late.signIn(ben.key)).status).toBe(401);
    await admin.send('PATCH', `/accounts/${ben.id}`, { disabled: false });
    expect(await late.me()).toBeNull();
    expect(await count('sessions', ben.id)).toBe(0);
  });
});

describe('sessions', () => {
  it('end elsewhere when a passkey is removed', async () => {
    const { b, key } = await firstAdmin(), second = await device(ORIGIN), other = browser('192.0.2.125');
    await b.register(second);
    expect((await other.signIn(second)).status).toBe(200);
    const [{ id }] = await db.query<{ id: string }>('SELECT id FROM passkeys WHERE credential = ?', [second.id]);
    // A removal that is refused changes nothing.
    expect((await b.send('DELETE', `/account/passkeys/${'f'.repeat(32)}`)).status).toBe(404);
    expect(await other.me()).not.toBeNull();
    expect((await b.send('DELETE', `/account/passkeys/${id}`)).status).toBe(200);
    expect(await other.me()).toBeNull();
    expect(await b.me()).not.toBeNull();
    expect((await browser('192.0.2.126').signIn(key)).status).toBe(200);
  });

  it('ends them when the account is disabled, and does not start new ones', async () => {
    const { b: admin } = await firstAdmin(), ben = await joined(admin);
    expect((await admin.send('PATCH', `/accounts/${ben.id}`, { disabled: true })).status).toBe(200);
    expect(await ben.b.me()).toBeNull();
    expect((await ben.b.send('GET', '/account')).status).toBe(401);
    expect(await db.query('SELECT 1 FROM sessions WHERE account = ?', [ben.id])).toEqual([]);
    expect((await browser('192.0.2.95').signIn(ben.key)).status).toBe(401);
    expect(await db.query('SELECT 1 FROM sessions WHERE account = ?', [ben.id])).toEqual([]);
  });

  it('signs out here, or everywhere else', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { b, key } = await firstAdmin(), phone = browser('192.0.2.96');
    await phone.signIn(key);
    const old = new Map(phone.jar);
    expect((await phone.send('POST', '/auth/sign-out', {})).status).toBe(200);
    expect(log).not.toHaveBeenCalled();
    phone.jar.clear(); for (const [k, v] of old) phone.jar.set(k, v);
    expect(await phone.me()).toBeNull();
    phone.jar.clear();
    await phone.signIn(key);
    expect((await b.send('POST', '/account/sessions/end-others')).body).toEqual({ ended: 1 });
    expect(await phone.me()).toBeNull();
    expect(await b.me()).not.toBeNull();
  });

  it('expires after a week without use', async () => {
    const { b } = await firstAdmin();
    later(6 * 24 * 60);
    expect(await b.me()).not.toBeNull();
    later(6 * 24 * 60);
    expect(await b.me()).not.toBeNull();
    later(7 * 24 * 60 + 1);
    expect(await b.me()).toBeNull();
  });

  it('refuses a cookie that was changed or taken from the database', async () => {
    const { b } = await firstAdmin(), eve = browser('192.0.2.97'), [{ token }] = await db.query<{ token: string }>('SELECT token FROM sessions');
    for (const value of [token, `${token}.x`, `${b.jar.get(SESSION)!.slice(0, -6)}AAAAAA`]) { eve.jar.set(SESSION, value); expect(await eve.me()).toBeNull(); }
  });

  it('keeps every cookie on this host, out of scripts and out of requests from other sites', async () => {
    const { b } = await firstAdmin();
    expect(b.cookies.length).toBeGreaterThan(3);
    for (const line of b.cookies) {
      expect(line).toMatch(/^__Host-superstack\./);
      for (const part of [/; Path=\/(;|$)/i, /; HttpOnly/i, /; Secure/i, /; SameSite=Strict/i]) expect(line).toMatch(part);
      expect(line).not.toMatch(/domain=/i);
    }
  });
});

describe('requests', () => {
  it('refuses a change that does not come from the site', async () => {
    const { b } = await firstAdmin();
    for (const origin of ['https://evil.example', 'null', '', 'http://docs.example.com', 'https://docs.example.com.evil.example']) {
      for (const path of ['/invitations', '/account/codes', '/auth/sign-out', '/account/sessions/end-others']) expect((await b.send('POST', path, {}, { origin })).status).toBe(403);
    }
    expect(await b.me()).not.toBeNull();
  });

  it('opens only the parts of Better Auth that are used', async () => {
    const { b } = await firstAdmin();
    for (const [method, path] of [['POST', 'sign-up/email'], ['POST', 'sign-in/email'], ['POST', 'sign-in/social'], ['GET', 'get-session'], ['GET', 'list-sessions'], ['POST', 'update-user'], ['POST', 'delete-user'], ['POST', 'change-email'], ['POST', 'passkey/delete-passkey'], ['GET', 'passkey/list-user-passkeys'], ['GET', 'ok'], ['GET', 'error'], ['GET', 'sign-out'], ['POST', 'passkey//verify-registration'], ['POST', '%70asskey/delete-passkey']]) {
      expect([path, (await b.send(method, `/auth/${path}`, method === 'POST' ? {} : undefined)).status]).toEqual([path, 404]);
    }
  });

  it('does not register a passkey for a visitor', async () => {
    const eve = browser('192.0.2.98');
    expect((await eve.send('GET', '/auth/passkey/generate-register-options')).status).toBe(401);
    eve.jar.set(CLAIM, 'f'.repeat(64));
    expect((await eve.send('GET', '/auth/passkey/generate-register-options')).status).toBe(401);
  });

  it('does not mix a claim with an open session of someone else', async () => {
    const { b: admin } = await firstAdmin(), { body } = await admin.send('POST', '/invitations', { email: 'ben@example.com', kind: 'member' });
    // The admin opens the link on their own computer. The passkey goes to the new account.
    await admin.send('POST', '/join', { token: body.token, email: 'ben@example.com', name: 'Ben Okoro' });
    expect((await admin.register(await device(ORIGIN))).status).toBe(200);
    expect((await admin.me()).name).toBe('Ben Okoro');
    expect(await db.query("SELECT 1 FROM passkeys p JOIN accounts a ON a.id = p.account WHERE a.name = 'Ana Lima'")).toHaveLength(1);
  });

  it('limits attempts for each network, for ten minutes', async () => {
    const post = (address: string) => browser(address).send('POST', '/recover', { email: 'ana@example.com', code: 'aaaa-aaaa-aaaa-aaaa' });
    for (let i = 0; i < 10; i++) expect((await post(`2001:db8:1:1::${i}`)).status).toBe(404);
    expect((await post('2001:db8:1:1::ffff')).status).toBe(429);
    expect((await post('2001:db8:1:2::1')).status).toBe(404);
    later(11);
    expect((await post('2001:db8:1:1::1')).status).toBe(404);
  });

  it('counts every way to write an IPv6 network as one', async () => {
    const post = async (address: string) => (await browser(address).send('POST', '/recover', { email: 'ana@example.com', code: 'aaaa-aaaa-aaaa-aaaa' })).status;
    const same = ['2001:db8::1', '2001:db8::2:0:0:1', '2001:0db8::3', '2001:DB8:0:0:4::', '2001:db8:0:0:1:2:3:4', '2001:db8::1:2:3:5', '2001:db8:0::9', '2001:db8::a', '2001:db8::b:1', '2001:db8::c'];
    for (const address of same) expect([address, await post(address)]).toEqual([address, 404]);
    expect(await post('2001:db8::ffff:1')).toBe(429);
    for (const address of ['2001:db8:0:1::1', '2001:db8:1::1', '::1', '::ffff:192.0.2.9']) expect([address, await post(address)]).toEqual([address, 404]);
    // An IPv4 address written as IPv6 is one address, not a network of all of them.
    for (let i = 0; i < 9; i++) await post('::ffff:192.0.2.9');
    expect([await post('::ffff:192.0.2.9'), await post('192.0.2.9'), await post('::ffff:192.0.2.8')]).toEqual([429, 429, 404]);
  });

  it('never stops someone from signing out, or from signing in because others asked for options', async () => {
    const { b, key } = await firstAdmin(), noisy = browser();
    for (let i = 0; i < 70; i++) await noisy.send('GET', '/auth/passkey/generate-authenticate-options');
    expect((await browser().signIn(key)).status).toBe(200);
    for (let i = 0; i < 135; i++) await noisy.send('GET', '/auth/passkey/generate-authenticate-options');
    expect((await noisy.send('GET', '/auth/passkey/generate-authenticate-options')).status).toBe(429);
    expect((await b.send('POST', '/auth/sign-out', {})).status).toBe(200);
    expect(await b.me()).toBeNull();
  });

  it('signs out whatever content type the request has', async () => {
    const { b } = await firstAdmin(), cookies = new Map(b.jar);
    expect((await b.send('POST', '/auth/sign-out', undefined, { 'content-type': 'text/plain' })).status).toBe(200);
    for (const [k, v] of cookies) b.jar.set(k, v);
    expect(await b.me()).toBeNull();
  });

  it('limits failed sign-ins, and does not count the ones that work', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { key } = await firstAdmin(), many = browser('192.0.2.72'), eve = browser('192.0.2.73');
    for (let i = 0; i < 65; i++) expect((await many.signIn(key)).status).toBe(200);
    for (let i = 0; i < 60; i++) expect((await eve.send('POST', '/auth/passkey/verify-authentication', { response: {} })).status).toBeLessThan(429);
    expect((await eve.signIn(key)).status).toBe(429);
    later(11);
    expect((await eve.signIn(key)).status).toBe(200);
  });

  it('gives no passkey options to another site', async () => {
    const { b } = await firstAdmin();
    for (const path of ['authenticate', 'register']) {
      for (const from of ['cross-site', 'same-site', 'none']) expect((await b.send('GET', `/auth/passkey/generate-${path}-options`, undefined, { 'sec-fetch-site': from })).status).toBe(403);
      expect((await b.send('GET', `/auth/passkey/generate-${path}-options`, undefined, { 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    }
  });

  it('reads no more of a body than it accepts, and stores no name that the caller sends', async () => {
    const { b, key: first } = await firstAdmin();
    // Signing out comes last and needs no body, so it does not read one.
    for (const [path, status] of [['/auth/passkey/verify-authentication', 422], ['/auth/passkey/verify-registration', 422], ['/join', 422], ['/auth/sign-out', 200]] as const) {
      let sent = 0;
      const endless = new ReadableStream({ pull(to) { sent++; to.enqueue(new Uint8Array(16_384).fill(32)); if (sent > 500) to.close(); } });
      const res = await app.request(new Request(`${ORIGIN}/api${path}`, { method: 'POST', body: endless, duplex: 'half', headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: [...b.jar].map(([k, v]) => `${k}=${v}`).join('; ') } } as RequestInit));
      expect([path, res.status]).toEqual([path, status]);
      expect(sent).toBeLessThan(10);
    }
    expect((await b.signIn(first)).status).toBe(200);
    const { body } = await b.send('GET', `/auth/passkey/generate-register-options?name=${'n'.repeat(500)}`), key = await device(ORIGIN);
    expect(JSON.stringify(body)).not.toContain('nnnn');
    expect((await b.send('POST', '/auth/passkey/verify-registration', { response: key.register(body.challenge), name: 'n'.repeat(500) })).status).toBe(200);
    expect(await db.query('SELECT 1 FROM passkeys WHERE name IS NOT NULL')).toEqual([]);
  });

  it('refuses a body that is not small JSON, and never lets an answer be stored', async () => {
    const b = browser();
    expect((await b.send('POST', '/join', {}, { 'content-type': 'text/plain' })).status).toBe(422);
    expect((await b.send('POST', '/join', { token: 'x'.repeat(70_000), email: 'a@example.com' })).status).toBe(422);
    expect((await b.send('POST', '/join', [])).status).toBe(422);
    expect((await b.send('POST', '/join', { token: { $ne: 1 }, email: 'a@example.com' })).status).toBe(422);
    for (const path of ['/session', '/health', '/nope', '/account']) expect((await b.send('GET', path)).headers.get('cache-control')).toBe('no-store');
  });

  it('says nothing about an internal error, and keeps secrets out of the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {}), token = 'a'.repeat(64);
    db.query = async () => { throw new Error('D1_ERROR: no such table: invitations'); };
    const res = await browser().send('POST', '/join', { token, email: 'ana@example.com', name: 'Ana' });
    expect([res.status, res.body]).toEqual([500, { error: 'Something went wrong. Try again.' }]);
    expect(log).toHaveBeenCalled();
    for (const value of [token, 'ana@example.com', SECRET]) expect(log.mock.calls.flat().map(String).join()).not.toContain(value);
  });

  it('stays off without a database, an address or a long secret', async () => {
    for (const services of [{}, { db, origin: ORIGIN }, { db, origin: ORIGIN, secret: 'short' }, { origin: ORIGIN, secret: SECRET }]) {
      app = createApp(services);
      expect((await browser().send('GET', '/session')).status).toBe(404);
      expect((await browser().send('GET', '/health')).status).toBe(200);
    }
  });

  it('stays far below the statements that one request may use', async () => {
    const { b, key } = await firstAdmin();
    let most = 0;
    const send = b.send;
    b.send = async (...args) => { const before = db.count, res = await send(...args); most = Math.max(most, db.count - before); return res; };
    await b.register(await device(ORIGIN)); await b.signIn(key); await b.send('POST', '/account/codes'); await b.send('GET', '/session');
    expect(most).toBeLessThanOrEqual(25);
  });
});
