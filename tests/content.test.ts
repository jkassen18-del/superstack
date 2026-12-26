import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { d1, type D1 } from '../src/cloudflare/d1';
import { content, MAX_BODY, MAX_TITLE } from '../src/shared/content';
import { Refusal } from '../src/shared/refusal';
import type { Db, Value } from '../src/shared/ports';
import { migrations, sqlite } from './support/sqlite';

/** Ana and Ola own Docs, Ed and Eve edit it, Vic views it. Mo has no role, Gus is a guest, Ada is the admin, Dee is disabled. */
const PEOPLE: [id: string, kind: string, admin: number, disabled: number, role?: string][] = [
  ['ana', 'member', 0, 0, 'owner'], ['ola', 'member', 0, 0, 'owner'], ['ed', 'member', 0, 0, 'editor'], ['eve', 'member', 0, 0, 'editor'], ['vic', 'member', 0, 0, 'viewer'],
  ['mo', 'member', 0, 0], ['gus', 'guest', 0, 0], ['ada', 'member', 1, 0], ['dee', 'member', 0, 1, 'editor'],
];
const seed = (db: Db) => db.batch([
  { sql: `INSERT INTO teams (id, name, color, banner) VALUES ('docs', 'Docs', '#112233', 'graph'), ('ops', 'Ops', '#445566', 'plain')` },
  ...PEOPLE.map(([id, kind, admin, disabled]) => ({ sql: 'INSERT INTO accounts (id, name, kind, admin, disabled) VALUES (?, ?, ?, ?, ?)', params: [id, `Name of ${id}`, kind, admin, disabled] as Value[] })),
  ...PEOPLE.flatMap(([id, , , , role]) => (role ? [{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['docs', id, role] as Value[] }] : [])),
]);

async function start(base: Db = sqlite()) {
  await seed(base);
  let clock = 0;
  /** Runs just before the next change, as another request would. */
  let meanwhile: (() => Promise<unknown>) | undefined;
  const db: Db = { query: (sql, params) => base.query(sql, params), batch: async (all) => { const first = meanwhile; meanwhile = undefined; await first?.(); return base.batch(all); } };
  const hub = content(db, () => new Date(Date.UTC(2026, 0, 1) + clock++ * 1000).toISOString());
  const rows = <T = Record<string, Value>>(sql: string, params: Value[] = []) => base.query<T>(sql, params);
  const version = async (id: string) => (await rows<{ version: number }>('SELECT version FROM pages WHERE id = ?', [id]))[0].version;
  return {
    base, hub, rows, version,
    before: (f: () => Promise<unknown>) => { meanwhile = f; },
    actions: async () => (await rows<{ action: string }>('SELECT action FROM audit ORDER BY at, id')).map((x) => x.action),
    /** Everything the content tables hold, to prove that a refused change left no trace. */
    dump: async () => JSON.stringify(await Promise.all(['accounts', 'teams', 'roles', 'pages', 'revisions', 'drafts', 'shares', 'audit', 'notices'].map((t) => rows(`SELECT * FROM ${t} ORDER BY 1, 2`)))),
    /** A page published by `author` at a level. Public pages need an owner. */
    page: async (author: string, level: 'public' | 'company' | 'team' | 'private', title = `Page of ${author}`, body = 'Text') => {
      const { id, version: v } = await hub.create(author, 'docs', title, body);
      await hub.publish(author, id, v, level);
      return id;
    },
  };
}
const refused = async (work: Promise<unknown>): Promise<[number, string]> => {
  try { await work; } catch (e) { if (e instanceof Refusal) return [e.status, e.message]; throw e; }
  throw new Error('This should have been refused.');
};
const status = async (work: Promise<unknown>) => (await refused(work))[0];
type Hub = ReturnType<typeof content>;

let flare: { env: { DB: D1 }; dispose(): Promise<void> }, cloud: Db;
beforeAll(async () => {
  flare = await getPlatformProxy<{ DB: D1 }>({ configPath: fileURLToPath(new URL('support/wrangler.jsonc', import.meta.url)), persist: false });
  const binding = flare.env.DB;
  for (const sql of migrations) for (const one of sql.replace(/^\s*--.*$/gm, '').split(';')) if (one.trim()) await binding.prepare(one).all();
  cloud = d1(binding);
}, 30_000);
afterAll(() => flare.dispose());

