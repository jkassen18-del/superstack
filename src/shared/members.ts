import type { Db, Statement } from './ports';
import { all, isAdmin, isMember, type ViewerId } from './policy';
import { Refusal } from './refusal';

/**
 * Invitations, recovery and passkeys (OFF-145). Nobody gets a session from here: every route ends in registering a passkey,
 * which needs the device and its PIN, fingerprint or face.
 */
const CLAIM = 10 * 60_000, DAY = 86_400_000;
const TRIES = 5, CODES = 8, KEYS = 20;
const EMAIL = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\.]+$/;
const LETTERS = 'abcdefghjkmnpqrstvwxyz0123456789';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const hash = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
/** 80 random bits in groups that are easy to type. Its 32 letters leave out i, l, o and u. */
const code = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b, i) => (i && i % 4 === 0 ? '-' : '') + LETTERS[b % 32]).join('');
const plainCode = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

export function email(text: unknown) {
  const clean = typeof text === 'string' ? text.trim().toLowerCase() : '';
  if (clean.length > 254 || !EMAIL.test(clean)) throw new Refusal(422, 'Enter a complete email address.');
  return clean;
}
function person(text: unknown) {
  const clean = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (!clean || clean.length > 80) throw new Refusal(422, 'Enter a name of 1 to 80 characters.');
  return clean;
}
/** The same words for every cause, so the answer does not say which part was wrong (T12, T15). */
const ended = () => new Refusal(404, 'This link or code does not work with that email address, or it has ended.');

const tooMany = () => new Refusal(429, 'Too many attempts. Wait a few minutes and try again.');

export interface Invitation { id: string; email: string; kind: 'member' | 'guest'; admin: number; reset: number; created: string; expires: string }
export interface Person { id: string; name: string; email: string | null; kind: 'member' | 'guest'; admin: number }
export interface Claim { id: string; name: string; email: string }
/** A passkey as Better Auth describes it, by column. */
export type Row = Record<string, string | number | null>;
export interface Passkey { id: string; name: string | null; created: string | null; backed_up: number }

const signedOut = () => new Refusal(401, 'Sign in first.', 'sign-in');
/** The condition that a session is gone, has expired or belongs to a disabled account. */
export const sessionGone = (account: string, session: string): Required<Statement> => ({
  sql: 'NOT EXISTS (SELECT 1 FROM sessions s JOIN accounts x ON x.id = s.account WHERE s.id = ? AND s.account = ? AND s.expires > ? AND x.disabled = 0)',
  params: [session, account, new Date().toISOString()],
});
/** The answer to a request that failed with `reason`. Once its session has ended, the reason itself could tell something. */
export async function reasonFor<T>(db: Db, ended: Required<Statement>, reason: T): Promise<T | Refusal> {
  return (await db.query(`SELECT 1 WHERE ${ended.sql}`, ended.params)).length ? signedOut() : reason;
}
/**
 * The database for writes that stop once `ended` is true. A request can wait for its body long after it was checked, and a
 * reset may happen meanwhile. So every transaction starts by looking again: once it has ended, the first statement breaks a
 * NOT NULL rule, which undoes the whole transaction.
 */
export function until(db: Db, ended: () => Required<Statement>): Db {
  return {
    dialect: db.dialect,
    query: (sql, params) => db.query(sql, params),
    async batch(statements) {
      const { sql, params } = ended();
      try {
        return (await db.batch([{ sql: `INSERT INTO notices (account, entry) SELECT NULL, NULL WHERE ${sql}`, params }, ...statements])).slice(1);
      } catch (e) {
        throw await reasonFor(db, ended(), e);
      }
    },
  };
}
/** The database for the writes of one session. */
export const during = (db: Db, account: string, session: string) => until(db, () => sessionGone(account, session));

