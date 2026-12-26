import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/shared/app';
import { sqlite } from './support/sqlite';

const ORIGIN = 'https://docs.example.com', SECRET = 'a-secret-only-for-these-tests-0123456789';
const PEOPLE = ['ana', 'olu', 'eli', 'vic', 'mia', 'gus', 'dan'] as const;
type Who = typeof PEOPLE[number] | null;

let db: ReturnType<typeof sqlite>, app: ReturnType<typeof createApp>;
const cookies = new Map<string, string>();

/** ana: admin. olu, eli, vic: owner, editor and viewer of one team. mia: member elsewhere. gus: guest. dan: disabled. */
beforeEach(async () => {
  db = sqlite();
  app = createApp({ db, origin: ORIGIN, secret: SECRET });
  const later = new Date(Date.now() + 86_400_000).toISOString(), now = new Date().toISOString();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  for (const who of PEOPLE) {
    const token = `session-token-of-${who}`, signature = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token))).toString('base64');
    cookies.set(who, `__Host-superstack.session_token=${encodeURIComponent(`${token}.${signature}`)}`);
    await db.batch([
      { sql: 'INSERT INTO accounts (id, name, kind, admin, disabled, email, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', params: [who, who, who === 'gus' ? 'guest' : 'member', who === 'ana' ? 1 : 0, who === 'dan' ? 1 : 0, `${who}@example.com`, now, now] },
      { sql: 'INSERT INTO sessions (id, account, token, expires, created, updated) VALUES (?, ?, ?, ?, ?, ?)', params: [who, who, token, later, now, now] },
    ]);
  }
  expect((await call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' })).status).toBe(201);
  for (const [who, role] of [['olu', 'owner'], ['eli', 'editor'], ['vic', 'viewer']]) await db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['eng', who, role] }]);
});

