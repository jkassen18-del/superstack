import { apis } from './apis';
import type { FileKind } from './files';
import type { Account, Backups, Branch, Colleague, Comment, DraftText, Edge, Entry, Found, LeftPage, News, PageLine, PageLinks, PageText, Protection, RevisionLine, TeamLine } from './answers';
import { atEnd, between } from './order';
import { filesIn } from './parse';
import { digest, labelOf, nameOf } from './plain';
import type { Db, Statement, Value } from './ports';
import { proposals } from './proposals';
import { changed, denied, invalid, missing, Refusal } from './refusal';
import {
  all, can, commentFor, fileFor, hasRole, isAdmin, isMember, LEVELS, narrower, ORPHAN, otherAdmin, otherOwner, readableBy, revisionFor, ROLES, teamsFor,
  type Action, type Facts, type Listing, type Role, type Standing, type ViewerId, type Visibility,
} from './policy';

/**
 * The only code that may touch the content tables (decision 0003, rule 3; tests/boundary.test.ts).
 * Every function takes the viewer first. The viewer must come from the session.
 */

export const MAX_TITLE = 200, MAX_BODY = 400_000, MAX_LIST = 100, MAX_TREE = 1000, MAX_DEPTH = 20, MAX_FOUND = 30, MAX_EDGES = 5000, MAX_FILES = 200;
/** For how long someone counts as writing after their last sign of it. */
export const EDITING = 5 * 60_000, MAX_REVIEWERS = 20;
export const MAX_COMMENT = 2000, MAX_QUOTE = 200, MAX_LABELS = 10, MAX_NEWS = 50;
/** Comments on one page, answers included, so that all of them fit into one request. */
export const MAX_COMMENTS = 500;
/** Room for all files together, if the host does not say. Each one has a copy in the backup, and Cloudflare asks nothing for the first 10 GB. */
export const MAX_STORED = 4 * 1024 ** 3;
/** All files that one person adds in a day, so that nobody fills the site alone. */
export const MAX_DAY = 2 * 1024 ** 3;
/** Drafts that the assistants of one person start in a day (T37). */
export const MAX_STARTED = 50;
/** An assistant that acts for the viewer: the name it had when the person allowed it, and where it comes from. */
export interface Assistant { name: string; host: string }
const COLOR = /^#[0-9a-f]{6}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** `label:name` in a search. */
const LABELLED = /(?<!\S)label:(\S+)/gi;

export interface Row {
  id: string; team: string; author: string; visibility: Visibility; revision: number | null; trashed: string | null; version: number; opened: number; guarded: number; reviewer: number; draft: number; orphan: number;
  kind: 'member' | 'guest' | null; admin: number | null; disabled: number | null; role: Role | null; share: 'view' | 'edit' | null;
}

/** What goes into the activity log. */
export interface Log { action: string; subject?: string; detail?: string; /** Accounts to tell, as a query that gives their IDs. */ tell?: Statement }

/** A page with the viewer's place in it. `v` is missing for a visitor. */
const PLACE = `SELECT p.id, p.team, p.author, p.visibility, p.revision, p.trashed, p.version, p.opened, p.guarded,
    CASE WHEN EXISTS (SELECT 1 FROM reviewers w WHERE w.page = p.id AND w.account = v.id) THEN 1 ELSE 0 END AS reviewer,
    v.kind, v.admin, v.disabled, r.role, s.level AS share,
    CASE WHEN EXISTS (SELECT 1 FROM drafts d WHERE d.page = p.id) THEN 1 ELSE 0 END AS draft,
    CASE WHEN ${ORPHAN} THEN 1 ELSE 0 END AS orphan
  FROM pages p LEFT JOIN accounts v ON v.id = ? LEFT JOIN roles r ON r.team = p.team AND r.account = v.id LEFT JOIN shares s ON s.page = p.id AND s.account = v.id
  WHERE p.id = ?`;
/** What the decision was based on. A change writes nothing when any of it is no longer true. */
const BASIS = ['version', 'kind', 'admin', 'disabled', 'role', 'share', 'orphan'] as const;

const facts = (row: Row): Facts => ({
  visibility: row.visibility, author: row.author, published: row.revision !== null, draft: !!row.draft, trashed: row.trashed !== null, guarded: !!row.guarded, reviewer: !!row.reviewer,
  role: row.role ?? undefined, share: row.share ?? undefined, orphan: !!row.orphan,
});
const standing = (id: ViewerId, row: { kind: Row['kind']; admin: number | null; disabled: number | null }): Standing => ({
  id, kind: id === null ? 'anonymous' : !row.kind || row.disabled ? 'none' : row.kind, admin: !!row.admin,
});
const ACTIONS: Action[] = ['comment', 'write', 'editDraft', 'propose', 'review', 'protect', 'history', 'trash', 'move', 'shareMember', 'shareGuest', 'to:public', 'to:company', 'to:team', 'to:private'];

const text = (title: string, body: string) => {
  if (typeof title !== 'string' || typeof body !== 'string') throw invalid('Send a title and a text.');
  const name = title.replace(/\s+/g, ' ').trim();
  if (!name || name.length > MAX_TITLE) throw invalid(`Use a title of 1 to ${MAX_TITLE} characters.`);
  if (body.length > MAX_BODY) throw invalid(`Use ${MAX_BODY.toLocaleString('en-GB')} characters or fewer.`);
  return { title: name, body };
};
const oneOf = <T extends string>(value: T, list: readonly T[]) => { if (!list.includes(value)) throw invalid('Unknown value.'); return value; };

