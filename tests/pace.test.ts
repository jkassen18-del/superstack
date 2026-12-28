import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pace as binding } from '../src/cloudflare/pace';
import { createApp } from '../src/shared/app';
import { BUDGET, memory, MOST } from '../src/shared/pace';
import type { Db } from '../src/shared/ports';
import { ORIGIN, site, type Site, type Who } from './support/site';
import { Failed, patiently } from '../src/web/api';

let s: Site, clock: number, asked: number, app: ReturnType<typeof createApp>;
beforeEach(async () => {
  s = await site();
  clock = 0; asked = 0;
  const db: Db = { ...s.db, query: (sql, params) => { asked++; return s.db.query(sql, params); }, batch: (all) => { asked++; return s.db.batch(all); } };
  app = createApp({ db, files: s.files, assistants: ['claude.ai'], origin: ORIGIN, secret: 'a-secret-only-for-these-tests-0123456789', pace: memory(() => clock), caller: (r) => r.headers.get('x-test-address') ?? '192.0.2.1' });
});
const ask = (who: Who, method: string, path: string, address = '192.0.2.1', cookie = who && s.cookies.get(who)) =>
  app.request(`${ORIGIN}/api${path}`, { method, ...(method !== 'GET' && { body: '{}' }), headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-test-address': address, ...(cookie && { cookie }) } });
/** How many requests get an answer before the first one is told to wait. */
async function until(send: () => Response | Promise<Response>, most: number) {
  let answer = await send();
  for (let n = 0; n <= most; n++) { if (answer.status === 429) return { n, answer }; answer = await send(); }
  return { n: Infinity, answer };
}

describe('limits on requests', () => {
  it('slows down a visitor before the database is read, and lets them go on a minute later', async () => {
    const { n, answer } = await until(() => ask(null, 'GET', '/teams'), MOST.visitor);
    expect([n, answer.headers.get('retry-after'), await answer.json()]).toEqual([MOST.visitor, '60', { error: 'Too many requests. Wait a minute and try again.', code: 'slow' }]);
    asked = 0;
    // An address that does not exist counts too, and so does any way to write it.
    for (const path of ['/teams', '/search?q=x', '/nothing', '/session', '/auth/passkey/generate-authenticate-options', '/teams/eng/../eng/tree']) expect([path, (await ask(null, 'GET', path)).status]).toEqual([path, 429]);
    for (const path of ['/join', '/recover', '/setup', '/pages']) expect([path, (await ask(null, 'POST', path)).status]).toEqual([path, 429]);
    expect(asked).toBe(0);
    expect((await ask(null, 'GET', '/teams', '192.0.2.2')).status).toBe(200);
    expect((await ask('eli', 'GET', '/teams')).status).toBe(200);
    clock = 60_000;
    expect((await ask(null, 'GET', '/teams')).status).toBe(200);
  });

  it('counts a made-up session or token for a visitor', async () => {
    const send = (path: string, headers: Record<string, string>, body?: string) => app.request(`${ORIGIN}/api${path}`, { ...(body && { method: 'POST', body }), headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers } });
    const cookie = '__Host-superstack.session_token=made.up', authorization = `Bearer ssa_${'0'.repeat(64)}`;
    for (const [path, headers, body] of [
      ['/session', { cookie }], ['/pages', { cookie }], ['/pages', { authorization }], ['/mcp', { authorization }, '{}'],
      ['/token', { 'content-type': 'application/x-www-form-urlencoded' }, 'grant_type=refresh_token&client_id=x&refresh_token=x'],
    ] as [string, Record<string, string>, string?][]) {
      clock += 60_000;
      expect([path, (await until(() => send(path, headers, body), MOST.visitor)).n]).toEqual([path, MOST.visitor]);
      // Someone at the same address with a real session goes on.
      expect([path, (await ask('eli', 'GET', '/session')).status]).toEqual([path, 200]);
    }
    clock += 60_000; asked = 0;
    await until(() => ask(null, 'GET', '/pages', '192.0.2.1', cookie), MOST.visitor);
    const made = asked;
    clock += 60_000; asked = 0;
    await until(() => ask(null, 'GET', '/pages'), MOST.visitor);
    expect(made).toBe(asked);
  });

  it('still counts a real session for its network', async () => {
    const send = () => app.request(`${ORIGIN}/api/nothing`, { headers: { cookie: s.cookies.get('eli')! } });
    expect((await until(send, MOST.network)).n).toBe(MOST.network);
  });

  it.each([
    ['reading', 'GET', '/notices', MOST.person], ['a change', 'POST', '/account/sessions/end-others', MOST.change], ['a change that is refused', 'POST', '/pages/x/files', MOST.change], ['search', 'GET', '/search?q=x', MOST.search],
    ['looking for people', 'GET', '/people?q=x', MOST.search], ['the graph', 'GET', '/links', MOST.search], ['looking for an endpoint', 'GET', '/endpoints?q=ab', MOST.search],
  ])('counts %s for a person, wherever they are', async (_, method, path, most) => {
    let at = 0;
    expect((await until(() => ask('eli', method, path, `192.0.2.${at++ % 200}`), most)).n).toBe(most);
    // Someone else in the same office is not held up.
    expect((await ask('olu', method, path)).status).not.toBe(429);
    // Each kind has its own limit, so someone who searched too much can still read and save.
    if (most !== MOST.person) expect((await ask('eli', 'GET', '/session')).status).toBe(200);
  });

  it('counts the searches of visitors for their network', async () => {
    expect((await until(() => ask(null, 'GET', '/search?q=x'), MOST.search)).n).toBe(MOST.search);
    expect((await ask(null, 'GET', '/teams')).status).toBe(200);
  });
});

describe('counting', () => {
  it('forgets old keys, and never holds more than its limit', async () => {
    const pace = memory(() => clock, 3);
    expect(await pace.take('a', BUDGET)).toBe(true);
    expect(await pace.take('a', 1)).toBe(false);
    clock = 30_000;
    for (const key of ['b', 'c']) await pace.take(key, 1);
    clock = 60_000;
    // `a` is over, so there is room without forgetting `b`.
    await pace.take('d', 1);
    expect(await pace.take('b', BUDGET)).toBe(false);
    await pace.take('e', 1);
    expect(await pace.take('b', BUDGET)).toBe(true);
  });

  it('uses the counter of the host, and its own when that one fails', async () => {
    const limit = vi.fn(async () => ({ success: false })), pace = binding({ limit });
    expect(await pace.take('k', 20)).toBe(false);
    expect(limit).toHaveBeenCalledWith({ key: 'k', delta: 20 });
    limit.mockRejectedValue(new Error('down'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect([await pace.take('k', BUDGET), await pace.take('k', 1)]).toEqual([true, false]);
    log.mockRestore();
  });
});

it('waits and goes on with long work, but only when the site asks for it', async () => {
  let n = 0;
  expect(await patiently(async () => { if (++n < 4) throw new Failed('Wait', 429, 'slow'); return 'done'; }, 0)).toBe('done');
  n = 0;
  await expect(patiently(async () => { n++; throw new Failed('Too many attempts', 429); }, 0)).rejects.toThrow('Too many attempts');
  expect(n).toBe(1);
  await expect(patiently(async () => { n++; throw new Failed('Wait', 429, 'slow'); }, 0)).rejects.toThrow('Wait');
  expect(n).toBe(6);
});
