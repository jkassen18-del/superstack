import type { ApiLine, ApiText, EndpointLine } from './answers';
import type { Log } from './content';
import { outline, wordsOf } from './openapi';
import { all, apiFor, canApi, hasRole, isMember, LEVELS, teamsFor, type ApiAction, type ApiListing, type Facts, type Role, type Standing, type ViewerId, type Visibility } from './policy';
import type { Db, Statement, Value } from './ports';
import { changed, denied, invalid, missing } from './refusal';

/** The part of the content repository about API references (OFF-172). The rules of `content.ts` hold here too. */
interface Kit {
  db: Db; now: () => string; newId: () => string;
  account: (id: ViewerId) => Promise<Standing>;
  standing: (id: ViewerId, row: { kind: Row['kind']; admin: number | null; disabled: number | null }) => Standing;
  record: (actor: ViewerId, at: string, entry: Log & { team?: string; page?: string }, when: Statement) => Statement[];
  line: (member: boolean) => <T extends { author?: string; authorName?: string }>(row: T) => T;
}
interface Row {
  id: string; team: string; author: string; visibility: Visibility; trashed: string | null; version: number;
  kind: 'member' | 'guest' | null; admin: number | null; disabled: number | null; role: Role | null; share: number;
}

/** References of one team, with the removed ones, so that they never fill the database. */
export const MAX_APIS = 30;
/** Endpoints written at once. The longest ones take about 8 kB each. */
const PART = 200;
const MOST = 500, MOST_FOUND = 30, MAX_LINKS = 20, MAX_WORDS = 100;
const PLACE = `SELECT p.id, p.team, p.author, p.visibility, p.trashed, p.version, v.kind, v.admin, v.disabled, r.role, CASE WHEN s.account IS NULL THEN 0 ELSE 1 END AS share
  FROM apis p LEFT JOIN accounts v ON v.id = ? LEFT JOIN roles r ON r.team = p.team AND r.account = v.id LEFT JOIN api_shares s ON s.api = p.id AND s.account = v.id WHERE p.id = ?`;
/** What the decision was based on. A change writes nothing when any of it is no longer true. */
const BASIS = ['version', 'kind', 'admin', 'disabled', 'role', 'share'] as const;
const LINE = 'p.id, p.team, p.title, p.release, p.size, p.visibility, p.updated, p.author, (SELECT a.name FROM accounts a WHERE a.id = p.author) AS authorName';
const FOUND = 'e.api, e.id, p.team, p.title, e.method, e.path, e.summary';
const ACTIONS: ApiAction[] = ['change', 'trash', 'shareMember', 'shareGuest', 'to:public', 'to:company', 'to:team', 'to:private'];

const facts = (row: Row): Facts => ({ visibility: row.visibility, author: row.author, published: true, draft: false, trashed: row.trashed !== null, role: row.role ?? undefined, share: row.share ? 'view' : undefined, orphan: false });
/** The limits of a file are checked here, whatever the browser has said about it (T48). */
const read = (source: string) => { try { return outline(source); } catch (e) { throw invalid((e as Error).message); } };
const level = (value: Visibility) => { if (!LEVELS.includes(value)) throw invalid('Unknown value.'); return value; };

