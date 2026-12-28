import { beforeEach, describe, expect, it } from 'vitest';
import type { ProposalText } from '../src/shared/answers';
import { EDITING, MAX_REVIEWERS } from '../src/shared/content';
import { MAX_NOTE } from '../src/shared/proposals';
import { LEVELS, type Visibility } from '../src/shared/policy';
import { SAMPLES } from './support/files';
import { PEOPLE, site, type Site, type Who } from './support/site';

let s: Site, call: Site['call'];
const start = async () => {
  s = await site(); ({ call } = s);
  await call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  for (const [who, role] of [['olu', 'owner'], ['eli', 'editor'], ['vic', 'viewer']]) await run('INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', 'eng', who, role);
};
beforeEach(start);
const run = (sql: string, ...params: (string | number | null)[]) => s.db.batch([{ sql, params }]);
const version = async (id: string) => (await s.db.query<{ version: number }>('SELECT version FROM pages WHERE id = ?', [id]))[0].version;
const ok = async (answer: ReturnType<Site['call']>) => { const done = await answer; expect([done.status, done.status < 300 || done.text]).toEqual([done.status, true]); return done.body; };
const status = async (answer: ReturnType<Site['call']>) => (await answer).status;
/** By eli, who is an editor. */
const page = async (level: Visibility = 'team', body = 'One\n\nTwo\n\nThree', title = 'Plan') => {
  const { id } = await ok(call('eli', 'POST', '/pages', { team: 'eng', title, body }));
  await ok(call('eli', 'POST', `/pages/${id}/publish`, { version: 1, visibility: level === 'public' ? 'team' : level }));
  if (level === 'public') await move(id, 'public');
  return id as string;
};
const move = async (id: string, level: Visibility, by: Who = level === 'public' ? 'olu' : 'eli') => ok(call(by, 'PUT', `/pages/${id}/visibility`, { version: await version(id), visibility: level }));
const edit = async (id: string, body: string, by: Who = 'olu', title = 'Plan') => { await ok(call(by, 'PUT', `/pages/${id}/draft`, { version: await version(id), title, body })); await ok(call(by, 'POST', `/pages/${id}/publish`, { version: await version(id) })); };
const protect = async (id: string, reviewers: string[] = [], on = true) => ok(call('olu', 'PUT', `/pages/${id}/protection`, { version: await version(id), on, reviewers }));
/** Starts a proposal, and sends it unless it is only being written. */
const propose = async (who: Who, id: string, body: string, { send = true, title = 'Plan', note = 'Why' } = {}) => {
  const { id: made } = await ok(call(who, 'POST', `/pages/${id}/proposals`, {}));
  await ok(call(who, 'PUT', `/proposals/${made}`, { version: 1, title, body }));
  if (send) await ok(call(who, 'POST', `/proposals/${made}/send`, { version: 2, note }));
  return made as string;
};
const read = async (who: Who, id: string) => (await call(who, 'GET', `/proposals/${id}`)).body as ProposalText;
const act = async (who: Who, id: string, what: string, more: object = {}) => { const { version: v, revision } = await read('eli', id).then((x) => (x.version ? x : read('olu', id))); return call(who, 'POST', `/proposals/${id}/${what}`, { version: v, revision, ...more }); };
const text = async (id: string) => (await call('eli', 'GET', `/pages/${id}`)).body.body as string;
const actions = async () => (await s.db.query<{ action: string }>("SELECT action FROM audit WHERE action LIKE 'pro%' OR action LIKE 'page.pro%' ORDER BY at, id")).map((x) => x.action);

