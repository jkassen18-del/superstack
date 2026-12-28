import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_APIS } from '../src/shared/apis';
import { MAX_ENDPOINTS } from '../src/shared/openapi';
import type { Visibility } from '../src/shared/policy';
import { API_READS, fill, SPEC, WRITES } from './support/addresses';
import { site, type Site, type Who } from './support/site';

let s: Site, call: Site['call'];
beforeEach(async () => { await start(); });
async function start() {
  s = await site(); ({ call } = s);
  for (const [id, name] of [['eng', 'Engineering'], ['ops', 'Operations']]) await call('ana', 'POST', '/teams', { id, name, color: '#1f5eff' });
  for (const [team, who, role] of [['eng', 'olu', 'owner'], ['eng', 'eli', 'editor'], ['eng', 'vic', 'viewer'], ['ops', 'mia', 'editor']]) await s.db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: [team, who, role] }]);
}
const spec = (title: string, paths: object = { '/claims': { get: { summary: `Read ${title}` } } }, more: object = {}) => JSON.stringify({ openapi: '3.1.0', info: { title, version: '4.2' }, paths, ...more });
const ok = async (answer: ReturnType<Site['call']>) => { const done = await answer; expect([done.status, done.status < 300 || done.text]).toEqual([done.status, true]); return done.body; };
const status = async (answer: ReturnType<Site['call']>) => (await answer).status;
const add = async (who: Who, visibility: Visibility, source = spec('Secret claims'), team = 'eng') => (await ok(call(who, 'POST', '/apis', { team, visibility, source }))).id as string;
const version = async (id: string) => (await s.db.query<{ version: number }>('SELECT version FROM apis WHERE id = ?', [id]))[0].version;
const linked = async (who: Who, link: string, team = 'eng') => (await ok(call(who, 'GET', `/endpoints/linked?team=${team}&link=${encodeURIComponent(link)}`))).endpoints[0];
const LEVELS = ['public', 'company', 'team', 'private'] as const;

describe('who can read an API', () => {
  const readers: Record<Visibility, Who[]> = { public: ['ana', 'olu', 'eli', 'vic', 'mia', 'gus', null], company: ['ana', 'olu', 'eli', 'vic', 'mia'], team: ['olu', 'eli', 'vic'], private: ['eli'] };

  it.each(LEVELS)('at the level %s, on every address, and a hidden one looks like a missing one', async (level) => {
    const id = await add(level === 'public' ? 'olu' : 'eli', level), none = 'f'.repeat(32);
    for (const who of ['ana', 'olu', 'eli', 'vic', 'mia', 'gus', null] as const) {
      const may = readers[level].includes(who);
      expect([who, (await ok(call(who, 'GET', '/apis'))).apis.length, (await ok(call(who, 'GET', '/apis?team=eng'))).apis.length]).toEqual([who, may ? 1 : 0, may ? 1 : 0]);
      for (const q of ['secret', 'GET /cl']) { const { text } = await call(who, 'GET', `/endpoints?q=${encodeURIComponent(q)}`); expect([who, q, text.includes('Secret claims')]).toEqual([who, q, may]); }
      expect([who, !!(await linked(who, 'GET /claims')), !!(await linked(who, `GET /claims ${id}`, 'ops'))]).toEqual([who, may, may]);
      if (may) { expect((await ok(call(who, 'GET', `/apis/${id}`))).source).toContain('Secret claims'); continue; }
      for (const path of API_READS) expect([who, path, await call(who, 'GET', fill(path, id))]).toEqual([who, path, await call(who, 'GET', fill(path, none))]);
      for (const [method, path, body] of WRITES.filter(([, p]) => p.startsWith('/apis/:id'))) {
        const real = await call(who, method, fill(path, id), body);
        expect([who, method, path, real]).toEqual([who, method, path, await call(who, method, fill(path, none), body)]);
        expect([401, 404]).toContain(real.status);
      }
      expect(await linked(who, 'GET /claims')).toBe(await linked(who, 'GET /nothing'));
    }
    expect(await status(call('dan', 'GET', `/apis/${id}`))).toBe(level === 'public' ? 200 : 404);
  });

  it('names people only to members, and gives the version only to people who can change it', async () => {
    const id = await add('olu', 'public');
    for (const who of ['gus', null] as const) for (const path of [`/apis/${id}`, '/apis', '/endpoints?q=secret']) expect((await call(who, 'GET', path)).text).not.toMatch(/author|olu|"version"/);
    expect(await ok(call('mia', 'GET', `/apis/${id}`))).toMatchObject({ authorName: 'olu', title: 'Secret claims', release: '4.2', size: 1, allowed: [] });
    expect((await ok(call('eli', 'GET', `/apis/${id}`)))).not.toHaveProperty('version');
    expect((await ok(call('olu', 'GET', `/apis/${id}`)))).toMatchObject({ version: 1, allowed: ['change', 'trash', 'shareMember', 'shareGuest', 'to:public', 'to:company', 'to:team', 'to:private'] });
  });
});