describe('who sees what', () => {
  it('gives the same answer for a hidden page and one that does not exist (T1, T4)', async () => {
    const { hub, page } = await start();
    const hidden = await page('ed', 'private');
    const calls: ((h: Hub, id: string, who: string | null) => Promise<unknown>)[] = [
      (h, id, w) => h.page(w, id), (h, id, w) => h.draft(w, id), (h, id, w) => h.history(w, id), (h, id, w) => h.revision(w, id, 1), (h, id, w) => h.shares(w, id),
      (h, id, w) => h.saveDraft(w, id, 1, 'T', ''), (h, id, w) => h.discardDraft(w, id, 1), (h, id, w) => h.publish(w, id, 1), (h, id, w) => h.publish(w, id, 1, 'public'), (h, id, w) => h.setLevel(w, id, 1, 'team'),
      (h, id, w) => h.share(w, id, 'mo', 'view'), (h, id, w) => h.unshare(w, id, 'mo'), (h, id, w) => h.trash(w, id), (h, id, w) => h.restore(w, id), (h, id, w) => h.purge(w, id), (h, id, w) => h.transfer(w, id, 'eve'),
    ];
    for (const who of [null, 'gus', 'mo', 'vic', 'eve', 'ana', 'ada', 'dee', 'nobody']) for (const call of calls) {
      const answer = await refused(call(hub, hidden, who));
      expect(answer).toEqual([404, 'Not found.']);
      expect(answer).toEqual(await refused(call(hub, 'missing', who)));
    }
  });

  it('says 403 only to someone who can read the page', async () => {
    const { hub, page } = await start();
    const team = await page('ed', 'team');
    for (const who of [null, 'gus', 'mo', 'ada']) expect(await status(hub.trash(who, team))).toBe(404);
    expect(await status(hub.trash('vic', team))).toBe(403);
    expect(await status(hub.setLevel('ed', team, 3, 'public'))).toBe(403);
    expect(await status(hub.setLevel('eve', team, 3, 'private'))).toBe(403);
  });

  it('lists only readable pages, and counts them before the limit', async () => {
    const { hub, page } = await start();
    const open = await page('ana', 'public'), company = await page('ed', 'company'), team = await page('ed', 'team'), own = await page('ed', 'private');
    const ids = async (who: string | null) => (await hub.pages(who)).map((x) => x.id);
    for (const who of [null, 'gus']) expect(await ids(who)).toEqual([open]);
    for (const who of ['mo', 'ada']) expect(await ids(who)).toEqual([company, open]);
    for (const who of ['vic', 'eve', 'ana']) expect(await ids(who)).toEqual([team, company, open]);
    expect(await ids('ed')).toEqual([own, team, company, open]);
    for (const who of ['dee', 'nobody']) expect(await ids(who)).toEqual([]);
    // A short list is filled with readable pages: hidden ones do not take a place in it.
    const first = await hub.pages('mo', 'published', { limit: 1 });
    expect(first.map((x) => x.id)).toEqual([company]);
    expect((await hub.pages('mo', 'published', { limit: 1, after: first[0] })).map((x) => x.id)).toEqual([open]);
    expect(await hub.pages('mo', 'published', { team: 'ops' })).toEqual([]);
  });

  it('keeps names of authors and signs of drafts from people outside (T39)', async () => {
    const { hub, page, version } = await start();
    const open = await page('ana', 'public', 'Welcome');
    for (const who of [null, 'gus']) {
      const seen = JSON.stringify([await hub.page(who, open), await hub.pages(who), await hub.teams(who)]);
      expect(seen).not.toContain('ana');
      expect(await hub.page(who, open)).not.toHaveProperty('version');
      expect(await status(hub.members(who, 'docs'))).toBe(404);
    }
    expect(await hub.page('mo', open)).toMatchObject({ author: 'ana', allowed: [] });
    expect(await hub.page('ed', open)).toMatchObject({ version: await version(open), allowed: ['editDraft', 'history', 'trash', 'shareMember', 'to:company', 'to:team'] });
  });

  it('shows teams with a readable page to outsiders, and all teams to members', async () => {
    const { hub, page } = await start();
    expect(await hub.teams(null)).toEqual([]);
    await page('ana', 'public');
    expect((await hub.teams(null)).map((t) => [t.id, t.role])).toEqual([['docs', null]]);
    expect((await hub.teams('ed')).map((t) => [t.id, t.role])).toEqual([['docs', 'editor'], ['ops', null]]);
    expect((await hub.members('mo', 'docs')).map((m) => m.id)).toEqual(['ana', 'ed', 'eve', 'ola', 'vic']);
  });

  it('keeps private text out of the history that others read (T5)', async () => {
    const { hub, page, version } = await start();
    const id = await page('ed', 'private', 'Secret title', 'secret');
    await hub.saveDraft('ed', id, await version(id), 'Open title', 'open');
    // A draft that nobody else has seen is not carried along.
    expect((await refused(hub.setLevel('ed', id, await version(id), 'team')))[0]).toBe(422);
    await hub.publish('ed', id, await version(id));
    await hub.setLevel('ed', id, await version(id), 'team');
    await hub.share('ed', id, 'eve', 'edit');
    expect((await hub.history('eve', id)).map((r) => [r.n, r.title])).toEqual([[3, 'Open title']]);
    for (const n of [1, 2]) expect(await status(hub.revision('eve', id, n))).toBe(404);
    expect((await hub.history('ed', id)).map((r) => r.n)).toEqual([3, 2, 1]);
    expect((await hub.history('ed', id, 2)).map((r) => r.n)).toEqual([1]);
    expect((await hub.revision('ed', id, 1)).body).toBe('secret');
    // Someone with only an edit share reads the draft, not the history.
    await hub.share('ed', id, 'mo', 'edit');
    expect(await status(hub.history('mo', id))).toBe(403);
  });

  it('writes nothing when a page is read (T38)', async () => {
    const { hub, page, dump } = await start();
    const id = await page('ana', 'public');
    const before = await dump();
    await hub.page(null, id); await hub.page('mo', id); await hub.pages('mo'); await hub.history('ed', id); await hub.teams('gus');
    expect(await dump()).toBe(before);
  });
});

