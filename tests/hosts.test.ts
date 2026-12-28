import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { disk } from '../src/node/disk';
import { sqlite } from '../src/node/sqlite';
import { backup } from '../src/shared/backup';
import { seal } from '../src/shared/seal';
import type { Db, FileStore } from '../src/shared/ports';
import { SPEC } from './support/addresses';
import { assistant } from './support/assistant';
import { local } from './support/d1';
import { drawer, SAMPLES } from './support/files';
import { site, type Who } from './support/site';

/** The storage of each kind of host. They differ: D1 refuses some statements that other databases take, such as deep conditions. */
const HOSTS: Record<string, () => Promise<{ db: Db; files: FileStore; dispose: () => unknown }>> = {
  Cloudflare: async () => ({ ...await local(), files: drawer() }),
  'a computer with Node': async () => {
    const folder = mkdtempSync(join(tmpdir(), 'site-')), store = sqlite(join(folder, 'site.db'));
    store.migrate(`${import.meta.dirname}/../migrations`);
    return { db: store.db, files: disk(join(folder, 'files')), dispose: () => { store.close(); rmSync(folder, { recursive: true }); } };
  },
};

it.each(Object.keys(HOSTS))('does the main work of a site on %s', async (name) => {
  const { db, files, dispose } = await HOSTS[name](), at = await site<Db>(db, files);
  const ok = async (who: Who, method: string, path: string, body?: unknown) => { const done = await at.call(who, method, path, body); expect([method, path, done.status < 300 || done.text]).toEqual([method, path, true]); return done.body; };
  const version = async (id: string) => (await at.db.query<{ version: number }>('SELECT version FROM pages WHERE id = ?', [id]))[0].version;
  const add = async (who: Who, page: string) => { const up = await at.upload(who, page, 'cat.png', SAMPLES.png); expect(up.status).toBe(201); return `@[image](${up.body.id} A cat)`; };
  await ok('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  await ok('ana', 'PUT', '/teams/eng/members/olu', { role: 'owner' });
  for (const [who, role] of [['eli', 'editor'], ['vic', 'viewer']]) await ok('olu', 'PUT', `/teams/eng/members/${who}`, { role });

  // A page with an image, from the first draft until it is public and in the tree.
  const { id: top } = await ok('eli', 'POST', '/pages', { team: 'eng', title: 'Top', body: 'x' }), image = await add('eli', top);
  await ok('eli', 'PUT', `/pages/${top}/draft`, { version: 1, title: 'Top', body: `Words\n\n${image}\n\n[[Plan]]` });
  await ok('eli', 'POST', `/pages/${top}/publish`, { version: await version(top), visibility: 'company' });
  const { id } = await ok('eli', 'POST', '/pages', { team: 'eng', title: 'Plan', body: `One\n\n${image}\n\nTwo`, parent: top });
  await ok('eli', 'POST', `/pages/${id}/publish`, { version: 1, visibility: 'team' });
  await ok('eli', 'PUT', `/pages/${id}/place`, { parent: top, after: null });
  await ok('eli', 'PUT', `/pages/${id}/labels`, { version: await version(id), labels: ['how-to'] });
  await ok('olu', 'PUT', `/pages/${id}/shares/gus`, { level: 'view' });
  await ok('olu', 'PUT', `/pages/${id}/shares/mia`, { level: 'edit' });
  const { id: said } = await ok('vic', 'POST', `/pages/${id}/comments`, { text: 'Why?', visibility: 'team' });
  await ok('eli', 'POST', `/pages/${id}/comments`, { text: 'Because', thread: said });

  // A protected page with a change that has an image, an approval and a merge.
  await ok('olu', 'PUT', `/pages/${id}/protection`, { version: await version(id), on: true, reviewers: ['vic'] });
  const { id: change } = await ok('eli', 'POST', `/pages/${id}/proposals`, {});
  await ok('eli', 'PUT', `/proposals/${change}`, { version: 1, title: 'Plan', body: `One\n\n${image}\n\nTwo\n\n${image}` });
  await ok('eli', 'POST', `/proposals/${change}/send`, { version: 2, note: 'Why' });
  const { revision } = await ok('vic', 'GET', `/proposals/${change}`);
  await ok('vic', 'POST', `/proposals/${change}/approve`, { version: 3, revision });
  await ok('eli', 'POST', `/proposals/${change}/publish`, { version: (await ok('eli', 'GET', `/proposals/${change}`)).version, revision });

  const { id: api } = await ok('eli', 'POST', '/apis', { team: 'eng', visibility: 'team', source: SPEC });
  await ok('olu', 'PUT', `/apis/${api}/shares/gus`);

  const file = image.slice(9, 41), reads = [`/pages/${id}`, `/pages/${id}/links`, `/pages/${id}/comments`, '/pages', '/pages?list=drafts', '/pages?list=trash', '/teams', '/teams/eng/tree', '/search?q=words', '/search?q=plan&team=eng', '/links', '/notices', '/news',
    '/proposals', '/apis', `/apis/${api}`, '/endpoints?q=get', '/endpoints/linked?team=eng&link=GET%20/a'];
  for (const who of ['olu', 'eli', 'vic', 'gus', null] as Who[]) for (const path of reads) expect([who, path, (await at.call(who, 'GET', path)).status < 500]).toEqual([who, path, true]);
  const opens = async (who: Who) => { const res = await at.send(who, 'GET', `/files/${file}`); await res.body?.cancel(); return res.status; };
  expect([await opens('vic'), await opens('gus'), await opens('mia'), await opens(null)]).toEqual([200, 200, 200, 404]);
  for (const path of ['/accounts', '/audit', '/left-pages', '/people?q=el', '/connections', '/account', '/invitations']) await ok('ana', 'GET', path);

  const bot = assistant(at), { access } = await bot.connect('eli');
  expect((await bot.use(access, 'search', { query: 'words' })).failed).toBeFalsy();
  expect((await bot.use(access, 'fetch', { id })).failed).toBeFalsy();
  expect((await bot.use(access, 'create_draft', { team: 'eng', title: 'New', text: 'One' })).failed).toBeFalsy();

  const turn = await backup(db, files, drawer(), await seal(Buffer.alloc(32, 7).toString('base64')));
  let turns = 0;
  while (await turn()) expect(++turns).toBeLessThan(200);
  expect(await at.db.query('SELECT COUNT(*) AS n FROM backups WHERE finished IS NOT NULL')).toEqual([{ n: 1 }]);

  await ok('olu', 'PUT', `/pages/${id}/protection`, { version: await version(id), on: false, reviewers: [] });
  await ok('olu', 'POST', `/pages/${id}/trash`);
  await ok('olu', 'DELETE', `/pages/${id}`);
  await ok('olu', 'POST', `/apis/${api}/trash`);
  await ok('ana', 'PUT', '/accounts/mia/kind', { kind: 'guest' });
  await dispose();
}, 60_000);