describe('who can change an API (T47)', () => {
  it('imports only with the role that could publish at that level', async () => {
    const may: Record<string, Visibility[]> = { gus: [], olu: ['public', 'company', 'team', 'private'], eli: ['company', 'team', 'private'], vic: [], mia: [], ana: [] };
    for (const [who, levels] of Object.entries(may)) for (const visibility of LEVELS) {
      const done = await status(call(who as Who, 'POST', '/apis', { team: 'eng', visibility, source: SPEC }));
      expect([who, visibility, done]).toEqual([who, visibility, levels.includes(visibility) ? 201 : who === 'gus' ? 404 : 403]);
    }
    expect(await status(call('eli', 'POST', '/apis', { team: 'none', visibility: 'team', source: SPEC }))).toBe(404);
    expect(await status(call('eli', 'POST', '/apis', { team: 'eng', visibility: 'all', source: SPEC }))).toBe(422);
  });

  /** Each change, and who may make it at a level. */
  const CHANGES: [string, string, (v: number) => unknown][] = [['PUT', '', (version) => ({ version, source: SPEC })], ['PUT', '/shares/ana', () => ({})], ['PUT', '/visibility', (version) => ({ version, visibility: 'team' })], ['POST', '/trash', () => ({})]];
  it.each([['public', ['olu']], ['company', ['olu', 'eli']], ['private', ['eli']]] as const)('changes, shares, opens and removes one at the level %s', async (level, may) => {
    for (const who of ['olu', 'eli', 'vic', 'mia', 'gus'] as const) for (const [method, path, body] of CHANGES) {
      await start();
      const id = await add(level === 'public' ? 'olu' : 'eli', level), before = JSON.stringify(await s.db.query('SELECT * FROM apis')), readable = await status(call(who, 'GET', `/apis/${id}`)) === 200;
      const done = await status(call(who, method, `/apis/${id}${path}`, body(1)));
      expect([who, method, path, done]).toEqual([who, method, path, (may as readonly string[]).includes(who) ? 200 : readable ? 403 : 404]);
      if (done !== 200) expect(JSON.stringify(await s.db.query('SELECT * FROM apis'))).toBe(before);
    }
  });

  it('undoes a removal with the same right, at team level and without shares', async () => {
    const id = await add('olu', 'public');
    await ok(call('olu', 'PUT', `/apis/${id}/shares/gus`));
    await ok(call('olu', 'POST', `/apis/${id}/trash`));
    for (const who of ['olu', 'eli', 'gus', null] as const) { expect([who, await status(call(who, 'GET', `/apis/${id}`)), await linked(who, 'GET /claims')]).toEqual([who, 404, null]); expect((await call(who, 'GET', '/endpoints?q=claims')).text).not.toContain('Secret'); }
    // An editor could not publish it where it was.
    expect([await status(call('eli', 'POST', `/apis/${id}/restore`)), (await ok(call('eli', 'GET', '/apis?list=trash'))).apis, (await ok(call('olu', 'GET', '/apis?list=trash&team=eng'))).apis.length]).toEqual([404, [], 1]);
    await ok(call('olu', 'POST', `/apis/${id}/restore`));
    expect([await status(call(null, 'GET', `/apis/${id}`)), await status(call('gus', 'GET', `/apis/${id}`)), (await ok(call('vic', 'GET', `/apis/${id}`))).visibility]).toEqual([404, 404, 'team']);
  });

  it('lets nobody change a removed one', async () => {
    const id = await add('eli', 'team');
    await ok(call('eli', 'POST', `/apis/${id}/trash`));
    for (const [method, path, body] of CHANGES) expect([method, path, await status(call('olu', method, `/apis/${id}${path}`, body(2)))]).toEqual([method, path, 404]);
    expect(await version(id)).toBe(2);
  });

  it('shows nothing when it is closed between the check and the text', async () => {
    const id = await add('eli', 'company'), { query } = s.db;
    s.db.query = async (sql, params) => { if (/p\.source/.test(sql)) await s.db.batch([{ sql: "UPDATE apis SET visibility = 'private'" }]); return query(sql, params); };
    expect(await status(call('mia', 'GET', `/apis/${id}`))).toBe(404);
    s.db.query = query;
  });

  it('deletes for good only from the trash, by an owner or the author of a private one', async () => {
    const id = await add('eli', 'team'), mine = await add('eli', 'private');
    expect(await status(call('olu', 'DELETE', `/apis/${id}`))).toBe(403);
    for (const x of [id, mine]) await ok(call('eli', 'POST', `/apis/${x}/trash`));
    expect([await status(call('eli', 'DELETE', `/apis/${id}`)), await status(call('olu', 'DELETE', `/apis/${mine}`))]).toEqual([404, 404]);
    await ok(call('olu', 'DELETE', `/apis/${id}`)); await ok(call('eli', 'DELETE', `/apis/${mine}`));
    for (const table of ['apis', 'endpoints', 'api_shares']) expect(await s.db.query(`SELECT 1 FROM ${table}`)).toEqual([]);
    expect((await ok(call('ana', 'GET', '/audit'))).entries.slice(0, 2).map((x: { action: string }) => x.action)).toEqual(['api.purge', 'api.purge']);
  });

  it('stops when the role ends between the check and the change', async () => {
    const id = await add('eli', 'team'), { batch } = s.db;
    for (const [method, path, body] of [['PUT', '', { version: 1, source: spec('Late') }], ['PUT', '/visibility', { version: 1, visibility: 'company' }], ['PUT', '/shares/mia', {}], ['POST', '/trash', {}]] as const) {
      s.db.batch = async (list) => { s.db.batch = batch; await batch([{ sql: "DELETE FROM roles WHERE account = 'eli'" }]); return batch(list); };
      expect([path, await status(call('eli', method, `/apis/${id}${path}`, body))]).toEqual([path, 409]);
      await batch([{ sql: "INSERT INTO roles (team, account, role) VALUES ('eng', 'eli', 'editor')" }]);
    }
    s.db.batch = async (list) => { s.db.batch = batch; await batch([{ sql: "DELETE FROM roles WHERE account = 'eli'" }]); return batch(list); };
    expect(await status(call('eli', 'POST', '/apis', { team: 'eng', visibility: 'team', source: SPEC }))).toBe(409);
    expect((await s.db.query('SELECT title, version, visibility FROM apis'))).toEqual([{ title: 'Secret claims', version: 1, visibility: 'team' }]);
    expect((await s.db.query("SELECT action FROM audit WHERE action LIKE 'api.%'"))).toEqual([{ action: 'api.add' }]);
  });
});