export function content(db: Db, now = () => new Date().toISOString(), newId = () => crypto.randomUUID().replaceAll('-', ''), most = MAX_STORED) {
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
  /** Saves the draft, or the published text again, as the next revision, with the files it shows. */
  function addRevision(row: Row, level: Visibility, from: 'draft' | 'live', by: ViewerId, mark: Statement): Statement[] {
    const next = (row.revision ?? 0) + 1, old = from === 'draft' ? 0 : row.revision, when = mark.params ?? [];
    const text = from === 'draft' ? { sql: 'SELECT title, body FROM drafts WHERE page = ?', params: [row.id] } : { sql: 'SELECT title, body FROM revisions WHERE page = ? AND n = ?', params: [row.id, old] };
    return [
      { sql: `INSERT INTO revisions (page, n, title, body, visibility, account, saved) SELECT ?, ?, q.title, q.body, ?, ?, ? FROM (${text.sql}) q WHERE ${mark.sql}`, params: [row.id, next, level, by, now(), ...text.params, ...when] },
      { sql: `INSERT INTO uses (page, n, file) SELECT u.page, ?, u.file FROM uses u WHERE u.page = ? AND u.n = ? AND ${mark.sql}`, params: [next, row.id, old, ...when] },
    ];
  }
  const watch = (account: ViewerId, page: string, at: string, when: Statement): Statement => ({ sql: `INSERT INTO watching (account, page, since) SELECT ?, ?, ? WHERE ${when.sql} ON CONFLICT (account, page) DO NOTHING`, params: [account, page, at, ...(when.params ?? [])] });
  const dropDraft = (row: Row, mark: Statement): Statement[] => [
    { sql: `DELETE FROM drafts WHERE page = ? AND ${mark.sql}`, params: [row.id, ...(mark.params ?? [])] },
    { sql: `DELETE FROM uses WHERE page = ? AND n = 0 AND ${mark.sql}`, params: [row.id, ...(mark.params ?? [])] },
  ];
  /** Notes which files the draft of a page shows. */
  const useFiles = (id: string, files: string[], mark: Statement): Statement[] => [
    { sql: `DELETE FROM uses WHERE page = ? AND n = 0 AND ${mark.sql}`, params: [id, ...(mark.params ?? [])] },
    ...(files.length ? [{ sql: `INSERT INTO uses (page, n, file) SELECT ?, 0, w.value FROM (${db.dialect.list(files).sql}) w WHERE ${mark.sql}`, params: [id, ...db.dialect.list(files).params, ...(mark.params ?? [])] }] : []),
  ];
  /**
   * That this person can already see every file in a text. Without this, writing the ID of a hidden file in a page would open it (T22).
   * The change repeats the condition. `undefined` when the text shows no files.
   */
  async function mayShow(viewer: ViewerId, files: string[]): Promise<Required<Statement> | undefined> {
    if (!files.length) return undefined;
    if (files.length > MAX_FILES) throw invalid(`Use ${MAX_FILES} files or fewer on one page.`);
    const seen = fileFor(viewer), names = db.dialect.list(files);
    const fits = { sql: `(SELECT COUNT(*) FROM files f WHERE f.id IN (${names.sql}) AND f.state = 'ready' AND ${seen.sql}) = ?`, params: [...names.params, ...seen.params, files.length] };
    if (!(await db.query(`SELECT 1 WHERE ${fits.sql}`, fits.params)).length) throw invalid('This text shows an image or file that you cannot open. Remove it, or upload it here.');
    return fits;
  }
  const misplaced = () => invalid('The page cannot go there. Choose another place.');
  /** That a page may go under `parent`: a page of the team that the person can read, not below the page itself, and not too deep. */
  function under(viewer: ViewerId, team: string, parent: string, id?: string): Required<Statement> {
    const allowed = readableBy(viewer, 'published');
    const above = 'WITH RECURSIVE up (id, parent) AS (SELECT a.id, a.parent FROM pages a WHERE a.id = ? UNION SELECT b.id, b.parent FROM pages b JOIN up ON b.id = up.parent)';
    // What is below the page moves with it, so that counts too.
    const below = `WITH RECURSIVE down (id, level) AS (SELECT ?, 1 UNION SELECT c.id, down.level + 1 FROM pages c JOIN down ON c.parent = down.id WHERE down.level <= ${MAX_DEPTH})`;
    return {
      sql: `EXISTS (SELECT 1 FROM pages p WHERE p.id = ? AND p.team = ? AND ${allowed.sql}) AND (${above} SELECT COUNT(*) FROM up) + ${id === undefined ? '1' : `(${below} SELECT MAX(level) FROM down)`} <= ?${id === undefined ? '' : ` AND NOT EXISTS (${above} SELECT 1 FROM up WHERE up.id = ?)`}`,
      params: [parent, team, ...allowed.params, parent, ...(id === undefined ? [] : [id]), MAX_DEPTH, ...(id === undefined ? [] : [parent, id])],
    };
  }
  /**
   * Keeps the published text for search, and its links. It runs in the change that publishes the text.
   * A link in the same team to a page that has a new title still leads there, because the link remembers the page. A link in
   * another team does not, or a new title could take over a name that the other team wants to use itself.
   */
  function index(viewer: ViewerId, row: Row, title: string, body: string, mark: Statement): Statement[] {
    const { text: plain, links } = digest(body), name = nameOf(title), names = db.dialect.list(links), seen = readableBy(viewer, 'published'), when = mark.params ?? [];
    return [
      { sql: `UPDATE links SET target = ? WHERE target IS NULL AND name = (SELECT t.name FROM texts t WHERE t.page = ? AND t.name <> ?) AND page IN (SELECT p.id FROM pages p WHERE p.team = ?) AND ${mark.sql}`, params: [row.id, row.id, name, row.team, ...when] },
      { sql: `INSERT INTO texts (page, name, title, body) SELECT ?, ?, ?, ? WHERE ${mark.sql} ON CONFLICT (page) DO UPDATE SET name = excluded.name, title = excluded.title, body = excluded.body`, params: [row.id, name, title, plain, ...when] },
      { sql: `DELETE FROM links WHERE page = ? AND name NOT IN (${names.sql}) AND ${mark.sql}`, params: [row.id, ...names.params, ...when] },
      {
        sql: `INSERT INTO links (page, name, target)
          SELECT ?, w.value, (SELECT p.id FROM texts t JOIN pages p ON p.id = t.page WHERE t.name = w.value AND ${seen.sql} ORDER BY CASE WHEN p.team = ? THEN 0 ELSE 1 END, p.updated DESC, p.id DESC LIMIT 1)
          FROM (${names.sql}) w WHERE ${mark.sql}
          ON CONFLICT (page, name) DO UPDATE SET target = COALESCE(excluded.target, links.target)`,
        params: [row.id, ...seen.params, row.team, ...names.params, ...when],
      },
    ];
  }
  interface Link { page: string; team: string; name: string; target: string | null }
  /**
   * Finds where links lead for this viewer: to the page the link remembers, or else to a page with that name, first in the same team.
   * A link to a hidden page is left out, exactly like a link to a page that does not exist (T3, T4).
   */
  async function resolve(viewer: ViewerId, links: Link[]) {
    if (!links.length) return [];
    const allowed = readableBy(viewer, 'published'), { list } = db.dialect;
    const names = list([...new Set(links.map((x) => x.name))]), ids = list([...new Set(links.flatMap((x) => x.target ?? []))]);
    const open = await db.query<{ id: string; team: string; name: string; title: string }>(
      `SELECT p.id, p.team, t.name, t.title FROM texts t JOIN pages p ON p.id = t.page WHERE (t.name IN (${names.sql}) OR p.id IN (${ids.sql})) AND ${allowed.sql} ORDER BY p.updated DESC, p.id DESC LIMIT ?`,
      [...names.params, ...ids.params, ...allowed.params, MAX_EDGES],
    );
    const byId = new Map(open.map((x) => [x.id, x])), byName = new Map<string, typeof open[number]>();
    for (const x of open) for (const key of [x.name, `${x.team}/${x.name}`]) if (!byName.has(key)) byName.set(key, x);
    return links.flatMap((link) => {
      const to = byId.get(link.target ?? '') ?? byName.get(`${link.team}/${link.name}`) ?? byName.get(link.name);
      return to && to.id !== link.page ? [{ ...link, to }] : [];
    });
  }
  /** Shares end when a page becomes private, returns from the trash or gets a new author (T41). */
  const dropShares = (row: Row, mark: Statement): Statement => ({ sql: `DELETE FROM shares WHERE page = ? AND ${mark.sql}`, params: [row.id, ...(mark.params ?? [])] });

  /** Inside a statement on `comments`: that this person can see it, on a page that they can read. */
  function said(viewer: ViewerId, page: string, comment: string): Required<Statement> {
    const open = readableBy(viewer, 'published'), seen = commentFor(viewer), first = commentFor(viewer, 't');
    return {
      sql: `EXISTS (SELECT 1 FROM comments c JOIN pages p ON p.id = c.page WHERE c.id = ? AND c.page = ? AND ${open.sql} AND ${seen.sql} AND (c.thread IS NULL OR EXISTS (SELECT 1 FROM comments t WHERE t.id = c.thread AND ${first.sql})))`,
      params: [comment, page, ...open.params, ...seen.params, ...first.params],
    };
  }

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

  /** Leaves out who wrote it for anyone who is not a member. */
  const line = (member: boolean) => <T extends { author?: string; authorName?: string }>(row: T): T => { if (member) return row; const { author: _, authorName: __, ...rest } = row; return rest as T; };
  /** An audit entry `e`. A name is missing when the ID is not of an account or a team, such as an invitation. */
  const ENTRY = `e.id, e.at, e.actor, e.action, e.team, e.page, e.subject, e.detail, (SELECT x.name FROM accounts x WHERE x.id = e.actor) AS actorName, (SELECT x.name FROM accounts x WHERE x.id = e.subject) AS subjectName, (SELECT t.name FROM teams t WHERE t.id = e.team) AS teamName`;
  /** Title and text of the published version. */
  const LIVE = 'FROM pages p JOIN revisions live ON live.page = p.id AND live.n = p.revision';

  /** Starts a private draft, for a person or for their assistant. */
  async function start(viewer: ViewerId, team: string, title: string, body: string, { parent, proposes, by }: { parent?: string; proposes?: string; by?: Assistant }): Promise<{ id: string; version: number }> {
    const words = text(title, body), id = newId(), stamp = newId(), at = now(), writes = hasRole(viewer, team, ['editor', 'owner']);
    const files = filesIn(words.body), shown = await mayShow(viewer, files), target = readableBy(viewer, 'published');
    const room = { sql: "(SELECT COUNT(*) FROM audit e WHERE e.at > ? AND e.actor = ? AND e.action = 'assistant.create') < ?", params: [new Date(Date.parse(at) - 86_400_000).toISOString(), viewer, MAX_STARTED] };
    const fits = all(writes, ...(parent === undefined ? [] : [under(viewer, team, parent)]), ...(shown ? [shown] : []),
      ...(proposes === undefined ? [] : [{ sql: `EXISTS (SELECT 1 FROM pages p WHERE p.id = ? AND ${target.sql})`, params: [proposes, ...target.params] }]), ...(by ? [room] : []));
    const made = { sql: 'EXISTS (SELECT 1 FROM pages m WHERE m.id = ? AND m.stamp = ?)', params: [id, stamp] };
    const [done] = await db.batch([
      { sql: `INSERT INTO pages (id, team, author, visibility, updated, stamp, parent, place, proposes, proposes_revision) SELECT ?, ?, ?, 'private', ?, ?, ?, ?, ?, (SELECT x.revision FROM pages x WHERE x.id = ?) WHERE ${fits.sql}`, params: [id, team, viewer, at, stamp, parent ?? null, atEnd(Date.parse(at)), proposes ?? null, proposes ?? null, ...fits.params] },
      { sql: 'INSERT INTO drafts (page, title, body, account, saved, assistant) SELECT p.id, ?, ?, ?, ?, ? FROM pages p WHERE p.id = ? AND p.stamp = ?', params: [words.title, words.body, viewer, at, by?.name ?? null, id, stamp] },
      watch(viewer, id, at, made),
      ...(files.length ? useFiles(id, files, made) : []),
      ...(by ? record(viewer, at, { action: 'assistant.create', team, page: id, detail: `${by.host} ok` }, made) : []),
    ]);
    if (done) return { id, version: 1 };
    const [known] = await db.query('SELECT 1 FROM teams t WHERE t.id = ? AND ' + teamsFor(viewer).sql, [team, ...teamsFor(viewer).params]);
    if (!known) throw missing();
    if (!(await db.query(`SELECT 1 WHERE ${writes.sql}`, writes.params)).length) throw denied();
    if (by && !(await db.query(`SELECT 1 WHERE ${room.sql}`, room.params)).length) throw new Refusal(429, `Assistants can start ${MAX_STARTED} drafts a day for one person.`);
    throw proposes === undefined ? misplaced() : missing();
  }
  /** Saves the draft of a page, for a person or for their assistant. */
  async function keep(viewer: ViewerId, id: string, seen: number, title: string, body: string, by?: Assistant): Promise<number> {
    const { row, page } = await place(viewer, id, 'editDraft');
    if (by) forAssistant(viewer, row, page);
    const words = text(title, body);
    if (row.version !== seen) throw changed();
    const files = filesIn(words.body), shown = await mayShow(viewer, files);
    return change(viewer, row, {}, (mark) => [{
      sql: `INSERT INTO drafts (page, title, body, account, saved, assistant) SELECT ?, ?, ?, ?, ?, ? WHERE ${mark.sql} ON CONFLICT (page) DO UPDATE SET title = excluded.title, body = excluded.body, account = excluded.account, saved = excluded.saved, assistant = excluded.assistant`,
      params: [id, words.title, words.body, viewer, now(), by?.name ?? null, ...(mark.params ?? [])],
    }, ...useFiles(id, files, mark)], by && { action: 'assistant.update', detail: `${by.host} ok` }, shown);
  }
  /**
   * An assistant works only on drafts that nobody but the person has ever been able to open. Otherwise text in a page could
   * make it copy something hidden to where others read it (T34). The change repeats this, because it repeats the version.
   */
  function forAssistant(viewer: ViewerId, row: Row, page: Facts) {
    if (page.visibility !== 'private' || page.author !== viewer || row.opened) throw new Refusal(403, 'An assistant can only open drafts that were always private to you. Start a new draft instead.');
  }

  /** Who else is writing this page now, for people who can edit it (T56). */
  async function others(viewer: ViewerId, id: string): Promise<string[]> {
    const edits = readableBy(viewer, 'edits');
    return (await db.query<{ name: string }>(
      `SELECT a.name FROM editing e JOIN accounts a ON a.id = e.account JOIN pages p ON p.id = e.page WHERE e.page = ? AND e.account <> ? AND e.at > ? AND a.disabled = 0 AND ${edits.sql} ORDER BY a.name, a.id LIMIT 10`,
      [id, viewer, new Date(Date.parse(now()) - EDITING).toISOString(), ...edits.params])).map((x) => x.name);
  }

  const self = {
    ...proposals({ db, now, newId, place, change, record, mayShow, index, text }),
    ...apis({ db, now, newId, account, standing, record, line }),

    // Reading

    async page(viewer: ViewerId, id: string): Promise<PageText> {
      const { row, who, allowed } = await place(viewer, id, 'read');
      const [live] = await db.query<{ title: string; body: string; updated: string; name: string; labels: string | null; watching: number }>(
        `SELECT live.title, live.body, p.updated, (SELECT a.name FROM accounts a WHERE a.id = p.author) AS name, (SELECT group_concat(l.label, ' ') FROM labels l WHERE l.page = p.id) AS labels, (SELECT COUNT(*) FROM watching w WHERE w.page = p.id AND w.account = ?) AS watching ${LIVE} WHERE p.id = ? AND p.version = ?`, [viewer, id, row.version]);
      if (!live) throw changed();
      const editing = allowed.includes('write') ? await others(viewer, id) : [];
      return { ...line(who.kind === 'member')({ id, team: row.team, title: live.title, visibility: row.visibility, updated: live.updated, author: row.author, authorName: live.name }), body: live.body, allowed, labels: live.labels?.split(' ').sort() ?? [], ...(who.kind === 'member' && { watching: !!live.watching, guarded: !!row.guarded }), ...(editing.length && { editing }), ...(allowed.includes('editDraft') && { draft: !!row.draft, version: row.version }) };
    },

    async draft(viewer: ViewerId, id: string): Promise<DraftText> {
      const { row, allowed } = await place(viewer, id, 'readDraft');
      const target = readableBy(viewer, 'published');
      const [draft] = await db.query<{ title: string; body: string; saved: string; assistant: string | null; target: string | null; name: string | null }>(
        `SELECT d.title, d.body, d.saved, d.assistant, t.id AS target, t.title AS name FROM drafts d JOIN pages o ON o.id = d.page
         LEFT JOIN (SELECT p.id, live.title ${LIVE} WHERE p.id = (SELECT x.proposes FROM pages x WHERE x.id = ?) AND ${target.sql}) t ON 1 = 1 WHERE d.page = ? AND o.version = ?`,
        [id, ...target.params, id, row.version],
      );
      if (!draft) throw changed();
      const { assistant, target: to, name, ...words } = draft;
      return { page: id, team: row.team, ...words, visibility: row.visibility, version: row.version, allowed, ...(assistant !== null && { assistant }), ...(to !== null && { proposes: { id: to, title: name! } }) };
    },

    /** Newest first. Pass the last line of one list as `after` to get the next. */
    async pages(viewer: ViewerId, listing: Exclude<Listing, 'history'> = 'published', options: { team?: string; limit?: number; after?: { updated: string; id: string } } = {}): Promise<PageLine[]> {
      const allowed = readableBy(viewer, oneOf(listing, ['published', 'drafts', 'trash']));
      const limit = Math.max(1, Math.min(MAX_LIST, Math.trunc(options.limit ?? 50) || 1)), { team, after } = options;
      const who = await account(viewer);
      const title = listing === 'published' ? 'live.title' : listing === 'drafts' ? 'd.title' : 'COALESCE(live.title, d.title)';
      const rows = await db.query<PageLine>(
        `SELECT p.id, p.team, ${title} AS title, p.visibility, p.updated, p.author, (SELECT a.name FROM accounts a WHERE a.id = p.author) AS authorName
         FROM pages p LEFT JOIN revisions live ON live.page = p.id AND live.n = p.revision LEFT JOIN drafts d ON d.page = p.id
         WHERE ${allowed.sql}${team === undefined ? '' : ' AND p.team = ?'}${after ? ' AND (p.updated < ? OR (p.updated = ? AND p.id < ?))' : ''}
         ORDER BY p.updated DESC, p.id DESC LIMIT ?`,
        [...allowed.params, ...(team === undefined ? [] : [team]), ...(after ? [after.updated, after.updated, after.id] : []), limit],
      );
      return rows.map(line(who.kind === 'member'));
    },

    /** The pages of a team that this person can read, in their order. A page above that they cannot read is never mentioned (T3). */
    async tree(viewer: ViewerId, team: string): Promise<Branch[]> {
      const allowed = readableBy(viewer, 'published');
      const rows = await db.query<{ id: string; parent: string | null }>(`SELECT p.id, p.parent FROM pages p WHERE p.team = ? AND ${allowed.sql} ORDER BY p.place, p.id LIMIT ?`, [team, ...allowed.params, MAX_TREE]);
      const seen = new Set(rows.map((x) => x.id));
      return rows.map(({ id, parent }) => ({ id, ...(parent !== null && seen.has(parent) && { parent }) }));
    },

    /** Pages whose title or text holds all these words. Only published text is searched, and the best matches come first. */
    async search(viewer: ViewerId, typed: string, team?: string): Promise<Found[]> {
      if (typed.length > 200) throw invalid('Use 200 characters or fewer.');
      const labels = [...new Set([...typed.matchAll(LABELLED)].map((x) => labelOf(x[1])))].filter(Boolean), wanted = db.dialect.list(labels);
      const words = db.dialect.search(typed.replace(LABELLED, ' ')) ?? (labels.length ? { part: "''", join: '', where: '1 = 1', rank: '1', params: [] } : undefined);
      if (!words) return [];
      const allowed = readableBy(viewer, 'published'), who = await account(viewer);
      const rows = await db.query<Found>(
        `SELECT p.id, p.team, t.title, p.visibility, p.updated, p.author, (SELECT a.name FROM accounts a WHERE a.id = p.author) AS authorName, ${words.part} AS part
         FROM texts t ${words.join && `JOIN ${words.join}`} JOIN pages p ON p.id = t.page WHERE ${words.where} AND ${allowed.sql}${team === undefined ? '' : ' AND p.team = ?'}${labels.length ? ` AND NOT EXISTS (SELECT 1 FROM (${wanted.sql}) w WHERE NOT EXISTS (SELECT 1 FROM labels l WHERE l.page = p.id AND l.label = w.value))` : ''}
         ORDER BY ${words.rank}, p.updated DESC, p.id DESC LIMIT ?`,
        [...words.params, ...allowed.params, ...(team === undefined ? [] : [team]), ...(labels.length ? wanted.params : []), MAX_FOUND],
      );
      const names = line(who.kind === 'member');
      return rows.map(({ part, ...page }) => ({ ...names(page), part }));
    },

    /** What a page links to, and what links to it. */
    async links(viewer: ViewerId, id: string): Promise<PageLinks> {
      const { row, who } = await place(viewer, id, 'read');
      const allowed = readableBy(viewer, 'published');
      const [out, back] = await Promise.all([
        db.query<Link>('SELECT l.page, ? AS team, l.name, l.target FROM links l WHERE l.page = ? ORDER BY l.name', [row.team, id]),
        db.query<PageLine & Link>(
          `SELECT l.page, l.name, l.target, p.id, p.team, t.title, p.visibility, p.updated, p.author, (SELECT a.name FROM accounts a WHERE a.id = p.author) AS authorName
           FROM links l JOIN pages p ON p.id = l.page JOIN texts t ON t.page = p.id WHERE (l.target = ? OR l.name = (SELECT x.name FROM texts x WHERE x.page = ?)) AND p.id <> ? AND ${allowed.sql} ORDER BY p.updated DESC, p.id DESC LIMIT ?`,
          [id, id, id, ...allowed.params, MAX_LIST],
        ),
      ]);
      const found = await resolve(viewer, [...out, ...back]), names = line(who.kind === 'member'), from = new Set(found.flatMap((x) => (x.to.id === id ? [x.page] : [])));
      return {
        to: found.flatMap(({ page, name, to }) => (page === id ? [{ name, id: to.id, title: to.title, team: to.team }] : [])),
        from: back.flatMap(({ page, name: _, target: __, ...rest }, i) => (from.has(page) && back.findIndex((x) => x.page === page) === i ? [names(rest)] : [])),
      };
    },

    /** Every link between two pages that this person can read. */
    async graph(viewer: ViewerId): Promise<Edge[]> {
      const allowed = readableBy(viewer, 'published');
      const rows = await db.query<Link>(`SELECT l.page, p.team, l.name, l.target FROM links l JOIN pages p ON p.id = l.page WHERE ${allowed.sql} ORDER BY p.updated DESC, p.id DESC, l.name LIMIT ?`, [...allowed.params, MAX_EDGES]);
      return [...new Map((await resolve(viewer, rows)).map((x) => [`${x.page} ${x.to.id}`, { from: x.page, to: x.to.id }])).values()];
    },

    /** A file, only when a text that shows it is open to this person. */
    async file(viewer: ViewerId, id: string): Promise<{ kind: FileKind; type: string; name: string; size: number }> {
      const seen = fileFor(viewer);
      const [found] = await db.query<{ kind: FileKind; type: string; name: string; size: number }>(`SELECT f.kind, f.type, f.name, f.size FROM files f WHERE f.id = ? AND f.state = 'ready' AND ${seen.sql}`, [id, ...seen.params]);
      if (!found) throw missing();
      return found;
    },

    /** Newest first. Pass the last number of one list as `before` to get the next. */
    async history(viewer: ViewerId, id: string, before = Number.MAX_SAFE_INTEGER): Promise<RevisionLine[]> {
      await place(viewer, id, 'history');
      const allowed = readableBy(viewer, 'history'), mine = revisionFor(viewer);
      return db.query(`SELECT rev.n, rev.title, rev.visibility, rev.account AS by, (SELECT a.name FROM accounts a WHERE a.id = rev.account) AS name, rev.saved FROM revisions rev JOIN pages p ON p.id = rev.page WHERE p.id = ? AND rev.n < ? AND ${allowed.sql} AND ${mine.sql} ORDER BY rev.n DESC LIMIT ?`, [id, before, ...allowed.params, ...mine.params, MAX_LIST]);
    },

    async revision(viewer: ViewerId, id: string, n: number): Promise<RevisionLine & { body: string }> {
      await place(viewer, id, 'history');
      const allowed = readableBy(viewer, 'history'), mine = revisionFor(viewer);
      const [found] = await db.query<RevisionLine & { body: string }>(`SELECT rev.n, rev.title, rev.body, rev.visibility, rev.account AS by, (SELECT a.name FROM accounts a WHERE a.id = rev.account) AS name, rev.saved FROM revisions rev JOIN pages p ON p.id = rev.page WHERE p.id = ? AND rev.n = ? AND ${allowed.sql} AND ${mine.sql}`, [id, n, ...allowed.params, ...mine.params]);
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

    /** Active members whose name holds these words, for sharing a page. A guest or a visitor finds nobody. */
    async people(viewer: ViewerId, words: string): Promise<Colleague[]> {
      const q = words.trim();
      if (q.length < 2 || q.length > 100) throw invalid('Type 2 to 100 characters of a name.');
      const member = isMember(viewer);
      return db.query(`SELECT a.id, a.name, (SELECT group_concat(t.name, ', ') FROM roles r JOIN teams t ON t.id = r.team WHERE r.account = a.id) AS teams FROM accounts a WHERE a.disabled = 0 AND a.kind = 'member' AND instr(lower(a.name), lower(?)) > 0 AND ${member.sql} ORDER BY a.name, a.id LIMIT 20`, [q, ...member.params]);
    },

    async shares(viewer: ViewerId, id: string): Promise<{ id: string; name: string; kind: 'member' | 'guest'; level: 'view' | 'edit' }[]> {
      const { row } = await place(viewer, id, 'shareMember');
      return db.query('SELECT a.id, a.name, a.kind, s.level FROM shares s JOIN accounts a ON a.id = s.account JOIN pages p ON p.id = s.page WHERE s.page = ? AND p.version = ? ORDER BY a.name, a.id', [id, row.version]);
    },

    /** Newest first, with page IDs only, so an admin does not see the titles of private pages. Pass the last entry as `after` to get older ones. */
    async audit(viewer: ViewerId, limit = 50, after?: { at: string; id: string }): Promise<Entry[]> {
      await admin(viewer);
      const allowed = isAdmin(viewer);
      return db.query(`SELECT ${ENTRY} FROM audit e WHERE ${allowed.sql}${after ? ' AND (e.at < ? OR (e.at = ? AND e.id < ?))' : ''} ORDER BY e.at DESC, e.id DESC LIMIT ?`, [...allowed.params, ...(after ? [after.at, after.at, after.id] : []), Math.max(1, Math.min(MAX_LIST, Math.trunc(limit) || 1))]);
    },

    /** Private pages that this person may give to someone else, without their titles. */
    async leftPages(viewer: ViewerId): Promise<LeftPage[]> {
      const allowed = readableBy(viewer, 'left');
      return db.query(`SELECT p.id, p.team, (SELECT a.name FROM accounts a WHERE a.id = p.author) AS authorName, p.updated FROM pages p WHERE ${allowed.sql} ORDER BY p.updated DESC, p.id DESC LIMIT ?`, [...allowed.params, MAX_LIST]);
    },

    async accounts(viewer: ViewerId): Promise<Account[]> {
      await admin(viewer);
      const allowed = isAdmin(viewer);
      return db.query(`SELECT id, name, email, kind, admin, disabled FROM accounts WHERE ${allowed.sql} ORDER BY name, id LIMIT 1000`, allowed.params);
    },

    /** Whether the site is safe in a backup. Only an admin sees this, and it says nothing about any page. */
    async backups(viewer: ViewerId): Promise<Omit<Backups, 'on'>> {
      await admin(viewer);
      const [last] = await db.query<{ finished: string; size: number }>('SELECT finished, size FROM backups WHERE finished IS NOT NULL ORDER BY started DESC LIMIT 1');
      const [{ waiting }] = await db.query<{ waiting: number }>("SELECT COUNT(*) AS waiting FROM files WHERE copied = 0 AND state = 'ready'");
      return { last: last ?? null, waiting };
    },

    async notices(viewer: ViewerId): Promise<Entry[]> {
      const rows = await db.query<Entry>(`SELECT ${ENTRY} FROM notices n JOIN audit e ON e.id = n.entry JOIN accounts a ON a.id = n.account WHERE n.account = ? AND a.disabled = 0 ORDER BY e.at DESC, e.id DESC LIMIT ?`, [viewer, MAX_LIST]);
      return (await account(viewer)).kind === 'member' ? rows : rows.map(({ actorName: _, subjectName: __, teamName: ___, ...rest }) => rest);
    },

    // Writing

    /** Starts a private draft. Only its author can see it. */
    async create(viewer: ViewerId, team: string, title: string, body = '', parent?: string): Promise<{ id: string; version: number }> {
      return start(viewer, team, title, body, { parent });
    },

    /** Puts a page under another one of its team, or at the top without `parent`: after the page `after`, or first. */
    async move(viewer: ViewerId, id: string, parent: string | null, after: string | null): Promise<number> {
      const { row } = await place(viewer, id, 'move');
      const fits = parent === null ? undefined : under(viewer, row.team, parent, id);
      if (fits && !(await db.query(`SELECT 1 WHERE ${fits.sql}`, fits.params)).length) throw misplaced();
      const [last] = after === null ? [{ place: '' }] : await db.query<{ place: string }>('SELECT place FROM pages WHERE id = ? AND id <> ? AND team = ? AND parent IS NOT DISTINCT FROM ?', [after, id, row.team, parent]);
      const [next] = last ? await db.query<{ place: string }>('SELECT place FROM pages WHERE team = ? AND parent IS NOT DISTINCT FROM ? AND id <> ? AND place > ? ORDER BY place LIMIT 1', [row.team, parent, id, last.place]) : [];
      return change(viewer, row, { parent, place: last && (next || after === null) ? between(last.place, next?.place) : atEnd(Date.parse(now())) }, () => [], undefined, fits);
    },

    /** `seen` is the version the person was editing. A later one is never overwritten (T25). */
    async saveDraft(viewer: ViewerId, id: string, seen: number, title: string, body: string): Promise<number> {
      return keep(viewer, id, seen, title, body);
    },

    async discardDraft(viewer: ViewerId, id: string, seen: number): Promise<number> {
      const { row, page } = await place(viewer, id, 'editDraft');
      if (!page.draft) throw missing();
      if (!page.published) throw invalid('This page was never published. Move it to the trash instead.');
      if (row.version !== seen) throw changed();
      return change(viewer, row, {}, (mark) => dropDraft(row, mark));
    },

    /** Publishes the draft at a level. Without one, the page keeps its level. */
    async publish(viewer: ViewerId, id: string, seen: number, level?: Visibility): Promise<number> {
      if (level !== undefined) oneOf(level, LEVELS);
      const { row, page } = await place(viewer, id, (who, x) => can(who, `to:${level ?? x.visibility}`, x));
      const to = level ?? page.visibility;
      // It has no draft, and must not be published from one (T55).
      if (page.guarded) throw denied();
      if (!page.draft) throw invalid('There is no draft to publish.');
      if (row.version !== seen) throw changed();
      const [words] = await db.query<{ title: string; body: string }>('SELECT d.title, d.body FROM drafts d JOIN pages p ON p.id = d.page WHERE d.page = ? AND p.version = ?', [id, seen]);
      if (!words) throw changed();
      const closes = to === 'private' && page.visibility !== 'private';
      return change(viewer, row, { visibility: to, revision: (row.revision ?? 0) + 1, updated: now(), ...(to !== 'private' && { opened: 1 }) }, (mark) => [
        ...addRevision(row, to, 'draft', viewer, mark),
        ...index(viewer, row, words.title, words.body, mark),
        ...dropDraft(row, mark),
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
      return change(viewer, row, { visibility: level, revision: row.revision! + 1, opened: 1 }, (mark) => [
        ...addRevision(row, level, 'live', viewer, mark),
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
      return change(viewer, row, { opened: 1 }, (mark) => [{
        sql: `INSERT INTO shares (page, account, level) SELECT ?, ?, ? WHERE ${mark.sql} ON CONFLICT (page, account) DO UPDATE SET level = excluded.level`, params: [id, person, level, ...(mark.params ?? [])],
      }], { action: 'page.share', subject: person, detail: level }, { sql: 'EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.disabled = 0 AND x.kind = ?)', params: [person, other.kind] });
    },

    async unshare(viewer: ViewerId, id: string, person: string): Promise<number> {
      const { row } = await place(viewer, id, 'shareMember');
      const [known] = await db.query('SELECT 1 FROM shares WHERE page = ? AND account = ?', [id, person]);
      if (!known) throw missing();
      return change(viewer, row, {}, (mark) => [{ sql: `DELETE FROM shares WHERE page = ? AND account = ? AND ${mark.sql}`, params: [id, person, ...(mark.params ?? [])] }], { action: 'page.unshare', subject: person });
    },

    /** Says that this person is writing the page, or has stopped. Answers who else is. It informs, and never blocks anyone. */
    async setEditing(viewer: ViewerId, id: string, on: boolean): Promise<string[]> {
      const { allowed } = await place(viewer, id, (who, x) => can(who, 'propose', x) || can(who, 'write', x)), at = now();
      await db.batch([
        { sql: 'DELETE FROM editing WHERE at < ?', params: [new Date(Date.parse(at) - EDITING).toISOString()] },
        on ? { sql: 'INSERT INTO editing (page, account, at) VALUES (?, ?, ?) ON CONFLICT (page, account) DO UPDATE SET at = excluded.at', params: [id, viewer, at] } : { sql: 'DELETE FROM editing WHERE page = ? AND account = ?', params: [id, viewer] },
      ]);
      return allowed.includes('write') ? others(viewer, id) : [];
    },

    /** Whether every change to the page needs approval, and who may give it besides the owners of the team. */
    async protection(viewer: ViewerId, id: string): Promise<Protection> {
      const { row } = await place(viewer, id, 'propose');
      const reviewers = await db.query<{ id: string; name: string }>(
        'SELECT a.id, a.name FROM reviewers w JOIN accounts a ON a.id = w.account JOIN roles r ON r.account = a.id AND r.team = ? JOIN pages p ON p.id = w.page WHERE w.page = ? AND p.version = ? AND a.disabled = 0 ORDER BY a.name, a.id', [row.team, id, row.version]);
      return { on: !!row.guarded, reviewers };
    },
    /** Only an owner decides this, so nobody can choose a friend to approve their own change (T52). */
    async setProtection(viewer: ViewerId, id: string, seen: number, on: boolean, people: string[]): Promise<number> {
      const { row, page } = await place(viewer, id, 'protect'), names = [...new Set(people)], list = db.dialect.list(names);
      if (names.length > MAX_REVIEWERS) throw invalid(`Choose ${MAX_REVIEWERS} reviewers or fewer.`);
      if (on && page.draft) throw invalid('Publish or discard the unpublished changes first.');
      if (row.version !== seen) throw changed();
      const fits = { sql: `NOT EXISTS (SELECT 1 FROM (${list.sql}) n WHERE NOT EXISTS (SELECT 1 FROM roles y JOIN accounts x ON x.id = y.account WHERE y.account = n.value AND y.team = ? AND x.disabled = 0 AND x.kind = 'member'))`, params: [...list.params, row.team] };
      if (!(await db.query(`SELECT 1 WHERE ${fits.sql}`, fits.params)).length) throw invalid('Choose reviewers who are in this team.');
      return change(viewer, row, { guarded: on ? 1 : 0 }, (mark) => [
        { sql: `DELETE FROM reviewers WHERE page = ? AND ${mark.sql}`, params: [id, ...(mark.params ?? [])] },
        ...(names.length ? [{ sql: `INSERT INTO reviewers (page, account) SELECT ?, n.value FROM (${list.sql}) n WHERE ${mark.sql}`, params: [id, ...list.params, ...(mark.params ?? [])] }] : []),
      ], { action: 'page.protect', detail: `${on ? 'on' : 'off'} ${names.length}` }, fits);
    },

    // Assistants. Besides these, an assistant uses only `search`, `page` and `teams`.

    /** The drafts that an assistant may open for this person. */
    async assistantDrafts(viewer: ViewerId): Promise<{ id: string; team: string; title: string; saved: string }[]> {
      const allowed = readableBy(viewer, 'drafts');
      return db.query(`SELECT p.id, p.team, d.title, d.saved FROM pages p JOIN drafts d ON d.page = p.id WHERE p.visibility = 'private' AND p.author = ? AND p.opened = 0 AND ${allowed.sql} ORDER BY d.saved DESC, p.id LIMIT ?`, [viewer, ...allowed.params, MAX_LIST]);
    },
    async assistantDraft(viewer: ViewerId, id: string): Promise<DraftText> {
      const { row, page } = await place(viewer, id, 'readDraft');
      forAssistant(viewer, row, page);
      const draft = await self.draft(viewer, id);
      if (draft.version !== row.version) throw changed();
      return draft;
    },
    /** Starts a private draft. With `proposes`, it is a proposed change to that page, which a person moves there. */
    async assistantCreate(viewer: ViewerId, by: Assistant, team: string, title: string, body: string, proposes?: string): Promise<{ id: string; version: number }> {
      return start(viewer, team, title, body, { proposes, by });
    },
    async assistantSave(viewer: ViewerId, by: Assistant, id: string, seen: number, title: string, body: string): Promise<number> {
      return keep(viewer, id, seen, title, body, by);
    },
    /** Notes what an assistant did (T37): which tool and page, and how it ended, but never what was asked or found. */
    async assistantCall(viewer: ViewerId, by: Assistant, tool: string, page: string | undefined, ok: boolean): Promise<void> {
      // The page only when there is one, so that nothing an assistant makes up is kept.
      await db.batch([{
        sql: 'INSERT INTO audit (id, at, actor, action, team, page, detail) SELECT ?, ?, ?, ?, q.team, q.id, ? FROM (SELECT 1 AS one) o LEFT JOIN pages q ON q.id = ?',
        params: [newId(), now(), viewer, `assistant.${tool}`, `${by.host} ${ok ? 'ok' : 'refused'}`, page ?? null],
      }]);
    },

    // Comments, labels and watching

    /** Oldest first. An answer is left out when the comment it belongs to is hidden from this person. */
    async comments(viewer: ViewerId, id: string): Promise<Comment[]> {
      const { allowed } = await place(viewer, id, 'comment');
      const open = readableBy(viewer, 'published'), seen = commentFor(viewer);
      const rows = await db.query<Omit<Comment, 'removable'>>(
        `SELECT c.id, c.thread, c.account AS "by", (SELECT a.name FROM accounts a WHERE a.id = c.account) AS name, c.body AS text, c.quote, c.visibility, c.at, c.resolved
         FROM comments c JOIN pages p ON p.id = c.page WHERE p.id = ? AND ${open.sql} AND ${seen.sql} ORDER BY c.at, c.id`, [id, ...open.params, ...seen.params]);
      const first = new Set(rows.flatMap((x) => (x.thread === null ? [x.id] : []))), answered = new Set(rows.map((x) => x.thread));
      return rows.filter((x) => x.thread === null || first.has(x.thread)).map((x) => ({ ...x, removable: allowed.includes('history') || (x.by === viewer && !answered.has(x.id)) }));
    },

    /** Adds a comment, or an answer to one, and watches the page. An answer opens a resolved comment again. */
    async addComment(viewer: ViewerId, id: string, body: string, { quote, thread, seen: shown = 'public' }: { quote?: string; thread?: string; /** The access level of the page on the writer's screen. */ seen?: Visibility } = {}): Promise<string> {
      await place(viewer, id, 'comment');
      const words = body.trim(), about = quote?.trim() || null, made = newId(), at = now();
      if (!words || words.length > MAX_COMMENT) throw invalid(`Write 1 to ${MAX_COMMENT.toLocaleString('en-GB')} characters.`);
      if (about && (thread !== undefined || about.length > MAX_QUOTE)) throw invalid(`Quote ${MAX_QUOTE} characters or fewer, and only in a new comment.`);
      const open = readableBy(viewer, 'published'), member = isMember(viewer), seen = commentFor(viewer, 't');
      const to = { sql: `EXISTS (SELECT 1 FROM comments t WHERE t.id = ? AND t.page = p.id AND t.thread IS NULL AND ${seen.sql})`, params: [thread ?? null, ...seen.params] };
      const room = { sql: '(SELECT COUNT(*) FROM comments n WHERE n.page = p.id) < ?', params: [MAX_COMMENTS] };
      const fits = all({ sql: 'p.id = ?', params: [id] }, open, member, room, ...(thread === undefined ? [] : [to])), done = { sql: 'EXISTS (SELECT 1 FROM comments m WHERE m.id = ?)', params: [made] };
      if (!LEVELS.includes(shown)) throw invalid('Unknown value.');
      // A comment is never open to more people than the page that its writer saw, or than the comment that it answers.
      const wrote = narrower('p.visibility', '?'), level = thread === undefined ? wrote : `(SELECT ${narrower('t.visibility', 'p.visibility')} FROM (SELECT ${wrote} AS visibility) p, comments t WHERE t.id = ?)`;
      const [added] = await db.batch([
        { sql: `INSERT INTO comments (id, page, thread, account, body, quote, visibility, at) SELECT ?, p.id, ?, ?, ?, ?, ${level}, ? FROM pages p WHERE ${fits.sql}`, params: [made, thread ?? null, viewer, words, about, shown, shown, ...(thread === undefined ? [] : [thread]), at, ...fits.params] },
        ...(thread === undefined ? [] : [{ sql: `UPDATE comments SET resolved = NULL WHERE id = ? AND ${done.sql}`, params: [thread, ...done.params] }]),
        watch(viewer, id, at, done),
      ]);
      if (added) return made;
      await place(viewer, id, 'comment');
      if (thread !== undefined && !(await db.query(`SELECT 1 FROM pages p WHERE p.id = ? AND ${to.sql}`, [id, ...to.params])).length) throw missing();
      throw (await db.query(`SELECT 1 FROM pages p WHERE p.id = ? AND ${room.sql}`, [id, ...room.params])).length ? changed() : invalid('This page has too many comments. Delete some that are resolved.');
    },

    /** Anyone who can see a comment may resolve it and open it again, because nothing is lost. */
    async resolveComment(viewer: ViewerId, id: string, comment: string, resolved: boolean): Promise<void> {
      await place(viewer, id, 'comment');
      const found = said(viewer, id, comment);
      const [done] = await db.batch([{ sql: `UPDATE comments SET resolved = ? WHERE id = ? AND thread IS NULL AND ${found.sql}`, params: [resolved ? now() : null, comment, ...found.params] }]);
      if (!done) throw missing();
    },

    /** People delete their own comment until someone answers it. Whoever looks after the page may delete each one, with its answers. */
    async removeComment(viewer: ViewerId, id: string, comment: string): Promise<void> {
      const { allowed } = await place(viewer, id, 'comment');
      const found = said(viewer, id, comment), [known] = await db.query<{ account: string }>(`SELECT account FROM comments WHERE id = ? AND ${found.sql}`, [comment, ...found.params]);
      if (!known) throw missing();
      const keeps = readableBy(viewer, 'history'), answers = commentFor(viewer, 'r');
      // An answer that this person cannot see is not mentioned.
      const own = { sql: `account = ? AND NOT EXISTS (SELECT 1 FROM comments r JOIN pages p ON p.id = r.page WHERE r.thread = comments.id AND ${answers.sql})`, params: [viewer, ...answers.params] };
      const may = { sql: `id = ? AND ${found.sql} AND ((${own.sql}) OR EXISTS (SELECT 1 FROM pages p WHERE p.id = comments.page AND ${keeps.sql}))`, params: [comment, ...found.params, ...own.params, ...keeps.params] };
      const drop = (when?: Statement): Statement => ({ sql: `DELETE FROM comments WHERE ${may.sql}${when ? ` AND ${when.sql}` : ''}`, params: [...may.params, ...(when?.params ?? [])] });
      if (known.account === viewer) {
        const [done] = await db.batch([drop()]);
        if (!done) throw denied();
      } else {
        if (!allowed.includes('history')) throw denied();
        const entry = newId(), when = { sql: `EXISTS (SELECT 1 FROM comments WHERE ${may.sql})`, params: may.params };
        const [team] = await db.query<{ team: string }>('SELECT team FROM pages WHERE id = ?', [id]);
        const done = await db.batch([...record(viewer, now(), { action: 'comment.remove', team: team?.team, page: id, subject: known.account }, when, entry), drop({ sql: 'EXISTS (SELECT 1 FROM audit WHERE id = ?)', params: [entry] })]);
        if (!done[0]) throw changed();
      }
    },

    /** Labels show at once to everyone who can read the page, so they need the same right as publishing it. */
    async setLabels(viewer: ViewerId, id: string, seen: number, typed: string[]): Promise<number> {
      const { row } = await place(viewer, id, (who, x) => can(who, `to:${x.visibility}`, x));
      const labels = [...new Set(typed.map(labelOf))];
      if (labels.some((x) => !x)) throw invalid('Use letters and digits in a label.');
      if (labels.length > MAX_LABELS) throw invalid(`Use ${MAX_LABELS} labels or fewer.`);
      if (row.version !== seen) throw changed();
      const list = db.dialect.list(labels);
      return change(viewer, row, {}, (mark) => [
        { sql: `DELETE FROM labels WHERE page = ? AND ${mark.sql}`, params: [id, ...(mark.params ?? [])] },
        ...(labels.length ? [{ sql: `INSERT INTO labels (page, label) SELECT ?, w.value FROM (${list.sql}) w WHERE ${mark.sql}`, params: [id, ...list.params, ...(mark.params ?? [])] }] : []),
      ]);
    },

    async setWatching(viewer: ViewerId, id: string, on: boolean): Promise<void> {
      await place(viewer, id, 'comment');
      const open = readableBy(viewer, 'published'), member = isMember(viewer);
      await db.batch([on
        ? watch(viewer, id, now(), all({ sql: `EXISTS (SELECT 1 FROM pages p WHERE p.id = ? AND ${open.sql})`, params: [id, ...open.params] }, member))
        : { sql: 'DELETE FROM watching WHERE account = ? AND page = ?', params: [viewer, id] }]);
    },

    /**
     * What others did on pages that this person watches, newest first. Nothing is written when it happens: it is looked up here,
     * with the access that the person has now, so there is no notice that could outlive it (T50).
     */
    async news(viewer: ViewerId): Promise<News[]> {
      const open = readableBy(viewer, 'published'), member = isMember(viewer), seen = commentFor(viewer), first = commentFor(viewer, 't');
      const said = `(SELECT a.name FROM accounts a WHERE a.id = c.account) AS name`, told = `COALESCE((SELECT a.told FROM accounts a WHERE a.id = w.account), '')`;
      const [comments, pages] = await Promise.all([
        db.query<News>(
          `SELECT CASE WHEN c.thread IS NULL THEN 'comment' ELSE 'reply' END AS kind, p.id AS page, live.title, ${said}, c.at, CASE WHEN c.at > ${told} THEN 1 ELSE 0 END AS fresh
           FROM watching w JOIN pages p ON p.id = w.page JOIN revisions live ON live.page = p.id AND live.n = p.revision JOIN comments c ON c.page = p.id AND c.at > w.since
           WHERE w.account = ? AND c.account <> w.account AND ${open.sql} AND ${seen.sql} AND ${member.sql} AND (c.thread IS NULL OR EXISTS (SELECT 1 FROM comments t WHERE t.id = c.thread AND ${first.sql})) ORDER BY c.at DESC, c.id DESC LIMIT ?`,
          [viewer, ...open.params, ...seen.params, ...member.params, ...first.params, MAX_NEWS]),
        // Only the version that is published now, because an earlier one may have been for fewer people.
        db.query<News>(
          `SELECT 'page' AS kind, p.id AS page, live.title, (SELECT a.name FROM accounts a WHERE a.id = live.account) AS name, live.saved AS at, CASE WHEN live.saved > ${told} THEN 1 ELSE 0 END AS fresh
           FROM watching w JOIN pages p ON p.id = w.page JOIN revisions live ON live.page = p.id AND live.n = p.revision
           WHERE w.account = ? AND live.account <> w.account AND live.saved > w.since AND ${open.sql} AND ${member.sql} ORDER BY live.saved DESC, p.id DESC LIMIT ?`,
          [viewer, ...open.params, ...member.params, MAX_NEWS]),
      ]);
      return [...comments, ...pages].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, MAX_NEWS).map((x) => ({ ...x, fresh: !!x.fresh }));
    },

    /** Notes that this person has seen what happened until `at`. It never goes back, or into the future. */
    async sawNews(viewer: ViewerId, at: string): Promise<void> {
      const member = isMember(viewer), until = at < now() ? at : now();
      await db.batch([{ sql: `UPDATE accounts SET told = ? WHERE id = ? AND COALESCE(told, '') < ? AND ${member.sql}`, params: [until, viewer, until, ...member.params] }]);
    },

    // Files

    /** Refuses unless this person may write the page, before a file is read. */
    async editable(viewer: ViewerId, id: string): Promise<void> { await place(viewer, id, 'write'); },

    /** Keeps a place for a file that is about to arrive, so that all of them together stay under the limit. */
    async addFile(viewer: ViewerId, page: string, file: { name: string; kind: FileKind; type: string; size: number }): Promise<string> {
      const id = newId(), edits = readableBy(viewer, 'edits');
      const room = { sql: `(SELECT COALESCE(SUM(f.size), 0) FROM files f) + (SELECT COALESCE(SUM(c.size), 0) FROM copies c WHERE c.gone IS NOT NULL) + ? <= ?`, params: [file.size, most] };
      const today = { sql: '(SELECT COALESCE(SUM(f.size), 0) FROM files f WHERE f.account = ? AND f.made > ?) + ? <= ?', params: [viewer, new Date(Date.parse(now()) - 86_400_000).toISOString(), file.size, MAX_DAY] };
      const [made] = await db.batch([{
        sql: `INSERT INTO files (id, page, account, kind, type, name, size, made, state) SELECT ?, p.id, ?, ?, ?, ?, ?, ?, 'waiting' FROM pages p WHERE p.id = ? AND ${edits.sql} AND ${room.sql} AND ${today.sql}`,
        params: [id, viewer, file.kind, file.type, file.name, file.size, now(), page, ...edits.params, ...room.params, ...today.params],
      }]);
      if (made) return id;
      await place(viewer, page, 'write');
      if (!(await db.query(`SELECT 1 WHERE ${room.sql}`, room.params)).length) throw invalid('There is no room for more files on this site. Ask an admin.');
      throw (await db.query(`SELECT 1 WHERE ${today.sql}`, today.params)).length ? changed() : invalid('You have added 2 GB of files in one day. Try again tomorrow.');
    },

    async fileArrived(viewer: ViewerId, id: string): Promise<void> {
      const [done] = await db.batch([{ sql: `UPDATE files SET state = 'ready' WHERE id = ? AND account = ? AND state = 'waiting'`, params: [id, viewer] }]);
      if (!done) throw changed();
    },

    /**
     * Marks files that no text shows, and gives some of them to delete. An upload has an hour to arrive and a day to get into a
     * text. A file of a page that was deleted for good goes at once. A marked file cannot be shown again.
     */
    async unusedFiles(viewer: ViewerId): Promise<string[]> {
      const by = isMember(viewer), ago = (hours: number) => new Date(Date.parse(now()) - hours * 3_600_000).toISOString();
      await db.batch([{
        sql: `UPDATE files SET state = 'gone' WHERE state <> 'gone' AND NOT EXISTS (SELECT 1 FROM uses u WHERE u.file = files.id) AND NOT EXISTS (SELECT 1 FROM shown h WHERE h.file = files.id) AND (page IS NULL OR made < ? OR (state = 'waiting' AND made < ?)) AND ${by.sql}`,
        params: [ago(24), ago(1), ...by.params],
      }]);
      return (await db.query<{ id: string }>(`SELECT f.id FROM files f WHERE f.state = 'gone' AND ${by.sql} ORDER BY f.made LIMIT 100`, by.params)).map((x) => x.id);
    },

    /** Forgets files that the file store has deleted. */
    async dropFiles(viewer: ViewerId, ids: string[]): Promise<void> {
      const by = isMember(viewer), names = db.dialect.list(ids);
      await db.batch([{ sql: `DELETE FROM files WHERE state = 'gone' AND id IN (${names.sql}) AND ${by.sql}`, params: [...names.params, ...by.params] }]);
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
        ...(moves ? addRevision(row, to, 'live', viewer, mark) : []),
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
      return change(viewer, row, { author: to, opened: 1 }, (mark) => [dropShares(row, mark), watch(to, id, now(), mark)], {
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
        // Someone who comes back later is not a reviewer again without a new choice by an owner.
        ...(role === null ? [{ sql: `DELETE FROM reviewers WHERE account = ? AND page IN (SELECT p.id FROM pages p WHERE p.team = ?) AND ${mark.sql}`, params: [person, team, ...(mark.params ?? [])] }] : []),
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
          ...['sessions', 'codes', 'connections'].map((from) => ({ sql: `DELETE FROM ${from} WHERE account = ? AND ${mark.sql}`, params: [person, ...(mark.params ?? [])] })),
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
        ...(kind === 'guest' ? ['roles', 'shares', 'api_shares', 'reviewers'].map((from) => ({ sql: `DELETE FROM ${from} WHERE account = ? AND ${mark.sql}`, params: [person, ...(mark.params ?? [])] })) : []),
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