async function call(who: Who, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.request(`${ORIGIN}/api${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(method !== 'GET' && { origin: ORIGIN, 'content-type': 'application/json' }), ...(who && { cookie: cookies.get(who)! }), ...headers },
  });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text), cache: res.headers.get('cache-control') };
}
/** A page by eli at a level, with a second version and a waiting draft. */
async function page(level: string) {
  const { body: { id } } = await call('eli', 'POST', '/pages', { team: 'eng', title: `Title-${level}`, body: `text-${level}` });
  const by = level === 'public' ? 'olu' : 'eli';
  let { version } = (await call('eli', 'POST', `/pages/${id}/publish`, { version: 1, visibility: level === 'public' ? 'team' : level })).body;
  if (level === 'public') ({ version } = (await call(by, 'PUT', `/pages/${id}/visibility`, { version, visibility: 'public' })).body);
  expect(version).toBeGreaterThan(1);
  return id as string;
}

/** Every address of the API. A new one fails here until it is added, and so gets the checks below. */
const READS = ['/pages/:id', '/pages/:id/draft', '/pages/:id/history', '/pages/:id/history/:n', '/pages/:id/shares'];
const LISTS = ['/pages', '/teams', '/teams/:id/members', '/notices', '/audit', '/accounts', '/invitations', '/account'];
const WRITES: [string, string, unknown?][] = [
  ['POST', '/pages', { team: 'eng', title: 'T' }], ['PUT', '/pages/:id/draft', { version: 1, title: 'T', body: 'x' }], ['DELETE', '/pages/:id/draft', { version: 1 }],
  ['POST', '/pages/:id/publish', { version: 1 }], ['PUT', '/pages/:id/visibility', { version: 1, visibility: 'company' }], ['PUT', '/pages/:id/shares/:person', { level: 'view' }],
  ['DELETE', '/pages/:id/shares/:person'], ['POST', '/pages/:id/trash'], ['POST', '/pages/:id/restore'], ['DELETE', '/pages/:id'], ['POST', '/pages/:id/transfer', { to: 'olu' }],
  ['POST', '/teams', { id: 'x', name: 'X', color: '#1f5eff' }], ['PATCH', '/teams/:id', { name: 'X' }], ['PUT', '/teams/:id/members/:person', { role: 'owner' }], ['DELETE', '/teams/:id/members/:person'],
  ['PUT', '/accounts/:id/kind', { kind: 'guest' }], ['PATCH', '/accounts/:id', { admin: true }], ['POST', '/accounts/:id/reset'],
  ['POST', '/invitations', { email: 'x@example.com', kind: 'member' }], ['DELETE', '/invitations/:id'], ['DELETE', '/account/passkeys/:id'], ['POST', '/account/codes'], ['POST', '/account/sessions/end-others'],
];
const OPEN = ['GET /health', 'GET /session', 'POST /join', 'POST /recover', 'POST /setup', 'GET /auth/*', 'POST /auth/*'];
const fill = (path: string, id: string) => path.replace(/^\/teams\/:id/, '/teams/eng').replace(':id', id).replace(':n', '1').replace(':person', 'mia');

describe('page API', () => {
  it('has only the addresses that are checked here', () => {
    const known = new Set([...OPEN, ...[...READS, ...LISTS].map((x) => `GET ${x}`), ...WRITES.map(([m, p]) => `${m} ${p}`)]);
    const real = new Set(app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path.replace(/^\/api/, '')}`));
    expect([...real].sort()).toEqual([...known].sort());
  });

  it('shows a hidden page exactly like one that does not exist, on every address', async () => {
    const hidden = { company: [null, 'gus', 'dan'], team: [null, 'gus', 'dan', 'mia', 'ana'], private: [null, 'gus', 'dan', 'mia', 'ana', 'vic', 'olu'] } as Record<string, Who[]>;
    for (const [level, people] of Object.entries(hidden)) {
      const id = await page(level);
      for (const who of people) {
        for (const path of READS) {
          const real = await call(who, 'GET', fill(path, id)), fake = await call(who, 'GET', fill(path, 'f'.repeat(32)));
          expect([level, who, path, real]).toEqual([level, who, path, fake]);
          expect(real.status).toBe(404);
        }
        for (const [method, path, body] of WRITES.filter(([, p]) => p.startsWith('/pages/:id'))) {
          const real = await call(who, method, fill(path, id), body), fake = await call(who, method, fill(path, 'f'.repeat(32)), body);
          expect([level, who, method, path, real]).toEqual([level, who, method, path, fake]);
          expect([401, 404]).toContain(real.status);
        }
        for (const path of ['/pages', '/pages?list=drafts', '/pages?list=trash', '/pages?team=eng', '/notices', '/audit']) {
          const { text } = await call(who, 'GET', path);
          expect([level, who, path, text.includes(`Title-${level}`) || text.includes(`text-${level}`)]).toEqual([level, who, path, false]);
        }
      }
      expect((await call('eli', 'GET', `/pages/${id}`)).body).toMatchObject({ title: `Title-${level}`, body: `text-${level}` });
    }
  });

  it('gives a visitor a public page without names, drafts or versions', async () => {
    const id = await page('public'), { version } = (await call('eli', 'GET', `/pages/${id}`)).body;
    expect((await call('eli', 'PUT', `/pages/${id}/draft`, { version, title: 'Title-public', body: 'waiting-draft' })).status).toBe(200);
    const res = await call(null, 'GET', `/pages/${id}`);
    expect(Object.keys(res.body).sort()).toEqual(['allowed', 'body', 'id', 'team', 'title', 'updated', 'visibility']);
    expect(res.body.allowed).toEqual([]);
    expect(res.cache).toBe('no-store');
    for (const path of ['/draft', '/history', '/history/1', '/shares']) expect([403, 404]).toContain((await call(null, 'GET', `/pages/${id}${path}`)).status);
    for (const path of ['/pages', '/teams', `/pages/${id}`]) for (const word of ['waiting-draft', 'eli', 'olu']) expect((await call(null, 'GET', path)).text).not.toContain(word);
  });

  it('refuses every change without a session, from another site, and by a disabled account', async () => {
    const id = await page('public');
    const before = JSON.stringify(await Promise.all(['pages', 'drafts', 'shares', 'roles', 'teams', 'accounts', 'audit', 'invitations'].map((t) => db.query(`SELECT * FROM ${t}`))));
    for (const [method, path, body] of WRITES) {
      expect([method, path, (await call(null, method, fill(path, id), body)).status]).toEqual([method, path, 401]);
      expect([method, path, (await call('dan', method, fill(path, id), body)).status]).toEqual([method, path, 401]);
      expect([method, path, (await call('olu', method, fill(path, id), body, { origin: 'https://evil.example' })).status]).toEqual([method, path, 403]);
    }
    expect(JSON.stringify(await Promise.all(['pages', 'drafts', 'shares', 'roles', 'teams', 'accounts', 'audit', 'invitations'].map((t) => db.query(`SELECT * FROM ${t}`))))).toBe(before);
  });

  it('keeps the audit log, accounts and invitations for admins, and notices for their owner', async () => {
    await page('team');
    for (const path of ['/audit', '/accounts', '/invitations']) {
      for (const [who, status] of [['ana', 200], ['olu', 403], ['mia', 403], ['gus', 404], ['dan', 401], [null, 401]] as const) expect([path, who, (await call(who, 'GET', path)).status]).toEqual([path, who, status]);
    }
    expect((await call('ana', 'GET', '/audit')).text).not.toContain('Title-team');
    // The owners of a team hear about a new owner.
    expect((await call('ana', 'PUT', '/teams/eng/members/mia', { role: 'owner' })).status).toBe(200);
    expect((await call('olu', 'GET', '/notices')).body.notices).toHaveLength(1);
    for (const who of ['eli', 'gus'] as const) expect((await call(who, 'GET', '/notices')).body.notices).toEqual([]);
  });

  it('saves nothing for a session that ended while the request ran, on every address', async () => {
    const tables = (await db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sessions'")).map((t) => t.name);
    const all = async () => JSON.stringify(await Promise.all(tables.map((t) => db.query(`SELECT * FROM ${t}`))));
    const live = await page('team'), draft = (await call('olu', 'POST', '/pages', { team: 'eng', title: 'Draft', body: 'x' })).body.id, gone = await page('team');
    await call('olu', 'POST', `/pages/${gone}/trash`);
    // A private page whose author is no longer in the team.
    const left = await page('private');
    await db.batch([{ sql: "UPDATE pages SET author = 'mia' WHERE id = ?", params: [left] }]);
    const { version } = (await call('eli', 'GET', `/pages/${live}`)).body;
    expect((await call('eli', 'PUT', `/pages/${live}/draft`, { version, title: 'Waiting', body: 'y' })).status).toBe(200);
    await call('olu', 'PUT', `/pages/${draft}/shares/mia`, { level: 'view' });
    const invitation = (await call('ana', 'POST', '/invitations', { email: 'new@example.com', kind: 'member' })).body.id;
    for (const n of [1, 2]) await db.batch([{ sql: "INSERT INTO passkeys (id, account, public_key, credential, counter, device_type, backed_up) VALUES (?, 'ana', 'k', ?, 0, 'multiDevice', 1)", params: [`key${n}`, `credential${n}`] }]);
    /** For each address, someone who may do it now, and what they send. */
    const allowed: Record<string, [Who, string, unknown?]> = {
      'POST /pages': ['eli', '/pages', { team: 'eng', title: 'T' }], 'PUT /pages/:id/draft': ['olu', `/pages/${draft}/draft`, { version: 1, title: 'New', body: 'x' }],
      'DELETE /pages/:id/draft': ['eli', `/pages/${live}/draft`], 'POST /pages/:id/publish': ['olu', `/pages/${draft}/publish`, { visibility: 'team' }],
      'PUT /pages/:id/visibility': ['olu', `/pages/${live}/visibility`, { visibility: 'company' }], 'PUT /pages/:id/shares/:person': ['olu', `/pages/${draft}/shares/vic`, { level: 'view' }],
      'DELETE /pages/:id/shares/:person': ['olu', `/pages/${draft}/shares/mia`], 'POST /pages/:id/trash': ['olu', `/pages/${live}/trash`], 'POST /pages/:id/restore': ['olu', `/pages/${gone}/restore`],
      'DELETE /pages/:id': ['olu', `/pages/${gone}`], 'POST /pages/:id/transfer': ['olu', `/pages/${left}/transfer`, { to: 'olu' }],
      'POST /teams': ['ana', '/teams', { id: 'new', name: 'New', color: '#1f5eff' }], 'PATCH /teams/:id': ['olu', '/teams/eng', { name: 'New' }],
      'PUT /teams/:id/members/:person': ['ana', '/teams/eng/members/mia', { role: 'owner' }], 'DELETE /teams/:id/members/:person': ['olu', '/teams/eng/members/vic'],
      'PUT /accounts/:id/kind': ['ana', '/accounts/mia/kind', { kind: 'guest' }], 'PATCH /accounts/:id': ['ana', '/accounts/mia', { admin: true }], 'PATCH /accounts/:id disabled': ['ana', '/accounts/mia', { disabled: true }], 'POST /accounts/:id/reset': ['ana', '/accounts/mia/reset'],
      'POST /invitations': ['ana', '/invitations', { email: 'x@example.com', kind: 'member' }], 'DELETE /invitations/:id': ['ana', `/invitations/${invitation}`],
      'DELETE /account/passkeys/:id': ['ana', '/account/passkeys/key1'], 'POST /account/codes': ['ana', '/account/codes'], 'POST /account/sessions/end-others': ['ana', '/account/sessions/end-others'],
    };
    expect([...new Set(Object.keys(allowed).map((x) => x.split(' ', 2).join(' ')))].sort()).toEqual(WRITES.map(([m, p]) => `${m} ${p}`).sort());
    const batch = db.batch, sessions = await db.query<Record<string, string | null>>('SELECT * FROM sessions');
    const put = (row: Record<string, string | null>) => batch([{ sql: `INSERT OR IGNORE INTO sessions (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, params: Object.values(row) }]);
    for (const [address, [who, path, body]] of Object.entries(allowed)) {
      const [method] = address.split(' '), id = /^\/pages\/(\w+)/.exec(path)?.[1], [found] = id ? await db.query<{ version: number }>('SELECT version FROM pages WHERE id = ?', [id]) : [];
      const sent = /draft|publish|visibility$/.test(address) && found ? { ...(body as object), version: found.version } : body, before = await all();
      let ran = 0;
      // The session passes the check at the start, and ends just before the first write.
      db.batch = async (list) => { if (!ran++) await batch([{ sql: 'DELETE FROM sessions WHERE id = ?', params: [who] }]); return batch(list); };
      const late = await call(who, method, path, sent);
      db.batch = batch;
      expect([address, ran, late.status, late.body.code]).toEqual([address, 1, 401, 'sign-in']);
      expect([address, await all()]).toEqual([address, before]);
      expect([address, (await db.query('SELECT id FROM sessions')).length]).toEqual([address, PEOPLE.length - 1]);
      await put(sessions.find((x) => x.id === who)!);
    }
  });

  it('gives a request of an ended session no reason but that, on every address', async () => {
    const id = await page('team'), batch = db.batch, query = db.query, end = (who: Who) => batch([{ sql: 'DELETE FROM sessions WHERE id = ?', params: [who] }]);
    const sessions = await query<Record<string, string | null>>('SELECT * FROM sessions');
    for (const [method, path] of WRITES) for (const who of ['ana', 'mia', 'gus'] as const) for (const body of [undefined, {}, { team: 'none', title: 'T', id: 'eng', name: 'N', color: '#1f5eff', kind: 'guest', email: 'olu@example.com', admin: true, role: 'viewer', level: 'view', visibility: 'team', version: 99, to: 'nobody' }]) {
      // The session ends right after the check at the start of the request.
      let ended = false;
      db.query = async <T>(sql: string, params?: Parameters<typeof query>[1]) => { const rows = await query<T>(sql, params); if (!ended && /SELECT id, name, email, kind, admin FROM accounts/.test(sql)) { ended = true; await end(who); } return rows; };
      const late = await call(who, method, path.replace(':id', path.startsWith('/pages') ? id : 'nobody').replace(':person', 'nobody'), body);
      db.query = query;
      expect([method, path, who, ended, late.status, late.body.code]).toEqual([method, path, who, true, 401, 'sign-in']);
      const row = sessions.find((x) => x.id === who)!;
      await batch([{ sql: `INSERT INTO sessions (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, params: Object.values(row) }]);
    }
  });

  it('gives no reason when it cannot look for the session', async () => {
    const query = db.query, log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call('mia', 'POST', '/pages/nobody/trash')).status).toBe(404);
    db.query = async (sql, params) => { if (sql.startsWith('SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM sessions')) throw new Error('fault'); return query(sql, params); };
    const late = await call('mia', 'POST', '/pages/nobody/trash');
    db.query = query;
    expect([late.status, late.text]).toEqual([500, '{"error":"Something went wrong. Try again."}']);
    log.mockRestore();
  });

  it('asks for a recent sign-in before a page or a team gets a new owner', async () => {
    const id = await page('team');
    await db.batch([{ sql: 'UPDATE sessions SET created = ?', params: [new Date(Date.now() - 11 * 60_000).toISOString()] }]);
    for (const x of [await call('olu', 'POST', `/pages/${id}/transfer`, { to: 'olu' }), await call('ana', 'PUT', '/teams/eng/members/mia', { role: 'owner' })]) expect([x.status, x.body.code]).toEqual([403, 'confirm']);
    expect((await call('olu', 'PUT', '/teams/eng/members/mia', { role: 'viewer' })).status).toBe(200);
  });

  it('answers a value of the wrong kind with 422, never with an internal error', async () => {
    const log = vi.spyOn(console, 'error'), id = await page('team');
    const odd = [undefined, null, 1.5, -1, '1', true, [], {}, { $gt: '' }, 'x', '__proto__'];
    for (const value of odd) {
      for (const [method, path, body] of [
        ['PUT', '/draft', { version: value, title: 'T', body: 'x' }], ['PUT', '/draft', { version: 1, title: value === 'x' || value === '1' || value === '__proto__' ? 5 : value, body: 'x' }],
        ['PUT', '/visibility', { version: 1, visibility: value }], ['PUT', '/shares/mia', { level: value }], ['DELETE', '/draft', { version: value }],
      ] as const) expect([value, path, (await call('eli', method, `/pages/${id}${path}`, body)).status]).toEqual([value, path, 422]);
      expect((await call('olu', 'PUT', '/teams/eng/members/mia', { role: value })).status).toBe(422);
    }
    for (const query of ['list=history', 'list=all', 'limit=-1', 'limit=1e9', 'updated=x', 'after=x']) expect([query, (await call('eli', 'GET', `/pages?${query}`)).status]).toEqual([query, 422]);
    for (const path of ['history/0x1', 'history/-1', 'history?before=1%20OR%201']) expect((await call('eli', 'GET', `/pages/${id}/${path}`)).status).toBe(422);
    expect(log).not.toHaveBeenCalled();
  });

  it('takes a page through writing, publishing, sharing and the trash', async () => {
    const id = await page('team');
    let { version } = (await call('eli', 'GET', `/pages/${id}`)).body;
    ({ version } = (await call('eli', 'PUT', `/pages/${id}/draft`, { version, title: 'Second', body: 'two' })).body);
    expect((await call('olu', 'PUT', `/pages/${id}/draft`, { version: version - 1, title: 'Late', body: 'old' })).status).toBe(409);
    expect((await call('vic', 'GET', `/pages/${id}`)).body.title).toBe('Title-team');
    expect((await call('eli', 'POST', `/pages/${id}/publish`, { version })).status).toBe(200);
    expect((await call('vic', 'GET', `/pages/${id}`)).body.title).toBe('Second');
    expect((await call('eli', 'GET', `/pages/${id}/history`)).body.versions.map((x: { title: string }) => x.title)).toEqual(['Second', 'Title-team']);
    expect((await call('mia', 'GET', `/pages/${id}`)).status).toBe(404);
    expect((await call('olu', 'PUT', `/pages/${id}/shares/mia`, { level: 'view' })).status).toBe(200);
    expect((await call('mia', 'GET', `/pages/${id}`)).body.body).toBe('two');
    expect((await call('olu', 'DELETE', `/pages/${id}/shares/mia`)).status).toBe(200);
    expect((await call('mia', 'GET', `/pages/${id}`)).status).toBe(404);
    expect((await call('olu', 'POST', `/pages/${id}/trash`)).status).toBe(200);
    expect((await call('vic', 'GET', `/pages/${id}`)).status).toBe(404);
    expect((await call('olu', 'POST', `/pages/${id}/restore`)).status).toBe(200);
  });

  it('accepts the longest page, and refuses a larger body', async () => {
    expect((await call('eli', 'POST', '/pages', { team: 'eng', title: 'Long', body: '"'.repeat(400_000) })).status).toBe(201);
    expect((await call('eli', 'POST', '/pages', { team: 'eng', title: 'Long', body: 'x'.repeat(400_001) })).status).toBe(422);
    expect((await call('eli', 'POST', '/pages', { team: 'eng', title: 'Long', body: 'x'.repeat(2_600_000) })).body.error).toBe('This is too large.');
  });
});