describe('changing pages', () => {
  it('takes a page from draft to published, and back to the last version', async () => {
    const { hub, rows } = await start();
    const { id, version } = await hub.create('ed', 'docs', '  A   title ', 'one');
    expect(await hub.draft('ed', id)).toMatchObject({ title: 'A title', body: 'one', visibility: 'private', version: 1 });
    expect(await status(hub.page('ed', id))).toBe(403);
    expect(await status(hub.discardDraft('ed', id, version))).toBe(422);
    const v2 = await hub.saveDraft('ed', id, version, 'A title', 'two');
    const v3 = await hub.publish('ed', id, v2, 'company');
    expect((await hub.page('mo', id)).body).toBe('two');
    expect(await rows('SELECT * FROM drafts')).toEqual([]);
    const v4 = await hub.saveDraft('eve', id, v3, 'A title', 'three');
    expect((await hub.page('mo', id)).body).toBe('two');
    await hub.discardDraft('ed', id, v4);
    expect(await status(hub.draft('ed', id))).toBe(403);
    expect(await status(hub.publish('ed', id, v4 + 1))).toBe(422);
  });

  it('refuses to overwrite a later save (T25)', async () => {
    const { hub, page, version, before } = await start();
    const id = await page('ed', 'team'), seen = await version(id);
    await hub.saveDraft('eve', id, seen, 'T', 'hers');
    expect(await status(hub.saveDraft('ed', id, seen, 'T', 'mine'))).toBe(409);
    expect(await status(hub.publish('ed', id, seen))).toBe(409);
    // The same, when the other save lands between the check and the write.
    const now = await version(id);
    before(() => hub.saveDraft('eve', id, now, 'T', 'hers again'));
    expect(await status(hub.saveDraft('ed', id, now, 'T', 'mine'))).toBe(409);
    expect((await hub.draft('ed', id)).body).toBe('hers again');
  });

  it('lets only a team owner publish publicly (T6)', async () => {
    const { hub, page, version } = await start();
    const mine = await hub.create('ed', 'docs', 'T');
    // The author cannot read it as published yet, but can see the draft, so this is 403.
    expect(await status(hub.publish('ed', mine.id, 1, 'public'))).toBe(403);
    const open = await page('ana', 'public');
    await hub.saveDraft('ed', open, await version(open), 'T', 'new');
    expect(await status(hub.publish('ed', open, await version(open)))).toBe(403);
    await hub.publish('ola', open, await version(open));
    expect((await hub.page(null, open)).body).toBe('new');
    // An owner cannot publish a private page that someone else wrote.
    expect(await status(hub.publish('ana', mine.id, 1, 'team'))).toBe(404);
    await hub.trash('ed', open);
    expect(await status(hub.page(null, open))).toBe(404);
    await hub.restore('ed', open);
    expect(await status(hub.page('mo', open))).toBe(404);
    expect((await hub.page('vic', open)).visibility).toBe('team');
  });

  it('ends old shares when a page becomes private, returns from the trash or is transferred (T41)', async () => {
    const { hub, page, version, rows } = await start();
    const id = await page('ed', 'team');
    const share = async (by: string) => { await hub.share(by, id, 'mo', 'edit'); expect((await hub.page('mo', id)).id).toBe(id); };
    const gone = async () => { expect(await status(hub.page('mo', id))).toBe(404); expect(await status(hub.draft('mo', id))).toBe(404); expect(await rows('SELECT * FROM shares')).toEqual([]); };
    await share('eve'); await hub.setLevel('ed', id, await version(id), 'private'); await gone();
    await hub.setLevel('ed', id, await version(id), 'team');
    await share('ed'); await hub.saveDraft('ed', id, await version(id), 'T', 'x'); await hub.publish('ed', id, await version(id), 'private'); await gone();
    await share('ed'); await hub.trash('ed', id); expect(await status(hub.page('mo', id))).toBe(404); await hub.restore('ed', id); await gone();
    await share('ed'); await hub.setRole('ana', 'docs', 'ed', null); await hub.transfer('ana', id, 'eve'); await gone();
    expect((await hub.page('eve', id)).author).toBe('eve');
    // Moving between other levels keeps them.
    await hub.setLevel('eve', id, await version(id), 'team'); await share('eve'); await hub.setLevel('eve', id, await version(id), 'company');
    expect((await hub.shares('eve', id)).map((x) => [x.id, x.level])).toEqual([['mo', 'edit']]);
  });

  it('shares with members and guests under different rules', async () => {
    const { hub, page } = await start();
    const id = await page('ed', 'team');
    expect(await status(hub.share('ed', id, 'gus', 'view'))).toBe(403);
    expect(await status(hub.share('ana', id, 'gus', 'edit'))).toBe(422);
    for (const who of ['dee', 'nobody', 'ed']) expect(await status(hub.share('ana', id, who, 'view'))).toBe(422);
    await hub.share('ana', id, 'gus', 'view');
    expect(await hub.page('gus', id)).not.toHaveProperty('author');
    await hub.unshare('ed', id, 'gus');
    expect(await status(hub.page('gus', id))).toBe(404);
    expect(await status(hub.unshare('ed', id, 'gus'))).toBe(404);
  });

  it('deletes for good only from the trash, with everything that belongs to the page', async () => {
    const { hub, page, rows } = await start();
    const id = await page('ed', 'team');
    await hub.share('ed', id, 'mo', 'view');
    expect(await status(hub.purge('ana', id))).toBe(403);
    await hub.trash('ed', id);
    expect((await hub.pages('eve', 'trash')).map((x) => x.id)).toEqual([id]);
    expect(await hub.pages('mo', 'trash')).toEqual([]);
    expect(await status(hub.purge('ed', id))).toBe(404);
    await hub.purge('ana', id);
    for (const table of ['pages', 'revisions', 'drafts', 'shares']) expect(await rows(`SELECT * FROM ${table}`)).toEqual([]);
    expect((await rows('SELECT action, page FROM audit ORDER BY at')).at(-1)).toEqual({ action: 'page.purge', page: id });
  });

  it('transfers a private page only once its author has left, and tells the others (T8)', async () => {
    for (const leave of [(h: Hub) => h.setRole('ana', 'docs', 'ed', 'viewer'), (h: Hub) => h.setRole('ana', 'docs', 'ed', null), (h: Hub) => h.setDisabled('ada', 'ed', true), (h: Hub) => h.setKind('ada', 'ed', 'guest')]) {
      const { hub, page, rows } = await start();
      const id = await page('ed', 'private', 'Secret', 'secret');
      expect(await status(hub.transfer('ana', id, 'eve'))).toBe(404);
      await leave(hub);
      expect(await status(hub.page('ana', id))).toBe(404);
      expect(await status(hub.page('ed', id))).toBe(404);
      for (const to of ['vic', 'mo', 'gus', 'dee', 'nobody', 'ed']) expect(await status(hub.transfer('ana', id, to))).toBe(422);
      for (const who of ['eve', 'vic', 'mo', 'gus', null]) expect(await status(hub.transfer(who, id, 'eve'))).toBe(404);
      await hub.transfer('ana', id, 'eve');
      expect((await hub.page('eve', id)).body).toBe('secret');
      expect(await status(hub.page('ana', id))).toBe(404);
      const [entry] = await rows<{ id: string }>(`SELECT id, actor, subject, detail FROM audit WHERE action = 'page.transfer'`);
      expect(entry).toMatchObject({ actor: 'ana', subject: 'eve', detail: 'from ed' });
      expect((await rows('SELECT account FROM notices WHERE entry = ? ORDER BY account', [entry.id])).map((x) => x.account)).toEqual(['ada', 'ed', 'eve', 'ola']);
      expect((await hub.notices('ola')).map((x) => x.action)).toEqual(['page.transfer']);
    }
  });

  it('checks titles, text and levels, and ignores fields it does not know (T9)', async () => {
    const { hub, page, version, dump } = await start();
    const id = await page('ed', 'team'), v = await version(id), before = await dump();
    for (const [title, body] of [['', ''], ['   ', ''], ['x'.repeat(MAX_TITLE + 1), ''], ['T', 'x'.repeat(MAX_BODY + 1)], [{ author: 'ana' }, ''], ['T', null]] as [string, string][]) {
      expect(await status(hub.saveDraft('ed', id, v, title, body))).toBe(422);
      expect(await status(hub.create('ed', 'docs', title, body))).toBe(422);
    }
    expect(await status(hub.setLevel('ed', id, v, 'everyone' as 'team'))).toBe(422);
    expect(await status(hub.setLevel('ed', id, v, 'team'))).toBe(422);
    expect(await status(hub.share('ed', id, 'mo', 'owner' as 'edit'))).toBe(422);
    expect(await status(hub.pages('ed', 'history' as 'trash'))).toBe(422);
    expect(await status(hub.setTheme('ana', 'docs', { id: 'ops', 'color = 0; --': 'x' } as object))).toBe(422);
    expect(await dump()).toBe(before);
    for (const [who, answer] of [['vic', 403], ['mo', 403], ['ada', 403], ['gus', 404], ['dee', 404], [null, 404]] as const) expect(await status(hub.create(who, 'docs', 'T'))).toBe(answer);
    expect(await status(hub.create('ed', 'missing', 'T'))).toBe(404);
  });

  it('treats hostile text as text (T10)', async () => {
    const { hub, rows } = await start();
    const hostile = `'); DROP TABLE pages; --`;
    const { id } = await hub.create('ed', 'docs', hostile, hostile);
    expect(await hub.draft('ed', id)).toMatchObject({ title: hostile, body: hostile });
    for (const call of [hub.page(hostile, id), hub.page('ed', hostile), hub.members('ed', hostile), hub.create(hostile, 'docs', 'T'), hub.setRole('ana', 'docs', hostile, 'viewer')]) expect(await status(call)).toBe(404);
    expect(await hub.pages('ed', 'published', { team: hostile, after: { updated: hostile, id: hostile } })).toEqual([]);
    expect(await rows('SELECT id FROM pages')).toEqual([{ id }]);
  });
});

