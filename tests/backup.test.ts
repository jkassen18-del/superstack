import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/shared/app';
import { backup, COPIED, LEFT_OUT, PIECE, type End, type Table } from '../src/shared/backup';
import { hash } from '../src/shared/members';
import type { Db } from '../src/shared/ports';
import { restore, type Report } from '../src/shared/restore';
import { seal } from '../src/shared/seal';
import { SPEC } from './support/addresses';
import { drawer, SAMPLES } from './support/files';
import { ORIGIN, PEOPLE, site, type Site, type Who } from './support/site';
import { sqlite } from './support/sqlite';

const KEY = Buffer.alloc(32, 7).toString('base64'), OTHER = Buffer.alloc(32, 8).toString('base64');
const TABLES = Object.keys(COPIED) as Table[];
const HOSTILE = `'); DROP TABLE pages; --\n/* " \` */ BEGIN TRANSACTION; COMMIT; \\' \u0000\u0002 日本語 👩‍👩‍👧 é${'x'.repeat(40)}`;
let s: Site, store: ReturnType<typeof drawer>;

beforeEach(async () => {
  s = await site(); store = drawer();
  await s.call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  for (const [who, role] of [['olu', 'owner'], ['eli', 'editor'], ['vic', 'viewer']]) await role_(who, role);
});
afterEach(() => vi.useRealTimers());
const role_ = (who: string, role: string) => s.db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['eng', who, role] }]);
const version = async (id: string) => (await s.db.query<{ version: number }>('SELECT version FROM pages WHERE id = ?', [id]))[0].version;
const ok = async (answer: Promise<{ status: number; text: string; body: any }>) => { const done = await answer; expect([done.status, done.status < 300 || done.text]).toEqual([done.status, true]); return done.body; };
const draft = async (title: string, body = 'x', who: Who = 'eli', more = {}) => (await ok(s.call(who, 'POST', '/pages', { team: 'eng', title, body, ...more }))).id as string;
const save = async (id: string, title: string, body: string, who: Who = 'eli') => ok(s.call(who, 'PUT', `/pages/${id}/draft`, { version: await version(id), title, body }));
const publish = async (id: string, visibility = 'team', who: Who = 'eli') => ok(s.call(who, 'POST', `/pages/${id}/publish`, { version: await version(id), visibility }));
const page = async (title: string, body: string, visibility = 'team') => { const id = await draft(title, body); await publish(id, visibility); return id; };

const job = async (key = KEY, db: Db = s.db) => backup(db, s.files, store, await seal(key));
/** Runs the job until nothing is left to do. */
async function finish(turn: Awaited<ReturnType<typeof job>>, between = async () => {}) {
  const done: string[] = [];
  for (let did = await turn(); did; did = await turn()) { done.push(did); expect(done.length).toBeLessThan(500); await between(); }
  return done;
}
const newest = async () => (await s.db.query<{ id: string }>('SELECT id FROM backups WHERE finished IS NOT NULL ORDER BY started DESC LIMIT 1'))[0].id;
interface Restored { db: ReturnType<typeof sqlite>; files: Map<string, Uint8Array>; pages: string[]; report: Report; lines: string[] }
async function back({ id, key = KEY, read = async (name: string) => store.all.get(name)?.bytes, invitation }: { id?: string; key?: string; read?: (name: string) => Promise<Uint8Array | undefined>; invitation?: { email: string; hash: string } } = {}): Promise<Restored> {
  const db = sqlite(), files = new Map<string, Uint8Array>(), pages: string[] = [], lines: string[] = [];
  const report = await restore(id ?? await newest(), read, await seal(key), {
    sql: (line) => { lines.push(line); },
    file: (file, bytes, first) => { files.set(file, first ? bytes : Buffer.concat([files.get(file)!, bytes])); },
    page: (team, title, _, text) => { pages.push(`${team}/${title}: ${text}`); },
  }, { invitation });
  for (const line of lines) await db.batch([{ sql: line }]);
  expect(await db.query('PRAGMA foreign_key_check')).toEqual([]);
  return { db, files, pages, report, lines };
}
const dump = async (db: Db, table: string, columns: readonly string[] = ['*']) => (await db.query(`SELECT ${columns.join(', ')} FROM ${table}`)).map((x) => JSON.stringify(x)).sort();
/** Everything that a backup holds is the same in both. */
async function same(db: Db) {
  for (const table of TABLES) expect([table, await dump(db, table, COPIED[table])]).toEqual([table, await dump(s.db, table, COPIED[table])]);
  expect(await dump(db, 'endpoints')).toEqual(await dump(s.db, 'endpoints'));
  expect(await dump(db, 'texts', ['page', 'name', 'title', 'body'])).toEqual(await dump(s.db, 'texts', ['page', 'name', 'title', 'body']));
}
/** The restored site, with the sessions of these tests, which no backup holds. */
async function opened({ db, files }: Restored, more: Partial<Parameters<typeof createApp>[0]> = {}) {
  const kept = drawer();
  for (const [id, bytes] of files) kept.all.set(id, { bytes: new Uint8Array(bytes), type: '' });
  const later = new Date(Date.now() + 86_400_000).toISOString(), now = new Date().toISOString();
  for (const who of PEOPLE) await db.batch([{ sql: 'INSERT INTO sessions (id, account, token, expires, created, updated) SELECT ?, id, ?, ?, ?, ? FROM accounts WHERE id = ?', params: [who, `session-token-of-${who}`, later, now, now, who] }]);
  const app = createApp({ db, files: kept, origin: ORIGIN, secret: 'a-secret-only-for-these-tests-0123456789', ...more });
  return async (who: Who, path: string, method = 'GET', body?: object) => {
    const res = await app.request(`${ORIGIN}/api${path}`, { method, body: body && JSON.stringify(body), headers: { ...(who && { cookie: s.cookies.get(who)! }), ...(body && { origin: ORIGIN, 'content-type': 'application/json' }) } });
    return { status: res.status, bytes: new Uint8Array(await res.clone().arrayBuffer()), text: await res.text() };
  };
}

