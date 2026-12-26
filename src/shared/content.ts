import type { Db, Statement, Value } from './ports';
import { Refusal } from './refusal';
import {
  all, can, hasRole, isAdmin, isMember, LEVELS, otherAdmin, otherOwner, readableBy, revisionFor, ROLES, teamsFor,
  type Action, type Facts, type Listing, type Role, type Standing, type ViewerId, type Visibility,
} from './policy';

/**
 * The only code that may touch the content tables (decision 0003, rule 3; tests/boundary.test.ts).
 * Every function takes the viewer first. The viewer must come from the session.
 */

const missing = () => new Refusal(404, 'Not found.');
const denied = () => new Refusal(403, 'You do not have permission to do this.');
const changed = () => new Refusal(409, 'This was changed by someone else. Load it again.');
const invalid = (message: string) => new Refusal(422, message);

export const MAX_TITLE = 200, MAX_BODY = 400_000, MAX_LIST = 100;
const COLOR = /^#[0-9a-f]{6}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export interface PageLine { id: string; team: string; title: string; visibility: Visibility; updated: string; /** Only for members. */ author?: string }
export interface PageText extends PageLine {
  body: string;
  allowed: Action[];
  /** Only for people who can change the page: it also rises when a draft is saved. */
  version?: number;
}
export interface DraftText { page: string; team: string; title: string; body: string; saved: string; visibility: Visibility; version: number; allowed: Action[] }
export interface RevisionLine { n: number; title: string; visibility: Visibility; by: string; saved: string }
export interface TeamLine { id: string; name: string; about: string; color: string; banner: 'graph' | 'plain'; role: Role | null }
export interface Account { id: string; name: string; email: string | null; kind: 'member' | 'guest'; admin: number; disabled: number }
export interface Entry { id: string; at: string; actor: string; action: string; team: string | null; page: string | null; subject: string | null; detail: string | null }

interface Row {
  id: string; team: string; author: string; visibility: Visibility; revision: number | null; trashed: string | null; version: number; draft: number; orphan: number;
  kind: 'member' | 'guest' | null; admin: number | null; disabled: number | null; role: Role | null; share: 'view' | 'edit' | null;
}

/** A page with the viewer's place in it. `v` is missing for a visitor. */
const PLACE = `SELECT p.id, p.team, p.author, p.visibility, p.revision, p.trashed, p.version,
    v.kind, v.admin, v.disabled, r.role, s.level AS share,
    CASE WHEN EXISTS (SELECT 1 FROM drafts d WHERE d.page = p.id) THEN 1 ELSE 0 END AS draft,
    CASE WHEN EXISTS (SELECT 1 FROM roles ar JOIN accounts a ON a.id = ar.account WHERE ar.team = p.team AND ar.account = p.author AND ar.role IN ('editor', 'owner') AND a.disabled = 0 AND a.kind = 'member') THEN 0 ELSE 1 END AS orphan
  FROM pages p LEFT JOIN accounts v ON v.id = ? LEFT JOIN roles r ON r.team = p.team AND r.account = v.id LEFT JOIN shares s ON s.page = p.id AND s.account = v.id
  WHERE p.id = ?`;
/** What the decision was based on. A change writes nothing when any of it is no longer true. */
const BASIS = ['version', 'kind', 'admin', 'disabled', 'role', 'share', 'orphan'] as const;

const facts = (row: Row): Facts => ({
  visibility: row.visibility, author: row.author, published: row.revision !== null, draft: !!row.draft, trashed: row.trashed !== null,
  role: row.role ?? undefined, share: row.share ?? undefined, orphan: !!row.orphan,
});
const standing = (id: ViewerId, row: { kind: Row['kind']; admin: number | null; disabled: number | null }): Standing => ({
  id, kind: id === null ? 'anonymous' : !row.kind || row.disabled ? 'none' : row.kind, admin: !!row.admin,
});
const ACTIONS: Action[] = ['editDraft', 'history', 'trash', 'shareMember', 'shareGuest', 'to:public', 'to:company', 'to:team', 'to:private'];

const text = (title: string, body: string) => {
  if (typeof title !== 'string' || typeof body !== 'string') throw invalid('Send a title and a text.');
  const name = title.replace(/\s+/g, ' ').trim();
  if (!name || name.length > MAX_TITLE) throw invalid(`Use a title of 1 to ${MAX_TITLE} characters.`);
  if (body.length > MAX_BODY) throw invalid(`Use ${MAX_BODY.toLocaleString('en-GB')} characters or fewer.`);
  return { title: name, body };
};
const oneOf = <T extends string>(value: T, list: readonly T[]) => { if (!list.includes(value)) throw invalid('Unknown value.'); return value; };

