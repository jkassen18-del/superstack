import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { disk } from '../src/node/disk';
import { load, start, type Settings } from '../src/node/host';
import { sqlite } from '../src/node/sqlite';
import { MOST } from '../src/shared/pace';
import { restore } from '../src/shared/restore';
import { seal } from '../src/shared/seal';
import { SAMPLES } from './support/files';
import { ORIGIN, SECRET } from './support/site';

/** The server that runs on any computer, over real HTTP and with real files. */
const root = `${import.meta.dirname}/..`, KEY = Buffer.alloc(32, 7).toString('base64');
let folder: string, parts: { app: string; migrations: string }, env: Settings, running: Awaited<ReturnType<typeof start>>[] = [];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'host-'));
  parts = { app: join(folder, 'app'), migrations: `${root}/migrations` };
  mkdirSync(join(parts.app, 'assets'), { recursive: true });
  cpSync(`${root}/public/_headers`, join(parts.app, '_headers'));
  writeFileSync(join(parts.app, 'index.html'), '<!doctype html><title>App</title>');
  writeFileSync(join(parts.app, 'assets/a-1.js'), 'let a = 1;'.repeat(100));
  writeFileSync(join(folder, 'secret.txt'), 'SECRET');
  env = { ORIGIN, AUTH_SECRET: SECRET, DATA: join(folder, 'data'), PORT: '0', HOST: '127.0.0.1' };
});
afterEach(async () => { for (const x of running) await x.close(); running = []; rmSync(folder, { recursive: true }); });

