import { expect, it } from 'vitest';
import { APPROVED, apiFor, can, canApi, commentFor, proposalFor, LEVELS, readableBy, revisionFor, ROLES, teamsFor, type Action, type Facts, type Listing, type Role, type Standing, type Visibility } from '../src/shared/policy';
import { sqlite } from './support/sqlite';

/** Every kind of viewer, with every role and share, and combinations that should not exist but must still be refused. */
const viewers = [
  { id: null, kind: 'anonymous', admin: false, role: undefined, share: undefined, disabled: false } as const,
  ...(['member', 'guest'] as const).flatMap((kind) => [false, true].flatMap((disabled) => (kind === 'member' ? [false, true] : [false]).flatMap((admin) =>
    [undefined, ...ROLES].flatMap((role) => ([undefined, 'view', 'edit'] as const).map((share) => (
      { id: [kind, disabled ? 'disabled' : 'active', admin ? 'admin' : 'plain', role ?? 'none', share ?? 'none'].join('-'), kind, admin, role, share, disabled })))))),
];
type Viewer = (typeof viewers)[number];
const pages = LEVELS.flatMap((visibility) => [false, true].flatMap((published) => [false, true].flatMap((draft) => [false, true].map((trashed) => ({ visibility, published, draft, trashed })))));
type Page = (typeof pages)[number];

const who = (v: Viewer): Standing => ({ id: v.id, kind: v.disabled ? 'none' : v.kind, admin: v.admin });
/** Names of pages and people decide which pages are protected, and who is named as a reviewer. */
const facts = (v: Viewer, p: Page, own = false, orphan = false): Facts => ({ ...p, guarded: own, reviewer: !own, author: own && v.id ? v.id : 'writer', role: v.role, share: v.share, orphan });

