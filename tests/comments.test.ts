import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_COMMENT, MAX_COMMENTS, MAX_LABELS, MAX_QUOTE } from '../src/shared/content';
import { labelOf } from '../src/shared/plain';
import { LEVELS, type Visibility } from '../src/shared/policy';
import { PEOPLE, site, type Site, type Who } from './support/site';

let s: Site, call: Site['call'];
beforeEach(async () => {
  s = await site(); ({ call } = s);
  await call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  for (const [who, role] of [['olu', 'owner'], ['eli', 'editor'], ['vic', 'viewer']]) await s.db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['eng', who, role] }]);
});
const version = async (id: string) => (await s.db.query<{ version: number }>('SELECT version FROM pages WHERE id = ?', [id]))[0].version;
const ok = async (answer: ReturnType<Site['call']>) => { const done = await answer; expect([done.status, done.status < 300 || done.text]).toEqual([done.status, true]); return done.body; };
/** By eli, so that a private page has an author who is not the owner of the team. */
const page = async (level: Visibility = 'team', title = 'Plan') => {
  const { id } = await ok(call('eli', 'POST', '/pages', { team: 'eng', title, body: 'Words' }));
  await ok(call('eli', 'POST', `/pages/${id}/publish`, { version: 1, visibility: level === 'public' ? 'team' : level }));
  if (level === 'public') await move(id, 'public');
  return id as string;
};
/** Only the owner opens a page to everyone, and only the author closes it. */
const move = async (id: string, level: Visibility) => ok(call(level === 'public' ? 'olu' : 'eli', 'PUT', `/pages/${id}/visibility`, { version: await version(id), visibility: level }));
const share = async (id: string, who: string, by: Who = 'olu') => ok(call(by, 'PUT', `/pages/${id}/shares/${who}`, { level: 'view' }));
const say = async (who: Who, id: string, text: string, more = {}) => (await ok(call(who, 'POST', `/pages/${id}/comments`, { text, ...more }))).id as string;
const read = async (who: Who, id: string) => ((await call(who, 'GET', `/pages/${id}/comments`)).body.comments as { id: string; text: string; removable: boolean }[] | undefined)?.map((x) => x.text);
const news = async (who: Who) => ((await call(who, 'GET', '/news')).body.news as { kind: string; title: string; name: string; at: string; fresh: boolean }[]);