export function content(db: Db, now = () => new Date().toISOString(), newId = () => crypto.randomUUID().replaceAll('-', '')) {
  /** Reads a page and the viewer's place in it, and refuses what the policy does not allow. */
  async function place(viewer: ViewerId, id: string, action: Action | ((who: Standing, page: Facts) => boolean)) {
    const [row] = await db.query<Row>(PLACE, [viewer, id]);
    if (!row) throw missing();
    const who = standing(viewer, row), page = facts(row);
    if (!(typeof action === 'function' ? action(who, page) : can(who, action, page))) {
      throw can(who, 'read', page) || can(who, 'readDraft', page) ? denied() : missing();
    }
    return { row, who, page, allowed: ACTIONS.filter((x) => can(who, x, page)) };
  }

  interface Log { action: string; subject?: string; detail?: string; /** Accounts to tell, as a query that gives their IDs. */ tell?: Statement }
  /**
   * Changes a page in one transaction. The first statement repeats the basis of the decision and marks the page.
   * Each of the others looks for that mark, so either all of them take effect or none does.
   */
  async function change(viewer: ViewerId, row: Row, set: Record<string, Value>, then: (mark: Statement) => Statement[], log?: Log, extra?: Statement) {
    const stamp = newId(), at = now();
    const mark = { sql: 'EXISTS (SELECT 1 FROM pages m WHERE m.id = ? AND m.stamp = ?)', params: [row.id, stamp] };
    const names = Object.keys(set);
    const done = await db.batch([
      {
        sql: `UPDATE pages SET version = version + 1, stamp = ?${names.map((n) => `, ${n} = ?`).join('')} WHERE id = ? AND EXISTS (SELECT 1 FROM (${PLACE}) b WHERE ${BASIS.map((n) => `b.${n} IS NOT DISTINCT FROM ?`).join(' AND ')})${extra ? ` AND ${extra.sql}` : ''}`,
        params: [stamp, ...names.map((n) => set[n]), row.id, viewer, row.id, ...BASIS.map((n) => row[n]), ...(extra?.params ?? [])],
      },
      ...(log ? record(viewer, at, { ...log, team: row.team, page: row.id }, mark) : []),
      ...then(mark),
    ]);
    if (!done[0]) throw changed();
    return row.version + 1;
  }
  /** An audit entry, and notices about it, written only when `when` is true. */
  function record(actor: ViewerId, at: string, entry: Log & { team?: string; page?: string }, when: Statement, id = newId()): Statement[] {
    return [
      { sql: `INSERT INTO audit (id, at, actor, action, team, page, subject, detail) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${when.sql}`, params: [id, at, actor, entry.action, entry.team ?? null, entry.page ?? null, entry.subject ?? null, entry.detail ?? null, ...(when.params ?? [])] },
      ...(entry.tell ? [{ sql: `INSERT INTO notices (account, entry) SELECT DISTINCT n.id, ? FROM (${entry.tell.sql}) n WHERE EXISTS (SELECT 1 FROM audit WHERE id = ?)`, params: [id, ...(entry.tell.params ?? []), id] }] : []),
    ];
  }
  /** Changes accounts or teams: the entry is written first, only if the change is allowed and needed, and the rest looks for it. */
  async function govern(actor: ViewerId, entry: Log & { team?: string }, when: Statement, then: (mark: Statement) => Statement[]) {
    const id = newId();
    const done = await db.batch([...record(actor, now(), entry, when, id), ...then({ sql: 'EXISTS (SELECT 1 FROM audit WHERE id = ?)', params: [id] })]);
    if (!done[0]) throw changed();
  }
  const addRevision = (row: Row, level: Visibility, title: Statement, by: ViewerId, mark: Statement): Statement => ({
    sql: `INSERT INTO revisions (page, n, title, body, visibility, account, saved) SELECT ?, ?, q.title, q.body, ?, ?, ? FROM (${title.sql}) q WHERE ${mark.sql}`,
    params: [row.id, (row.revision ?? 0) + 1, level, by, now(), ...(title.params ?? []), ...(mark.params ?? [])],
  });
  /** Shares end when a page becomes private, returns from the trash or gets a new author (T41). */
  const dropShares = (row: Row, mark: Statement): Statement => ({ sql: `DELETE FROM shares WHERE page = ? AND ${mark.sql}`, params: [row.id, ...(mark.params ?? [])] });

  async function account(id: ViewerId): Promise<Standing> {
    if (id === null) return { id, kind: 'anonymous', admin: false };
    const [row] = await db.query<{ kind: 'member' | 'guest'; admin: number; disabled: number }>('SELECT kind, admin, disabled FROM accounts WHERE id = ?', [id]);
    return standing(id, row ?? { kind: null, admin: null, disabled: null });
  }
  /** Only an admin can learn whether an account exists here. */
  async function admin(viewer: ViewerId) {
    const who = await account(viewer);
    if (who.kind !== 'member' || !who.admin) throw who.kind === 'member' ? denied() : missing();
  }
  async function owner(viewer: ViewerId, team: string) {
    const [row] = await db.query<{ role: Role | null }>(`SELECT (SELECT r.role FROM roles r WHERE r.team = t.id AND r.account = ?) AS role FROM teams t WHERE t.id = ? AND ${isMember(viewer).sql}`, [viewer, team, viewer]);
    if (!row) throw missing();
    if (row.role !== 'owner') throw denied();
  }

  const line = (member: boolean) => ({ author, ...rest }: PageLine): PageLine => (member ? { ...rest, author } : rest);
  /** Title and text of the published version. */
  const LIVE = 'FROM pages p JOIN revisions live ON live.page = p.id AND live.n = p.revision';

  const self = {
    // Reading

    async page(viewer: ViewerId, id: string): Promise<PageText> {
      const { row, who, allowed } = await place(viewer, id, 'read');
      const [live] = await db.query<{ title: string; body: string; updated: string }>(`SELECT live.title, live.body, p.updated ${LIVE} WHERE p.id = ? AND p.version = ?`, [id, row.version]);
      if (!live) throw changed();
      return { ...line(who.kind === 'member')({ id, team: row.team, title: live.title, visibility: row.visibility, updated: live.updated, author: row.author }), body: live.body, allowed, ...(allowed.length && { version: row.version }) };
    },

    async draft(viewer: ViewerId, id: string): Promise<DraftText> {
      const { row, allowed } = await place(viewer, id, 'readDraft');
      const [draft] = await db.query<{ title: string; body: string; saved: string }>('SELECT d.title, d.body, d.saved FROM drafts d JOIN pages p ON p.id = d.page WHERE d.page = ? AND p.version = ?', [id, row.version]);
      if (!draft) throw changed();
      return { page: id, team: row.team, ...draft, visibility: row.visibility, version: row.version, allowed };
    },

    /** Newest first. Pass the last line of one list as `after` to get the next. */
    async pages(viewer: ViewerId, listing: Exclude<Listing, 'history'> = 'published', options: { team?: string; limit?: number; after?: { updated: string; id: string } } = {}): Promise<PageLine[]> {
      const allowed = readableBy(viewer, oneOf(listing, ['published', 'drafts', 'trash']));
      const limit = Math.max(1, Math.min(MAX_LIST, Math.trunc(options.limit ?? 50) || 1)), { team, after } = options;
      const who = await account(viewer);
      const title = listing === 'published' ? 'live.title' : listing === 'drafts' ? 'd.title' : 'COALESCE(live.title, d.title)';
      const rows = await db.query<PageLine>(
        `SELECT p.id, p.team, ${title} AS title, p.visibility, p.updated, p.author
         FROM pages p LEFT JOIN revisions live ON live.page = p.id AND live.n = p.revision LEFT JOIN drafts d ON d.page = p.id
         WHERE ${allowed.sql}${team === undefined ? '' : ' AND p.team = ?'}${after ? ' AND (p.updated < ? OR (p.updated = ? AND p.id < ?))' : ''}
         ORDER BY p.updated DESC, p.id DESC LIMIT ?`,
        [...allowed.params, ...(team === undefined ? [] : [team]), ...(after ? [after.updated, after.updated, after.id] : []), limit],
      );
      return rows.map(line(who.kind === 'member'));
    },

    /** Newest first. Pass the last number of one list as `before` to get the next. */
    async history(viewer: ViewerId, id: string, before = Number.MAX_SAFE_INTEGER): Promise<RevisionLine[]> {
      await place(viewer, id, 'history');
      const allowed = readableBy(viewer, 'history'), mine = revisionFor(viewer);
      return db.query(`SELECT rev.n, rev.title, rev.visibility, rev.account AS by, rev.saved FROM revisions rev JOIN pages p ON p.id = rev.page WHERE p.id = ? AND rev.n < ? AND ${allowed.sql} AND ${mine.sql} ORDER BY rev.n DESC LIMIT ?`, [id, before, ...allowed.params, ...mine.params, MAX_LIST]);
    },

    async revision(viewer: ViewerId, id: string, n: number): Promise<RevisionLine & { body: string }> {
      await place(viewer, id, 'history');
      const allowed = readableBy(viewer, 'history'), mine = revisionFor(viewer);
      const [found] = await db.query<RevisionLine & { body: string }>(`SELECT rev.n, rev.title, rev.body, rev.visibility, rev.account AS by, rev.saved FROM revisions rev JOIN pages p ON p.id = rev.page WHERE p.id = ? AND rev.n = ? AND ${allowed.sql} AND ${mine.sql}`, [id, n, ...allowed.params, ...mine.params]);
      if (!found) throw missing();
      return found;
    },

    async teams(viewer: ViewerId): Promise<TeamLine[]> {
      const allowed = teamsFor(viewer);
      return db.query(`SELECT t.id, t.name, t.about, t.color, t.banner, (SELECT r.role FROM roles r WHERE r.team = t.id AND r.account = ?) AS role FROM teams t WHERE ${allowed.sql} ORDER BY t.name, t.id`, [viewer, ...allowed.params]);
    },

    async members(viewer: ViewerId, team: string): Promise<{ id: string; name: string; role: Role }[]> {
      const member = isMember(viewer);
      const [known] = await db.query(`SELECT 1 FROM teams WHERE id = ? AND ${member.sql}`, [team, ...member.params]);
      if (!known) throw missing();
      return db.query(`SELECT a.id, a.name, r.role FROM roles r JOIN accounts a ON a.id = r.account WHERE r.team = ? AND a.disabled = 0 AND ${member.sql} ORDER BY a.name, a.id`, [team, ...member.params]);
    },

    async shares(viewer: ViewerId, id: string): Promise<{ id: string; name: string; kind: 'member' | 'guest'; level: 'view' | 'edit' }[]> {
      const { row } = await place(viewer, id, 'shareMember');
      return db.query('SELECT a.id, a.name, a.kind, s.level FROM shares s JOIN accounts a ON a.id = s.account JOIN pages p ON p.id = s.page WHERE s.page = ? AND p.version = ? ORDER BY a.name, a.id', [id, row.version]);
    },

    /** Page IDs only, so an admin does not see the titles of private pages. */
    async audit(viewer: ViewerId, limit = 50): Promise<Entry[]> {
      await admin(viewer);
      const allowed = isAdmin(viewer);
      return db.query(`SELECT id, at, actor, action, team, page, subject, detail FROM audit WHERE ${allowed.sql} ORDER BY at DESC, id DESC LIMIT ?`, [...allowed.params, Math.max(1, Math.min(MAX_LIST, Math.trunc(limit) || 1))]);
    },

    async accounts(viewer: ViewerId): Promise<Account[]> {
      await admin(viewer);
      const allowed = isAdmin(viewer);
      return db.query(`SELECT id, name, email, kind, admin, disabled FROM accounts WHERE ${allowed.sql} ORDER BY name, id LIMIT 1000`, allowed.params);
    },

    async notices(viewer: ViewerId): Promise<Entry[]> {
      return db.query(`SELECT e.id, e.at, e.actor, e.action, e.team, e.page, e.subject, e.detail FROM notices n JOIN audit e ON e.id = n.entry JOIN accounts a ON a.id = n.account WHERE n.account = ? AND a.disabled = 0 ORDER BY e.at DESC, e.id DESC LIMIT ?`, [viewer, MAX_LIST]);
    },

    // Writing

    /** Starts a private draft. Only its author can see it. */
    async create(viewer: ViewerId, team: string, title: string, body = ''): Promise<{ id: string; version: number }> {
      const words = text(title, body), id = newId(), stamp = newId(), at = now(), writes = hasRole(viewer, team, ['editor', 'owner']);
      const [made] = await db.batch([
        { sql: `INSERT INTO pages (id, team, author, visibility, updated, stamp) SELECT ?, ?, ?, 'private', ?, ? WHERE ${writes.sql}`, params: [id, team, viewer, at, stamp, ...writes.params] },
        { sql: 'INSERT INTO drafts (page, title, body, account, saved) SELECT p.id, ?, ?, ?, ? FROM pages p WHERE p.id = ? AND p.stamp = ?', params: [words.title, words.body, viewer, at, id, stamp] },
      ]);
      if (made) return { id, version: 1 };
      const [known] = await db.query('SELECT 1 FROM teams t WHERE t.id = ? AND ' + teamsFor(viewer).sql, [team, ...teamsFor(viewer).params]);
      throw known ? denied() : missing();
    },

    /** `seen` is the version the person was editing. A later one is never overwritten (T25). */
    async saveDraft(viewer: ViewerId, id: string, seen: number, title: string, body: string): Promise<number> {
      const { row } = await place(viewer, id, 'editDraft');
      const words = text(title, body);
      if (row.version !== seen) throw changed();
      return change(viewer, row, {}, (mark) => [{
        sql: `INSERT INTO drafts (page, title, body, account, saved) SELECT ?, ?, ?, ?, ? WHERE ${mark.sql} ON CONFLICT (page) DO UPDATE SET title = excluded.title, body = excluded.body, account = excluded.account, saved = excluded.saved`,
        params: [id, words.title, words.body, viewer, now(), ...(mark.params ?? [])],
      }]);
    },

    async discardDraft(viewer: ViewerId, id: string, seen: number): Promise<number> {
      const { row, page } = await place(viewer, id, 'editDraft');
      if (!page.draft) throw missing();
      if (!page.published) throw invalid('This page was never published. Move it to the trash instead.');
      if (row.version !== seen) throw changed();
      return change(viewer, row, {}, (mark) => [{ sql: `DELETE FROM drafts WHERE page = ? AND ${mark.sql}`, params: [id, ...(mark.params ?? [])] }]);
    },

    /** Publishes the draft at a level. Without one, the page keeps its level. */
    async publish(viewer: ViewerId, id: string, seen: number, level?: Visibility): Promise<number> {
      if (level !== undefined) oneOf(level, LEVELS);
      const { row, page } = await place(viewer, id, (who, x) => can(who, `to:${level ?? x.visibility}`, x));
      const to = level ?? page.visibility;
      if (!page.draft) throw invalid('There is no draft to publish.');
      if (row.version !== seen) throw changed();
      const closes = to === 'private' && page.visibility !== 'private';
      return change(viewer, row, { visibility: to, revision: (row.revision ?? 0) + 1, updated: now() }, (mark) => [
        addRevision(row, to, { sql: 'SELECT title, body FROM drafts WHERE page = ?', params: [id] }, viewer, mark),
        { sql: `DELETE FROM drafts WHERE page = ? AND ${mark.sql}`, params: [id, ...(mark.params ?? [])] },
        ...(closes ? [dropShares(row, mark)] : []),
      ], to !== page.visibility || to === 'public' ? { action: 'page.publish', detail: `${page.visibility} to ${to}` } : undefined);
    },

    /** Moves the published page to another level, as a new revision, so older ones keep the level they were saved under. */
    async setLevel(viewer: ViewerId, id: string, seen: number, level: Visibility): Promise<number> {
      const { row, page } = await place(viewer, id, `to:${oneOf(level, LEVELS)}`);
      if (!page.published) throw invalid('Publish the page first.');
      if (page.visibility === level) throw invalid('The page already has this level.');
      if (page.visibility === 'private' && page.draft) throw invalid('Publish or discard the draft first.');
      if (row.version !== seen) throw changed();
      return change(viewer, row, { visibility: level, revision: row.revision! + 1 }, (mark) => [
        addRevision(row, level, { sql: 'SELECT title, body FROM revisions WHERE page = ? AND n = ?', params: [id, row.revision] }, viewer, mark),
        ...(level === 'private' ? [dropShares(row, mark)] : []),
      ], { action: 'page.level', detail: `${page.visibility} to ${level}` });
    },

    /** Shares with one named account. A guest can only view, and only an owner may invite one. */
    async share(viewer: ViewerId, id: string, person: string, level: 'view' | 'edit'): Promise<number> {
      oneOf(level, ['view', 'edit']);
      const { row, who, page } = await place(viewer, id, 'shareMember');
      const other = await account(person);
      if (other.kind === 'none' || other.kind === 'anonymous') throw invalid('This account cannot be given access.');
      if (person === page.author) throw invalid('The author already has access.');
      if (other.kind === 'guest' && !can(who, 'shareGuest', page)) throw denied();
      if (other.kind === 'guest' && level === 'edit') throw invalid('A guest can only view.');
      return change(viewer, row, {}, (mark) => [{
        sql: `INSERT INTO shares (page, account, level) SELECT ?, ?, ? WHERE ${mark.sql} ON CONFLICT (page, account) DO UPDATE SET level = excluded.level`, params: [id, person, level, ...(mark.params ?? [])],
      }], { action: 'page.share', subject: person, detail: level }, { sql: 'EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.disabled = 0 AND x.kind = ?)', params: [person, other.kind] });
    },

    async unshare(viewer: ViewerId, id: string, person: string): Promise<number> {
      const { row } = await place(viewer, id, 'shareMember');
      const [known] = await db.query('SELECT 1 FROM shares WHERE page = ? AND account = ?', [id, person]);
      if (!known) throw missing();
      return change(viewer, row, {}, (mark) => [{ sql: `DELETE FROM shares WHERE page = ? AND account = ? AND ${mark.sql}`, params: [id, person, ...(mark.params ?? [])] }], { action: 'page.unshare', subject: person });
    },

    async trash(viewer: ViewerId, id: string): Promise<number> {
      const { row } = await place(viewer, id, 'trash');
      return change(viewer, row, { trashed: now() }, () => [], { action: 'page.trash' });
    },

    /** Returns at team level, or private if it was private, and without shares. */
    async restore(viewer: ViewerId, id: string): Promise<number> {
      const { row, page } = await place(viewer, id, 'restore');
      const to = page.visibility === 'private' ? 'private' : 'team', moves = page.published && to !== page.visibility;
      return change(viewer, row, { trashed: null, visibility: to, ...(moves && { revision: row.revision! + 1 }) }, (mark) => [
        ...(moves ? [addRevision(row, to, { sql: 'SELECT title, body FROM revisions WHERE page = ? AND n = ?', params: [id, row.revision] }, viewer, mark)] : []),
        dropShares(row, mark),
      ], { action: 'page.restore', detail: `${page.visibility} to ${to}` });
    },

    /** Deletes a page in the trash, with its history, for good. */
    async purge(viewer: ViewerId, id: string): Promise<void> {
      const { row } = await place(viewer, id, 'purge');
      await change(viewer, row, {}, (mark) => [{ sql: `DELETE FROM pages WHERE id = ? AND ${mark.sql}`, params: [id, ...(mark.params ?? [])] }], { action: 'page.purge' });
    },

    /** Gives a private page whose author has left the team to one of its editors or owners. */
    async transfer(viewer: ViewerId, id: string, to: string): Promise<number> {
      // The page itself stays hidden from the person who moves it, so the answer is 404 unless they may transfer it.
      const { row, page } = await place(viewer, id, 'transfer');
      const fits = hasRole(to, row.team, ['editor', 'owner']);
      const [ok] = await db.query(`SELECT 1 WHERE ${fits.sql}`, fits.params);
      if (!ok || to === page.author) throw invalid('Choose an active editor or owner of the team.');
      return change(viewer, row, { author: to }, (mark) => [dropShares(row, mark)], {
        action: 'page.transfer', subject: to, detail: `from ${page.author}`,
        tell: { sql: `SELECT a.id FROM accounts a WHERE a.id <> ? AND (a.id = ? OR a.id = ? OR a.admin = 1 OR EXISTS (SELECT 1 FROM roles r WHERE r.account = a.id AND r.team = ? AND r.role = 'owner'))`, params: [viewer, page.author, to, row.team] },
      }, fits);
    },

    // Teams and accounts

    async createTeam(viewer: ViewerId, id: string, name: string, color: string): Promise<void> {
      await admin(viewer);
      if (!SLUG.test(id)) throw invalid('Use lower-case letters, digits and hyphens for the address, up to 40 characters.');
      const look = theme({ name, color });
      if ((await db.query('SELECT 1 FROM teams WHERE id = ?', [id])).length) throw new Refusal(409, 'This address is in use.');
      await govern(viewer, { action: 'team.create', team: id }, all(isAdmin(viewer), { sql: 'NOT EXISTS (SELECT 1 FROM teams WHERE id = ?)', params: [id] }), (mark) => [
        { sql: `INSERT INTO teams (id, name, color, banner) SELECT ?, ?, ?, 'graph' WHERE ${mark.sql}`, params: [id, look.name!, look.color!, ...(mark.params ?? [])] },
      ]);
    },

    /** Only these values can be set, so a theme cannot carry styles of its own (T18). */
    async setTheme(viewer: ViewerId, team: string, look: { name?: string; about?: string; color?: string; banner?: 'graph' | 'plain' }): Promise<void> {
      await owner(viewer, team);
      const set = theme(look), names = Object.keys(set) as (keyof typeof set)[];
      if (!names.length) throw invalid('Nothing to change.');
      await govern(viewer, { action: 'team.theme', team }, hasRole(viewer, team, ['owner']), (mark) => [
        { sql: `UPDATE teams SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ? AND ${mark.sql}`, params: [...names.map((n) => set[n]!), team, ...(mark.params ?? [])] },
      ]);
    },

    /** Owners manage viewers, editors and existing owners. Only an admin appoints an owner. `null` removes the person. */
    async setRole(viewer: ViewerId, team: string, person: string, role: Role | null): Promise<void> {
      if (role !== null) oneOf(role, ROLES);
      const by = role === 'owner' ? isAdmin(viewer) : hasRole(viewer, team, ['owner']);
      if (role === 'owner') await admin(viewer); else await owner(viewer, team);
      const [was] = await db.query<{ kind: string; disabled: number; role: Role | null }>('SELECT a.kind, a.disabled, (SELECT r.role FROM roles r WHERE r.team = t.id AND r.account = a.id) AS role FROM accounts a, teams t WHERE a.id = ? AND t.id = ?', [person, team]);
      if (!was) throw missing();
      if (role !== null && (was.kind !== 'member' || was.disabled)) throw invalid('Only an active member can have a role.');
      if (was.role === role) throw invalid('Nothing to change.');
      const steps = was.role === 'owner' ? otherOwner(person, team) : undefined;
      if (steps && !(await db.query(`SELECT 1 WHERE ${steps.sql}`, steps.params)).length) throw invalid('A team needs an owner. An admin can appoint another first.');
      const same = { sql: '(SELECT r.role FROM roles r WHERE r.team = ? AND r.account = ?) IS NOT DISTINCT FROM ?', params: [team, person, was.role] };
      await govern(viewer, {
        action: 'team.role', team, subject: person, detail: `${was.role ?? 'none'} to ${role ?? 'none'}`,
        ...(role === 'owner' && { tell: { sql: `SELECT r.account AS id FROM roles r WHERE r.team = ? AND r.role = 'owner' AND r.account <> ?`, params: [team, viewer] } }),
      }, all(by, same, ...(role !== null ? [isMember(person)] : []), ...(steps ? [steps] : [])), (mark) => [
        role === null
          ? { sql: `DELETE FROM roles WHERE team = ? AND account = ? AND ${mark.sql}`, params: [team, person, ...(mark.params ?? [])] }
          : { sql: `INSERT INTO roles (team, account, role) SELECT ?, ?, ? WHERE ${mark.sql} ON CONFLICT (team, account) DO UPDATE SET role = excluded.role`, params: [team, person, role, ...(mark.params ?? [])] },
      ]);
    },

    /** Takes effect on the person's next request. Sessions, recovery codes, open links and the invitations they made end, so enabling brings none back. */
    async setDisabled(viewer: ViewerId, person: string, disabled: boolean): Promise<void> {
      const was = await target(viewer, person);
      if (!!was.disabled === disabled) throw invalid('Nothing to change.');
      await lastAdmin(was, person, disabled);
      await govern(viewer, { action: disabled ? 'account.disable' : 'account.enable', subject: person }, all(isAdmin(viewer), as(person, was), ...(was.admin && disabled ? [otherAdmin(person)] : [])), (mark) => [
        { sql: `UPDATE accounts SET disabled = ? WHERE id = ? AND ${mark.sql}`, params: [disabled ? 1 : 0, person, ...(mark.params ?? [])] },
        ...(disabled ? [
          ...['sessions', 'codes'].map((from) => ({ sql: `DELETE FROM ${from} WHERE account = ? AND ${mark.sql}`, params: [person, ...(mark.params ?? [])] })),
          { sql: `DELETE FROM invitations WHERE (account = ? OR actor = ?) AND used IS NULL AND ${mark.sql}`, params: [person, person, ...(mark.params ?? [])] },
        ] : []),
      ]);
    },

    /** A member who becomes a guest loses the admin role, team roles and everything shared with them. */
    async setKind(viewer: ViewerId, person: string, kind: 'member' | 'guest'): Promise<void> {
      const was = await target(viewer, person);
      if (was.kind === oneOf(kind, ['member', 'guest'])) throw invalid('Nothing to change.');
      await lastAdmin(was, person, kind === 'guest');
      await govern(viewer, { action: 'account.kind', subject: person, detail: `${was.kind} to ${kind}` }, all(isAdmin(viewer), as(person, was), ...(was.admin && !was.disabled ? [otherAdmin(person)] : [])), (mark) => [
        ...(kind === 'guest' ? ['roles', 'shares'].map((from) => ({ sql: `DELETE FROM ${from} WHERE account = ? AND ${mark.sql}`, params: [person, ...(mark.params ?? [])] })) : []),
        ...(was.admin ? [madeAsAdmin(person, mark)] : []),
        { sql: `UPDATE accounts SET kind = ?, admin = 0 WHERE id = ? AND ${mark.sql}`, params: [kind, person, ...(mark.params ?? [])] },
      ]);
    },

    async setAdmin(viewer: ViewerId, person: string, on: boolean): Promise<void> {
      const was = await target(viewer, person);
      if (!!was.admin === on) throw invalid('Nothing to change.');
      if (on && (was.kind !== 'member' || was.disabled)) throw invalid('Only an active member can be an admin.');
      await lastAdmin(was, person, !on);
      await govern(viewer, {
        action: 'account.admin', subject: person, detail: on ? 'granted' : 'removed', tell: { sql: 'SELECT a.id FROM accounts a WHERE a.admin = 1 AND a.id <> ?', params: [viewer] },
      }, all(isAdmin(viewer), as(person, was), ...(on ? [] : [otherAdmin(person)])), (mark) => [
        ...(on ? [] : [madeAsAdmin(person, mark)]),
        { sql: `UPDATE accounts SET admin = ? WHERE id = ? AND ${mark.sql}`, params: [on ? 1 : 0, person, ...(mark.params ?? [])] },
      ]);
    },
  };

  /** What an admin made for others ends with the role, so getting the role back does not revive it. Their own recovery stays. */
  function madeAsAdmin(person: string, mark: Statement): Statement {
    return { sql: `DELETE FROM invitations WHERE actor = ? AND (account IS NULL OR account <> actor) AND used IS NULL AND ${mark.sql}`, params: [person, ...(mark.params ?? [])] };
  }

  interface Person { kind: 'member' | 'guest'; admin: number; disabled: number }
  async function target(viewer: ViewerId, person: string): Promise<Person> {
    await admin(viewer);
    const [row] = await db.query<Person>('SELECT kind, admin, disabled FROM accounts WHERE id = ?', [person]);
    if (!row) throw missing();
    return row;
  }
  /** The person is still as they were when the change was checked. */
  const as = (id: string, was: Person): Statement => ({ sql: 'EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.kind = ? AND x.admin = ? AND x.disabled = ?)', params: [id, was.kind, was.admin, was.disabled] });
  async function lastAdmin(was: Person, person: string, leaves: boolean) {
    if (!leaves || !was.admin || was.disabled) return;
    const other = otherAdmin(person);
    if (!(await db.query(`SELECT 1 WHERE ${other.sql}`, other.params)).length) throw invalid('The last admin cannot be removed. Appoint another first.');
  }
  return self;
}

function theme(look: { name?: string; about?: string; color?: string; banner?: string }) {
  const set: { name?: string; about?: string; color?: string; banner?: string } = {};
  const words = (v: unknown, min: number, max: number, what: string) => { if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max) throw invalid(`Use a ${what} of ${min} to ${max} characters.`); return v.trim(); };
  if (look.name !== undefined) set.name = words(look.name, 1, 60, 'name');
  if (look.about !== undefined) set.about = words(look.about, 0, 90, 'description');
  if (look.color !== undefined) { if (typeof look.color !== 'string' || !COLOR.test(look.color)) throw invalid('Use a colour such as #1f5eff.'); set.color = look.color; }
  if (look.banner !== undefined) set.banner = oneOf(look.banner, ['graph', 'plain']);
  return set;
}
