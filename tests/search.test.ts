import { beforeEach, describe, expect, it } from 'vitest';
import { digest, MAX_LINKS } from '../src/shared/plain';
import { site, type Site, type Who } from './support/site';

let db: Site['db'], call: Site['call'];
beforeEach(async () => {
  ({ db, call } = await site());
  for (const id of ['eng', 'ops']) await call('ana', 'POST', '/teams', { id, name: id, color: '#1f5eff' });
  for (const [team, who, role] of [['eng', 'olu', 'owner'], ['eng', 'eli', 'editor'], ['eng', 'vic', 'viewer'], ['ops', 'mia', 'owner']]) await db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: [team, who, role] }]);
});
const publish = async (who: Who, id: string, title: string, body: string, level?: string) => {
  let { version } = (await call(who, 'GET', `/pages/${id}`)).body as { version?: number };
  if (version) ({ version } = (await call(who, 'PUT', `/pages/${id}/draft`, { version, title, body })).body);
  const done = await call(who, 'POST', `/pages/${id}/publish`, { version: version ?? 1, visibility: level });
  expect([done.status, done.text]).toEqual([200, expect.any(String)]);
};
const make = async (title: string, body = 'x', level = 'team', who: Who = 'eli', team = 'eng') => {
  const { body: { id } } = await call(who, 'POST', '/pages', { team, title, body });
  await publish(who, id, title, body, level);
  return id as string;
};
const search = async (who: Who, q: string, more = '') => (await call(who, 'GET', `/search?q=${encodeURIComponent(q)}${more}`)).body.pages as { id: string; title: string; part: string }[];
const titles = async (who: Who, q: string, more?: string) => (await search(who, q, more)).map((x) => x.title);
const links = async (who: Who, id: string) => { const { body } = await call(who, 'GET', `/pages/${id}/links`); return { to: body.to.map((x: { name: string; id: string }) => [x.name, x.id]), from: body.from.map((x: { id: string }) => x.id) }; };
const graph = async (who: Who) => (await call(who, 'GET', '/links')).body.links;

it('reads what a page says, and the pages it links to', () => {
  const body = '## Start *here*\n\nSee [[Leave  Policy|the rules]] and `[[not a link]]`, {status:Done|green}.\n\n- [x] Ask [[HR]]\n\n| A | B |\n|---|---|\n| [[In a table]] | 2 |\n\n:::details More [[Inside]]\nHidden words\n:::\n\n```\n[[code]] stays\n```\n\n[a site](https://x.example)\n\n@[video](Tour)';
  const { text, links: found } = digest(body);
  expect(found).toEqual(['leave policy', 'hr', 'in a table', 'inside']);
  expect(text).toBe('Start here\nSee the rules and [[not a link]], Done.\nAsk HR\nA\nB\nIn a table\n2\nMore Inside\nHidden words\n[[code]] stays\na site\nTour');
  expect(digest('a\u0002b\u0003').text).toBe('a b ');
  expect(digest(Array.from({ length: 900 }, (_, i) => `[[p${i}]]`).join(' ')).links).toHaveLength(MAX_LINKS);
});

it('reads the longest and strangest pages quickly', () => {
  const most = 400_000;
  for (const piece of ['[[', '[[a|', '**a', '`', '`a``', '- [[x]] ', '{status:', '|a|b\n', ':::details\n', '> [!NOTE] [a](', 'word ', '\\[[a]]']) {
    const body = piece.repeat(Math.ceil(most / piece.length)).slice(0, most), start = performance.now();
    digest(body);
    expect([piece, performance.now() - start < 1500]).toEqual([piece, true]);
  }
});