/** A site with one of everything. */
async function everything() {
  const home = await page('Handbook', 'Start here. See [[Release plan]] and [[Nothing yet]].', 'company'), plan = await page('Release plan', 'Ship the zebra. [[Handbook]]');
  const said = await ok(s.call('mia', 'POST', `/pages/${home}/comments`, { text: HOSTILE, quote: 'Start here' }));
  await ok(s.call('eli', 'POST', `/pages/${home}/comments`, { text: 'Thanks', thread: said.id }));
  await ok(s.call('eli', 'PUT', `/pages/${home}/comments/${said.id}`, { resolved: true }));
  await ok(s.call('eli', 'PUT', `/pages/${home}/labels`, { version: await version(home), labels: ['how-to', 'größe'] }));
  // A protected page with a reviewer, a change that waits with an approval, and one that nobody else has seen.
  await ok(s.call('olu', 'PUT', `/pages/${home}/protection`, { version: await version(home), on: true, reviewers: ['vic'] }));
  const picture = (await s.upload('eli', home, 'dog.png', SAMPLES.png)).body.id;
  const change = await ok(s.call('eli', 'POST', `/pages/${home}/proposals`, {}));
  await ok(s.call('eli', 'PUT', `/proposals/${change.id}`, { version: 1, title: 'Handbook', body: `Start there. @[image](${picture} A dog)\n\n@[image](${picture} A dog)` }));
  await ok(s.call('eli', 'POST', `/proposals/${change.id}/send`, { version: 2, note: HOSTILE }));
  await ok(s.call('vic', 'POST', `/proposals/${change.id}/approve`, { version: 3, revision: 1 }));
  await ok(s.call('mia', 'POST', `/pages/${home}/proposals`, {}));
  const api = await ok(s.call('eli', 'POST', '/apis', { team: 'eng', visibility: 'team', source: JSON.stringify({ openapi: '3.1.0', info: { title: HOSTILE, version: '2' }, paths: { '/zebras': { get: { summary: HOSTILE }, post: {} } } }) }));
  await ok(s.call('eli', 'PUT', `/apis/${api.id}/shares/mia`));
  await ok(s.call('eli', 'POST', '/apis', { team: 'eng', visibility: 'private', source: SPEC }));
  const child = await draft('Child', 'Below the plan', 'eli', { parent: plan });
  const up = await s.upload('eli', plan, 'cat.png', SAMPLES.png);
  expect(up.status).toBe(201);
  await save(plan, 'Release plan', `Ship the zebra again. @[image](${up.body.id} A cat)`);
  await publish(plan);
  await save(plan, 'Release plan', 'Not published yet');
  const mine = await draft(HOSTILE.slice(0, 60).replace(/[\n\u0000\u0002]/g, ' '), HOSTILE.replace(/[\u0000]/g, ''), 'olu');
  await ok(s.call('olu', 'PUT', `/pages/${mine}/shares/gus`, { version: await version(mine), level: 'view' }));
  await page('Open', 'For all', 'team').then(async (id) => ok(s.call('olu', 'PUT', `/pages/${id}/visibility`, { version: await version(id), visibility: 'public' })));
  const bin = await page('Old', 'In the trash');
  await ok(s.call('olu', 'POST', `/pages/${bin}/trash`, { version: await version(bin) }));
  await s.db.batch([
    { sql: "INSERT INTO passkeys (id, account, name, public_key, credential, counter, device_type, backed_up) VALUES ('k', 'eli', 'Phone', 'public-part', 'credential', 3, 'multiDevice', 1)" },
    { sql: "INSERT INTO codes (hash, account) VALUES ('hash-of-a-code', 'eli')" },
    { sql: "INSERT INTO connections (id, account, client, name, drafts, access, created, expires) VALUES ('c', 'eli', 'https://claude.ai/x', 'Claude', 1, 'hash-of-a-token', '', '9')" },
  ]);
  return { home, plan, child, mine, bin, change: change.id as string, file: up.body.id };
}