describe('who sees a proposal (T54)', () => {
  it('is its author, and after it is sent also those who can edit or review the page', async () => {
    const readers: Record<Visibility, Who[]> = { public: ['ana', 'olu', 'eli', 'vic', 'mia'], company: ['ana', 'olu', 'eli', 'vic', 'mia'], team: ['olu', 'eli', 'vic'], private: ['eli'] };
    for (const level of LEVELS) for (const by of readers[level]) {
      // A new site each time, because one person can only make so many requests in a minute.
      await start();
      const id = await page(level, 'Base'), made = await propose(by, id, 'SECRET words', { send: false });
      for (const state of ['writing', 'open', 'returned']) {
        if (state === 'open') await ok(call(by, 'POST', `/proposals/${made}/send`, { version: 2, note: 'SECRET note' }));
        if (state === 'returned') { const other = by === 'olu' ? 'eli' : 'olu'; if (level === 'private') break; await ok(call(other, 'POST', `/proposals/${made}/return`, { version: 3, reply: 'SECRET reply' })); }
        for (const who of [...PEOPLE, null]) {
          const may = who === by || (state !== 'writing' && level !== 'private' && ['olu', 'eli'].includes(who!));
          const one = await call(who, 'GET', `/proposals/${made}`), fake = await call(who, 'GET', `/proposals/${'f'.repeat(32)}`);
          expect([level, by, state, who, one.status]).toEqual([level, by, state, who, may ? 200 : 404]);
          if (!may) expect(one).toEqual(fake);
          for (const path of ['/proposals', `/pages/${id}/proposals`, `/pages/${id}`, '/news', '/search?q=SECRET', '/pages', '/notices']) {
            const { text: all } = await call(who, 'GET', path);
            expect([level, by, state, who, path, all.includes('SECRET') && !may]).toEqual([level, by, state, who, path, false]);
          }
          if (may) expect((await call(who, 'GET', `/pages/${id}/proposals`)).body.proposals).toMatchObject([{ id: made, name: by, state, title: 'Plan' }]);
          // Hidden and missing look the same when someone tries to change it, too.
          if (!may) for (const [method, what, body] of [['PUT', '', { version: 2, title: 'T', body: 'x' }], ['DELETE', '', undefined], ['POST', '/send', { version: 2, note: '' }], ['POST', '/return', { version: 2, reply: 'x' }], ['POST', '/approve', { version: 2, revision: 1 }], ['POST', '/publish', { version: 2, revision: 1 }]] as const) {
            const real = await call(who, method, `/proposals/${made}${what}`, body);
            expect([who, method, what, real]).toEqual([who, method, what, await call(who, method, `/proposals/${'f'.repeat(32)}${what}`, body)]);
            expect([401, 404]).toContain(real.status);
          }
        }
      }
    }
  }, 60_000);

  it('is also a named reviewer, only while in the team', async () => {
    const id = await page(), made = await propose('eli', id, 'Better');
    expect(await status(call('vic', 'GET', `/proposals/${made}`))).toBe(404);
    await protect(id, ['vic']);
    expect((await read('vic', made)).allowed).toEqual(['approve', 'return']);
    await move(id, 'company');
    await ok(call('olu', 'DELETE', '/teams/eng/members/vic'));
    // Vic still reads the page, as everyone in the company does.
    expect([await status(call('vic', 'GET', `/pages/${id}`)), await status(call('vic', 'GET', `/proposals/${made}`))]).toEqual([200, 404]);
  });

  it('loses it together with the page, and gets it back with the page', async () => {
    const id = await page('company'), made = await propose('mia', id, 'Better');
    for (const [away, back] of [
      [() => move(id, 'team'), () => move(id, 'company')],
      [() => ok(call('olu', 'POST', `/pages/${id}/trash`)), async () => { await ok(call('olu', 'POST', `/pages/${id}/restore`)); await move(id, 'company'); }],
      [() => run("UPDATE accounts SET kind = 'guest' WHERE id = 'mia'"), () => run("UPDATE accounts SET kind = 'member' WHERE id = 'mia'")],
    ] as const) {
      await away();
      expect(await status(call('mia', 'GET', `/proposals/${made}`))).toBe(404);
      expect((await call('mia', 'GET', '/proposals')).body.proposals).toEqual([]);
      for (const [method, what, body] of [['PUT', '', { version: 3, title: 'T', body: 'x' }], ['POST', '/send', { version: 3, note: '' }], ['DELETE', '', undefined]] as const) expect(await status(call('mia', method, `/proposals/${made}${what}`, body))).toBe(404);
      await back();
      expect((await read('mia', made)).text.body).toBe('Better');
    }
  });

  it('closes for someone who becomes a guest, also on a page that they still read', async () => {
    const id = await page('public'), made = await propose('mia', id, 'Better');
    await run("UPDATE accounts SET kind = 'guest' WHERE id = 'mia'");
    expect([await status(call('mia', 'GET', `/pages/${id}`)), await status(call('mia', 'GET', `/proposals/${made}`)), await status(call('mia', 'POST', `/pages/${id}/proposals`, {}))]).toEqual([200, 404, 403]);
  });

  it('keeps one from when the page was private between its two authors, and never sends the older text', async () => {
    const id = await page('private', 'HIDDEN past\n\nTwo');
    await ok(call('eli', 'PUT', `/pages/${id}/shares/mia`, { level: 'view' }));
    const made = await propose('mia', id, 'HIDDEN past\n\nTwo\n\nMine');
    await edit(id, 'Clean\n\nTwo', 'eli');
    expect((await read('eli', made)).merged.clean?.body).toBe('Clean\n\nTwo\n\nMine');
    await move(id, 'company');
    for (const who of ['olu', 'ana', 'vic'] as const) expect(await status(call(who, 'GET', `/proposals/${made}`))).toBe(404);
    expect((await read('mia', made)).by).toBe('mia');
    await ok(call('mia', 'DELETE', `/proposals/${made}`));
    // A new one starts from what everyone reads now.
    const next = await propose('mia', id, 'Clean\n\nTwo\n\nMine');
    expect((await call('olu', 'GET', `/proposals/${next}`)).text).not.toContain('HIDDEN');
  });

  it('sends no older version in the differences or a question', async () => {
    const id = await page('team', 'OLDER words\n\nTwo');
    const made = await propose('vic', id, 'Mine\n\nTwo');
    await edit(id, 'Theirs\n\nTwo');
    const found = await call('eli', 'GET', `/proposals/${made}`);
    expect(found.body.merged).toEqual({ title: { text: 'Plan' }, pieces: [{ mine: 'Mine', theirs: 'Theirs' }, { text: 'Two' }] });
    expect(found.text).not.toContain('OLDER');
  });
});