async function open(more: Settings = {}) {
  const site = await start({ ...env, ...more }, parts);
  running.push(site);
  return Object.assign(site, {
    /** Exactly this path, which `fetch` would tidy. */
    ask: (path: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array } = {}) => new Promise<{ status: number; headers: Record<string, unknown>; bytes: Buffer; text: string }>((done, fail) => {
      const req = request({ port: site.port, host: '127.0.0.1', path, method, headers }, (res) => { const all: Buffer[] = []; res.on('data', (x) => all.push(x)); res.on('end', () => { const bytes = Buffer.concat(all); done({ status: res.statusCode!, headers: res.headers, bytes, text: `${bytes}` }); }); res.on('error', fail); });
      req.on('error', fail);
      req.end(body);
    }),
  });
}
const close = async (site: Awaited<ReturnType<typeof start>>) => { running = running.filter((x) => x !== site); await site.close(); };
/** Signs someone in, as another program with access to the file could. */
async function session(who: string, admin = 0) {
  const db = new DatabaseSync(join(env.DATA!, 'site.db')), now = new Date().toISOString(), token = `token-of-${who}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(who)) db.prepare("INSERT INTO accounts (id, name, kind, admin, email, created, updated) VALUES (?, ?, 'member', ?, ?, ?, ?)").run(who, who, admin, `${who}@example.com`, now, now);
  db.prepare('INSERT OR REPLACE INTO sessions (id, account, token, expires, created, updated) VALUES (?, ?, ?, ?, ?, ?)').run(who, who, token, new Date(Date.now() + 86_400_000).toISOString(), now, now);
  db.close();
  const mark = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token))).toString('base64');
  return { origin: ORIGIN, 'content-type': 'application/json', cookie: `__Host-superstack.session_token=${encodeURIComponent(`${token}.${mark}`)}` };
}

describe('the app', () => {
  it('comes with the same security headers as on Cloudflare, at every address', async () => {
    const site = await open(), home = await site.ask('/'), policy = readFileSync(`${root}/public/_headers`, 'utf8').match(/Content-Security-Policy: (.+)/)![1];
    expect([home.status, home.text, home.headers['content-type'], home.headers['cache-control']]).toEqual([200, '<!doctype html><title>App</title>', 'text/html; charset=utf-8', 'no-cache']);
    for (const path of ['/', '/d/eng', '/p/x?y=z', '/assets/a-1.js', '/assets/gone.js', '/_headers']) {
      const res = await site.ask(path);
      expect([path, res.headers['content-security-policy'], res.headers['x-content-type-options'], res.headers['strict-transport-security']]).toEqual([path, policy, 'nosniff', 'max-age=31536000']);
      expect([path, res.status, res.text === home.text]).toEqual([path, path.includes('gone') ? 404 : 200, !path.startsWith('/assets')]);
    }
    expect((await site.ask('/', { method: 'POST' })).status).toBe(405);
  });

  it('sends each part once, and small', async () => {
    const site = await open(), plain = await site.ask('/assets/a-1.js'), small = await site.ask('/assets/a-1.js', { headers: { 'accept-encoding': 'br, gzip' } }), tag = plain.headers.etag as string;
    expect([plain.headers['cache-control'], small.headers['content-encoding'], gunzipSync(small.bytes).equals(plain.bytes), small.bytes.length < plain.bytes.length]).toEqual(['public, max-age=31536000, immutable', 'gzip', true, true]);
    const again = await site.ask('/assets/a-1.js', { headers: { 'if-none-match': `W/"other", ${tag}` } }), head = await site.ask('/assets/a-1.js', { method: 'HEAD' });
    expect([again.status, again.bytes.length, head.status, head.headers['content-length'], head.bytes.length]).toEqual([304, 0, 200, '1000', 0]);
  });

  it('never gives another file of the computer', async () => {
    const site = await open();
    for (const path of ['/../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/%2e%2e%2f%2e%2e%2fsecret.txt', '/..\\secret.txt', '//secret.txt', '/data/site.db', `/${folder}/secret.txt`, '/secret.txt%00.js']) {
      const res = await site.ask(path);
      expect([path, res.text.includes('SECRET') || res.text.includes('SQLite')]).toEqual([path, false]);
    }
  });
});

describe('the site', () => {
  it('keeps pages and files when it starts again', async () => {
    let site = await open();
    expect((await site.ask('/api/health')).text).toBe('{"status":"ok"}');
    expect((await site.ask('/api/pages/x')).status).toBe(404);
    const headers = await session('ana', 1), send = async (method: string, path: string, body?: object) => JSON.parse((await site.ask(`/api${path}`, { method, headers, body: body && JSON.stringify(body) })).text);
    await send('POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
    await send('PUT', '/teams/eng/members/ana', { role: 'owner' });
    const { id } = await send('POST', '/pages', { team: 'eng', title: 'Plan', body: 'One' });
    const put = (bytes: Uint8Array, length = bytes.length) => site.ask(`/api/pages/${id}/files?name=cat.png`, { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': `${length}` }, body: bytes });
    const file = JSON.parse((await put(SAMPLES.png)).text).id as string;
    expect((await put(new TextEncoder().encode('<script>'))).status).not.toBe(500);
    await close(site);
    site = await open();
    expect((await send('GET', `/pages/${id}/draft`)).title).toBe('Plan');
    const whole = await site.ask(`/api/files/${file}`, { headers }), part = await site.ask(`/api/files/${file}`, { headers: { ...headers, range: 'bytes=2-5' } });
    expect([whole.status, whole.bytes.equals(SAMPLES.png), part.status, part.bytes.equals(Buffer.from(SAMPLES.png).subarray(2, 6))]).toEqual([200, true, 206, true]);
    expect((await site.ask(`/api/files/${file}`)).status).toBe(404);
    // The room for files is a setting. A file that does not fit is refused.
    await close(site);
    site = await open({ FILES_GB: '0.00000001' });
    expect((await put(SAMPLES.png)).status).toBe(422);
    // Only this account of the computer can open them.
    expect([statSync(env.DATA!).mode & 0o077, statSync(join(env.DATA!, 'files')).mode & 0o077]).toEqual([0, 0]);
  });

  it('counts the real caller, whatever a header says', async () => {
    const until = async (site: Awaited<ReturnType<typeof open>>, from: (n: number) => string) => { let n = 0; while ((await site.ask('/api/session', { headers: { 'x-forwarded-for': from(n) } })).status !== 429) if (++n > MOST.visitor) return Infinity; return n; };
    expect(await until(await open(), (n) => `192.0.2.${n % 250}`)).toBe(MOST.visitor);
    // Behind one proxy, the last address is true and what comes before it is not.
    const site = await open({ PROXIES: '1', DATA: join(folder, 'second') });
    expect(await until(site, (n) => `198.51.100.${n % 250}, 192.0.2.7`)).toBe(MOST.visitor);
    expect((await site.ask('/api/session', { headers: { 'x-forwarded-for': '192.0.2.7, 192.0.2.8' } })).status).toBe(200);
  });

  it('does not start with settings that are not safe or not complete', async () => {
    for (const [more, says] of [
      [{ ORIGIN: undefined }, /ORIGIN/], [{ ORIGIN: 'docs.example.com' }, /ORIGIN/], [{ ORIGIN: 'http://docs.example.com' }, /https/], [{ AUTH_SECRET: 'short' }, /AUTH_SECRET/], [{ PROXIES: 'yes' }, /PROXIES/],
      [{ BACKUPS: join(folder, 'copies') }, /BACKUP_KEY/], [{ PORT: 'x' }, /PORT/], [{ FILES_GB: 'much' }, /FILES_GB/],
    ] as [Settings, RegExp][]) await expect(start({ ...env, ...more }, parts)).rejects.toThrow(says);
    expect(existsSync(env.DATA!)).toBe(false);
  });

  it('comes back from its backup in a new folder', async () => {
    const copies = join(folder, 'copies'), out = join(folder, 'restored');
    let site = await open();
    const headers = await session('ana', 1);
    await site.ask('/api/teams', { method: 'POST', headers, body: '{"id":"eng","name":"Engineering","color":"#1f5eff"}' });
    await site.ask('/api/teams/eng/members/ana', { method: 'PUT', headers, body: '{"role":"owner"}' });
    const { id } = JSON.parse((await site.ask('/api/pages', { method: 'POST', headers, body: '{"team":"eng","title":"Plan","body":"PRIVATE words"}' })).text);
    const { id: file } = JSON.parse((await site.ask(`/api/pages/${id}/files?name=cat.png`, { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': `${SAMPLES.png.length}` }, body: SAMPLES.png })).text);
    await close(site);
    site = await open({ BACKUPS: copies, BACKUP_KEY: KEY });
    const db = new DatabaseSync(join(env.DATA!, 'site.db'));
    await expect.poll(() => db.prepare('SELECT COUNT(*) AS n FROM files WHERE copied = 1').get()!.n, { timeout: 10_000 }).toBe(1);
    db.close();
    await close(site);
    // Nobody can read a backup without the key.
    const all = readdirSync(copies, { recursive: true, withFileTypes: true }).filter((x) => x.isFile());
    expect(all.length).toBeGreaterThan(2);
    for (const x of all) expect(readFileSync(join(x.parentPath, x.name)).includes('PRIVATE')).toBe(false);

    mkdirSync(join(out, 'files'), { recursive: true });
    const lines: string[] = [], name = readdirSync(copies).find((x) => x !== 'files')!;
    await restore(name, async (x) => (existsSync(join(copies, x)) ? readFileSync(join(copies, x)) : undefined), await seal(KEY), { sql: (line) => { lines.push(line); }, file: (x, bytes) => { writeFileSync(join(out, 'files', x), bytes); }, page: () => {} });
    writeFileSync(join(out, 'restore.sql'), lines.join('\n'));
    expect(() => load(env, parts, out)).toThrow(/already holds a site/);
    env.DATA = join(folder, 'new');
    load(env, parts, out);
    site = await open();
    const now = await session('ana');
    expect(JSON.parse((await site.ask(`/api/pages/${id}/draft`, { headers: now })).text).body).toBe('PRIVATE words');
    expect((await site.ask(`/api/files/${file}`, { headers: now })).bytes.equals(SAMPLES.png)).toBe(true);
  }, 30_000);
});

describe('files in a folder', () => {
  it('are whole or not there, and never outside the folder', async () => {
    const files = disk(join(folder, 'files')), bytes = (text: string) => new TextEncoder().encode(text), rest = (...all: string[]) => new ReadableStream<Uint8Array>({ start(c) { for (const x of all) c.enqueue(bytes(x)); c.close(); } });
    const text = async (key: string, part?: { from: number; size: number }) => { const x = await files.get(key, part); return x && new Response(x).text(); };
    await files.put('a/b', { size: 9, head: bytes('one'), rest: rest('two', 'six') }, 'x');
    expect([await text('a/b'), await text('a/b', { from: 2, size: 3 }), await text('a/c')]).toEqual(['onetwosix', 'etw', null]);
    for (const size of [8, 10]) await expect(files.put('a/d', { size, head: bytes('one'), rest: rest('two', 'six') }, 'x')).rejects.toThrow();
    await expect(files.put('a/d', { size: 6, head: bytes('one'), rest: new ReadableStream({ pull(c) { c.error(new Error('gone')); } }) }, 'x')).rejects.toThrow('gone');
    expect(readdirSync(join(folder, 'files'), { recursive: true }).sort()).toEqual(['a', join('a', 'b')]);
    for (const key of ['../secret.txt', '/etc/passwd', 'a/../../secret.txt', '..', 'a//b', '', 'a\\..\\b', 'a/.b']) await expect(files.get(key)).rejects.toThrow('not the name');
    // A piece that was arriving when the computer lost its power goes at the next start.
    writeFileSync(join(folder, 'files/.0f1e-2d.part'), 'half');
    disk(join(folder, 'files'));
    expect([existsSync(join(folder, 'files/.0f1e-2d.part')), await text('a/b')]).toEqual([false, 'onetwosix']);
    await files.delete(['a/b', 'a/none']);
    expect(await text('a/b')).toBeNull();
  });
});

describe('the database file', () => {
  it('takes all of a change or nothing, and refuses rows that belong to nothing', async () => {
    const store = sqlite(join(folder, 'one.db')), { db } = store, count = async () => (await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM b'))[0].n;
    mkdirSync(join(folder, 'steps'));
    writeFileSync(join(folder, 'steps/0001.sql'), 'CREATE TABLE a (id TEXT PRIMARY KEY); CREATE TABLE b (a TEXT REFERENCES a (id)); INSERT INTO a VALUES (\'x\');');
    expect([store.migrate(join(folder, 'steps')), store.migrate(join(folder, 'steps'))]).toEqual([['0001.sql'], []]);
    const add = (a: string) => ({ sql: 'INSERT INTO b (a) VALUES (?)', params: [a] });
    expect(await db.batch([add('x'), { sql: 'DELETE FROM b WHERE a = ?', params: ['none'] }])).toEqual([1, 0]);
    await expect(db.batch([add('x'), add('gone')])).rejects.toThrow('FOREIGN KEY');
    expect(await count()).toBe(1);
    // A step that fails leaves nothing behind either, so the next start tries it again.
    writeFileSync(join(folder, 'steps/0002.sql'), 'DELETE FROM b; CREATE TABLE a (id TEXT);');
    expect(() => store.migrate(join(folder, 'steps'))).toThrow('already exists');
    expect(() => store.fill('DELETE FROM b; INSERT INTO b VALUES (\'gone\');')).toThrow('FOREIGN KEY');
    expect(await count()).toBe(1);
    store.close();
  });
});
