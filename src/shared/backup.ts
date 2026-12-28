import type { Db, FileStore, Value } from './ports';
import type { Seal } from './seal';

/**
 * Copies the whole site to a separate private store, one small piece at a time (OFF-152).
 * This is the only code that reads content without asking who for, so no route may use it (T27).
 */

/** What is copied. A test fails when a table or column is neither here nor in `LEFT_OUT`. */
export const COPIED = {
  accounts: ['id', 'name', 'kind', 'admin', 'disabled', 'email', 'email_verified', 'image', 'created', 'updated'],
  roles: ['team', 'account', 'role'],
  teams: ['id', 'name', 'about', 'color', 'banner'],
  pages: ['id', 'team', 'author', 'visibility', 'revision', 'updated', 'trashed', 'version', 'stamp', 'parent', 'place', 'opened', 'proposes', 'proposes_revision', 'guarded'],
  drafts: ['page', 'title', 'body', 'account', 'saved', 'assistant'],
  shares: ['page', 'account', 'level'],
  uses: ['page', 'n', 'file'],
  links: ['page', 'name', 'target'],
  revisions: ['page', 'n', 'title', 'body', 'visibility', 'account', 'saved'],
  labels: ['page', 'label'],
  watching: ['account', 'page', 'since'],
  comments: ['id', 'page', 'thread', 'account', 'body', 'quote', 'visibility', 'at', 'resolved'],
  reviewers: ['page', 'account'],
  proposals: ['id', 'page', 'account', 'title', 'body', 'note', 'base', 'state', 'reply', 'visibility', 'version', 'stamp', 'approver', 'approved', 'approved_page', 'saved'],
  shown: ['proposal', 'file'],
  apis: ['id', 'team', 'author', 'visibility', 'title', 'release', 'size', 'source', 'updated', 'trashed', 'version', 'stamp'],
  api_shares: ['api', 'account'],
  files: ['id', 'page', 'account', 'kind', 'type', 'name', 'size', 'made', 'state'],
  passkeys: ['id', 'account', 'name', 'public_key', 'credential', 'counter', 'device_type', 'backed_up', 'transports', 'aaguid', 'created'],
  audit: ['id', 'at', 'actor', 'action', 'team', 'page', 'subject', 'detail'],
} as const;
export type Table = keyof typeof COPIED;

/** What gives access, what is built again from the rest, and what belongs to one running site. */
export const LEFT_OUT = ['sessions', 'challenges', 'invitations', 'codes', 'attempts', 'connections', 'spent', 'notices', 'texts', 'found', 'backups', 'copies', 'turns', 'editing', 'endpoints', 'files.copied', 'accounts.told'];

/** A backup is not one moment. Who has access is read before and after the pages, and a restore keeps only what both allow. */
export type Step = Table | 'accounts after' | 'roles after';
/** What is in `WITH` is copied together with its page or its API. */
const STEPS: { step: Step; key: string[]; weigh?: string; most?: number }[] = [
  { step: 'accounts', key: ['id'] },
  { step: 'roles', key: ['team', 'account'] },
  { step: 'pages', key: ['id'], weigh: '(SELECT COALESCE(SUM(LENGTH(d.title) + LENGTH(d.body)), 0) FROM drafts d WHERE d.page = x.id) + 100 * ((SELECT COUNT(*) FROM links l WHERE l.page = x.id) + (SELECT COUNT(*) FROM uses u WHERE u.page = x.id) + (SELECT COUNT(*) FROM shares s WHERE s.page = x.id) + (SELECT COUNT(*) FROM labels b WHERE b.page = x.id) + (SELECT COUNT(*) FROM watching w WHERE w.page = x.id) + (SELECT COUNT(*) FROM reviewers g WHERE g.page = x.id))', most: 50 },
  { step: 'revisions', key: ['page', 'n'], weigh: 'LENGTH(x.title) + LENGTH(x.body)', most: 50 },
  // In the order they were written, so that an answer follows its comment.
  { step: 'comments', key: ['at', 'id'], weigh: 'LENGTH(x.body)' },
  { step: 'proposals', key: ['id'], weigh: 'LENGTH(x.title) + LENGTH(x.body) + LENGTH(x.note)', most: 50 },
  { step: 'shown', key: ['proposal', 'file'] },
  { step: 'apis', key: ['id'], weigh: 'LENGTH(x.source) + 100 * (SELECT COUNT(*) FROM api_shares s WHERE s.api = x.id)', most: 5 },
  { step: 'files', key: ['id'] },
  { step: 'teams', key: ['id'] },
  { step: 'passkeys', key: ['id'] },
  { step: 'audit', key: ['id'] },
  { step: 'accounts after', key: ['id'] },
  { step: 'roles after', key: ['team', 'account'] },
];
const WITH: Partial<Record<Step, { by: string; tables: readonly Table[] }>> = {
  pages: { by: 'page', tables: ['drafts', 'shares', 'uses', 'links', 'labels', 'watching', 'reviewers'] },
  apis: { by: 'api', tables: ['api_shares'] },
};