describe('writing a proposal', () => {
  it('starts from the published text, once for each person, and stays with its author until it is sent', async () => {
    const id = await page();
    await ok(call('olu', 'PUT', `/pages/${id}/draft`, { version: await version(id), title: 'Plan', body: 'WAITING draft' }));
    const { id: made } = await ok(call('vic', 'POST', `/pages/${id}/proposals`, {}));
    expect(await read('vic', made)).toMatchObject({ text: { title: 'Plan', body: 'One\n\nTwo\n\nThree' }, state: 'writing', version: 1, revision: 1, allowed: ['edit'], merged: { clean: { body: 'One\n\nTwo\n\nThree' } } });
    expect(await status(call('vic', 'POST', `/pages/${id}/proposals`, {}))).toBe(422);
    // Others have their own at the same time.
    expect(await status(call('eli', 'POST', `/pages/${id}/proposals`, {}))).toBe(201);
    expect(await status(call('vic', 'POST', `/proposals/${made}/send`, { version: 1, note: '' }))).toBe(422);
    await ok(call('vic', 'PUT', `/proposals/${made}`, { version: 1, title: 'Plan', body: 'Mine' }));
    expect(await status(call('vic', 'PUT', `/proposals/${made}`, { version: 1, title: 'Plan', body: 'Late' }))).toBe(409);
    expect(await status(call('vic', 'POST', `/proposals/${made}/send`, { version: 1, note: '' }))).toBe(409);
    expect(await status(call('vic', 'POST', `/proposals/${made}/send`, { version: 2, note: 'x'.repeat(MAX_NOTE + 1) }))).toBe(422);
    await ok(call('vic', 'POST', `/proposals/${made}/send`, { version: 2, note: ' Shorter ' }));
    expect(await read('eli', made)).toMatchObject({ note: 'Shorter', state: 'open', text: { body: 'Mine' }, draft: true });
    // Only its author changes or withdraws it.
    for (const who of ['olu', 'eli'] as const) {
      expect(await status(call(who, 'PUT', `/proposals/${made}`, { version: 3, title: 'Plan', body: 'Taken over' }))).toBe(403);
      expect(await status(call(who, 'POST', `/proposals/${made}/send`, { version: 3, note: '' }))).toBe(403);
      expect(await status(call(who, 'DELETE', `/proposals/${made}`))).toBe(403);
    }
    await ok(call('vic', 'DELETE', `/proposals/${made}`));
    expect(await status(call('vic', 'GET', `/proposals/${made}`))).toBe(404);
  });

  it('comes back with a reply, and can be sent again', async () => {
    const id = await page(), made = await propose('vic', id, 'Mine');
    expect(await status(call('vic', 'POST', `/proposals/${made}/return`, { version: 3, reply: 'x' }))).toBe(403);
    expect(await status(call('eli', 'POST', `/proposals/${made}/return`, { version: 3, reply: ' ' }))).toBe(422);
    await ok(call('eli', 'POST', `/proposals/${made}/return`, { version: 3, reply: 'Add a date' }));
    expect(await read('vic', made)).toMatchObject({ state: 'returned', reply: 'Add a date', version: 4 });
    // It no longer waits for anyone else, and cannot be published by them.
    expect((await call('olu', 'GET', '/proposals')).body.proposals).toEqual([]);
    expect(await status(call('olu', 'POST', `/proposals/${made}/publish`, { version: 4, revision: 1 }))).toBe(403);
    await ok(call('vic', 'POST', `/proposals/${made}/send`, { version: 4, note: 'Now with a date' }));
    expect(await read('olu', made)).toMatchObject({ state: 'open', reply: null });
  });

  it('shows only files that its author can open, and opens them to the people who see it', async () => {
    const id = await page(), hidden = await page('private', 'Mine', 'Hidden');
    const own = (await s.upload('eli', id, 'cat.png', SAMPLES.png)).body.id, secret = (await s.upload('eli', hidden, 'dog.png', SAMPLES.png)).body.id;
    // Only people who can edit the page add files to it, also when it is protected.
    await protect(id);
    const late = await s.upload('eli', id, 'late.png', SAMPLES.png);
    expect([late.status, (await s.upload('vic', id, 'x.png', SAMPLES.png)).status]).toEqual([201, 403]);
    await protect(id, [], false);
    const { id: made } = await ok(call('vic', 'POST', `/pages/${id}/proposals`, {}));
    expect(await status(call('vic', 'PUT', `/proposals/${made}`, { version: 1, title: 'Plan', body: `@[image](${secret})` }))).toBe(422);
    const mine = await propose('eli', id, `One\n\n@[image](${own} A cat)`, { send: false });
    const open = async (who: Who) => { const res = await s.send(who, 'GET', `/files/${own}`); await res.body?.cancel(); return res.status; };
    expect([await open('eli'), await open('olu'), await open('vic'), await open(null)]).toEqual([200, 404, 404, 404]);
    await ok(call('eli', 'POST', `/proposals/${mine}/send`, { version: 2, note: '' }));
    expect([await open('eli'), await open('olu'), await open('vic'), await open(null)]).toEqual([200, 200, 404, 404]);
    // It is not swept away as a file that nothing shows.
    await run("UPDATE files SET made = '2020-01-01T00:00:00.000Z' WHERE id = ?", own);
    const old = await page('team', 'x', 'Old');
    await ok(call('olu', 'POST', `/pages/${old}/trash`)); await ok(call('olu', 'DELETE', `/pages/${old}`));
    expect(await open('olu')).toBe(200);
    await ok(act('olu', mine, 'publish'));
    expect([await open('olu'), await open('vic'), await open(null)]).toEqual([200, 200, 404]);
  });

  it('writes for an assistant only from its draft for the same page, and starts from the version that it read', async () => {
    const id = await page('team', 'One\n\nTwo'), other = await page('team', 'x', 'Other'), draft = async (who: string, target: string | null) => {
      const { id: made } = await ok(call(who as Who, 'POST', '/pages', { team: 'eng', title: 'Plan', body: 'One\n\nTwo\n\nFrom the assistant' }));
      await run('UPDATE pages SET proposes = ?, proposes_revision = 1 WHERE id = ?', target, made);
      return made as string;
    };
    // Someone else's draft stays theirs, also when they let this person edit it.
    const lent = await draft('olu', id);
    await ok(call('olu', 'PUT', `/pages/${lent}/shares/eli`, { level: 'edit' }));
    expect(await status(call('eli', 'POST', `/pages/${id}/proposals`, { from: lent }))).toBe(403);
    const mine = await draft('eli', id), plain = await draft('eli', null), theirs = await draft('olu', id);
    await edit(id, 'One changed\n\nTwo');
    for (const [from, code] of [[theirs, 404], [plain, 404], [other, 403], ['f'.repeat(32), 404]] as const) expect([from, await status(call('eli', 'POST', `/pages/${id}/proposals`, { from }))]).toEqual([from, code]);
    expect(await status(call('eli', 'POST', `/pages/${other}/proposals`, { from: mine }))).toBe(404);
    const { id: made } = await ok(call('eli', 'POST', `/pages/${id}/proposals`, { from: mine }));
    // What others changed since is kept.
    expect((await read('eli', made)).merged.clean?.body).toBe('One changed\n\nTwo\n\nFrom the assistant');
  });

  it('keeps an old private text from an assistant between the two authors, after the page is opened (T54)', async () => {
    const id = await page('private', 'SECRET one\n\nTwo'), draft = async () => {
      const { id: made } = await ok(call('mia', 'POST', '/pages', { team: 'eng', title: 'Plan', body: 'SECRET one\n\nTwo\n\nMore' }));
      await run('UPDATE pages SET proposes = ?, proposes_revision = 1 WHERE id = ?', id, made);
      return made as string;
    };
    await run("INSERT INTO roles (team, account, role) VALUES ('eng', 'mia', 'editor')");
    await ok(call('eli', 'PUT', `/pages/${id}/shares/mia`, { level: 'view' }));
    const from = await draft();
    await ok(call('eli', 'PUT', `/pages/${id}/draft`, { version: await version(id), title: 'Plan', body: 'One\n\nTwo' }));
    await ok(call('eli', 'POST', `/pages/${id}/publish`, { version: await version(id), visibility: 'company' }));
    const { id: made } = await ok(call('mia', 'POST', `/pages/${id}/proposals`, { from }));
    await ok(call('mia', 'POST', `/proposals/${made}/send`, { version: 1, note: '' }));
    expect(await Promise.all((['mia', 'eli', 'olu'] as const).map((who) => status(call(who, 'GET', `/proposals/${made}`))))).toEqual([200, 200, 404]);
  });
});