describe('a backup', () => {
  it('holds every column of every table, or says that it leaves it out', async () => {
    const tables = (await s.db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'found_%' AND name NOT LIKE 'sqlite_%'")).map((x) => x.name);
    expect(tables.length).toBeGreaterThan(20);
    const known = new Set([...LEFT_OUT, ...TABLES.flatMap((t) => COPIED[t].map((c) => `${t}.${c}`))]), unknown: string[] = [];
    for (const table of tables.filter((t) => !known.has(t))) for (const { name } of await s.db.query<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)) if (!known.has(`${table}.${name}`)) unknown.push(`${table}.${name}`);
    expect(unknown).toEqual([]);
  });

  it('leaves out a suggested change whose page was copied before the version that it starts from', async () => {
    await everything();
    expect(await s.db.query('SELECT 1 FROM shown')).toHaveLength(1);
    await s.db.batch([{ sql: "UPDATE proposals SET base = 9 WHERE account = 'eli'" }]);
    await finish(await job());
    const { db } = await back();
    expect(await db.query('SELECT account FROM proposals')).toEqual([{ account: 'mia' }]);
    expect(await db.query('SELECT 1 FROM shown')).toEqual([]);
  });

  it('comes back the same in an empty database, with search, links, files and access', async () => {
    const { plan, home, file, mine } = await everything();
    expect(await finish(await job())).toEqual(['part', 'part', 'file', 'file']);
    const restored = await back();
    await same(restored.db);
    expect(restored.files.get(file)).toEqual(SAMPLES.png);
    expect(restored.report).toMatchObject({ missingFiles: [], lessAccess: [], leftOut: [], admins: ['ana (ana@example.com)'], rows: { pages: 6, accounts: 7 } });
    const get = await opened(restored);
    for (const who of [null, ...PEOPLE]) for (const path of ['/pages', '/search?q=zebra', '/links', '/teams', `/pages/${plan}`, `/pages/${plan}/history`, `/pages/${plan}/links`, `/pages/${home}`, `/pages/${mine}/draft`, `/files/${file}`]) {
      const now = await get(who, path), then = await s.send(who, 'GET', path);
      expect([who, path, now.status]).toEqual([who, path, then.status]);
      expect([who, path, Buffer.from(now.bytes).equals(Buffer.from(await then.arrayBuffer()))]).toEqual([who, path, true]);
    }
  });

  it('leaves out everything that gives access, and can be read only with the key', async () => {
    await everything();
    await finish(await job());
    const opener = await seal(KEY), names = [...store.all.keys()].filter((x) => !x.startsWith('files/'));
    let plain = '';
    for (const name of names) plain += new TextDecoder().decode(await opener.open(name, store.all.get(name)!.bytes));
    expect(plain).toContain('Ship the zebra');
    for (const secret of ['session-token-of', 'hash-of-a-code', 'hash-of-a-token']) expect([secret, plain.includes(secret)]).toEqual([secret, false]);
    for (const [name, { bytes }] of store.all) expect([name, /zebra|eli|PNG/.test(Buffer.from(bytes).toString('latin1'))]).toEqual([name, false]);
    const { db } = await back();
    for (const table of LEFT_OUT.filter((x) => !['texts', 'found', 'endpoints', 'turns', 'files.copied', 'accounts.told'].includes(x))) expect([table, await dump(db, table)]).toEqual([table, []]);
  });

  it('works in small pieces when the site is large, within the limits of each run', async () => {
    const big = 'Fünf Wörter und ein Emoji 🦓. '.repeat(9000);
    for (let i = 0; i < 4; i++) await page(`Big ${i}`, `${i} ${big}`);
    for (let i = 0; i < 900; i++) await s.db.batch([
      { sql: "INSERT INTO pages (id, team, author, visibility, revision, updated, stamp, place) VALUES (?, 'eng', 'eli', 'team', 1, '2026', 's', 'a')", params: [`p${i}`] },
      { sql: "INSERT INTO revisions (page, n, title, body, visibility, account, saved) VALUES (?, 1, ?, 'words', 'team', 'eli', '2026')", params: [`p${i}`, `P ${i}`] },
      { sql: "INSERT INTO texts (page, name, title, body) VALUES (?, ?, ?, 'words')", params: [`p${i}`, `p ${i}`, `P ${i}`] },
    ]);
    const home = await draft('Files'), film = new Uint8Array(PIECE * 2 + 1000).fill(65);
    film.set(SAMPLES.mp4);
    const up = await s.upload('eli', home, 'film.mp4', film);
    expect(up.status).toBe(201);
    await save(home, 'Files', `@[video](${up.body.id} Film)`);
    const turn = await job(), done = await finish(async () => { s.db.count = 0; const did = await turn(); expect(s.db.count).toBeLessThanOrEqual(50); return did; });
    expect(done.filter((x) => x === 'part').length).toBeGreaterThanOrEqual(3);
    expect(done.filter((x) => x === 'file').length).toBe(3);
    const restored = await back();
    await same(restored.db);
    expect(Buffer.from(restored.files.get(up.body.id)!).equals(Buffer.from(film))).toBe(true);
    // One statement for the database may take 100 kB.
    expect(Math.max(...restored.lines.map((x) => x.length))).toBeLessThan(100_000);
  });

  it('can be written out as plain Markdown', async () => {
    await page('Guide', '# Steps\n\nFirst');
    await finish(await job());
    expect((await back()).pages).toEqual(['Engineering/Guide: # Steps\n\nFirst']);
  });
});