it('lists in SQL exactly the pages that a single check allows', async () => {
  const db = sqlite(), run = (sql: string, ...params: (string | number | null)[]) => ({ sql, params });
  const people = viewers.filter((v) => v.id !== null), key = (p: Page) => `${p.visibility}-${p.published}-${p.draft}-${p.trashed}`;
  const page = (id: string, author: string, p: Page) => [
    run('INSERT INTO pages (id, team, author, visibility, revision, updated, trashed, stamp, guarded) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, 'team', author, p.visibility, p.published ? 1 : null, 'now', p.trashed ? 'now' : null, '', author === 'writer' ? 0 : 1),
    ...(p.draft ? [run('INSERT INTO drafts (page, title, body, account, saved) VALUES (?, ?, ?, ?, ?)', id, '', '', author, 'now')] : []),
  ];
  await db.batch([
    run(`INSERT INTO teams (id, name, color, banner) VALUES ('team', 'Team', '#000000', 'plain')`), run(`INSERT INTO accounts (id, name, kind) VALUES ('writer', 'Writer', 'member')`),
    ...people.flatMap((v) => [
      run('INSERT INTO accounts (id, name, kind, admin, disabled) VALUES (?, ?, ?, ?, ?)', v.id, v.id, v.kind, v.admin ? 1 : 0, v.disabled ? 1 : 0),
      ...(v.role ? [run('INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', 'team', v.id, v.role)] : []),
    ]),
    ...pages.flatMap((p) => [
      ...page(key(p), 'writer', p),
      ...people.flatMap((v) => [
        run('INSERT INTO reviewers (page, account) VALUES (?, ?)', key(p), v.id),
        ...page(`${key(p)}/${v.id}`, v.id!, p),
        ...(v.share ? [run('INSERT INTO shares (page, account, level) VALUES (?, ?, ?)', key(p), v.id, v.share), run('INSERT INTO shares (page, account, level) VALUES (?, ?, ?)', `${key(p)}/${v.id}`, v.id, v.share)] : []),
      ]),
    ]),
  ]);
  const forms: Record<Listing, Action> = { published: 'read', drafts: 'readDraft', edits: 'write', reviews: 'review', history: 'history', trash: 'readTrash', left: 'transfer' };
  let compared = 0;
  for (const v of viewers) for (const [listing, action] of Object.entries(forms) as [Listing, Action][]) {
    const rule = readableBy(v.id, listing);
    const own = v.id ?? '';
    // `writer` has no role in the team, so has left it. The viewer has left it without an active role that writes.
    const left = !(v.kind === 'member' && !v.disabled && (v.role === 'editor' || v.role === 'owner'));
    const listed = (await db.query<{ id: string }>(`SELECT p.id FROM pages p WHERE (p.author = 'writer' OR p.author = ?) AND ${rule.sql} ORDER BY p.id`, [own, ...rule.params])).map((x) => x.id);
    const allowed = pages.flatMap((p) => [
      ...(can(who(v), action, facts(v, p, false, true)) ? [key(p)] : []), ...(v.id !== null && can(who(v), action, facts(v, p, true, left)) ? [`${key(p)}/${v.id}`] : []),
    ]).sort();
    expect([v.id, listing, listed]).toEqual([v.id, listing, allowed]);
    compared += pages.length * (v.id === null ? 1 : 2);
  }
  expect(compared).toBe((viewers.length * 2 - 1) * pages.length * Object.keys(forms).length);
});

it('lists in SQL exactly the APIs that a single check allows', async () => {
  const db = sqlite(), run = (sql: string, ...params: (string | number | null)[]) => ({ sql, params });
  const members = viewers.filter((v) => v.id !== null && v.share !== 'edit'), apis = LEVELS.flatMap((visibility) => [false, true].map((trashed) => ({ visibility, trashed }))), key = (a: (typeof apis)[number]) => `${a.visibility}-${a.trashed}`;
  const api = (id: string, author: string, a: (typeof apis)[number]) => run("INSERT INTO apis (id, team, author, visibility, title, release, size, source, updated, trashed, stamp) VALUES (?, 'team', ?, ?, '', '', 0, '', '', ?, '')", id, author, a.visibility, a.trashed ? 'now' : null);
  await db.batch([
    run(`INSERT INTO teams (id, name, color, banner) VALUES ('team', 'Team', '#000000', 'plain')`), run(`INSERT INTO accounts (id, name, kind) VALUES ('writer', 'Writer', 'member')`),
    ...members.flatMap((v) => [run('INSERT INTO accounts (id, name, kind, admin, disabled) VALUES (?, ?, ?, ?, ?)', v.id, v.id, v.kind, v.admin ? 1 : 0, v.disabled ? 1 : 0), ...(v.role ? [run('INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', 'team', v.id, v.role)] : [])]),
    ...apis.flatMap((a) => [api(key(a), 'writer', a), ...members.flatMap((v) => [api(`${key(a)}/${v.id}`, v.id!, a), ...(v.share ? [key(a), `${key(a)}/${v.id}`].map((id) => run('INSERT INTO api_shares (api, account) VALUES (?, ?)', id, v.id)) : [])])]),
  ]);
  const place = (v: Viewer, a: (typeof apis)[number], own: boolean): Facts => ({ ...a, published: true, draft: false, author: own && v.id ? v.id : 'writer', role: v.role, share: v.share, orphan: false });
  for (const v of [viewers[0], ...members]) for (const [listing, action] of [['published', 'read'], ['trash', 'restore']] as const) {
    const rule = apiFor(v.id, listing), listed = (await db.query<{ id: string }>(`SELECT p.id FROM apis p WHERE (p.author = 'writer' OR p.author = ?) AND ${rule.sql} ORDER BY p.id`, [v.id ?? '', ...rule.params])).map((x) => x.id);
    const allowed = apis.flatMap((a) => [...(canApi(who(v), action, place(v, a, false)) ? [key(a)] : []), ...(v.id !== null && canApi(who(v), action, place(v, a, true)) ? [`${key(a)}/${v.id}`] : [])]).sort();
    expect([v.id, listing, listed]).toEqual([v.id, listing, allowed]);
  }
});

/** The tables of decision 0003, written out by hand. `S` is only with a share, `A` only for the author. */
const live = { published: true, draft: true, trashed: false };
const people: Record<string, { kind: Standing['kind']; role?: Role; admin?: boolean }> = {
  anonymous: { kind: 'anonymous' }, guest: { kind: 'guest' }, member: { kind: 'member' }, viewer: { kind: 'member', role: 'viewer' }, editor: { kind: 'member', role: 'editor' }, owner: { kind: 'member', role: 'owner' }, admin: { kind: 'member', admin: true },
};
const ask = (name: string, action: Action, visibility: Visibility, more: Partial<Facts> = {}) => {
  const { kind, role, admin = false } = people[name];
  return can({ id: kind === 'anonymous' ? null : 'me', kind, admin }, action, { ...live, visibility, author: 'writer', role, orphan: false, ...more });
};

it('follows the table for reading a published page', () => {
  const table: Record<string, string> = { anonymous: 'yes no no no', guest: 'yes share share share', member: 'yes yes share share', viewer: 'yes yes yes share', editor: 'yes yes yes share', owner: 'yes yes yes share', admin: 'yes yes share share' };
  for (const [name, row] of Object.entries(table)) {
    row.split(' ').forEach((cell, i) => {
      expect([name, LEVELS[i], ask(name, 'read', LEVELS[i])]).toEqual([name, LEVELS[i], cell === 'yes']);
      if (name !== 'anonymous') expect([name, LEVELS[i], ask(name, 'read', LEVELS[i], { share: 'view' })]).toEqual([name, LEVELS[i], cell !== 'no']);
    });
  }
  for (const role of ['editor', 'owner']) expect(ask(role, 'read', 'private', { author: 'me' })).toBe(true);
  // The rights of an author end with the role.
  for (const name of ['member', 'viewer', 'admin']) expect(ask(name, 'read', 'private', { author: 'me' })).toBe(false);
});

it('opens comments to members who can read the page, and to nobody else', () => {
  for (const name of Object.keys(people)) for (const level of LEVELS) for (const share of [undefined, 'view', 'edit'] as const) {
    expect([name, level, share, ask(name, 'comment', level, { share })]).toEqual([name, level, share, !['anonymous', 'guest'].includes(name) && ask(name, 'read', level, { share })]);
  }
});

it('lets members propose a change to any page they can read, and names who may approve one', () => {
  for (const name of Object.keys(people)) for (const level of LEVELS) for (const share of [undefined, 'view', 'edit'] as const) {
    expect([name, level, share, ask(name, 'propose', level, { share })]).toEqual([name, level, share, ask(name, 'comment', level, { share })]);
    for (const reviewer of [false, true]) {
      // A reviewer must still be in the team. An owner always is one. A private page has nobody to review it.
      const may = level !== 'private' && (name === 'owner' || (reviewer && ['viewer', 'editor'].includes(name)));
      expect([name, level, share, reviewer, ask(name, 'review', level, { share, reviewer })]).toEqual([name, level, share, reviewer, may]);
    }
  }
  expect(ask('owner', 'review', 'team', { published: false })).toBe(false);
  expect(APPROVED).not.toContain('?');
});

it('takes drafts and the way to private from a protected page, and nothing else (T55)', () => {
  const actions: Action[] = ['read', 'comment', 'write', 'propose', 'review', 'protect', 'history', 'trash', 'move', 'shareMember', 'shareGuest', 'to:public', 'to:company', 'to:team'];
  for (const name of Object.keys(people)) for (const level of LEVELS) for (const share of [undefined, 'edit'] as const) {
    const guarded = { author: 'me', share, guarded: true };
    for (const action of ['editDraft', 'readDraft', 'to:private'] as const) expect([name, level, action, ask(name, action, level, guarded)]).toEqual([name, level, action, false]);
    for (const action of actions) expect([name, level, action, ask(name, action, level, guarded)]).toEqual([name, level, action, ask(name, action, level, { ...guarded, guarded: false })]);
  }
});

it('follows the table for other actions', () => {
  /** Who may act on a page that is not private, and on a private page they wrote. */
  const table: [Action, string[], string[]][] = [
    ['write', ['editor', 'owner'], ['editor', 'owner']], ['protect', ['owner'], []], ['editDraft', ['editor', 'owner'], ['editor', 'owner']], ['readDraft', ['editor', 'owner'], ['editor', 'owner']], ['history', ['editor', 'owner'], ['editor', 'owner']], ['privateHistory', [], ['editor', 'owner']],
    ['to:company', ['editor', 'owner'], ['editor', 'owner']], ['to:team', ['editor', 'owner'], ['editor', 'owner']], ['to:public', ['owner'], ['owner']], ['to:private', [], ['editor', 'owner']],
    ['shareMember', ['editor', 'owner'], ['editor', 'owner']], ['shareGuest', ['owner'], ['owner']], ['trash', ['editor', 'owner'], ['editor', 'owner']], ['transfer', [], []], ['move', ['editor', 'owner'], ['editor', 'owner']],
  ];
  for (const [action, open, own] of table) for (const name of Object.keys(people)) {
    for (const level of ['public', 'company', 'team'] as const) expect([action, level, name, ask(name, action, level)]).toEqual([action, level, name, open.includes(name)]);
    expect([action, 'own', name, ask(name, action, 'private', { author: 'me' })]).toEqual([action, 'own', name, own.includes(name)]);
    // Nobody acts on another author's private page, whatever their role.
    expect([action, 'other', name, ask(name, action, 'private')]).toEqual([action, 'other', name, false]);
  }
  for (const [action, open] of [['readTrash', ['editor', 'owner']], ['restore', ['editor', 'owner']], ['purge', ['owner']]] as [Action, string[]][]) for (const name of Object.keys(people)) {
    expect([action, name, ask(name, action, 'team', { trashed: true })]).toEqual([action, name, open.includes(name)]);
    expect(ask(name, action, 'private', { trashed: true })).toBe(false);
    expect([action, name, ask(name, action, 'private', { trashed: true, author: 'me' })]).toEqual([action, name, ['editor', 'owner'].includes(name)]);
    expect(ask(name, action, 'team')).toBe(false);
  }
});

it('gives an edit share the draft and nothing more, and never to a guest', () => {
  for (const level of LEVELS) {
    for (const action of ['readDraft', 'editDraft'] as const) {
      expect(ask('member', action, level, { share: 'edit' })).toBe(true);
      expect(ask('member', action, level, { share: 'view' })).toBe(false);
      expect(ask('guest', action, level, { share: 'edit' })).toBe(false);
    }
    for (const action of ['history', 'privateHistory', 'trash', 'shareMember', 'shareGuest', 'move', 'to:public', 'to:company', 'to:team', 'to:private'] as const) expect(ask('member', action, level, { share: 'edit' })).toBe(false);
  }
});

it('allows a transfer only for a private page without an active author', () => {
  for (const name of Object.keys(people)) {
    expect([name, ask(name, 'transfer', 'private', { orphan: true })]).toEqual([name, ['owner', 'admin'].includes(name)]);
    expect(ask(name, 'transfer', 'team', { orphan: true })).toBe(false);
  }
});

it('denies everything to an account that is disabled or gone', () => {
  const actions: Action[] = ['read', 'comment', 'write', 'propose', 'review', 'protect', 'readDraft', 'editDraft', 'history', 'privateHistory', 'readTrash', 'trash', 'restore', 'purge', 'shareMember', 'shareGuest', 'transfer', 'move', 'to:public', 'to:company', 'to:team', 'to:private'];
  for (const action of actions) for (const visibility of LEVELS) for (const trashed of [false, true]) {
    expect(can({ id: 'me', kind: 'none', admin: true }, action, { ...live, visibility, trashed, author: 'me', role: 'owner', share: 'edit', orphan: true, reviewer: true })).toBe(false);
  }
});

it('keeps values out of the SQL text', () => {
  const hostile = `x' OR '1'='1`;
  for (const rule of [readableBy(hostile, 'published'), readableBy(hostile, 'drafts'), readableBy(hostile, 'history'), readableBy(hostile, 'trash'), readableBy(hostile, 'left'), revisionFor(hostile), teamsFor(hostile), commentFor(hostile), proposalFor(hostile), apiFor(hostile, 'published'), apiFor(hostile, 'trash')]) {
    expect(rule.sql).not.toContain(hostile);
    expect(rule.params).toContain(hostile);
    expect(rule.sql.split('?')).toHaveLength(rule.params.length + 1);
  }
});