export function members(db: Db, clock = () => Date.now(), newId = () => crypto.randomUUID().replaceAll('-', '')) {
  const time = (later = 0) => new Date(clock() + later).toISOString();

  /** Writes the audit entry first, only when `when` is true. The other statements look for it (as in content.ts). */
  async function act(actor: string, entry: { action: string; subject?: string; detail?: string; tell?: Statement }, when: Statement, then: (mark: Required<Statement>) => Statement[]) {
    const id = newId(), mark = { sql: 'EXISTS (SELECT 1 FROM audit WHERE id = ?)', params: [id] };
    const [done] = await db.batch([
      { sql: `INSERT INTO audit (id, at, actor, action, subject, detail) SELECT ?, ?, ?, ?, ?, ? WHERE ${when.sql}`, params: [id, time(), actor, entry.action, entry.subject ?? null, entry.detail ?? null, ...(when.params ?? [])] },
      ...(entry.tell ? [{ sql: `INSERT INTO notices (account, entry) SELECT DISTINCT n.id, ? FROM (${entry.tell.sql}) n WHERE ${mark.sql}`, params: [id, ...(entry.tell.params ?? []), ...mark.params] }] : []),
      ...then(mark),
    ]);
    return !!done;
  }
  async function admin(viewer: ViewerId) {
    const may = isAdmin(viewer), member = isMember(viewer);
    const [row] = await db.query<{ admin: number; member: number }>(`SELECT CASE WHEN ${may.sql} THEN 1 ELSE 0 END AS admin, CASE WHEN ${member.sql} THEN 1 ELSE 0 END AS member`, [...may.params, ...member.params]);
    if (!row.admin) throw row.member ? new Refusal(403, 'You do not have permission to do this.') : new Refusal(404, 'Not found.');
  }
  const free = (address: string): Required<Statement> => ({ sql: 'NOT EXISTS (SELECT 1 FROM accounts e WHERE e.email = ?)', params: [address] });
  const none: Statement = { sql: 'NOT EXISTS (SELECT 1 FROM accounts)' };
  const everyAdmin = (but: string): Required<Statement> => ({ sql: 'SELECT a.id FROM accounts a WHERE a.admin = 1 AND a.id <> ?', params: [but] });

  const PASSKEY = ['id', 'name', 'public_key', 'credential', 'counter', 'device_type', 'backed_up', 'transports', 'aaguid', 'created'] as const;
  const save = (account: string, row: Row, when: Required<Statement>): Statement => ({
    sql: `INSERT INTO passkeys (account, ${PASSKEY.join(', ')}) SELECT ?, ${PASSKEY.map(() => '?').join(', ')} WHERE ${when.sql}`,
    params: [account, ...PASSKEY.map((column) => row[column] ?? null), ...when.params],
  });

  return {
    /** Lets one person make an account. The token is shown once, to the admin, who passes it on. */
    async invite(viewer: ViewerId, address: unknown, kind: 'member' | 'guest', asAdmin = false): Promise<{ id: string; token: string; expires: string }> {
      await admin(viewer);
      const to = email(address), token = secret(), id = newId(), expires = time(7 * DAY);
      if (kind !== 'member' && kind !== 'guest') throw new Refusal(422, 'Unknown value.');
      if (asAdmin && kind === 'guest') throw new Refusal(422, 'A guest cannot be an admin.');
      const hashed = await hash(token);
      const done = await act(viewer!, { action: 'invitation.create', subject: id, detail: asAdmin ? 'admin' : kind, ...(asAdmin && { tell: everyAdmin(viewer!) }) }, all(isAdmin(viewer), free(to)), (mark) => [
        // A new invitation replaces the old one for the same address.
        { sql: `DELETE FROM invitations WHERE email = ? AND account IS NULL AND used IS NULL AND ${mark.sql}`, params: [to, ...mark.params] },
        { sql: `INSERT INTO invitations (id, hash, email, kind, admin, actor, created, expires) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${mark.sql}`, params: [id, hashed, to, kind, asAdmin ? 1 : 0, viewer, time(), expires, ...mark.params] },
      ]);
      // The role may have ended meanwhile, which is another reason.
      if (!done) await admin(viewer);
      if (!done) throw new Refusal(422, 'This address already has an account.');
      return { id, token, expires };
    },

    /** For someone who lost every passkey. Their passkeys and sessions end when the link is used. */
    async reset(viewer: ViewerId, account: string): Promise<{ id: string; token: string; expires: string }> {
      await admin(viewer);
      const token = secret(), hashed = await hash(token), id = newId(), expires = time(DAY);
      const fits = { sql: 'EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.disabled = 0 AND x.email IS NOT NULL)', params: [account] };
      const done = await act(viewer!, { action: 'account.reset', subject: account, tell: { sql: 'SELECT a.id FROM accounts a WHERE a.id = ? OR (a.admin = 1 AND a.id <> ?)', params: [account, viewer] } }, all(isAdmin(viewer), fits), (mark) => [
        { sql: `DELETE FROM invitations WHERE account = ? AND used IS NULL AND ${mark.sql}`, params: [account, ...mark.params] },
        { sql: `INSERT INTO invitations (id, hash, email, name, kind, account, actor, created, expires) SELECT ?, ?, x.email, x.name, x.kind, x.id, ?, ?, ? FROM accounts x WHERE x.id = ? AND ${mark.sql}`, params: [id, hashed, viewer, time(), expires, account, ...mark.params] },
      ]);
      if (!done) throw new Refusal(404, 'Not found.');
      return { id, token, expires };
    },

    async invitations(viewer: ViewerId): Promise<Invitation[]> {
      await admin(viewer);
      const allowed = isAdmin(viewer);
      return db.query(`SELECT id, email, kind, admin, CASE WHEN account IS NULL THEN 0 ELSE 1 END AS reset, created, expires FROM invitations WHERE hash IS NOT NULL AND used IS NULL AND expires > ? AND ${allowed.sql} ORDER BY created DESC, id LIMIT 100`, [time(), ...allowed.params]);
    },

    async withdraw(viewer: ViewerId, id: string): Promise<void> {
      await admin(viewer);
      const open = { sql: 'EXISTS (SELECT 1 FROM invitations i WHERE i.id = ? AND i.hash IS NOT NULL AND i.used IS NULL)', params: [id] };
      if (!(await act(viewer!, { action: 'invitation.withdraw', subject: id }, all(isAdmin(viewer), open), (mark) => [{ sql: `DELETE FROM invitations WHERE id = ? AND ${mark.sql}`, params: [id, ...mark.params] }]))) throw new Refusal(404, 'Not found.');
    },

    /** Checks an invitation against the address it was made for. The claim it gives lasts ten minutes, for one passkey. */
    async open(token: string, address: string, name?: string): Promise<string> {
      const hashed = await hash(token), claim = secret(), now = time();
      const [row] = await db.query<{ id: string; email: string; account: string | null }>('SELECT id, email, account FROM invitations WHERE hash = ? AND used IS NULL AND expires > ? AND tries < ?', [hashed, now, TRIES]);
      if (!row) throw ended();
      if (row.email !== email(address)) {
        await db.batch([{ sql: 'UPDATE invitations SET tries = tries + 1 WHERE id = ?', params: [row.id] }]);
        throw ended();
      }
      const [done] = await db.batch([{
        sql: 'UPDATE invitations SET claim = ?, claim_expires = ?, name = CASE WHEN account IS NULL THEN ? ELSE name END WHERE id = ? AND used IS NULL AND tries < ?',
        params: [await hash(claim), time(CLAIM), row.account ? null : person(name), row.id, TRIES],
      }]);
      if (!done) throw ended();
      return claim;
    },

    /** Makes the first admin. It works only while there is no account at all, with the secret set by whoever runs the site. */
    async setup(expected: string | undefined, given: string, address: string, name: string): Promise<string> {
      // Hashes have one length, so comparing them does not tell how much of the secret was right.
      if (!expected || expected.length < 16 || (await hash(given)) !== (await hash(expected))) throw ended();
      const to = email(address), who = person(name), claim = secret();
      const [done] = await db.batch([{
        sql: `INSERT INTO invitations (id, email, name, kind, admin, actor, created, expires, claim, claim_expires) SELECT ?, ?, ?, 'member', 1, 'setup', ?, ?, ?, ? WHERE ${none.sql}`,
        params: [newId(), to, who, time(), time(CLAIM), await hash(claim), time(CLAIM)],
      }]);
      if (!done) throw ended();
      return claim;
    },

    /** Uses up one recovery code. It lets its owner register a new passkey, and nothing else. */
    async recover(address: string, text: string): Promise<string> {
      const to = email(address), hashed = await hash(plainCode(text)), claim = secret(), claimHash = await hash(claim), id = newId();
      const owned = { sql: 'EXISTS (SELECT 1 FROM codes c JOIN accounts x ON x.id = c.account WHERE c.hash = ? AND x.email = ? AND x.disabled = 0)', params: [hashed, to] };
      const [row] = await db.query<{ account: string }>('SELECT c.account FROM codes c JOIN accounts x ON x.id = c.account WHERE c.hash = ? AND x.email = ? AND x.disabled = 0', owned.params);
      if (!row) throw ended();
      const done = await act(row.account, { action: 'account.recover', subject: row.account, tell: { sql: 'SELECT ? AS id', params: [row.account] } }, owned, (mark) => [
        { sql: `DELETE FROM codes WHERE hash = ? AND ${mark.sql}`, params: [hashed, ...mark.params] },
        {
          sql: `INSERT INTO invitations (id, email, name, kind, account, actor, created, expires, claim, claim_expires) SELECT ?, x.email, x.name, x.kind, x.id, x.id, ?, ?, ?, ? FROM accounts x WHERE x.id = ? AND ${mark.sql}`,
          params: [id, time(), time(CLAIM), claimHash, time(CLAIM), row.account, ...mark.params],
        },
      ]);
      if (!done) throw ended();
      return claim;
    },

    async claimed(claim: string | undefined): Promise<Claim | undefined> {
      if (!claim) return undefined;
      return (await db.query<Claim>('SELECT id, name, email FROM invitations WHERE claim = ? AND claim_expires > ? AND used IS NULL', [await hash(claim), time()]))[0];
    },

    /** The account a claim leads to: the existing one, or the ID of the one to be made. */
    async destination(claim: string | undefined): Promise<{ invitation: string; account: string } | undefined> {
      if (!claim) return undefined;
      const [row] = await db.query<{ id: string; account: string | null }>('SELECT id, account FROM invitations WHERE claim = ? AND claim_expires > ? AND used IS NULL', [await hash(claim), time()]);
      return row && { invitation: row.id, account: row.account ?? newId() };
    },

    /**
     * Uses up the invitation and saves the checked passkey. A new account appears here, and an existing one loses its old
     * passkeys and sessions, every other code, link and claim, and the open invitations and links that it made as an admin:
     * any of them may be in the wrong hands (T11). It is one transaction, so nobody ends up with an account and no way in.
     */
    async finish(claim: string, invitation: string, account: string, passkey: Row): Promise<void> {
      const hashed = await hash(claim), stamp = newId(), entry = newId(), now = time();
      const mine = { sql: 'EXISTS (SELECT 1 FROM invitations i WHERE i.id = ? AND i.stamp = ?)', params: [invitation, stamp] };
      const from = 'FROM invitations i WHERE i.id = ? AND i.stamp = ?';
      const [done] = await db.batch([
        {
          // An invitation ends when its admin leaves, so that a link made earlier does not keep a way in.
          sql: `UPDATE invitations SET used = ?, stamp = ?, claim = NULL WHERE id = ? AND claim = ? AND claim_expires > ? AND used IS NULL
            AND CASE WHEN actor = 'setup' THEN ${none.sql} WHEN actor = account THEN 1 = 1 ELSE EXISTS (SELECT 1 FROM accounts x WHERE x.id = invitations.actor AND x.admin = 1 AND x.disabled = 0) END
            AND CASE WHEN account IS NULL THEN NOT EXISTS (SELECT 1 FROM accounts e WHERE e.email = invitations.email) ELSE account = ? AND EXISTS (SELECT 1 FROM accounts x WHERE x.id = invitations.account AND x.disabled = 0) END`,
          params: [now, stamp, invitation, hashed, now, account],
        },
        { sql: `INSERT INTO accounts (id, name, kind, admin, email, email_verified, created, updated) SELECT ?, i.name, i.kind, i.admin, i.email, 0, ?, ? ${from} AND i.account IS NULL`, params: [account, now, now, invitation, stamp] },
        ...['passkeys', 'sessions', 'codes', 'connections'].map((table) => ({ sql: `DELETE FROM ${table} WHERE account = ? AND ${mine.sql}`, params: [account, ...mine.params] })),
        { sql: `DELETE FROM invitations WHERE (account = ? OR actor = ?) AND used IS NULL AND ${mine.sql}`, params: [account, account, ...mine.params] },
        save(account, passkey, mine),
        { sql: `INSERT INTO audit (id, at, actor, action, subject) SELECT ?, ?, ?, CASE WHEN i.account IS NULL THEN 'account.join' ELSE 'account.passkeys' END, ? ${from}`, params: [entry, now, account, account, invitation, stamp] },
        { sql: `INSERT INTO notices (account, entry) SELECT i.actor, ? ${from} AND EXISTS (SELECT 1 FROM accounts x WHERE x.id = i.actor)`, params: [entry, invitation, stamp] },
        { sql: 'UPDATE invitations SET account = ? WHERE id = ? AND stamp = ?', params: [account, invitation, stamp] },
      ]);
      if (!done) throw ended();
    },

    /** One more passkey for someone who is signed in. They get a notice, in case it was not them. */
    async addPasskey(account: string, passkey: Row): Promise<void> {
      const room = { sql: '(SELECT COUNT(*) FROM passkeys p WHERE p.account = ?) < ?', params: [account, KEYS] };
      if (await act(account, { action: 'passkey.add', subject: account, tell: { sql: 'SELECT ? AS id', params: [account] } }, room, (mark) => [save(account, passkey, mark)])) return;
      throw new Refusal(422, `An account can have ${KEYS} passkeys.`);
    },

    /** Whether a new session may stay. It ends here when its passkey was replaced or its account disabled meanwhile. */
    async keepSession(session: string, credential: string): Promise<boolean> {
      const [ended] = await db.batch([{
        sql: 'DELETE FROM sessions WHERE id = ? AND NOT EXISTS (SELECT 1 FROM passkeys p JOIN accounts x ON x.id = p.account WHERE p.credential = ? AND p.account = sessions.account AND x.disabled = 0)',
        params: [session, credential],
      }]);
      return !ended;
    },

    async passkeys(viewer: ViewerId): Promise<Passkey[]> {
      return db.query('SELECT id, name, created, backed_up FROM passkeys WHERE account = ? ORDER BY created, id', [viewer]);
    },

    /**
     * The last passkey stays, because removing it would lock the person out. Every session but `current` ends: a passkey
     * is often removed because its device was lost.
     */
    async removePasskey(viewer: ViewerId, id: string, current: string): Promise<void> {
      const other = { sql: 'EXISTS (SELECT 1 FROM passkeys p WHERE p.id = ? AND p.account = ?) AND EXISTS (SELECT 1 FROM passkeys o WHERE o.account = ? AND o.id <> ?)', params: [id, viewer, viewer, id] };
      if (await act(viewer ?? '', { action: 'passkey.remove', subject: viewer ?? '' }, other, (mark) => [
        { sql: `DELETE FROM passkeys WHERE id = ? AND ${mark.sql}`, params: [id, ...mark.params] },
        { sql: `DELETE FROM sessions WHERE account = ? AND id <> ? AND ${mark.sql}`, params: [viewer, current, ...mark.params] },
      ])) return;
      if ((await db.query('SELECT 1 FROM passkeys WHERE id = ? AND account = ?', [id, viewer])).length) throw new Refusal(422, 'Add another passkey before you remove the last one.');
      throw new Refusal(404, 'Not found.');
    },

    /** New recovery codes. The old ones stop working. They are shown once: only their hashes are kept. */
    async renewCodes(viewer: ViewerId): Promise<string[]> {
      const made = Array.from({ length: CODES }, code), hashes = await Promise.all(made.map((x) => hash(plainCode(x))));
      const active = { sql: 'EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.disabled = 0)', params: [viewer] };
      const done = await act(viewer ?? '', { action: 'account.codes', subject: viewer ?? '' }, active, (mark) => [
        { sql: `DELETE FROM codes WHERE account = ? AND ${mark.sql}`, params: [viewer, ...mark.params] },
        ...hashes.map((h) => ({ sql: `INSERT INTO codes (hash, account) SELECT ?, ? WHERE ${mark.sql}`, params: [h, viewer, ...mark.params] })),
      ]);
      if (!done) throw new Refusal(404, 'Not found.');
      return made;
    },
    async codesLeft(viewer: ViewerId): Promise<number> {
      return (await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM codes WHERE account = ?', [viewer]))[0].n;
    },

    async endOtherSessions(viewer: ViewerId, current: string): Promise<number> {
      return (await db.batch([{ sql: 'DELETE FROM sessions WHERE account = ? AND id <> ?', params: [viewer, current] }]))[0];
    },
    /** Who this is, if the account may be used now. */
    async active(account: string): Promise<Person | undefined> {
      return (await db.query<Person>('SELECT id, name, email, kind, admin FROM accounts WHERE id = ? AND disabled = 0', [account]))[0];
    },

    /** Counts an attempt, and refuses it above the limit. Waiting always helps: nothing is locked for good. */
    async attempt(key: string, most: number, seconds: number): Promise<void> {
      const now = time();
      const [row] = await db.query<{ count: number }>(
        `INSERT INTO attempts (key, count, resets) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET count = CASE WHEN attempts.resets <= ? THEN 1 ELSE attempts.count + 1 END, resets = CASE WHEN attempts.resets <= ? THEN excluded.resets ELSE attempts.resets END RETURNING count`,
        [await hash(key), time(seconds * 1000), now, now],
      );
      if (row.count > most) throw tooMany();
    },
    /** Refuses when `most` attempts were counted, without counting this one. */
    async spent(key: string, most: number): Promise<void> {
      if ((await db.query('SELECT 1 FROM attempts WHERE key = ? AND count >= ? AND resets > ?', [await hash(key), most, time()])).length) throw tooMany();
    },
    /** Removes what has expired. Runs after a sign-in, so no timer is needed. */
    async tidy(): Promise<void> {
      const now = time();
      await db.batch([
        { sql: 'DELETE FROM attempts WHERE resets < ?', params: [now] }, { sql: 'DELETE FROM challenges WHERE expires < ?', params: [now] },
        { sql: 'DELETE FROM sessions WHERE expires < ?', params: [now] }, { sql: 'DELETE FROM connections WHERE expires < ?', params: [now] },
        // A refresh token this old would have expired by itself.
        { sql: 'DELETE FROM spent WHERE at < ?', params: [time(-30 * DAY)] }, { sql: 'DELETE FROM invitations WHERE expires < ?', params: [time(-30 * DAY)] },
        // What assistants read is worth knowing for a while only (T38). Who connected one, and what it changed, stays.
        { sql: "DELETE FROM audit WHERE at < ? AND action LIKE 'assistant.%' AND action NOT IN ('assistant.connect', 'assistant.disconnect', 'assistant.create', 'assistant.update')", params: [time(-90 * DAY)] },
      ]);
    },
  };
}
export type Members = ReturnType<typeof members>;