describe('a site that changes while the backup is made', () => {
  const big = 'word '.repeat(60_000);
  /** Runs one change after the first part. */
  const during = async (change: () => Promise<unknown>) => { let done = false; await finish(await job(), async () => { if (!done) { done = true; await change(); } }); };

  it('never shows a new private text under the earlier access', async () => {
    const id = await page('Plan', big), others = [await page('A', big), await page('B', big)];
    await during(async () => {
      for (const x of [id, ...others]) {
        await ok(s.call('eli', 'PUT', `/pages/${x}/visibility`, { version: await version(x), visibility: 'private' }));
        await save(x, 'Plan', 'SECRET words'); await publish(x, 'private'); await save(x, 'Plan', 'SECRET draft');
      }
    });
    const restored = await back(), get = await opened(restored);
    expect(await restored.db.query('SELECT r.n FROM revisions r JOIN pages p ON p.id = r.page WHERE r.n > p.revision')).toEqual([]);
    for (const x of [id, ...others]) for (const path of [`/pages/${x}`, `/pages/${x}/draft`, `/pages/${x}/history`, '/search?q=secret']) expect([path, (await get('olu', path)).text.includes('SECRET')]).toEqual([path, false]);
  });

  it('copies a page, its draft and its shares as they were at one moment', async () => {
    const id = await page('Plan', 'Open text');
    let changed = 0;
    // Someone makes the page private and writes a secret draft between the queries that read the page and its draft.
    const db: Db = { ...s.db, dialect: s.db.dialect, batch: s.db.batch, query: async (sql, params) => {
      if (/FROM drafts x/.test(sql) && !changed++) {
        await ok(s.call('eli', 'PUT', `/pages/${id}/visibility`, { version: await version(id), visibility: 'private' }));
        await save(id, 'Plan', 'SECRET draft');
      }
      return s.db.query(sql, params);
    } };
    await finish(await job(KEY, db));
    expect(changed).toBeGreaterThan(1);
    const { db: now } = await back();
    expect(await now.query('SELECT p.visibility, d.body FROM pages p JOIN drafts d ON d.page = p.id')).toEqual([{ visibility: 'private', body: 'SECRET draft' }]);
  });

  it('copies an API and its shares as they were at one moment', async () => {
    const { id } = await ok(s.call('eli', 'POST', '/apis', { team: 'eng', visibility: 'team', source: SPEC }));
    await ok(s.call('eli', 'PUT', `/apis/${id}/shares/mia`));
    let changed = 0;
    const db: Db = { ...s.db, dialect: s.db.dialect, batch: s.db.batch, query: async (sql, params) => {
      // Between the queries that read the API and its shares.
      if (/FROM api_shares x/.test(sql) && !changed++) await ok(s.call('eli', 'PUT', `/apis/${id}/visibility`, { version: 2, visibility: 'private' }));
      return s.db.query(sql, params);
    } };
    await finish(await job(KEY, db));
    expect(changed).toBeGreaterThan(1);
    const { db: now } = await back();
    expect([await now.query('SELECT team, visibility FROM apis'), await now.query('SELECT * FROM api_shares')]).toEqual([[{ team: 'eng', visibility: 'private' }], []]);
  });

  it('leaves out what was shared with someone who became a guest meanwhile, and says so (T28)', async () => {
    const id = await page('Plan', 'Open text'), kept = await page('Other', 'x');
    await ok(s.call('eli', 'PUT', `/pages/${id}/visibility`, { version: await version(id), visibility: 'private' }));
    await ok(s.call('eli', 'PUT', `/pages/${id}/shares/mia`, { level: 'edit' }));
    await ok(s.call('eli', 'PUT', `/pages/${kept}/shares/vic`, { level: 'view' }));
    const { id: api } = await ok(s.call('eli', 'POST', '/apis', { team: 'eng', visibility: 'private', source: SPEC }));
    await ok(s.call('eli', 'PUT', `/apis/${api}/shares/mia`));
    // The shares are copied, and then they end.
    const db: Db = { ...s.db, dialect: s.db.dialect, batch: s.db.batch, query: async (sql, params) => {
      if (/FROM files x/.test(sql) && (await s.db.query("SELECT 1 FROM accounts WHERE id = 'mia' AND kind = 'member'")).length) await ok(s.call('ana', 'PUT', '/accounts/mia/kind', { kind: 'guest' }));
      return s.db.query(sql, params);
    } };
    await finish(await job(KEY, db));
    const { db: now, report } = await back();
    expect([await now.query('SELECT page, account FROM shares'), await now.query('SELECT * FROM api_shares')]).toEqual([[{ page: kept, account: 'vic' }], []]);
    expect(report.lessAccess).toEqual([expect.stringMatching(/^mia: became a guest while .* left out$/)]);
  });

  it('keeps the later of two changes that one person suggested meanwhile', async () => {
    const id = await page('Plan', 'One'), made: string[] = [], start = async (body: string) => { const { id: x } = await ok(s.call('vic', 'POST', `/pages/${id}/proposals`, {})); await ok(s.call('vic', 'PUT', `/proposals/${x}`, { version: 1, title: 'Plan', body })); made.push(x); };
    for (const order of ['first', 'last']) {
      made.length = 0;
      await start('Early words');
      // The copy goes by ID, so the later one can come before or after the early one.
      await s.db.batch([{ sql: 'UPDATE proposals SET id = ?, saved = ? WHERE id = ?', params: [(order === 'first' ? '0' : 'f').repeat(32), '2026-01-01T00:00:00.000Z', made[0]] }]);
      const [early] = await s.db.query<Record<string, string>>('SELECT * FROM proposals');
      await ok(s.call('vic', 'DELETE', `/proposals/${early.id}`));
      await start('Later words');
      // Both are in the backup, as when the change happens between two parts.
      const db: Db = { ...s.db, dialect: s.db.dialect, batch: s.db.batch, query: async (sql, params) => {
        const rows = await s.db.query<any>(sql, params);
        return /FROM proposals x/.test(sql) && rows.length && !(params ?? []).includes(early.id) ? [...rows, { ...rows[0], ...early }].sort((a, b) => (a.id < b.id ? -1 : 1)) : rows;
      } };
      await finish(await job(KEY, db));
      expect([order, await (await back()).db.query('SELECT body FROM proposals')]).toEqual([order, [{ body: 'Later words' }]]);
      await ok(s.call('vic', 'DELETE', `/proposals/${made[1]}`));
      await s.db.batch([{ sql: 'DELETE FROM backups' }]);
    }
  });

  it('gives nobody access that they had only at the start, or only at the end', async () => {
    for (const t of ['A', 'B', 'C']) await page(t, big);
    await role_('ana', 'viewer');
    await during(async () => {
      const set = (sql: string) => s.db.batch([{ sql }]);
      await set("DELETE FROM roles WHERE account = 'vic'"); await role_('mia', 'owner');
      await set("UPDATE roles SET role = 'viewer' WHERE account = 'eli'"); await set("UPDATE roles SET role = 'owner' WHERE account = 'ana'"); await set("UPDATE roles SET role = 'viewer' WHERE account = 'olu'"); await set("UPDATE roles SET role = 'owner' WHERE account = 'olu'");
      await set("UPDATE accounts SET admin = 1 WHERE id = 'mia'"); await set("UPDATE accounts SET disabled = 0 WHERE id = 'dan'"); await set("UPDATE accounts SET kind = 'member' WHERE id = 'gus'");
      await set("INSERT INTO accounts (id, name, kind) VALUES ('new', 'New', 'member')"); await role_('gus', 'editor');
    });
    const { db, report } = await back();
    expect(await db.query('SELECT account, role FROM roles ORDER BY account')).toEqual([{ account: 'ana', role: 'viewer' }, { account: 'eli', role: 'viewer' }, { account: 'olu', role: 'owner' }]);
    expect(await db.query("SELECT id, kind, admin, disabled FROM accounts WHERE id IN ('mia', 'dan', 'gus', 'new') ORDER BY id")).toEqual([
      { id: 'dan', kind: 'member', admin: 0, disabled: 1 }, { id: 'gus', kind: 'guest', admin: 0, disabled: 0 }, { id: 'mia', kind: 'member', admin: 0, disabled: 0 }, { id: 'new', kind: 'member', admin: 0, disabled: 1 },
    ]);
    expect(report.lessAccess.length).toBe(7);
  });

  it('leaves out a page that is deleted for good, and still restores the rest', async () => {
    const ids = [await page('A', big), await page('B', big), await page('C', big)];
    await during(async () => { await s.db.batch(ids.slice(0, 2).map((id) => ({ sql: 'DELETE FROM pages WHERE id = ?', params: [id] }))); });
    const { db, report } = await back();
    const left = (await db.query<{ id: string }>('SELECT id FROM pages')).map((x) => x.id);
    expect(left).toContain(ids[2]);
    expect(report.leftOut.length).toBe(3 - left.length);
    expect(await db.query('SELECT p.id FROM pages p WHERE p.revision IS NOT NULL AND NOT EXISTS (SELECT 1 FROM revisions r WHERE r.page = p.id AND r.n = p.revision)')).toEqual([]);
  });

  it('leaves out a draft that is deleted between two queries', async () => {
    const id = await draft('Gone', 'x');
    const db: Db = { ...s.db, dialect: s.db.dialect, batch: s.db.batch, query: async (sql, params) => {
      if (/FROM drafts x/.test(sql)) await s.db.batch([{ sql: 'DELETE FROM pages WHERE id = ?', params: [id] }]);
      return s.db.query(sql, params);
    } };
    await finish(await job(KEY, db));
    expect(await (await back()).db.query('SELECT id FROM pages')).toEqual([]);
  });

  it('is one job at a time, and goes on after a failure', async () => {
    await page('A', 'x');
    const turn = await job(), put = store.put;
    store.put = async () => { throw new Error('The store is away'); };
    await expect(turn()).rejects.toThrow('away');
    store.put = put;
    expect((await Promise.all([turn(), turn(), turn()])).filter(Boolean)).toEqual(['part']);
    await finish(turn);
    await same((await back()).db);
  });
});