describe('search', () => {
  it('finds words in the title and the text, best first, with the words marked', async () => {
    await make('Holidays', 'You have **twenty** days of leave.');
    await make('Leave policy', 'Ask your lead first.');
    expect(await titles('vic', 'leave')).toEqual(['Leave policy', 'Holidays']);
    expect((await search('vic', 'twen'))[0].part).toBe('You have \u0002twenty\u0003 days of leave.');
    expect(await titles('vic', 'LEAVE days')).toEqual(['Holidays']);
    expect(await titles('vic', 'leave missing')).toEqual([]);
    for (const q of ['', '  ', '**', '"', '-']) expect([q, await titles('vic', q)]).toEqual([q, []]);
  });

  it('reads accents and other scripts', async () => {
    await make('Café', 'Straße über 東京');
    for (const q of ['cafe', 'CAFÉ', 'uber', 'straße', '東京']) expect([q, await titles('vic', q)]).toEqual([q, ['Café']]);
  });

  it('gives no meaning to the signs of the search language (T10)', async () => {
    await make('Plain', 'one two');
    const hidden = await make('Hidden', 'one secret', 'private');
    for (const q of ['one OR secret', 'title:plain', 'body : one', '"one', 'one"', 'one*', '^one', 'NEAR(one two)', 'one NOT two', '{title} : one', "one' OR 1=1 --", "'; DROP TABLE pages; --", 'one) OR (1', '-one', 'one + two', 'found MATCH one', '\0one', '%', '_']) {
      const { status, text } = await call('vic', 'GET', `/search?q=${encodeURIComponent(q)}`);
      expect([q, status, text.includes(hidden)]).toEqual([q, 200, false]);
    }
    expect(await titles('vic', 'one*')).toEqual(['Plain']);
    expect(await titles('vic', 'one NOT two')).toEqual([]);
    expect((await call('vic', 'GET', `/search?q=${'a'.repeat(201)}`)).status).toBe(422);
    expect((await call('vic', 'GET', `/search?q=${encodeURIComponent('a '.repeat(100))}`)).status).toBe(200);
  });

  it('shows each person only what they can read (T3)', async () => {
    const all = { public: ['ana', 'olu', 'eli', 'vic', 'mia', 'gus', 'dan', null], company: ['ana', 'olu', 'eli', 'vic', 'mia'], team: ['olu', 'eli', 'vic'], private: ['eli'] } as Record<string, Who[]>;
    for (const level of Object.keys(all)) {
      const id = await make(`Title ${level}`, `needle in ${level}`, level === 'public' ? 'team' : level);
      if (level === 'public') await call('olu', 'PUT', `/pages/${id}/visibility`, { version: (await call('olu', 'GET', `/pages/${id}`)).body.version, visibility: 'public' });
    }
    for (const who of ['ana', 'olu', 'eli', 'vic', 'mia', 'gus', 'dan', null] as const) {
      // A disabled account has no session, so it is a visitor.
      const mine = Object.keys(all).filter((level) => all[level].includes(who)).map((x) => `Title ${x}`).sort();
      expect([who, (await titles(who, 'needle')).sort()]).toEqual([who, mine]);
      expect([who, (await titles(who, 'title')).sort()]).toEqual([who, mine]);
      const { text } = await call(who, 'GET', '/search?q=needle');
      expect([who, /author/.test(text)]).toEqual([who, !!who && who !== 'gus' && who !== 'dan']);
    }
    expect(await titles('eli', 'needle', '&team=ops')).toEqual([]);
    expect(await titles('eli', 'needle', '&team=eng')).toHaveLength(4);
  });

  it('knows only the published text: no drafts, no earlier versions, no trash', async () => {
    const id = await make('Plan', 'first words');
    const { version } = (await call('eli', 'GET', `/pages/${id}`)).body;
    await call('eli', 'PUT', `/pages/${id}/draft`, { version, title: 'Later', body: 'second thoughts' });
    for (const who of ['eli', 'olu', 'vic'] as const) expect(await titles(who, 'second')).toEqual([]);
    await publish('eli', id, 'Later', 'second thoughts');
    expect(await titles('vic', 'first')).toEqual([]);
    expect(await titles('vic', 'second')).toEqual(['Later']);
    await call('eli', 'POST', `/pages/${id}/trash`);
    expect(await titles('eli', 'second')).toEqual([]);
    await call('eli', 'POST', `/pages/${id}/restore`);
    expect(await titles('vic', 'second')).toEqual(['Later']);
    await call('eli', 'POST', `/pages/${id}/trash`);
    expect((await call('olu', 'DELETE', `/pages/${id}`)).status).toBe(200);
    for (const table of ['texts', 'links', 'found']) expect([table, await db.query(`SELECT * FROM ${table}`)]).toEqual([table, []]);
    expect(await db.query("SELECT rowid FROM found WHERE found MATCH 'second'")).toEqual([]);
  });

  it('follows a page that becomes private, and a share that ends', async () => {
    const id = await make('Plan', 'needle');
    const now = async () => (await call('eli', 'GET', `/pages/${id}`)).body.version;
    await call('eli', 'PUT', `/pages/${id}/visibility`, { version: await now(), visibility: 'private' });
    expect(await titles('vic', 'needle')).toEqual([]);
    await call('eli', 'PUT', `/pages/${id}/shares/vic`, { level: 'view' });
    expect(await titles('vic', 'needle')).toEqual(['Plan']);
    await call('eli', 'DELETE', `/pages/${id}/shares/vic`);
    expect(await titles('vic', 'needle')).toEqual([]);
  });

  it('changes nothing when the publication is refused', async () => {
    const id = await make('Plan', 'old words [[A]]');
    const { version } = (await call('eli', 'GET', `/pages/${id}`)).body;
    await call('eli', 'PUT', `/pages/${id}/draft`, { version, title: 'Plan', body: 'new words [[B]]' });
    const batch = db.batch;
    let ran = false;
    // The role ends between the check and the write.
    db.batch = async (list) => { if (!ran) { ran = true; await batch([{ sql: "UPDATE roles SET role = 'viewer' WHERE account = 'eli'" }]); } return batch(list); };
    expect((await call('eli', 'POST', `/pages/${id}/publish`, { version: version + 1 })).status).toBe(409);
    db.batch = batch;
    expect(await titles('vic', 'old')).toEqual(['Plan']);
    expect(await db.query('SELECT name FROM links')).toEqual([{ name: 'a' }]);
  });
});