type Row = Record<string, Value>;
/** One part of a backup: rows, with their columns named once. */
export type Part = Partial<Record<Step, { columns: readonly string[]; rows: Value[][] }>>;
/** The last part. A backup without it is not finished. */
export interface End { format: 1; started: string; finished: string; parts: Step[][] }
interface Place { at: number; after?: Value[] }
interface Job { id: string; started: string; place: string; parts: string; size: number }

/** Characters of text in one part, and bytes of a file in one piece. One of them fits into 10 ms of processor time. */
export const WEIGHT = 400_000, PIECE = 4 * 1024 ** 2;
/** Leaves room below the 50 queries that one run may make. */
const QUERIES = 30;
const DAY = 86_400_000, KEEP = 28, PATIENCE = 3;
/** Longer than Cloudflare lets a job run, so two never write the same part. */
const TURN = 20 * 60_000;

export const partName = (id: string, n: number) => `${id}/${String(n).padStart(5, '0')}`;
export const pieceName = (file: string, n: number) => `files/${file}/${String(n).padStart(3, '0')}`;
const tableOf = (step: Step) => step.split(' ')[0] as Table;
const time = (ms = Date.now()) => new Date(ms).toISOString();

export function backup(db: Db, files: FileStore | undefined, store: FileStore, seal: Seal) {
  const put = async (name: string, bytes: Uint8Array) => {
    const head = await seal.close(name, bytes);
    await store.put(name, { size: head.length, head, rest: null }, 'application/octet-stream');
    return head.length;
  };

  /** The next rows of a table, up to a weight, but at least one. */
  async function next({ step, key, weigh = '0', most = 500 }: typeof STEPS[number], after: Value[] | undefined, room: number) {
    const table = tableOf(step), order = key.map((k) => `x.${k}`).join(', ');
    return db.query<Row>(
      `SELECT z.* FROM (SELECT y.*, SUM(y.weight) OVER (ORDER BY ${key.map((k) => `y.${k}`).join(', ')}) AS upto FROM (
         SELECT ${COPIED[table].map((c) => `x.${c}`).join(', ')}, 200 + ${weigh} AS weight FROM ${table} x ${after ? `WHERE (${order}) > (${key.map(() => '?').join(', ')})` : ''} ORDER BY ${order} LIMIT ${most}
       ) y) z WHERE z.upto - z.weight < ? ORDER BY ${key.map((k) => `z.${k}`).join(', ')}`,
      [...(after ?? []), Math.max(room, 1)],
    );
  }

  /** Copies the next part. A page is copied with its draft and shares as they were at one moment, so a private draft never comes back under an earlier, wider access level. */
  async function part(job: Job) {
    const place = JSON.parse(job.place) as Place, out: Part = {};
    let { at, after } = place, room = WEIGHT, queries = 0;
    const add = (step: Step, rows: Row[]) => {
      const { columns } = out[step] ??= { columns: COPIED[tableOf(step)], rows: [] };
      for (const row of rows) out[step].rows.push(columns.map((c) => row[c] ?? null));
    };
    while (at < STEPS.length && room > 0 && queries < QUERIES) {
      const now = STEPS[at], rows = await next(now, after, room);
      queries++;
      if (!rows.length) { at++; after = undefined; continue; }
      let done = rows;
      const along = WITH[now.step];
      if (along) {
        const ids = db.dialect.list(rows.map((x) => String(x.id))), belong: Row[][] = [];
        for (const table of along.tables) belong.push(await db.query<Row>(`SELECT ${COPIED[table].map((c) => `x.${c}`).join(', ')} FROM ${table} x WHERE x.${along.by} IN (${ids.sql})`, ids.params));
        const versions = new Map((await db.query<{ id: string; version: number }>(`SELECT id, version FROM ${now.step} WHERE id IN (${ids.sql})`, ids.params)).map((x) => [x.id, x.version]));
        queries += along.tables.length + 1;
        // Someone changed this one between two of these queries: read it again. One that is gone meanwhile is left out.
        const moved = rows.findIndex((x) => versions.has(String(x.id)) && versions.get(String(x.id)) !== x.version);
        done = moved < 0 ? rows : rows.slice(0, moved);
        const kept = done.filter((x) => versions.has(String(x.id))), mine = new Set(kept.map((x) => x.id));
        add(now.step, kept);
        along.tables.forEach((table, i) => add(table, belong[i].filter((x) => mine.has(x[along.by]))));
      } else add(now.step, rows);
      if (!done.length) continue;
      after = now.key.map((k) => done.at(-1)![k]);
      room -= done.reduce((sum, x) => sum + Number(x.weight), 0);
    }
    const parts = [...JSON.parse(job.parts) as Step[][], Object.keys(out) as Step[]];
    let size = job.size + await put(partName(job.id, parts.length - 1), new TextEncoder().encode(JSON.stringify(out)));
    const finished = at < STEPS.length ? null : time();
    if (finished) size += await put(`${job.id}/end`, new TextEncoder().encode(JSON.stringify({ format: 1, started: job.started, finished, parts } satisfies End)));
    await db.batch([
      { sql: 'UPDATE backups SET place = ?, parts = ?, size = ?, finished = ? WHERE id = ?', params: [JSON.stringify({ at, after }), JSON.stringify(parts), size, finished, job.id] },
      // Files that the site has deleted since. Backups that show them are kept for as long as their copies.
      ...(finished ? [{ sql: 'UPDATE copies SET gone = ? WHERE gone IS NULL AND NOT EXISTS (SELECT 1 FROM files f WHERE f.id = copies.file)', params: [finished] }] : []),
    ]);
  }

  /** Every day for a week, then one a week. The newest finished one always stays. */
  async function old() {
    const all = await db.query<{ id: string; started: string; finished: string | null; parts: string }>('SELECT id, started, finished, parts FROM backups WHERE mark = ? ORDER BY started DESC', [seal.mark]);
    const newest = all.find((x) => x.finished)?.id;
    const days = (x: { started: string }) => (Date.now() - Date.parse(x.started)) / DAY, week = (x: { started: string }) => Math.floor(Date.parse(x.started) / DAY / 7);
    return all.find((x, i) => x.id !== newest && (days(x) > KEEP || (days(x) > 7 && (!x.finished || all.slice(i + 1).some((y) => y.finished && week(y) === week(x))))));
  }

  /** Copies the next piece of a file. */
  async function piece(file: { id: string; size: number; done: number | null }) {
    const n = file.done ?? 0, from = n * PIECE, size = Math.min(PIECE, file.size - from);
    const body = await files!.get(file.id, { from, size }), bytes = body && new Uint8Array(await new Response(body).arrayBuffer());
    // It went away meanwhile, or is not whole. The site can go on without it, and so can the other files.
    const ok = bytes?.length === size;
    if (ok) await put(pieceName(file.id, n), bytes);
    else console.error(`A file could not be copied to the backup: ${file.id}`);
    await db.batch([
      ...(ok ? [{ sql: 'INSERT INTO copies (file, size, done, mark) VALUES (?, ?, 1, ?) ON CONFLICT (file) DO UPDATE SET done = ?, gone = NULL', params: [file.id, file.size, seal.mark, n + 1] }] : []),
      ...(ok && from + size < file.size ? [] : [{ sql: 'UPDATE files SET copied = 1 WHERE id = ?', params: [file.id] }]),
    ]);
  }

  /** Does the next piece of work, the most important first. Answers what it did, or nothing when all is done. */
  async function work(): Promise<'part' | 'old' | 'file' | undefined> {
    const [last] = await db.query<Job & { finished: string | null }>('SELECT id, started, place, parts, size, finished FROM backups WHERE mark = ? ORDER BY started DESC LIMIT 1', [seal.mark]);
    // One that cannot finish must not stand in the way of the next ones.
    if (last && !last.finished && Date.now() - Date.parse(last.started) < PATIENCE * DAY) { await part(last); return 'part'; }
    const started = time();
    if (last?.started.slice(0, 10) !== started.slice(0, 10)) {
      // An empty site next to the backups of a lost one must not add a newer backup without anything in it.
      if (!(await db.query('SELECT 1 FROM accounts LIMIT 1')).length) return undefined;
      // The time comes first, so the names are in order.
      const job = { id: `${started.slice(0, 19).replace(/[T:]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`, started, place: '{"at":0}', parts: '[]', size: 0 };
      await db.batch([
        { sql: 'INSERT INTO backups (id, started, place, mark) VALUES (?, ?, ?, ?)', params: [job.id, started, job.place, seal.mark] },
        // With a new key everything is copied again. What the old key closed stays where it is.
        { sql: 'UPDATE files SET copied = 0 WHERE copied = 1 AND EXISTS (SELECT 1 FROM copies c WHERE c.file = files.id AND c.mark <> ?)', params: [seal.mark] },
        { sql: 'DELETE FROM copies WHERE mark <> ?', params: [seal.mark] },
        { sql: 'DELETE FROM backups WHERE mark <> ?', params: [seal.mark] },
      ]);
      await part(job);
      return 'part';
    }
    const end = await old();
    if (end) {
      const names = (JSON.parse(end.parts) as Step[][]).map((_, n) => partName(end.id, n));
      // The end goes first, so that half a backup never looks finished. One call takes 1,000 names.
      const some = [`${end.id}/end`, ...names.slice(-999)];
      // The part after the last one may exist too, when a job stopped before it could say so.
      await store.delete(names.length < 999 ? [...some, partName(end.id, names.length)] : some);
      await db.batch([names.length > 999
        ? { sql: 'UPDATE backups SET parts = ? WHERE id = ?', params: [JSON.stringify(names.slice(0, -999).map(() => [])), end.id] }
        : { sql: 'DELETE FROM backups WHERE id = ?', params: [end.id] }]);
      return 'old';
    }
    const [lost] = await db.query<{ file: string; size: number }>('SELECT file, size FROM copies WHERE gone < ? LIMIT 1', [time(Date.now() - KEEP * DAY)]);
    if (lost) {
      await store.delete(Array.from({ length: Math.max(1, Math.ceil(lost.size / PIECE)) }, (_, n) => pieceName(lost.file, n)));
      await db.batch([{ sql: 'DELETE FROM copies WHERE file = ?', params: [lost.file] }]);
      return 'old';
    }
    const [file] = files ? await db.query<{ id: string; size: number; done: number | null }>("SELECT f.id, f.size, c.done FROM files f LEFT JOIN copies c ON c.file = f.id WHERE f.copied = 0 AND f.state = 'ready' ORDER BY f.made LIMIT 1") : [];
    if (file) { await piece(file); return 'file'; }
    return undefined;
  }

  /** The host calls this every minute. */
  return async function turn() {
    const until = time(Date.now() + TURN);
    const [mine] = await db.batch([{ sql: 'UPDATE turns SET until = ? WHERE until < ?', params: [until, time()] }]);
    if (!mine) return undefined;
    // After a failure the turn is given back too. The next minute tries the same piece again.
    try { return await work(); } finally { await db.batch([{ sql: "UPDATE turns SET until = '' WHERE until = ?", params: [until] }]); }
  };
}