describe('a damaged or foreign backup', () => {
  const names = () => [...store.all.keys()];
  beforeEach(async () => { await everything(); await finish(await job()); });

  it('is refused with another key', async () => { await expect(back({ key: OTHER })).rejects.toThrow('another key'); });
  it('is refused when one bit has changed, wherever it is', async () => {
    for (const name of names()) for (const at of [9, 25, -1]) {
      const read = async (x: string) => { const bytes = store.all.get(x)?.bytes.slice(); if (x === name) bytes![at < 0 ? bytes!.length - 1 : at] ^= 1; return bytes; };
      await expect(back({ read })).rejects.toThrow('damaged or was changed');
    }
  });
  it('is refused when parts trade places, come from another backup or are missing', async () => {
    const id = await newest();
    await expect(back({ read: async (x) => store.all.get(x === `${id}/00000` ? `${id}/end` : x)?.bytes })).rejects.toThrow('damaged or was changed');
    await expect(back({ read: async (x) => (x.endsWith('/00000') ? undefined : store.all.get(x)?.bytes) })).rejects.toThrow('missing');
    await expect(back({ id: '2020-01-01-aaaaaaaa', read: async (x) => store.all.get(x.replace('2020-01-01-aaaaaaaa', id))?.bytes })).rejects.toThrow('damaged or was changed');
  });
  it('says which files are missing, and restores the rest', async () => {
    const { report, db } = await back({ read: async (x) => (x.startsWith('files/') ? undefined : store.all.get(x)?.bytes) });
    expect(report.missingFiles.sort()).toEqual([expect.stringMatching(/^cat\.png \(\w+\)$/), expect.stringMatching(/^dog\.png \(\w+\)$/)]);
    await same(db);
  });
  it('does not mix with a site that is in use', async () => {
    const { lines } = await back();
    expect(lines[0]).toContain('the-database-is-not-empty');
    await expect(s.db.batch([{ sql: lines[0] }])).rejects.toThrow('NOT NULL');
  });
  it('refuses a key that is too short', async () => {
    for (const key of ['', 'short', Buffer.alloc(16).toString('base64'), `${KEY}AAAA`]) await expect(seal(key)).rejects.toThrow('32 bytes');
  });
});