describe('comments', () => {
  it('are for members who can read the page, at every level', async () => {
    const readers: Record<Visibility, Who[]> = { public: ['ana', 'olu', 'eli', 'vic', 'mia'], company: ['ana', 'olu', 'eli', 'vic', 'mia'], team: ['olu', 'eli', 'vic'], private: ['eli'] };
    for (const level of LEVELS) {
      const id = await page(level);
      await say('eli', id, `Note ${level}`);
      for (const who of [...PEOPLE, null]) {
        const may = readers[level].includes(who), got = await call(who, 'GET', `/pages/${id}/comments`), sent = await call(who, 'POST', `/pages/${id}/comments`, { text: 'Me too' });
        expect([level, who, got.status]).toEqual([level, who, may ? 200 : level === 'public' ? 403 : 404]);
        expect([level, who, sent.status]).toEqual([level, who, may ? 201 : who === null || who === 'dan' ? 401 : level === 'public' ? 403 : 404]);
        expect(got.text.includes('Note')).toBe(may);
      }
    }
  });

  it('keep the level that the page had when they were written, whatever happens to the page (T49)', async () => {
    // Everyone who can read the page after it changed, and whether they could before.
    const before: Record<Visibility, Who[]> = { public: ['ana', 'olu', 'eli', 'vic', 'mia'], company: ['ana', 'olu', 'eli', 'vic', 'mia'], team: ['olu', 'eli', 'vic'], private: ['eli'] };
    for (const from of LEVELS) for (const to of LEVELS) if (from !== to) {
      const id = await page(from);
      const first = await say('eli', id, 'Early');
      await say('eli', id, 'Early answer', { thread: first });
      // An owner cannot open a private page that is not theirs.
      if (from === 'private' && to === 'public') await move(id, 'team');
      await move(id, to);
      await say('eli', id, 'Late');
      await say('eli', id, 'Late answer', { thread: first });
      for (const who of [...PEOPLE, null]) {
        const now = before[to].includes(who), then = now && before[from].includes(who);
        const list = await read(who, id);
        expect([from, to, who, list]).toEqual([from, to, who, now ? then ? ['Early', 'Early answer', 'Late', 'Late answer'] : ['Late'] : undefined]);
        // Someone who cannot see a comment gets the answer for one that does not exist, on every address.
        if (now && !then) for (const [method, path, body] of [['PUT', first, { resolved: true }], ['DELETE', first], ['POST', '', { text: 'x', thread: first }]] as const) {
          const real = await call(who, method, `/pages/${id}/comments${path && `/${path}`}`, body), fake = await call(who, method, `/pages/${id}/comments${path && `/${'f'.repeat(32)}`}`, method === 'POST' ? { text: 'x', thread: 'f'.repeat(32) } : body);
          expect([from, to, who, method, real]).toEqual([from, to, who, method, fake]);
          expect(real.status).toBe(404);
        }
      }
    }
  });

  it('on a private page are for its author and the people it is shared with, and later only for the author', async () => {
    const id = await page('private');
    await share(id, 'mia', 'eli');
    const first = await say('eli', id, 'Between us');
    await say('mia', id, 'My answer', { thread: first });
    await say('mia', id, 'My own');
    expect(await read('mia', id)).toEqual(['Between us', 'My answer', 'My own']);
    expect(await read('olu', id)).toBeUndefined();
    await move(id, 'company');
    expect(await read('eli', id)).toEqual(['Between us', 'My answer', 'My own']);
    // Mia keeps what Mia wrote, but an answer goes with the comment it belongs to.
    expect(await read('mia', id)).toEqual(['My own']);
    for (const who of ['olu', 'vic', 'ana'] as const) expect(await read(who, id)).toEqual([]);
    // An answer in an old thread is never open to more people than the thread.
    const late = await say('eli', id, 'Later answer', { thread: first });
    expect(await s.db.query('SELECT visibility FROM comments WHERE id = ?', [late])).toEqual([{ visibility: 'private' }]);
    // A person it is shared with later learns nothing about that time.
    await share(id, 'ana');
    expect(await read('ana', id)).toEqual([]);
  });

  it('written for a team open to someone the page is shared with, and close with the share', async () => {
    const id = await page('team');
    await say('vic', id, 'For the team');
    expect(await read('mia', id)).toBeUndefined();
    await share(id, 'mia');
    expect(await read('mia', id)).toEqual(['For the team']);
    await share(id, 'gus');
    expect((await call('gus', 'GET', `/pages/${id}`)).status).toBe(200);
    expect((await call('gus', 'GET', `/pages/${id}/comments`)).status).toBe(403);
    await ok(call('olu', 'DELETE', `/pages/${id}/shares/mia`));
    expect(await read('mia', id)).toBeUndefined();
    await move(id, 'company');
    expect(await read('mia', id)).toEqual([]);
    // An author who left the team is an ordinary reader.
    await ok(call('olu', 'DELETE', '/teams/eng/members/eli'));
    expect(await read('eli', id)).toEqual([]);
  });

  it('can be resolved, answered and opened again', async () => {
    const id = await page(), first = await say('vic', id, '  Is this right?\n', { quote: 'Words' });
    await ok(call('eli', 'PUT', `/pages/${id}/comments/${first}`, { resolved: true }));
    const done = async () => (await call('vic', 'GET', `/pages/${id}/comments`)).body.comments[0];
    expect(await done()).toMatchObject({ text: 'Is this right?', quote: 'Words', by: 'vic', name: 'vic', thread: null, visibility: 'team', resolved: expect.any(String) });
    const answer = await say('eli', id, 'Not yet', { thread: first });
    expect((await done()).resolved).toBeNull();
    // Only whole threads are resolved, and an answer has no answers.
    expect((await call('eli', 'PUT', `/pages/${id}/comments/${answer}`, { resolved: true })).status).toBe(404);
    expect((await call('eli', 'POST', `/pages/${id}/comments`, { text: 'x', thread: answer })).status).toBe(404);
    // A comment is reached only through its own page.
    const other = await page('team', 'Other');
    for (const [method, path, body] of [['PUT', `/${first}`, { resolved: true }], ['DELETE', `/${first}`], ['POST', '', { text: 'x', thread: first }]] as const) expect((await call('eli', method, `/pages/${other}/comments${path}`, body)).status).toBe(404);
  });

  it('are deleted by their writer until someone answers, and by an editor at any time', async () => {
    const id = await page('company'), mine = await say('mia', id, 'Oops'), asked = await say('mia', id, 'A question');
    expect((await call('vic', 'DELETE', `/pages/${id}/comments/${mine}`)).status).toBe(403);
    await ok(call('mia', 'DELETE', `/pages/${id}/comments/${mine}`));
    const answer = await say('vic', id, 'An answer', { thread: asked });
    expect((await call('mia', 'DELETE', `/pages/${id}/comments/${asked}`)).status).toBe(403);
    const flags = async (who: Who) => (await call(who, 'GET', `/pages/${id}/comments`)).body.comments.map((x: { removable: boolean }) => x.removable);
    expect([await flags('mia'), await flags('vic'), await flags('eli')]).toEqual([[false, false], [false, true], [true, true]]);
    await ok(call('vic', 'DELETE', `/pages/${id}/comments/${answer}`));
    await say('vic', id, 'Again', { thread: asked });
    await ok(call('eli', 'DELETE', `/pages/${id}/comments/${asked}`));
    expect(await read('mia', id)).toEqual([]);
    const { entries } = (await call('ana', 'GET', '/audit')).body;
    expect(entries.filter((x: { action: string }) => x.action === 'comment.remove')).toEqual([expect.objectContaining({ actor: 'eli', subject: 'mia', page: id, detail: null })]);
    expect(JSON.stringify(entries)).not.toMatch(/question|Oops/);
  });

  it('do not tell their writer about an answer that is hidden from them', async () => {
    const id = await page('team'), asked = await say('vic', id, 'A question');
    await move(id, 'private');
    await say('eli', id, 'A secret answer', { thread: asked });
    await move(id, 'team');
    expect((await call('vic', 'GET', `/pages/${id}/comments`)).body.comments).toEqual([expect.objectContaining({ text: 'A question', removable: true })]);
    await ok(call('vic', 'DELETE', `/pages/${id}/comments/${asked}`));
  });

  it('are refused when empty, too long or too many', async () => {
    const id = await page(), send = async (body: object) => (await call('vic', 'POST', `/pages/${id}/comments`, body)).status;
    const first = await say('vic', id, 'x'.repeat(MAX_COMMENT), { quote: 'q'.repeat(MAX_QUOTE) });
    for (const body of [{}, { text: ' \n ' }, { text: 5 }, { text: 'x'.repeat(MAX_COMMENT + 1) }, { text: 'x', quote: 'q'.repeat(MAX_QUOTE + 1) }, { text: 'x', quote: {} }, { text: 'x', thread: 1 }, { text: 'x', quote: 'q', thread: first }]) expect([body, await send(body)]).toEqual([body, 422]);
    for (const resolved of [undefined, 1, 'yes']) expect((await call('vic', 'PUT', `/pages/${id}/comments/${first}`, { resolved })).status).toBe(422);
    await s.db.batch([{ sql: `WITH RECURSIVE k (n) AS (SELECT 2 UNION SELECT n + 1 FROM k WHERE n < ?) INSERT INTO comments (id, page, account, body, visibility, at) SELECT 'c' || n, ?, 'vic', 'x', 'team', 'now' FROM k`, params: [MAX_COMMENTS, id] }]);
    expect(await send({ text: 'x' })).toBe(422);
    expect(await send({ text: 'x', thread: first })).toBe(422);
    await ok(call('eli', 'DELETE', `/pages/${id}/comments/c2`));
    expect(await send({ text: 'x' })).toBe(201);
  });

  it('never change the version of a page, so nobody who writes is disturbed, and end with the page', async () => {
    const id = await page(), was = await version(id), first = await say('vic', id, 'One');
    await say('eli', id, 'Two', { thread: first });
    await ok(call('vic', 'PUT', `/pages/${id}/watching`, { on: false }));
    expect(await version(id)).toBe(was);
    await ok(call('eli', 'POST', `/pages/${id}/trash`));
    expect(await read('eli', id)).toBeUndefined();
    await ok(call('olu', 'DELETE', `/pages/${id}`));
    for (const table of ['comments', 'labels', 'watching']) expect(await s.db.query(`SELECT * FROM ${table} WHERE page = ?`, [id])).toEqual([]);
  });

  it('keep the level that their writer saw, when the page is opened meanwhile', async () => {
    const id = await page('team');
    await ok(call('eli', 'PUT', `/pages/${id}/visibility`, { version: await version(id), visibility: 'company' }));
    const old = await say('vic', id, 'Written for the team', { visibility: 'team' });
    await say('eli', id, 'An answer', { visibility: 'company', thread: old });
    await say('vic', id, 'Written for all', { visibility: 'company' });
    // It never opens a comment wider than the page is.
    await say('vic', id, 'Asked for more', { visibility: 'public' });
    expect(await s.db.query('SELECT body, visibility FROM comments ORDER BY at, id')).toEqual(expect.arrayContaining([
      { body: 'Written for the team', visibility: 'team' }, { body: 'An answer', visibility: 'team' }, { body: 'Written for all', visibility: 'company' }, { body: 'Asked for more', visibility: 'company' }]));
    expect([await read('mia', id), (await call('vic', 'POST', `/pages/${id}/comments`, { text: 'x', visibility: 'everyone' })).status]).toEqual([expect.not.arrayContaining(['Written for the team', 'An answer']), 422]);
  });

  it('are checked again when they are saved', async () => {
    const id = await page('team'), first = await say('eli', id, 'One'), batch = s.db.batch;
    const late = async (who: Who, method: string, path: string, body?: object) => {
      // The role ends between the first look and the change.
      let ran = 0;
      s.db.batch = async (list) => { if (!ran++) await batch([{ sql: 'DELETE FROM roles WHERE account = ?', params: [who] }]); return batch(list); };
      const done = await call(who, method, path, body);
      s.db.batch = batch;
      await s.db.batch([{ sql: 'INSERT OR IGNORE INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['eng', who, who === 'vic' ? 'viewer' : 'owner'] }]);
      return [method, done.status];
    };
    expect(await late('vic', 'POST', `/pages/${id}/comments`, { text: 'x' })).toEqual(['POST', 404]);
    expect(await late('vic', 'PUT', `/pages/${id}/comments/${first}`, { resolved: true })).toEqual(['PUT', 404]);
    expect(await late('olu', 'DELETE', `/pages/${id}/comments/${first}`)).toEqual(['DELETE', 409]);
    await late('vic', 'PUT', `/pages/${id}/watching`, { on: true });
    expect(await s.db.query('SELECT id, resolved FROM comments')).toEqual([{ id: first, resolved: null }]);
    expect(await s.db.query("SELECT account FROM watching WHERE account <> 'eli'")).toEqual([]);
    expect(await s.db.query("SELECT 1 FROM audit WHERE action = 'comment.remove'")).toEqual([]);
  });
});

describe('labels', () => {
  const label = async (who: Who, id: string, ...labels: unknown[]) => call(who, 'PUT', `/pages/${id}/labels`, { version: await version(id), labels });
  it('are tidied, and few', async () => {
    const id = await page();
    expect((await label('eli', id, '  How To ', 'HOW-TO', 'Größe!', '日本', '-x-')).status).toBe(200);
    expect((await call('vic', 'GET', `/pages/${id}`)).body.labels).toEqual(['größe', 'how-to', 'x', '日本']);
    for (const bad of [['!!'], [''], [1], Array.from({ length: MAX_LABELS + 1 }, (_, i) => `l${i}`)]) expect([bad, (await label('eli', id, ...bad)).status]).toEqual([bad, 422]);
    expect((await call('eli', 'PUT', `/pages/${id}/labels`, { version: 1, labels: ['x'] })).status).toBe(409);
    expect((await call('eli', 'PUT', `/pages/${id}/labels`, { version: await version(id), labels: 'x' })).status).toBe(422);
    expect((await label('eli', id)).status).toBe(200);
    expect((await call('vic', 'GET', `/pages/${id}`)).body.labels).toEqual([]);
    expect(labelOf(`${'a'.repeat(40)}`)).toHaveLength(30);
    expect(labelOf('a\u0002b<script> c d')).toBe('abscript-c-d');
  });

  it('need the right to publish the page as it is, so an editor changes nothing that the public sees', async () => {
    const team = await page('team'), open = await page('public'), own = await page('private');
    await ok(call('olu', 'PUT', `/pages/${team}/shares/mia`, { level: 'edit' }));
    const one = async (id: string) => { const out: number[] = []; for (const who of ['olu', 'eli', 'vic', 'mia', 'ana', 'gus', null] as const) out.push((await label(who, id, 'x')).status); return out; };
    expect(await one(team)).toEqual([200, 200, 403, 403, 404, 404, 401]);
    expect(await one(open)).toEqual([200, 403, 403, 403, 403, 403, 401]);
    expect(await one(own)).toEqual([404, 200, 404, 404, 404, 404, 401]);
  });

  it('find only pages that this person can read, alone or with words', async () => {
    const team = await page('team', 'Team plan'), open = await page('company', 'Open plan'), other = await page('company', 'Other');
    for (const id of [team, open]) await label('eli', id, 'plans', 'q1');
    await label('eli', other, 'q1');
    const find = async (who: Who, q: string) => ((await call(who, 'GET', `/search?q=${encodeURIComponent(q)}`)).body.pages as { title: string }[]).map((x) => x.title).sort();
    expect(await find('eli', 'label:plans')).toEqual(['Open plan', 'Team plan']);
    expect(await find('mia', 'label:plans')).toEqual(['Open plan']);
    for (const who of ['gus', 'dan', null] as const) expect(await find(who, 'label:plans')).toEqual([]);
    expect(await find('eli', 'LABEL:Plans label:q1 team')).toEqual(['Team plan']);
    expect(await find('eli', 'label:plans label:none')).toEqual([]);
    for (const q of ["label:x'--", 'label:%', 'label:', 'label:!', 'label:plan']) expect([q, await find('eli', q)]).toEqual([q, []]);
    // The word itself is still an ordinary one.
    expect(await find('eli', 'plan label')).toEqual([]);
  });
});

describe('watching', () => {
  const change = async (id: string, who: Who = 'olu', title = 'Plan') => { await ok(call(who, 'PUT', `/pages/${id}/draft`, { version: await version(id), title, body: `More ${Math.random()}` })); await ok(call(who, 'POST', `/pages/${id}/publish`, { version: await version(id) })); };
  const rest = () => new Promise((r) => setTimeout(r, 3));
  const watch = async (who: Who, id: string, on = true) => { await ok(call(who, 'PUT', `/pages/${id}/watching`, { on })); await rest(); };

  it('tells about what others do from then on, and not about what one does oneself', async () => {
    const id = await page('company');
    await say('eli', id, 'Before');
    await change(id);
    await rest();
    expect((await call('mia', 'GET', `/pages/${id}`)).body.watching).toBe(false);
    await watch('mia', id);
    expect((await call('mia', 'GET', `/pages/${id}`)).body.watching).toBe(true);
    expect(await news('mia')).toEqual([]);
    const first = await say('vic', id, 'After');
    await rest(); await say('mia', id, 'By me', { thread: first });
    await rest(); await say('eli', id, 'By eli', { thread: first });
    await rest(); await change(id);
    expect((await news('mia')).map((x) => [x.kind, x.name, x.title, x.fresh])).toEqual([['page', 'olu', 'Plan', true], ['reply', 'eli', 'Plan', true], ['comment', 'vic', 'Plan', true]]);
    // An author watches from the start, and so does someone who comments.
    expect((await news('eli')).map((x) => x.kind)).toEqual(['page', 'reply', 'comment']);
    expect((await news('vic')).map((x) => x.kind)).toEqual(['page', 'reply', 'reply']);
    await watch('mia', id, false);
    expect(await news('mia')).toEqual([]);
    for (const [who, status] of [['gus', 200], ['dan', 401], [null, 401]] as const) expect((await call(who, 'GET', '/news')).status).toBe(status);
  });

  it('remembers what was seen, never backwards or ahead', async () => {
    const id = await page('company');
    await rest(); await say('mia', id, 'One');
    const [{ at }] = await news('eli');
    const saw = (when: string) => ok(call('eli', 'POST', '/news/seen', { at: when }));
    await saw('2020-01-01T00:00:00.000Z');
    expect((await news('eli'))[0].fresh).toBe(true);
    await saw(at);
    expect((await news('eli'))[0].fresh).toBe(false);
    await saw('2020-01-01T00:00:00.000Z');
    expect((await news('eli'))[0].fresh).toBe(false);
    await saw('9999');
    await rest(); await say('mia', id, 'Two');
    expect((await news('eli')).map((x) => x.fresh)).toEqual([true, false]);
  });

  it('never tells about a page or a comment that this person cannot open now (T50)', async () => {
    const id = await page('company', 'Secret name');
    for (const who of ['mia', 'vic', 'ana'] as const) await watch(who, id);
    await say('eli', id, 'For the company');
    await rest(); await change(id, 'olu', 'Secret name');
    expect(await news('mia')).toHaveLength(2);
    await move(id, 'team');
    await rest(); await say('eli', id, 'For the team');
    expect(await news('mia')).toEqual([]);
    expect(await news('vic')).toHaveLength(3);
    await move(id, 'private');
    await say('eli', id, 'For me');
    for (const who of ['mia', 'vic', 'ana', 'olu'] as const) expect([who, await news(who)]).toEqual([who, []]);
    // Opened again: only what they may see now, and not what was said in between.
    await move(id, 'company');
    expect((await news('mia')).map((x) => x.kind)).toEqual(['page', 'comment']);
    expect((await news('vic')).map((x) => x.kind)).toEqual(['page', 'comment', 'comment']);
    await say('mia', id, 'x');
    await ok(call('eli', 'POST', `/pages/${id}/trash`));
    for (const who of ['mia', 'vic', 'eli'] as const) expect([who, await news(who)]).toEqual([who, []]);
    // Nobody can watch what they cannot read, and someone who becomes a guest hears nothing.
    const hidden = await page('team', 'Hidden'), open = await page('public', 'Open');
    expect((await call('mia', 'PUT', `/pages/${hidden}/watching`, { on: true })).status).toBe(404);
    expect((await call('gus', 'PUT', `/pages/${open}/watching`, { on: true })).status).toBe(403);
    await watch('mia', open); await say('eli', open, 'Hi');
    expect(await news('mia')).toHaveLength(1);
    await s.db.batch([{ sql: "UPDATE accounts SET kind = 'guest' WHERE id = 'mia'" }]);
    expect(await news('mia')).toEqual([]);
  });

  it('starts for the person who gets a page of someone who left', async () => {
    const id = await page('private');
    await say('eli', id, 'A private note');
    await ok(call('olu', 'DELETE', '/teams/eng/members/eli'));
    await ok(call('olu', 'POST', `/pages/${id}/transfer`, { to: 'olu' }));
    expect((await call('olu', 'GET', `/pages/${id}`)).body.watching).toBe(true);
    expect(await read('olu', id)).toEqual(['A private note']);
    expect(await read('eli', id)).toBeUndefined();
  });
});
