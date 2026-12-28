import type { Connection } from './answers';
import type { Client } from './clients';
import { hash, secret, until } from './members';
import type { Db, Statement } from './ports';
import type { ViewerId } from './policy';
import { Refusal } from './refusal';

/**
 * The assistants that people allowed, and their tokens (OFF-151, T35). A token says nothing by itself: what it may do is
 * looked up with each call. Only hashes are kept, together with the address of this server, so a token works nowhere else.
 */
const CODE = 2 * 60_000, HOUR = 3_600_000, MONTH = 30 * 86_400_000;
export const LASTS = HOUR / 1000, MOST = 20;
/** The start of each kind, so that tools which look for leaked secrets can know them. */
const ACCESS = 'ssa_', REFRESH = 'ssr_';

export interface Tokens { access: string; refresh: string; drafts: boolean }
export interface Bearer { id: string; account: string; name: string; host: string; drafts: boolean }
const hostOf = (client: string) => new URL(client).hostname;

/** The condition that a connection is gone, or that its account may not be used. */
const connectionGone = ({ account, id }: { account: string; id: string }): Required<Statement> => ({
  sql: 'NOT EXISTS (SELECT 1 FROM connections c JOIN accounts x ON x.id = c.account WHERE c.id = ? AND c.account = ? AND c.expires > ? AND x.disabled = 0)',
  params: [id, account, new Date().toISOString()],
});
/** The database for the writes of one assistant. They stop when the person disconnects it. */
export const through = (db: Db, by: { account: string; id: string }) => until(db, () => connectionGone(by));