describe('how long backups stay', () => {
  it('keeps each day for a week, then one a week for four weeks, and nothing longer', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-01T00:05:00Z') });
    const id = await draft('Page', 'x'), up = await s.upload('eli', id, 'cat.png', SAMPLES.png);
    const turn = await job();
    await finish(turn);
    expect(store.all.has(`files/${up.body.id}/000`)).toBe(true);
    await s.db.batch([{ sql: 'DELETE FROM files' }]);
    const days = async () => (await s.db.query<{ started: string }>('SELECT started FROM backups ORDER BY started DESC')).map((x) => Math.round((Date.now() - Date.parse(x.started)) / 86_400_000));
    for (let day = 1; day <= 60; day++) {
      vi.setSystemTime(new Date(Date.parse('2026-03-01T00:05:00Z') + day * 86_400_000));
      await finish(turn);
      const kept = await days();
      expect(kept.slice(0, Math.min(day + 1, 8))).toEqual(Array.from({ length: Math.min(day + 1, 8) }, (_, i) => i));
      expect(Math.max(...kept)).toBeLessThanOrEqual(28);
      expect(kept.length).toBeLessThanOrEqual(12);
      // A backup from the time when the site had this file can still show it.
      expect([day, store.all.has(`files/${up.body.id}/000`)]).toEqual([day, day <= 29]);
    }
    expect((await days()).length).toBeGreaterThanOrEqual(11);
    const known = (await s.db.query<{ id: string }>('SELECT id FROM backups')).map((x) => x.id);
    expect(new Set([...store.all.keys()].map((x) => x.split('/')[0]))).toEqual(new Set(known));
  });

  it('keeps the last finished one when new ones cannot finish, and tries again', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-01T00:05:00Z') });
    await page('A', 'x');
    const turn = await job();
    await finish(turn);
    const good = await newest(), put = store.put;
    store.put = async () => { throw new Error('away'); };
    for (let day = 1; day <= 40; day++) { vi.setSystemTime(new Date(Date.parse('2026-03-01T00:05:00Z') + day * 86_400_000)); await turn().catch(() => {}); }
    store.put = put;
    expect(await newest()).toBe(good);
    await turn();
    expect(await newest()).not.toBe(good);
    // Not the one that could not finish for so long, with pages from another month.
    expect(await newest()).toMatch(/^2026-04-(08|09|10)/);
    await same((await back()).db);
  });

  it('waits for a file that has not arrived yet', async () => {
    const id = await draft('Page', 'x'), up = await s.upload('eli', id, 'cat.png', SAMPLES.png), turn = await job();
    await s.db.batch([{ sql: "UPDATE files SET state = 'waiting'" }]);
    expect(await finish(turn)).toEqual(['part']);
    await s.db.batch([{ sql: "UPDATE files SET state = 'ready'" }]);
    expect(await finish(turn)).toEqual(['file']);
    expect(store.all.has(`files/${up.body.id}/000`)).toBe(true);
  });

  it('copies everything again with a new key', async () => {
    const { file } = await everything();
    await finish(await job());
    const before = store.all.get(`files/${file}/000`)!.bytes;
    store = drawer();
    expect(await finish(await job(OTHER))).toEqual(['part', 'part', 'file', 'file']);
    expect(store.all.get(`files/${file}/000`)!.bytes).not.toEqual(before);
    await same((await back({ key: OTHER })).db);
  });

  it('counts the copies of deleted files in the room for files', async () => {
    const id = await draft('Page', 'x');
    await s.db.batch([{ sql: "INSERT INTO copies (file, size, mark, gone) VALUES ('old', ?, '', '2026')", params: [4 * 1024 ** 3 - 899] }]);
    expect((await s.upload('eli', id, 'cat.png', SAMPLES.png)).status).toBe(422);
    await s.db.batch([{ sql: 'UPDATE copies SET size = size - 1' }]);
    expect((await s.upload('eli', id, 'cat.png', SAMPLES.png)).status).toBe(201);
  });
});