describe('sharing an API', () => {
  it('opens that one, and no other', async () => {
    const id = await add('eli', 'team'), other = await add('eli', 'team', spec('Other'));
    await ok(call('eli', 'PUT', `/apis/${id}/shares/mia`));
    expect([(await ok(call('mia', 'GET', '/apis'))).apis.map((x: { id: string }) => x.id), await status(call('mia', 'GET', `/apis/${other}`)), (await call('mia', 'GET', '/endpoints?q=other')).body]).toEqual([[id], 404, { apis: [], endpoints: [] }]);
  });

  it('opens it to one person, and only an owner invites a guest', async () => {
    const id = await add('eli', 'team');
    await ok(call('eli', 'PUT', `/apis/${id}/shares/mia`));
    expect((await ok(call('mia', 'GET', `/apis/${id}`))).allowed).toEqual([]);
    expect(await status(call('eli', 'PUT', `/apis/${id}/shares/gus`))).toBe(403);
    await ok(call('olu', 'PUT', `/apis/${id}/shares/gus`));
    expect(await status(call('gus', 'GET', `/apis/${id}`))).toBe(200);
    expect((await ok(call('eli', 'GET', `/apis/${id}/shares`))).shares.map((x: { id: string }) => x.id)).toEqual(['gus', 'mia']);
    expect([await status(call('mia', 'GET', `/apis/${id}/shares`)), await status(call('vic', 'GET', `/apis/${id}/shares`))]).toEqual([403, 403]);
    for (const [person, code] of [['dan', 422], ['nobody', 422], ['eli', 422]] as const) expect([person, await status(call('olu', 'PUT', `/apis/${id}/shares/${person}`))]).toEqual([person, code]);
    await ok(call('eli', 'DELETE', `/apis/${id}/shares/mia`));
    expect([await status(call('mia', 'GET', `/apis/${id}`)), await status(call('eli', 'DELETE', `/apis/${id}/shares/mia`))]).toEqual([404, 404]);
  });

  it('tells the reader of an API which team it belongs to, for as long as they can read it', async () => {
    const teams = async (who: Who) => (await ok(call(who, 'GET', '/teams'))).teams.map((x: { id: string }) => x.id), id = await add('olu', 'team');
    expect([await teams('gus'), await teams(null)]).toEqual([[], []]);
    await ok(call('olu', 'PUT', `/apis/${id}/shares/gus`));
    expect([await teams('gus'), await teams(null)]).toEqual([['eng'], []]);
    await ok(call('olu', 'PUT', `/apis/${id}/visibility`, { version: 2, visibility: 'public' }));
    expect(await teams(null)).toEqual(['eng']);
    await ok(call('olu', 'POST', `/apis/${id}/trash`));
    expect([await teams('gus'), await teams(null)]).toEqual([[], []]);
  });

  it.each(['private', 'team'])('ends when a member becomes a guest, for a %s API', async (level) => {
    const id = await add('eli', level as 'team');
    await ok(call('eli', 'PUT', `/apis/${id}/shares/mia`));
    expect(await status(call('mia', 'GET', `/apis/${id}`))).toBe(200);
    await ok(call('ana', 'PUT', '/accounts/mia/kind', { kind: 'guest' }));
    expect([await call('mia', 'GET', `/apis/${id}`), (await call('mia', 'GET', '/endpoints?q=get')).body, await s.db.query('SELECT * FROM api_shares')]).toEqual([await call('mia', 'GET', '/apis/nothing'), { apis: [], endpoints: [] }, []]);
  });

  it('ends when the API becomes private, and only its author can do that', async () => {
    const id = await add('eli', 'company');
    await ok(call('olu', 'PUT', `/apis/${id}/shares/gus`));
    expect(await status(call('olu', 'PUT', `/apis/${id}/visibility`, { version: await version(id), visibility: 'private' }))).toBe(403);
    expect(await status(call('eli', 'PUT', `/apis/${id}/visibility`, { version: await version(id), visibility: 'public' }))).toBe(403);
    expect(await status(call('eli', 'PUT', `/apis/${id}/visibility`, { version: 1, visibility: 'private' }))).toBe(409);
    await ok(call('eli', 'PUT', `/apis/${id}/visibility`, { version: await version(id), visibility: 'private' }));
    expect([await status(call('gus', 'GET', `/apis/${id}`)), await status(call('olu', 'GET', `/apis/${id}`)), await s.db.query('SELECT * FROM api_shares')]).toEqual([404, 404, []]);
  });
});