describe('a reviewer', () => {
  it.each([['leaves the team', () => call('olu', 'DELETE', '/teams/eng/members/vic')], ['becomes a guest', () => call('ana', 'PUT', '/accounts/vic/kind', { kind: 'guest' })]])('who %s is not one again after coming back', async (_, leave) => {
    const id = await page(), other = await page('team', 'x', 'Other');
    await protect(id, ['vic']); await protect(other, ['eli']);
    await ok(leave());
    await run("UPDATE accounts SET kind = 'member' WHERE id = 'vic'");
    await ok(call('olu', 'PUT', '/teams/eng/members/vic', { role: 'viewer' }));
    expect(await s.db.query('SELECT page, account FROM reviewers')).toEqual([{ page: other, account: 'eli' }]);
  });
});

describe('publishing a proposal', () => {
  it('takes the right to publish the page, and merges what changed meanwhile', async () => {
    for (const level of ['public', 'company', 'team'] as const) {
      const id = await page(level), made = await propose(level === 'team' ? 'vic' : 'mia', id, 'One\n\nTwo\n\nThree, better');
      await edit(id, 'One, by Olu\n\nTwo\n\nThree');
      for (const who of ['vic', 'mia', 'ana', 'gus', null] as const) expect([401, 403, 404]).toContain(await status(act(who, made, 'publish')));
      if (level === 'public') expect(await status(act('eli', made, 'publish'))).toBe(403);
      await ok(act(level === 'public' ? 'olu' : 'eli', made, 'publish'));
      expect(await text(id)).toBe('One, by Olu\n\nTwo\n\nThree, better');
      expect(await status(call('eli', 'GET', `/proposals/${made}`))).toBe(404);
      expect((await call('olu', 'GET', '/search?q=better')).body.pages.map((x: { id: string }) => x.id)).toContain(id);
      expect((await call('eli', 'GET', `/pages/${id}`)).body.visibility).toBe(level);
    }
    expect(await actions()).toEqual(['proposal.publish', 'proposal.publish', 'proposal.publish']);
  });

  it('never drops a change without showing it', async () => {
    const id = await page(), made = await propose('vic', id, 'One\n\nMine\n\nThree');
    await edit(id, 'One\n\nTheirs\n\nThree');
    expect(await status(act('olu', made, 'publish'))).toBe(422);
    // The author chooses, against the version that is published now.
    expect(await status(call('vic', 'PUT', `/proposals/${made}`, { version: 3, title: 'Plan', body: 'One\n\nBoth\n\nThree', base: 1 }))).toBe(409);
    await ok(call('vic', 'PUT', `/proposals/${made}`, { version: 3, title: 'Plan', body: 'One\n\nBoth\n\nThree', base: 2 }));
    await ok(act('olu', made, 'publish'));
    expect(await text(id)).toBe('One\n\nBoth\n\nThree');
    // Unpublished changes of someone else would overwrite it later, so they go first.
    const next = await propose('vic', id, 'Later');
    await ok(call('eli', 'PUT', `/pages/${id}/draft`, { version: await version(id), title: 'Plan', body: 'A draft' }));
    expect(await status(act('olu', next, 'publish'))).toBe(422);
    await ok(call('eli', 'DELETE', `/pages/${id}/draft`, { version: await version(id) }));
    await ok(act('olu', next, 'publish'));
  });

  it('publishes nothing when anything changed since the person looked', async () => {
    const id = await page(), made = await propose('vic', id, 'Mine');
    for (const more of [{ version: 2 }, { version: 4 }, { revision: 2 }, { revision: 0 }]) expect(await status(act('olu', made, 'publish', more))).toBe(409);
    // Between the check and the write.
    const { batch } = s.db, before = (change: () => Promise<unknown>) => { s.db.batch = async (list) => { s.db.batch = batch; await change(); return batch(list); }; };
    for (const change of [
      () => run('UPDATE proposals SET version = version + 1 WHERE id = ?', made), () => run("UPDATE roles SET role = 'viewer' WHERE account = 'olu'"),
      () => run("UPDATE proposals SET state = 'returned' WHERE id = ?", made), () => run("UPDATE accounts SET disabled = 1 WHERE id = 'olu'"),
      () => run('UPDATE pages SET version = version + 1, guarded = 1 WHERE id = ?', id), () => run('DELETE FROM proposals WHERE id = ?', made),
    ]) {
      const { version: v, revision } = await read('olu', made), kept = await s.db.query<Record<string, string>>('SELECT * FROM proposals');
      before(change);
      expect([change.toString(), (await call('olu', 'POST', `/proposals/${made}/publish`, { version: v, revision })).status]).toEqual([change.toString(), /disabled/.test(change.toString()) ? 401 : 409]);
      expect(await s.db.query('SELECT n FROM revisions WHERE page = ?', [id])).toHaveLength(1);
      await run("UPDATE roles SET role = 'owner' WHERE account = 'olu'"); await run("UPDATE accounts SET disabled = 0 WHERE id = 'olu'"); await run('UPDATE pages SET guarded = 0 WHERE id = ?', id);
      await run('DELETE FROM proposals'); await run(`INSERT INTO proposals (${Object.keys(kept[0]).join(', ')}) VALUES (${Object.keys(kept[0]).map(() => '?').join(', ')})`, ...Object.values(kept[0]));
    }
    await ok(act('olu', made, 'publish'));
  });
});