describe('after a restore', () => {
  it('lets only admins in until the site is opened', async () => {
    const { plan, file } = await everything();
    await finish(await job());
    const restored = await back(), get = await opened(restored, { closed: true });
    for (const who of [null, ...PEOPLE].filter((x) => x !== 'ana')) for (const path of ['/pages', '/teams', '/search?q=zebra', `/pages/${plan}`, `/files/${file}`, '/links']) {
      const answer = await get(who as Who, path);
      expect([who, path, answer.status, answer.text]).toEqual([who, path, 503, '{"error":"This site is closed while an admin checks it. Try again later.","code":"closed"}']);
    }
    expect((await get('eli', '/pages', 'POST', { team: 'eng', title: 'x', body: 'x' })).status).toBe(503);
    expect((await get('eli', '/mcp', 'POST', {})).status).toBe(404);
    expect((await get(null, '/session')).status).toBe(200);
    for (const path of ['/accounts', '/pages', '/teams/eng/members']) expect([path, (await get('ana', path)).status]).toEqual([path, 200]);
  });

  it('gives an admin a way in at a new address, once', async () => {
    await everything();
    await finish(await job());
    const token = 'a'.repeat(64), restored = await back({ invitation: { email: ' Ana@Example.com ', hash: await hash(token) } }), get = await opened(restored);
    expect((await get(null, '/join', 'POST', { token, email: 'eli@example.com' })).status).toBe(404);
    expect((await get(null, '/join', 'POST', { token, email: 'ana@example.com' })).status).toBe(200);
    await expect(back({ invitation: { email: 'eli@example.com', hash: 'x' } })).rejects.toThrow('No admin');
  });
});

it('tells only admins when the last backup was, and what is still to be copied', async () => {
  const { file } = await everything();
  expect(file).toBeTruthy();
  for (const who of [null, ...PEOPLE].filter((x) => x !== 'ana')) expect([who, (await s.call(who as Who, 'GET', '/backups')).status]).toEqual([who, who && who !== 'dan' ? (who === 'gus' ? 404 : 403) : 401]);
  expect((await s.call('ana', 'GET', '/backups')).body).toEqual({ on: false, last: null, waiting: 2 });
  await finish(await job());
  expect((await s.call('ana', 'GET', '/backups')).body).toEqual({ on: false, last: { finished: expect.stringMatching(/^20/), size: expect.any(Number) }, waiting: 0 });
  const id = await newest(), end = JSON.parse(new TextDecoder().decode(await (await seal(KEY)).open(`${id}/end`, store.all.get(`${id}/end`)!.bytes))) as End;
  expect(end.format).toBe(1);
});