describe('an endpoint link (T46)', () => {
  it('never opens an API of another team, unless the page names it', async () => {
    const theirs = await add('mia', 'company', spec('A copy'), 'ops');
    expect(await linked('vic', 'GET /claims')).toBeNull();
    const ours = await add('eli', 'team');
    expect((await linked('vic', 'GET /claims')).api).toBe(ours);
    expect(await linked('vic', `GET /claims ${theirs}`)).toMatchObject({ api: theirs, team: 'ops', id: 'get-claims', summary: 'Read A copy' });
    expect((await linked('mia', 'GET /claims', 'ops')).api).toBe(theirs);
    expect([await linked('vic', 'POST /claims'), await linked('vic', 'GET /claims made-up'), await linked('vic', '')]).toEqual([null, null, null]);
  });

  it('answers many at once, in order', async () => {
    await add('eli', 'team', spec('Many', { '/a': { get: {} }, '/b': { delete: {} } }));
    const { endpoints } = await ok(call('vic', 'GET', '/endpoints/linked?team=eng&link=DELETE%20/b&link=GET%20/none&link=GET%20/a'));
    expect(endpoints.map((x: { path: string } | null) => x?.path)).toEqual(['/b', undefined, '/a']);
    expect(await status(call('vic', 'GET', `/endpoints/linked?team=eng${'&link=GET%20/a'.repeat(21)}`))).toBe(422);
  });

  it('stays when a newer file takes the place of the old one', async () => {
    const id = await add('eli', 'team');
    await ok(call('eli', 'PUT', `/apis/${id}`, { version: 1, source: spec('New', { '/claims': { get: { summary: 'Newer' } }, '/more': { get: {} } }) }));
    expect([(await linked('vic', 'GET /claims')).summary, (await linked('vic', 'GET /more')).title, (await ok(call('vic', 'GET', `/apis/${id}`))).size]).toEqual(['Newer', 'New', 2]);
    expect(await status(call('olu', 'PUT', `/apis/${id}`, { version: 1, source: SPEC }))).toBe(409);
  });
});