describe('a protected page', () => {
  it('is protected only by an owner of its team, with reviewers from the team', async () => {
    const id = await page('company');
    for (const who of [...PEOPLE, null]) {
      const got = await status(call(who, 'PUT', `/pages/${id}/protection`, { version: await version(id), on: true, reviewers: [] }));
      expect([who, got]).toEqual([who, who === 'olu' ? 200 : who === 'gus' ? 404 : who === null || who === 'dan' ? 401 : 403]);
    }
    for (const bad of ['mia', 'gus', 'nobody']) expect(await status(call('olu', 'PUT', `/pages/${id}/protection`, { version: await version(id), on: true, reviewers: ['vic', bad] }))).toBe(422);
    await protect(id, ['vic', 'vic', 'eli']);
    expect((await call('mia', 'GET', `/pages/${id}/protection`)).body).toEqual({ on: true, reviewers: [{ id: 'eli', name: 'eli' }, { id: 'vic', name: 'vic' }] });
    expect((await call('gus', 'GET', `/pages/${id}/protection`)).status).toBe(404);
    expect(await status(call('olu', 'PUT', `/pages/${id}/protection`, { version: await version(id), on: true, reviewers: Array.from({ length: MAX_REVIEWERS + 1 }, (_, i) => `p${i}`) }))).toBe(422);
    const own = await page('private');
    await run("UPDATE roles SET role = 'owner' WHERE account = 'eli'");
    expect(await status(call('eli', 'PUT', `/pages/${own}/protection`, { version: await version(own), on: true, reviewers: [] }))).toBe(403);
    const busy = await page();
    await ok(call('eli', 'PUT', `/pages/${busy}/draft`, { version: await version(busy), title: 'Plan', body: 'x' }));
    expect(await status(call('olu', 'PUT', `/pages/${busy}/protection`, { version: await version(busy), on: true, reviewers: [] }))).toBe(422);
    expect((await actions()).every((x) => x === 'page.protect')).toBe(true);
  });

  it('cannot be changed in any other way (T55)', async () => {
    const id = await page('team', 'Agreed');
    await protect(id);
    for (const who of ['eli', 'olu'] as const) {
      expect((await call(who, 'GET', `/pages/${id}`)).body).toMatchObject({ guarded: true });
      expect((await call(who, 'GET', `/pages/${id}`)).body.allowed).not.toContain('editDraft');
      expect(await status(call(who, 'PUT', `/pages/${id}/draft`, { version: await version(id), title: 'Plan', body: 'Sneaky' }))).toBe(403);
      expect([403, 422]).toContain(await status(call(who, 'POST', `/pages/${id}/publish`, { version: await version(id) })));
      expect(await status(call(who, 'PUT', `/pages/${id}/visibility`, { version: await version(id), visibility: 'private' }))).toBe(403);
    }
    // Even with a draft that should not be there.
    await run("INSERT INTO drafts (page, title, body, account, saved) VALUES (?, 'Plan', 'Sneaky', 'eli', '')", id);
    for (const who of ['eli', 'olu'] as const) for (const visibility of [undefined, 'team', 'company']) expect(await status(call(who, 'POST', `/pages/${id}/publish`, { version: await version(id), visibility }))).toBe(403);
    await run('DELETE FROM drafts WHERE page = ?', id);
    // The trash does not take the protection away.
    await ok(call('eli', 'POST', `/pages/${id}/trash`)); await ok(call('eli', 'POST', `/pages/${id}/restore`));
    expect((await call('eli', 'GET', `/pages/${id}`)).body.guarded).toBe(true);
    // Opening it to more people changes no words.
    await move(id, 'company');
    expect(await text(id)).toBe('Agreed');
    const made = await propose('eli', id, 'Sneaky');
    for (const who of ['eli', 'olu'] as const) expect([403, 422]).toContain(await status(act(who, made, 'publish')));
    expect(await text(id)).toBe('Agreed');
  });

  it('takes a change that an owner or a named reviewer approved, never its author (T52)', async () => {
    const id = await page('company');
    await protect(id, ['vic', 'eli']);
    for (const [by, others] of [['eli', ['olu', 'vic']], ['vic', ['olu', 'eli']], ['olu', ['vic', 'eli']], ['mia', ['olu', 'vic', 'eli']]] as const) {
      const made = await propose(by, id, `By ${by}`);
      for (const who of [...PEOPLE, null]) {
        const got = await act(who, made, 'approve'), may = (others as readonly Who[]).includes(who);
        expect([by, who, got.status]).toEqual([by, who, may ? 200 : who === null || who === 'dan' ? 401 : who === by ? 403 : 404]);
        if (may) expect((await read('olu', made)).approved).toBe(who);
      }
      // With the approval, everyone who may publish the page can do so, its author too.
      await ok(act(by === 'olu' ? 'olu' : 'eli', made, 'publish'));
      expect(await text(id)).toBe(`By ${by}`);
    }
  });

  it('counts an approval only for the text and the page that were approved (T53)', async () => {
    const id = await page('company');
    await protect(id, ['vic']);
    const made = await propose('eli', id, 'One, better\n\nTwo\n\nThree'), approved = async () => (await read('olu', made)).approved;
    await ok(act('vic', made, 'approve'));
    expect(await approved()).toBe('vic');
    const { version: seen } = await read('eli', made);
    await ok(call('eli', 'PUT', `/proposals/${made}`, { version: seen, title: 'Plan', body: 'Something else\n\nTwo\n\nThree' }));
    expect(await approved()).toBe(null);
    expect(await status(act('eli', made, 'publish'))).toBe(422);
    await ok(act('vic', made, 'approve'));
    // Another change is published in between, so the result would be a text that nobody approved.
    const other = await propose('mia', id, 'One\n\nTwo\n\nThree, by Mia');
    await ok(act('olu', other, 'approve')); await ok(act('olu', other, 'publish'));
    expect(await approved()).toBe(null);
    expect(await status(act('eli', made, 'publish'))).toBe(422);
    await ok(act('vic', made, 'approve'));
    // The approval ends with the right of the person who gave it.
    for (const [away, back] of [
      ["DELETE FROM reviewers WHERE account = 'vic'", `INSERT INTO reviewers (page, account) VALUES ('${id}', 'vic')`], ["DELETE FROM roles WHERE account = 'vic'", "INSERT INTO roles (team, account, role) VALUES ('eng', 'vic', 'viewer')"],
      ["UPDATE accounts SET disabled = 1 WHERE id = 'vic'", "UPDATE accounts SET disabled = 0 WHERE id = 'vic'"], ["UPDATE accounts SET kind = 'guest' WHERE id = 'vic'", "UPDATE accounts SET kind = 'member' WHERE id = 'vic'"],
      ["UPDATE proposals SET account = 'vic', approver = 'vic'", "UPDATE proposals SET account = 'eli'"],
    ]) {
      await run(away);
      expect([away, await approved(), await status(act('olu', made, 'publish'))]).toEqual([away, null, 422]);
      await run(back);
      expect([back, await approved()]).toEqual([back, 'vic']);
    }
    // Also when that right ends between the check and the write.
    const { version: last, revision } = await read('eli', made), { batch } = s.db;
    s.db.batch = async (list) => { s.db.batch = batch; await run("DELETE FROM reviewers WHERE account = 'vic'"); return batch(list); };
    expect(await status(call('eli', 'POST', `/proposals/${made}/publish`, { version: last, revision }))).toBe(409);
    await run("INSERT INTO reviewers (page, account) VALUES (?, 'vic')", id);
    await ok(act('eli', made, 'publish'));
    expect(await text(id)).toBe('Something else\n\nTwo\n\nThree, by Mia');
    expect((await actions()).slice(-2)).toEqual(['proposal.approve', 'proposal.publish']);
  });

  it('refuses an approval of a text that the reviewer did not see', async () => {
    const id = await page(), made = await propose('eli', id, 'Better');
    await protect(id, ['vic']);
    for (const more of [{ version: 2 }, { revision: 2 }]) expect(await status(act('vic', made, 'approve', more))).toBe(409);
    const { batch } = s.db;
    for (const change of ['UPDATE proposals SET version = version + 1', 'UPDATE pages SET revision = NULL', "DELETE FROM reviewers", "UPDATE proposals SET account = 'vic'"]) {
      const { version: v } = await read('olu', made);
      s.db.batch = async (list) => { s.db.batch = batch; await run(change); return batch(list); };
      expect([change, await status(call('vic', 'POST', `/proposals/${made}/approve`, { version: v, revision: 1 }))]).toEqual([change, 409]);
      await run('UPDATE pages SET revision = 1'); await run("UPDATE proposals SET account = 'eli'"); await run('INSERT OR IGNORE INTO reviewers (page, account) VALUES (?, ?)', id, 'vic');
      expect((await read('olu', made)).approved).toBe(null);
    }
    expect(await actions()).toEqual(['page.protect']);
  });
});