export function connections(db: Db, resource: string, clock = () => Date.now(), newId = () => crypto.randomUUID().replaceAll('-', '')) {
  const time = (later = 0) => new Date(clock() + later).toISOString();
  const mark = (text: string) => hash(`${resource} ${text}`);
  const active = 'EXISTS (SELECT 1 FROM accounts x WHERE x.id = connections.account AND x.disabled = 0)';
  const note = (actor: string, action: string, detail: string, when: Statement, id = newId()): Statement[] => [
    { sql: `INSERT INTO audit (id, at, actor, action, detail) SELECT ?, ?, ?, ?, ? WHERE ${when.sql}`, params: [id, time(), actor, action, detail, ...(when.params ?? [])] },
    // The person hears about it, in case it was not them.
    ...(action === 'assistant.connect' ? [{ sql: 'INSERT INTO notices (account, entry) SELECT e.actor, e.id FROM audit e WHERE e.id = ?', params: [id] }] : []),
  ];

  /** Changes a code or a refresh token for new tokens, once. If it comes back, or does not fit, someone copied it: the connection ends. */
  async function swap(column: 'code' | 'refresh', given: string, fits: Required<Statement>): Promise<Tokens | undefined> {
    const old = await mark(given), access = ACCESS + secret(), refresh = REFRESH + secret(), next = await mark(access);
    const [done] = await db.batch([
      {
        sql: `UPDATE connections SET code = NULL, challenge = NULL, redirect = NULL, access = ?, access_expires = ?, refresh = ?, used = ?, expires = ? WHERE ${column} = ? AND expires > ? AND ${active} AND ${fits.sql}`,
        params: [next, time(HOUR), await mark(refresh), time(), time(MONTH), old, time(), ...fits.params],
      },
      { sql: 'INSERT INTO spent (hash, connection, at) SELECT ?, c.id, ? FROM connections c WHERE c.access = ?', params: [old, time(), next] },
    ]);
    if (!done) {
      await db.batch([{ sql: `DELETE FROM connections WHERE ${column} = ? OR id IN (SELECT s.connection FROM spent s WHERE s.hash = ?)`, params: [old, old] }]);
      return undefined;
    }
    const [row] = await db.query<{ drafts: number }>('SELECT drafts FROM connections WHERE access = ?', [next]);
    return row && { access, refresh, drafts: !!row.drafts };
  }

  return {
    /** The person said yes. The code lasts two minutes and works once, for whoever knows the answer to `challenge`. */
    async allow(viewer: ViewerId, client: Client, challenge: string, drafts: boolean): Promise<string> {
      const code = secret(), id = newId(), detail = `${client.host} ${drafts ? 'drafts' : 'read'}`;
      const made = { sql: 'EXISTS (SELECT 1 FROM connections c WHERE c.id = ?)', params: [id] };
      const [done] = await db.batch([
        {
          sql: `INSERT INTO connections (id, account, client, name, drafts, code, challenge, redirect, created, expires) SELECT ?, x.id, ?, ?, ?, ?, ?, ?, ?, ? FROM accounts x
            WHERE x.id = ? AND x.disabled = 0 AND (SELECT COUNT(*) FROM connections c WHERE c.account = x.id AND c.expires > ?) < ?`,
          params: [id, client.id, client.name, drafts ? 1 : 0, await mark(code), challenge, client.back, time(), time(CODE), viewer, time(), MOST],
        },
        ...note(viewer!, 'assistant.connect', detail, made),
      ]);
      if (!done) throw new Refusal(422, `You can connect ${MOST} assistants. Disconnect one first.`);
      return code;
    },
    exchange: (code: string, client: string, redirect: string, challenge: string) => swap('code', code, { sql: 'client = ? AND redirect = ? AND challenge = ?', params: [client, redirect, challenge] }),
    renew: (refresh: string, client: string) => swap('refresh', refresh, { sql: 'client = ?', params: [client] }),

    /** Who a token speaks for now. */
    async bearer(token: string): Promise<Bearer | undefined> {
      if (!token.startsWith(ACCESS)) return undefined;
      const now = time(), hashed = await mark(token);
      const [row] = await db.query<{ id: string; account: string; client: string; name: string; drafts: number; used: string }>(
        'SELECT c.id, c.account, c.client, c.name, c.drafts, c.used FROM connections c JOIN accounts x ON x.id = c.account WHERE c.access = ? AND c.access_expires > ? AND c.expires > ? AND x.disabled = 0', [hashed, now, now]);
      if (!row) return undefined;
      // Once an hour is exact enough for people, and saves writing with each call.
      if (row.used < time(-HOUR)) await db.batch([{ sql: 'UPDATE connections SET used = ? WHERE id = ?', params: [now, row.id] }]);
      return { id: row.id, account: row.account, name: row.name, host: hostOf(row.client), drafts: !!row.drafts };
    },
    /** For an assistant that signs itself out. */
    async revoke(token: string): Promise<void> {
      const hashed = await mark(token);
      await db.batch([{ sql: 'DELETE FROM connections WHERE access = ? OR refresh = ?', params: [hashed, hashed] }]);
    },

    async list(viewer: ViewerId): Promise<Connection[]> {
      const rows = await db.query<{ id: string; client: string; name: string; drafts: number; created: string; used: string | null }>(
        'SELECT id, client, name, drafts, created, used FROM connections WHERE account = ? AND code IS NULL AND expires > ? ORDER BY created DESC, id', [viewer, time()]);
      return rows.map(({ client, drafts, ...rest }) => ({ ...rest, host: hostOf(client), drafts: !!drafts }));
    },
    async end(viewer: ViewerId, id: string): Promise<void> {
      const mine = { sql: 'EXISTS (SELECT 1 FROM connections c WHERE c.id = ? AND c.account = ?)', params: [id, viewer] };
      const [row] = await db.query<{ client: string }>('SELECT client FROM connections WHERE id = ? AND account = ?', [id, viewer]);
      if (!row) throw new Refusal(404, 'Not found.');
      await db.batch([...note(viewer!, 'assistant.disconnect', hostOf(row.client), mine), { sql: 'DELETE FROM connections WHERE id = ? AND account = ?', params: [id, viewer] }]);
    },
  };
}
export type Connections = ReturnType<typeof connections>;