describe('teams and accounts', () => {
  it('lets owners manage people, and only an admin appoint an owner', async () => {
    const { hub, rows } = await start();
    for (const who of ['ed', 'vic', 'mo', 'ada']) expect(await status(hub.setRole(who, 'docs', 'mo', 'editor'))).toBe(403);
    for (const who of ['gus', 'dee', null]) expect(await status(hub.setRole(who, 'docs', 'mo', 'editor'))).toBe(404);
    await hub.setRole('ana', 'docs', 'mo', 'editor');
    expect(await status(hub.setRole('ana', 'docs', 'mo', 'owner'))).toBe(403);
    await hub.setRole('ada', 'docs', 'mo', 'owner');
    expect((await hub.notices('ana')).map((x) => [x.action, x.subject, x.detail])).toEqual([['team.role', 'mo', 'editor to owner']]);
    expect(await hub.notices('mo')).toEqual([]);
    for (const who of ['gus', 'dee']) expect(await status(hub.setRole('ana', 'docs', who, 'viewer'))).toBe(422);
    expect(await rows(`SELECT role FROM roles WHERE account = 'mo'`)).toEqual([{ role: 'owner' }]);
  });

  it('keeps one owner in a team and one admin', async () => {
    const { hub, before, dump } = await start();
    await hub.setRole('ana', 'docs', 'ola', 'editor');
    for (const role of ['editor', null] as const) expect(await status(hub.setRole('ana', 'docs', 'ana', role))).toBe(422);
    expect(await status(hub.setAdmin('ada', 'ada', false))).toBe(422);
    expect(await status(hub.setDisabled('ada', 'ada', true))).toBe(422);
    expect(await status(hub.setKind('ada', 'ada', 'guest'))).toBe(422);
    // Two admins who remove each other at once: the second change finds nothing left to stand on.
    await hub.setAdmin('ada', 'mo', true);
    before(() => hub.setAdmin('mo', 'ada', false));
    expect(await status(hub.setAdmin('ada', 'mo', false))).toBe(409);
    expect(await dump()).toContain('"id":"mo","name":"Name of mo","kind":"member","admin":1');
    // Disabling cuts off even the last owner of a team.
    await hub.setDisabled('mo', 'ana', true);
    expect(await status(hub.setTheme('ana', 'docs', { name: 'X' }))).toBe(404);
  });

  it('takes away roles, shares and admin rights from a member who becomes a guest (T41)', async () => {
    const { hub, page } = await start();
    const id = await page('ed', 'team');
    await hub.share('ed', id, 'mo', 'edit'); await hub.setRole('ana', 'docs', 'mo', 'viewer'); await hub.setAdmin('ada', 'mo', true);
    await hub.setKind('ada', 'mo', 'guest');
    expect(await status(hub.page('mo', id))).toBe(404);
    expect(await status(hub.audit('mo'))).toBe(404);
    await hub.setKind('ada', 'mo', 'member');
    expect(await status(hub.page('mo', id))).toBe(404);
    expect(await status(hub.audit('mo'))).toBe(403);
  });

  it('accepts only known theme values (T18)', async () => {
    const { hub } = await start();
    for (const look of [{ color: 'red' }, { color: '#fff;}body{display:none' }, { color: '#ABCDEF' }, { banner: 'url(x)' as 'plain' }, { name: '' }, { name: 'x'.repeat(61) }, { about: 'x'.repeat(91) }, {}]) expect(await status(hub.setTheme('ana', 'docs', look))).toBe(422);
    await hub.setTheme('ana', 'docs', { name: ' New ', color: '#abcdef', banner: 'plain' });
    expect((await hub.teams('ana'))[0]).toMatchObject({ id: 'docs', name: 'New', color: '#abcdef', banner: 'plain', about: '' });
    expect(await status(hub.setTheme('ed', 'docs', { name: 'X' }))).toBe(403);
    expect(await status(hub.createTeam('ana', 'new', 'New', '#000000'))).toBe(403);
    for (const id of ['', 'A', '-a', 'a/b', 'x'.repeat(41)]) expect(await status(hub.createTeam('ada', id, 'New', '#000000'))).toBe(422);
    await hub.createTeam('ada', 'new', 'New', '#000000');
    expect(await refused(hub.createTeam('ada', 'new', 'New', '#000000'))).toEqual([409, 'This address is in use.']);
  });
});