describe('a file (T48)', () => {
  const paths = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`/a${i}`, { get: {} }]));
  it.each([
    ['no JSON', 'openapi: 3.1.0', /not valid JSON/], ['Swagger 2', '{"swagger":"2.0","paths":{}}', /not an OpenAPI 3/], ['no paths', '{"openapi":"3.1.0","paths":{}}', /no paths/], ['no operations', '{"openapi":"3.1.0","paths":{"/a":{}}}', /no operations/],
    ['too many bytes', spec('é'.repeat(500_001), { '/a': { get: {} } }), /over 1 MB/], ['too many characters', spec('x'.repeat(1_000_001)), /over 1 MB/], ['too many endpoints', spec('T', paths(MAX_ENDPOINTS + 1)), /more than 1,000 endpoints/],
    ['deep lists', `{"openapi":"3.1.0","paths":{"/a":{"get":{"x":${'['.repeat(100_000)}${']'.repeat(100_000)}}}}}`, /nested too deeply/], ['a very long path', spec('T', { [`/${'a'.repeat(500)}`]: { get: {} } }), /path that is too long/], ['a path with a space', spec('T', { '/a b': { get: {} } }), /has a space/],
  ])('with %s is refused by the server, for a new one and a newer one', async (_, source, message) => {
    const id = await add('eli', 'team');
    for (const done of [await call('eli', 'POST', '/apis', { team: 'eng', visibility: 'team', source }), await call('eli', 'PUT', `/apis/${id}`, { version: 1, source })]) { expect(done.status).toBe(422); expect(done.body.error).toMatch(message); }
    expect(await s.db.query('SELECT title FROM apis')).toEqual([{ title: 'Secret claims' }]);
  });

  it('does not count brackets inside texts, and keeps the file exactly', async () => {
    const source = spec(`\\" ${'{['.repeat(300)}\\" \\\\`, { '/a': { get: { summary: '\\\\', description: '[[[' } } });
    expect((await ok(call('eli', 'GET', `/apis/${await add('eli', 'team', source)}`))).source).toBe(source);
  });

  it('with the most endpoints fits, and gives each one its own address', async () => {
    const id = await add('eli', 'team', spec('Big', Object.fromEntries(Array.from({ length: MAX_ENDPOINTS / 2 }, (_, i) => [`/a${i}`, { get: { operationId: 'same' }, post: { operationId: i % 2 ? 'same-2' : '日本' } }]))));
    const [{ n }] = await s.db.query<{ n: number }>('SELECT COUNT(DISTINCT id) AS n FROM endpoints WHERE api = ?', [id]);
    expect(n).toBe(MAX_ENDPOINTS);
    expect((await ok(call('eli', 'GET', '/endpoints?q=/a'))).endpoints).toHaveLength(30);
  });

  it('with very long names is saved in parts that a database takes', async () => {
    const most = '日'.repeat(320), sizes: number[] = [], { batch } = s.db;
    s.db.batch = (all) => { sizes.push(...all.flatMap(({ params = [] }) => params.map((x) => (typeof x === 'string' ? Buffer.byteLength(x) : 0)))); return batch(all); };
    const id = await add('eli', 'team', spec('Big', Object.fromEntries(Array.from({ length: MAX_ENDPOINTS }, (_, i) => [`/${i}${most}`, { get: {} }]))));
    s.db.batch = batch;
    expect([await s.db.query('SELECT COUNT(*) AS n FROM endpoints WHERE api = ?', [id]), Math.max(...sizes) < 2_000_000]).toEqual([[{ n: MAX_ENDPOINTS }], true]);
  });

  it('counts against the limit of its team, also in the trash', async () => {
    for (let i = 0; i < MAX_APIS; i++) await add('olu', 'team', SPEC);
    const [{ id }] = (await ok(call('olu', 'GET', '/apis?team=eng'))).apis;
    await ok(call('olu', 'POST', `/apis/${id}/trash`));
    const full = await call('olu', 'POST', '/apis', { team: 'eng', visibility: 'team', source: SPEC });
    expect([full.status, full.body.error]).toEqual([422, 'A team can have 30 APIs. Delete one for good first.']);
    await ok(call('olu', 'DELETE', `/apis/${id}`));
    await add('olu', 'team', SPEC);
  });
});