it('says who else is writing, to people who can edit the page, for 5 minutes (T56)', async () => {
  const id = await page('company'), editing = async (who: Who) => (await call(who, 'GET', `/pages/${id}`)).body.editing;
  expect((await ok(call('eli', 'PUT', `/pages/${id}/editing`, { on: true }))).others).toEqual([]);
  expect((await ok(call('olu', 'PUT', `/pages/${id}/editing`, { on: true }))).others).toEqual(['eli']);
  // Someone who can only suggest a change is announced, and hears nothing.
  expect((await ok(call('mia', 'PUT', `/pages/${id}/editing`, { on: true }))).others).toEqual([]);
  for (const who of [...PEOPLE, null]) expect([who, await editing(who)]).toEqual([who, who === 'eli' ? ['mia', 'olu'] : who === 'olu' ? ['eli', 'mia'] : undefined]);
  await ok(call('olu', 'PUT', `/pages/${id}/editing`, { on: false }));
  expect(await editing('eli')).toEqual(['mia']);
  await run('UPDATE editing SET at = ?', new Date(Date.now() - EDITING - 1000).toISOString());
  expect(await editing('olu')).toBeUndefined();
  await ok(call('olu', 'PUT', `/pages/${id}/editing`, { on: true }));
  expect(await s.db.query('SELECT account FROM editing')).toEqual([{ account: 'olu' }]);
  const secret = await page('private');
  expect(await status(call('olu', 'PUT', `/pages/${secret}/editing`, { on: true }))).toBe(404);
});