describe('the record of changes (T29)', () => {
  /** Each change to access, with something that takes away the right to make it. */
  const demote = (rows: (sql: string) => Promise<unknown>) => () => rows(`DELETE FROM roles WHERE account = 'ana'`);
  const cases: [string, (h: Hub, id: string, v: number) => Promise<unknown>, ((rows: (sql: string) => Promise<unknown>) => () => Promise<unknown>)?][] = [
    ['page.publish', (h, id, v) => h.publish('ana', id, v, 'public')], ['page.level', (h, id, v) => h.setLevel('ana', id, v, 'company')], ['page.share', (h, id) => h.share('ana', id, 'mo', 'view')], ['page.share', (h, id) => h.share('ana', id, 'gus', 'view')],
    ['page.unshare', (h, id) => h.unshare('ana', id, 'vic')], ['page.trash', (h, id) => h.trash('ana', id)], ['team.theme', (h) => h.setTheme('ana', 'docs', { name: 'X' })], ['team.role', (h) => h.setRole('ana', 'docs', 'mo', 'viewer')],
    ...(['team.role', 'team.create', 'account.disable', 'account.kind', 'account.admin'] as const).map((name, i): (typeof cases)[number] => [name, (h) => [
      () => h.setRole('ada', 'docs', 'mo', 'owner'), () => h.createTeam('ada', 'new', 'New', '#000000'), () => h.setDisabled('ada', 'mo', true), () => h.setKind('ada', 'mo', 'guest'), () => h.setAdmin('ada', 'mo', true)][i](),
      (rows) => () => rows(`UPDATE accounts SET admin = 0 WHERE id = 'ada'`)]),
  ];

  it.each(cases)('%s leaves one entry, or no trace at all', async (name, act, revoke = demote) => {
    const prepare = async () => {
      const s = await start(), id = await s.page('ana', 'team');
      await s.hub.share('ana', id, 'vic', 'view'); await s.hub.saveDraft('ana', id, await s.version(id), 'T', 'new');
      return { ...s, id, v: await s.version(id) };
    };
    const done = await prepare(), known = await done.actions();
    await act(done.hub, done.id, done.v);
    expect(await done.actions()).toEqual([...known, name]);

    // The right is lost between the check and the write.
    const late = await prepare();
    let after = '';
    late.before(async () => { await revoke(late.rows)(); after = await late.dump(); });
    expect(await status(act(late.hub, late.id, late.v))).toBe(409);
    expect(await late.dump()).toBe(after);

    // The entry cannot be written, so neither is the change.
    const broken = await prepare(), before = await broken.dump();
    await broken.rows(`CREATE TRIGGER full BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'full'); END`);
    await expect(act(broken.hub, broken.id, broken.v)).rejects.toThrow('full');
    expect(await broken.dump()).toBe(before);
  });

  /** One fact changes between the check and the write, and nothing else does. */
  const orphan = `DELETE FROM roles WHERE account = 'ed'`;
  const races: [string, 'team' | 'private', string[], (h: Hub, id: string, v: number) => Promise<unknown>, string][] = [
    ['the viewer becomes a guest', 'team', [], (h, id, v) => h.saveDraft('mo', id, v, 'T', ''), `UPDATE accounts SET kind = 'guest' WHERE id = 'mo'`],
    ['the viewer is disabled', 'team', [], (h, id, v) => h.saveDraft('mo', id, v, 'T', ''), `UPDATE accounts SET disabled = 1 WHERE id = 'mo'`],
    ['the share becomes view only', 'team', [], (h, id, v) => h.saveDraft('mo', id, v, 'T', ''), `UPDATE shares SET level = 'view' WHERE account = 'mo'`],
    ['the viewer loses the role', 'team', [], (h, id) => h.trash('eve', id), `UPDATE roles SET role = 'viewer' WHERE account = 'eve'`],
    ['the admin loses the role', 'private', [orphan], (h, id) => h.transfer('ada', id, 'eve'), `UPDATE accounts SET admin = 0 WHERE id = 'ada'`],
    ['the author returns', 'private', [orphan], (h, id) => h.transfer('ana', id, 'eve'), `INSERT INTO roles (team, account, role) VALUES ('docs', 'ed', 'editor')`],
    ['the new author loses the role', 'private', [orphan], (h, id) => h.transfer('ana', id, 'eve'), `UPDATE roles SET role = 'viewer' WHERE account = 'eve'`],
    ['the person to share with is disabled', 'team', [], (h, id) => h.share('ed', id, 'vic', 'view'), `UPDATE accounts SET disabled = 1 WHERE id = 'vic'`],
    ['the person to share with becomes a guest', 'team', [], (h, id) => h.share('ed', id, 'vic', 'edit'), `UPDATE accounts SET kind = 'guest' WHERE id = 'vic'`],
    ['the other owner leaves', 'team', [], (h) => h.setRole('ana', 'docs', 'ana', 'editor'), `DELETE FROM roles WHERE account = 'ola'`],
    ['the person becomes an owner', 'team', [], (h) => h.setRole('ana', 'docs', 'vic', null), `UPDATE roles SET role = 'owner' WHERE account = 'vic'`],
    ['the person given a role is disabled', 'team', [], (h) => h.setRole('ana', 'docs', 'mo', 'viewer'), `UPDATE accounts SET disabled = 1 WHERE id = 'mo'`],
    ...[(h: Hub) => h.setAdmin('ada', 'ada', false), (h: Hub) => h.setDisabled('ada', 'ada', true), (h: Hub) => h.setKind('ada', 'ada', 'guest')].map((act): (typeof races)[number] => (
      ['the other admin leaves', 'team', [`UPDATE accounts SET admin = 1 WHERE id = 'mo'`], act, `UPDATE accounts SET disabled = 1 WHERE id = 'mo'`])),
    ['the person is already an admin', 'team', [], (h) => h.setAdmin('ada', 'mo', true), `UPDATE accounts SET admin = 1 WHERE id = 'mo'`],
  ];

  it.each(races)('changes nothing when %s at the last moment', async (_, level, first, act, event) => {
    const prepare = async () => {
      const s = await start(), id = await s.page('ed', level);
      await s.hub.share('ed', id, 'mo', 'edit');
      for (const sql of first) await s.rows(sql);
      return { ...s, id, v: await s.version(id) };
    };
    const calm = await prepare();
    await act(calm.hub, calm.id, calm.v);
    const s = await prepare();
    let after = '';
    s.before(async () => { await s.rows(event); after = await s.dump(); });
    expect(await status(act(s.hub, s.id, s.v))).toBe(409);
    expect(await s.dump()).toBe(after);
  });

  it('is for admins, and holds no titles or text', async () => {
    const { hub, page } = await start();
    const id = await page('ed', 'private', 'Secret title', 'secret text');
    await hub.trash('ed', id);
    for (const who of ['ana', 'ed', 'mo']) expect(await status(hub.audit(who))).toBe(403);
    for (const who of ['gus', 'dee', null]) expect(await status(hub.audit(who))).toBe(404);
    const seen = await hub.audit('ada');
    expect(seen.map((x) => x.action)).toEqual(['page.trash']);
    expect(JSON.stringify(seen)).not.toMatch(/secret/i);
  });
});