export function apis({ db, now, newId, account, standing, record, line }: Kit) {
  async function place(viewer: ViewerId, id: string, action: ApiAction) {
    const [row] = await db.query<Row>(PLACE, [viewer, id]);
    if (!row) throw missing();
    const who = standing(viewer, row), api = facts(row);
    if (!canApi(who, action, api)) throw canApi(who, 'read', api) ? denied() : missing();
    return { row, who, api };
  }
  /** Changes an API in one transaction, like `change` in `content.ts`: the first statement decides for all of them. */
  async function change(viewer: ViewerId, row: Row, set: Record<string, Value>, log: Log, then: (mark: Required<Statement>) => Statement[] = () => [], extra?: Statement) {
    const stamp = newId(), names = Object.keys(set), mark = { sql: 'EXISTS (SELECT 1 FROM apis m WHERE m.id = ? AND m.stamp = ?)', params: [row.id, stamp] };
    const [done] = await db.batch([
      {
        sql: `UPDATE apis SET version = version + 1, stamp = ?${names.map((n) => `, ${n} = ?`).join('')} WHERE id = ? AND EXISTS (SELECT 1 FROM (${PLACE}) b WHERE ${BASIS.map((n) => `b.${n} IS NOT DISTINCT FROM ?`).join(' AND ')})${extra ? ` AND ${extra.sql}` : ''}`,
        params: [stamp, ...names.map((n) => set[n]), row.id, viewer, row.id, ...BASIS.map((n) => row[n]), ...(extra?.params ?? [])],
      },
      ...record(viewer, now(), { ...log, team: row.team, page: row.id }, mark),
      ...then(mark),
    ]);
    if (!done) throw changed();
    return row.version + 1;
  }
  const dropShares = (id: string, mark: Required<Statement>): Statement => ({ sql: `DELETE FROM api_shares WHERE api = ? AND ${mark.sql}`, params: [id, ...mark.params] });
  /** In parts, because a database takes only so much in one value: D1 takes 2 MB. */
  const addEndpoints = (id: string, { endpoints }: ReturnType<typeof outline>, mark: Required<Statement>): Statement[] => Array.from({ length: Math.ceil(endpoints.length / PART) }, (_, n) => {
    const rows = db.dialect.rows(endpoints.slice(n * PART, (n + 1) * PART).map((x) => [x.id, x.method, x.path, x.summary, wordsOf(x)]), 5);
    return { sql: `INSERT INTO endpoints (api, id, method, path, summary, words) SELECT ?, w.c0, w.c1, w.c2, w.c3, w.c4 FROM (${rows.sql}) w WHERE ${mark.sql}`, params: [id, ...rows.params, ...mark.params] };
  });

  return {
    // API references

    async apis(viewer: ViewerId, listing: ApiListing, team?: string): Promise<ApiLine[]> {
      const allowed = apiFor(viewer, listing);
      const rows = await db.query<ApiLine>(`SELECT ${LINE} FROM apis p WHERE ${allowed.sql}${team === undefined ? '' : ' AND p.team = ?'} ORDER BY p.title, p.id LIMIT ?`, [...allowed.params, ...(team === undefined ? [] : [team]), MOST]);
      return rows.map(line((await account(viewer)).kind === 'member'));
    },

    async api(viewer: ViewerId, id: string): Promise<ApiText> {
      const { who, api } = await place(viewer, id, 'read'), seen = apiFor(viewer, 'published');
      // The text comes with the check, so an API that is closed in between shows nothing.
      const [found] = await db.query<ApiLine & { source: string; version: number }>(`SELECT ${LINE}, p.source, p.version FROM apis p WHERE p.id = ? AND ${seen.sql}`, [id, ...seen.params]);
      if (!found) throw missing();
      const { version, ...rest } = found, allowed = ACTIONS.filter((x) => canApi(who, x, api));
      return { ...line(who.kind === 'member')(rest), allowed, ...(allowed.includes('change') && { version }) };
    },

    /** Finds APIs by title, and endpoints by method, path and summary. */
    async findApis(viewer: ViewerId, typed: string): Promise<{ apis: ApiLine[]; endpoints: EndpointLine[] }> {
      const words = typed.trim().toLowerCase().slice(0, MAX_WORDS), seen = apiFor(viewer, 'published');
      if (words.length < 2) return { apis: [], endpoints: [] };
      const [found, endpoints, who] = await Promise.all([
        db.query<ApiLine>(`SELECT ${LINE} FROM apis p WHERE instr(lower(p.title), ?) > 0 AND ${seen.sql} ORDER BY p.title, p.id LIMIT ?`, [words, ...seen.params, MOST_FOUND]),
        db.query<EndpointLine>(`SELECT ${FOUND} FROM endpoints e JOIN apis p ON p.id = e.api WHERE instr(e.words, ?) > 0 AND ${seen.sql} ORDER BY e.path, e.method, e.api LIMIT ?`, [words, ...seen.params, MOST_FOUND]),
        account(viewer),
      ]);
      return { apis: found.map(line(who.kind === 'member')), endpoints };
    },

    /**
     * Where endpoint blocks lead, in the order asked. Without an API, a block opens only one of the page's own team, so another
     * team cannot take over the link by importing the same path (T46). `null` is for a hidden endpoint and a missing one alike.
     */
    async linkedEndpoints(viewer: ViewerId, home: string, links: { method: string; path: string; api?: string }[]): Promise<(EndpointLine | null)[]> {
      if (links.length > MAX_LINKS) throw invalid(`Ask for ${MAX_LINKS} endpoints or fewer.`);
      if (!links.length) return [];
      const seen = apiFor(viewer, 'published'), asked = db.dialect.rows(links.map((x, n) => [n, x.method, x.path, x.api ?? null]), 4);
      const rows = await db.query<EndpointLine & { n: number }>(
        `SELECT w.c0 AS n, ${FOUND} FROM (${asked.sql}) w JOIN endpoints e ON e.path = w.c2 AND e.method = w.c1 JOIN apis p ON p.id = e.api AND ((w.c3 IS NULL AND p.team = ?) OR p.id = w.c3) WHERE ${seen.sql} ORDER BY p.title, p.id`,
        [...asked.params, home, ...seen.params]);
      return links.map((_, i) => { const found = rows.find((x) => x.n === i); if (!found) return null; const { n: _n, ...rest } = found; return rest; });
    },

    async apiShares(viewer: ViewerId, id: string): Promise<{ id: string; name: string; kind: 'member' | 'guest'; level: 'view' }[]> {
      const { row } = await place(viewer, id, 'shareMember');
      const rows = await db.query<{ id: string; name: string; kind: 'member' | 'guest' }>('SELECT a.id, a.name, a.kind FROM api_shares s JOIN accounts a ON a.id = s.account JOIN apis p ON p.id = s.api WHERE s.api = ? AND p.version = ? ORDER BY a.name, a.id', [id, row.version]);
      return rows.map((x) => ({ ...x, level: 'view' }));
    },

    /** Imports a file. It is open at once at this level, so it needs the role that could publish a page there. */
    async addApi(viewer: ViewerId, team: string, visibility: Visibility, source: string): Promise<{ id: string }> {
      const writes = hasRole(viewer, team, level(visibility) === 'public' ? ['owner'] : ['editor', 'owner']), member = isMember(viewer), known = teamsFor(viewer);
      const allowed = async (when: Required<Statement>) => (await db.query(`SELECT 1 WHERE ${when.sql}`, when.params)).length > 0;
      if (!(await allowed(writes))) throw (await db.query(`SELECT 1 FROM teams t WHERE t.id = ? AND ${known.sql}`, [team, ...known.params])).length ? denied() : missing();
      const file = read(source), id = newId(), stamp = newId(), at = now();
      const room = { sql: '(SELECT COUNT(*) FROM apis n WHERE n.team = ?) < ?', params: [team, MAX_APIS] }, fits = all(writes, member, room);
      const mark = { sql: 'EXISTS (SELECT 1 FROM apis m WHERE m.id = ? AND m.stamp = ?)', params: [id, stamp] };
      const [done] = await db.batch([
        { sql: `INSERT INTO apis (id, team, author, visibility, title, release, size, source, updated, stamp) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${fits.sql}`, params: [id, team, viewer, visibility, file.title, file.release, file.endpoints.length, source, at, stamp, ...fits.params] },
        ...addEndpoints(id, file, mark),
        ...record(viewer, at, { action: 'api.add', team, page: id, detail: visibility }, mark),
      ]);
      if (!done) throw (await allowed(room)) ? changed() : invalid(`A team can have ${MAX_APIS} APIs. Delete one for good first.`);
      return { id };
    },

    /** Puts a newer file in the place of this one, so links to it stay. */
    async replaceApi(viewer: ViewerId, id: string, seen: number, source: string): Promise<number> {
      const { row } = await place(viewer, id, 'change');
      if (row.version !== seen) throw changed();
      const file = read(source);
      return change(viewer, row, { title: file.title, release: file.release, size: file.endpoints.length, source, updated: now() }, { action: 'api.replace' }, (mark) => [
        { sql: `DELETE FROM endpoints WHERE api = ? AND ${mark.sql}`, params: [id, ...mark.params] }, ...addEndpoints(id, file, mark),
      ]);
    },

    async setApiLevel(viewer: ViewerId, id: string, seen: number, visibility: Visibility): Promise<number> {
      const { row } = await place(viewer, id, `to:${level(visibility)}`);
      if (row.visibility === visibility) throw invalid('The API already has this level.');
      if (row.version !== seen) throw changed();
      return change(viewer, row, { visibility }, { action: 'api.level', detail: `${row.visibility} to ${visibility}` }, (mark) => (visibility === 'private' ? [dropShares(id, mark)] : []));
    },

    /** Lets one named account read it. Only an owner may invite a guest. */
    async shareApi(viewer: ViewerId, id: string, person: string): Promise<number> {
      const { row, who, api } = await place(viewer, id, 'shareMember'), other = await account(person);
      if (other.kind === 'none' || other.kind === 'anonymous') throw invalid('This account cannot be given access.');
      if (person === row.author) throw invalid('The author already has access.');
      if (other.kind === 'guest' && !canApi(who, 'shareGuest', api)) throw denied();
      return change(viewer, row, {}, { action: 'api.share', subject: person }, (mark) => [{ sql: `INSERT INTO api_shares (api, account) SELECT ?, ? WHERE ${mark.sql} ON CONFLICT (api, account) DO NOTHING`, params: [id, person, ...mark.params] }],
        { sql: 'EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.disabled = 0 AND x.kind = ?)', params: [person, other.kind] });
    },

    async unshareApi(viewer: ViewerId, id: string, person: string): Promise<number> {
      const { row } = await place(viewer, id, 'shareMember');
      if (!(await db.query('SELECT 1 FROM api_shares WHERE api = ? AND account = ?', [id, person])).length) throw missing();
      return change(viewer, row, {}, { action: 'api.unshare', subject: person }, (mark) => [{ sql: `DELETE FROM api_shares WHERE api = ? AND account = ? AND ${mark.sql}`, params: [id, person, ...mark.params] }]);
    },

    async trashApi(viewer: ViewerId, id: string): Promise<number> {
      const { row } = await place(viewer, id, 'trash');
      return change(viewer, row, { trashed: now() }, { action: 'api.trash' });
    },

    /** It returns to its team, or to its author when it was private. Nobody it was shared with comes back with it (T41). */
    async restoreApi(viewer: ViewerId, id: string): Promise<number> {
      const { row } = await place(viewer, id, 'restore');
      return change(viewer, row, { trashed: null, visibility: row.visibility === 'private' ? 'private' : 'team' }, { action: 'api.restore' }, (mark) => [dropShares(id, mark)]);
    },

    async purgeApi(viewer: ViewerId, id: string): Promise<void> {
      const { row } = await place(viewer, id, 'purge');
      await change(viewer, row, {}, { action: 'api.purge' }, (mark) => [{ sql: `DELETE FROM apis WHERE id = ? AND ${mark.sql}`, params: [id, ...mark.params] }]);
    },
  };
}