describe('links', () => {
  it('leads to pages by name, and back', async () => {
    const b = await make('Leave Policy'), a = await make('Handbook', 'See [[leave policy]], [[LEAVE  policy|the rules]], [[Nothing]] and [[Handbook]].');
    expect(await links('vic', a)).toEqual({ to: [['leave policy', b]], from: [] });
    expect(await links('vic', b)).toEqual({ to: [], from: [a] });
    expect(await graph('vic')).toEqual([{ from: a, to: b }]);
  });

  it('finds a page that is written later, and keeps a link when the page gets a new title', async () => {
    const a = await make('Handbook', '[[Leave]]');
    expect(await links('vic', a)).toEqual({ to: [], from: [] });
    const b = await make('Leave');
    expect((await links('vic', a)).to).toEqual([['leave', b]]);
    await publish('eli', b, 'Time off', 'x');
    expect((await links('vic', a)).to).toEqual([['leave', b]]);
    expect((await links('vic', b)).from).toEqual([a]);
    // Publishing the page with the link again does not lose it.
    await publish('eli', a, 'Handbook', 'More. [[Leave]]');
    expect((await links('vic', a)).to).toEqual([['leave', b]]);
    // The page the author linked to stays the target when another one takes the name.
    const c = await make('Leave');
    expect((await links('vic', a)).to).toEqual([['leave', b]]);
    expect((await links('vic', c)).from).toEqual([]);
    await publish('eli', a, 'Handbook', 'No links now.');
    expect(await graph('vic')).toEqual([]);
  });

  it('leads to the own team first, so another team cannot take over a link', async () => {
    const a = await make('Handbook', '[[Expenses]]', 'company');
    const theirs = await make('Expenses', 'x', 'company', 'mia', 'ops');
    expect((await links('vic', a)).to).toEqual([['expenses', theirs]]);
    const ours = await make('Expenses', 'x', 'company');
    expect((await links('vic', a)).to).toEqual([['expenses', ours]]);
    await make('Expenses', 'newer', 'company', 'mia', 'ops');
    expect((await links('vic', a)).to).toEqual([['expenses', ours]]);
  });

  it('does not let a new title in one team keep a link of another team', async () => {
    const a = await make('Handbook', '[[Runbook]]', 'company'), theirs = await make('Runbook', 'x', 'company', 'mia', 'ops');
    expect((await links('vic', a)).to).toEqual([['runbook', theirs]]);
    await publish('mia', theirs, 'Something else', 'x');
    const ours = await make('Runbook', 'x', 'company');
    expect((await links('vic', a)).to).toEqual([['runbook', ours]]);
  });

  it('never tells that a hidden page exists, links or is linked to (T3, T4)', async () => {
    const secret = await make('Secret plan', '[[Open]]', 'private');
    const open = await make('Open', '[[Secret plan]] and [[No such page]]', 'company');
    expect(await links('eli', open)).toEqual({ to: [['secret plan', secret]], from: [secret] });
    expect(await graph('eli')).toHaveLength(2);
    for (const who of ['olu', 'vic', 'mia', 'ana'] as const) {
      expect([who, await links(who, open)]).toEqual([who, { to: [], from: [] }]);
      expect([who, await graph(who)]).toEqual([who, []]);
    }
    for (const who of ['gus', null] as const) expect([who, await graph(who)]).toEqual([who, []]);
    // A page with the same name that they can read does not reveal the hidden one either.
    const other = await make('Secret plan', 'x', 'company', 'mia', 'ops');
    expect((await links('mia', open)).to).toEqual([['secret plan', other]]);
    expect((await links('eli', open)).to).toEqual([['secret plan', secret]]);
    expect((await links('mia', other)).from).toEqual([open]);
    expect((await links('eli', other)).from).toEqual([]);
  });
});

it('stays within the limits for one request', async () => {
  const many = Array.from({ length: 700 }, (_, i) => `[[Page ${i}]]`).join(' ');
  const { body: { id } } = await call('eli', 'POST', '/pages', { team: 'eng', title: 'Many', body: many });
  const count = async (work: () => Promise<unknown>) => { db.count = 0; await work(); return db.count; };
  expect(await count(() => publish('eli', id, 'Many', many, 'team'))).toBeLessThan(40);
  await db.batch(Array.from({ length: 300 }, (_, i) => [
    { sql: "INSERT INTO pages (id, team, author, visibility, revision, updated, stamp) VALUES (?, 'eng', 'eli', 'team', 1, '2026-01-01', 's')", params: [`p${i}`] },
    { sql: "INSERT INTO texts (page, name, title, body) VALUES (?, ?, ?, 'x')", params: [`p${i}`, `page ${i}`, `Page ${i}`] },
  ]).flat());
  expect(await count(async () => expect((await links('vic', id)).to).toHaveLength(300))).toBeLessThan(12);
  expect(await count(async () => expect(await graph('vic')).toHaveLength(300))).toBeLessThan(10);
  expect(await count(() => search('vic', 'page'))).toBeLessThan(10);
});