it('works the same on D1, within the limits for one request', async () => {
  let count = 0, most = 0;
  const limited: Db = { query: (sql, params) => { count++; return cloud.query(sql, params); }, batch: (all) => { count += all.length; return cloud.batch(all); } };
  const { hub, version } = await start(limited);
  const each = async <T>(work: () => Promise<T>) => { count = 0; const x = await work(); most = Math.max(most, count); return x; };
  const { id } = await each(() => hub.create('ed', 'docs', 'Title', 'text'));
  await each(() => hub.publish('ed', id, 1, 'team'));
  await each(() => hub.share('ed', id, 'mo', 'edit'));
  await each(async () => hub.saveDraft('mo', id, 3, 'Title', 'by Mo'));
  expect(await status(hub.saveDraft('ed', id, 3, 'Title', 'late'))).toBe(409);
  await each(async () => hub.publish('ed', id, await version(id), 'private'));
  expect(await status(hub.page('mo', id))).toBe(404);
  await each(() => hub.setRole('ana', 'docs', 'ed', null));
  await each(() => hub.transfer('ada', id, 'eve'));
  expect((await each(() => hub.page('eve', id))).body).toBe('by Mo');
  expect((await each(() => hub.pages('eve'))).map((x) => x.id)).toEqual([id]);
  expect((await each(() => hub.history('eve', id))).map((x) => x.n)).toEqual([2, 1]);
  await each(() => hub.trash('eve', id));
  await each(() => hub.restore('eve', id));
  await each(() => hub.trash('eve', id));
  await each(() => hub.purge('eve', id));
  await each(() => hub.setKind('ada', 'mo', 'guest'));
  await each(() => hub.setTheme('ana', 'docs', { name: 'New' }));
  expect((await each(() => hub.teams('ana'))).map((x) => x.name)).toEqual(['New', 'Ops']);
  expect((await each(() => hub.audit('ada'))).map((x) => x.action)).toEqual(['team.theme', 'account.kind', 'page.purge', 'page.trash', 'page.restore', 'page.trash', 'page.transfer', 'team.role', 'page.publish', 'page.share', 'page.publish']);
  // The free tier allows 50 for one request. Sign-in also needs some.
  expect(most).toBeLessThanOrEqual(12);
}, 30_000);
