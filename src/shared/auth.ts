import { passkey } from '@better-auth/passkey';
import { createAdapterFactory } from '@better-auth/core/db/adapter';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { betterAuth } from 'better-auth/minimal';
import type { Db, Value } from './ports';
import { during, members, type Members, type Row } from './members';
import { Refusal } from './refusal';

/** What a deployment gives. `origin` is the one address people use, such as https://docs.example.com. */
export interface Settings { origin: string; secret: string }

export const COOKIES = '__Host-superstack';
export const CLAIM = `${COOKIES}.claim`;
export const SESSION = `${COOKIES}.session_token`;
/** Seconds after signing in when someone may change how they sign in. */
export const FRESH = 10 * 60;

/**
 * The parts of Better Auth that can be reached. There are no passwords, no open sign-up and no other way to a session, so
 * a new version cannot add one by itself (T11, T12).
 */
export const PATHS = {
  '/passkey/generate-authenticate-options': 'GET', '/passkey/verify-authentication': 'POST',
  '/passkey/generate-register-options': 'GET', '/passkey/verify-registration': 'POST', '/sign-out': 'POST',
} as const;

export function cookie(headers: Headers | undefined, name: string) {
  for (const part of (headers?.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

interface Where { field: string; value: unknown; operator: string; connector: 'AND' | 'OR' }
const COMPARE: Record<string, string> = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' };

/** Better Auth's storage on our `Db`. It knows only the comparisons Better Auth needs here, and refuses any other. */
function storage(db: Db, savePasskey: (row: Row) => Promise<void>) {
  const name = (text: string) => { if (!/^[a-z_]+$/.test(text)) throw new Error(`Unexpected name: ${text}`); return text; };
  const value = (x: unknown): Value => (x === undefined ? null : typeof x === 'boolean' ? Number(x) : x instanceof Date ? x.toISOString() : x as Value);
  const filter = (where: Where[] = []) => {
    const params: Value[] = [];
    const sql = where.map(({ field, value: x, operator, connector }, i) => {
      const join = i ? ` ${connector === 'OR' ? 'OR' : 'AND'} ` : '';
      if (operator === 'in' && Array.isArray(x)) { params.push(...x.map(value)); return `${join}${name(field)} IN (${x.map(() => '?').join(', ') || 'NULL'})`; }
      if (!COMPARE[operator]) throw new Error(`Unexpected comparison: ${operator}`);
      if (x === null) return `${join}${name(field)} IS ${operator === 'ne' ? 'NOT ' : ''}NULL`;
      params.push(value(x));
      return `${join}${name(field)} ${COMPARE[operator]} ?`;
    }).join('');
    return { sql: sql ? ` WHERE ${sql}` : '', params };
  };
  const set = (update: Row) => ({ sql: Object.keys(update).map((k) => `${name(k)} = ?`).join(', '), params: Object.values(update).map(value) });
  return createAdapterFactory({
    config: { adapterId: 'superstack', supportsDates: false, supportsBooleans: false, supportsJSON: false, transaction: false },
    adapter: ({ getFieldName }) => ({
      async create({ model, data }) {
        if (model === 'passkeys') { await savePasskey(data as Row); return data; }
        // People come in through an invitation only.
        if (model !== 'sessions' && model !== 'challenges') throw new Error(`Unexpected record: ${model}`);
        const keys = Object.keys(data);
        await db.batch([{ sql: `INSERT INTO ${model} (${keys.map(name).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, params: Object.values(data).map(value) }]);
        return data;
      },
      async findOne({ model, where }) {
        const w = filter(where as Where[]);
        return (await db.query<never>(`SELECT * FROM ${name(model)}${w.sql} LIMIT 1`, w.params))[0] ?? null;
      },
      async findMany({ model, where, limit, sortBy, offset }) {
        // Signing out asks for accounts at other sign-in providers. There are none, and no table for them.
        if (model === 'account') return [];
        const w = filter(where as Where[]), order = sortBy ? ` ORDER BY ${name(getFieldName({ model, field: sortBy.field }))} ${sortBy.direction === 'desc' ? 'DESC' : 'ASC'}` : '';
        return db.query<never>(`SELECT * FROM ${name(model)}${w.sql}${order} LIMIT ? OFFSET ?`, [...w.params, limit ?? 100, offset ?? 0]);
      },
      async update({ model, where, update }) {
        const w = filter(where as Where[]), u = set(update as Row);
        return (await db.query<never>(`UPDATE ${name(model)} SET ${u.sql}${w.sql} RETURNING *`, [...u.params, ...w.params]))[0] ?? null;
      },
      async updateMany({ model, where, update }) {
        const w = filter(where as Where[]), u = set(update as Row);
        return (await db.batch([{ sql: `UPDATE ${name(model)} SET ${u.sql}${w.sql}`, params: [...u.params, ...w.params] }]))[0];
      },
      async delete({ model, where }) {
        const w = filter(where as Where[]);
        await db.batch([{ sql: `DELETE FROM ${name(model)}${w.sql}`, params: w.params }]);
      },
      async deleteMany({ model, where }) {
        const w = filter(where as Where[]);
        return (await db.batch([{ sql: `DELETE FROM ${name(model)}${w.sql}`, params: w.params }]))[0];
      },
      // One statement, so that two requests cannot both use one challenge.
      async consumeOne({ model, where }) {
        const w = filter(where as Where[]);
        return (await db.query<never>(`DELETE FROM ${name(model)}${w.sql} RETURNING *`, w.params))[0] ?? null;
      },
      async count({ model, where }) {
        const w = filter(where as Where[]);
        return (await db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${name(model)}${w.sql}`, w.params))[0].n;
      },
    }),
  });
}

export function signIn(db: Db, people: Pick<Members, 'active' | 'claimed' | 'destination' | 'finish' | 'keepSession'>, { origin, secret }: Settings) {
  const url = new URL(origin);
  /** How to save each passkey that was checked, by credential: with a claim, or with the session that asked. */
  const saving = new Map<string, (row: Row) => Promise<void>>();
  const refuse = (e: unknown) => { throw e instanceof Refusal ? new APIError(e.status === 404 ? 'NOT_FOUND' : e.status === 401 ? 'UNAUTHORIZED' : 'UNPROCESSABLE_ENTITY', { message: e.message }) : e; };
  return betterAuth({
    appName: 'Super Stack', baseURL: url.origin, basePath: '/api/auth', secret, trustedOrigins: [url.origin],
    telemetry: { enabled: false },
    // Our own limits count in the database, because each Worker instance has its own memory.
    rateLimit: { enabled: false },
    logger: { level: 'error' },
    database: storage(db, async (row) => {
      const save = saving.get(String(row.credential));
      saving.delete(String(row.credential));
      if (!save) throw new Error('A passkey that was not checked.');
      await save(row).catch(refuse);
    }),
    user: { modelName: 'accounts', fields: { emailVerified: 'email_verified', createdAt: 'created', updatedAt: 'updated' } },
    session: {
      modelName: 'sessions', fields: { userId: 'account', expiresAt: 'expires', createdAt: 'created', updatedAt: 'updated', ipAddress: 'address', userAgent: 'agent' },
      expiresIn: 7 * 86_400, updateAge: 86_400, freshAge: FRESH, cookieCache: { enabled: false },
    },
    verification: { modelName: 'challenges', fields: { expiresAt: 'expires', createdAt: 'created', updatedAt: 'updated' }, storeIdentifier: 'hashed' },
    databaseHooks: { session: { create: { before: async (session) => { if (!(await people.active(session.userId))) throw new APIError('UNAUTHORIZED', { message: 'This account cannot sign in.' }); } } } },
    advanced: {
      database: { generateId: () => crypto.randomUUID().replaceAll('-', '') },
      // `__Host-` needs Secure, the path `/` and no domain, so another site on a parent domain cannot set these.
      cookiePrefix: COOKIES, useSecureCookies: false, defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: 'strict', path: '/' },
      ipAddress: { disableIpTracking: true },
    },
    plugins: [passkey({
      rpID: url.hostname, rpName: 'Super Stack', origin: url.origin,
      // Without the PIN, fingerprint or face, a passkey is one factor only.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      registration: {
        requireSession: false,
        resolveUser: async ({ ctx }) => {
          const claim = await people.claimed(cookie(ctx.headers, CLAIM));
          if (!claim) throw new APIError('UNAUTHORIZED', { message: 'Sign in first.' });
          return { id: claim.id, name: claim.email, displayName: claim.name };
        },
        afterVerification: async ({ ctx, user, verification }) => {
          const claim = cookie(ctx.headers, CLAIM), credential = verification.registrationInfo!.credential.id;
          if (!claim) {
            const now = await getSessionFromCtx(ctx);
            if (!now || now.user.id !== user.id) throw new APIError('UNAUTHORIZED', { message: 'Sign in first.' });
            saving.set(credential, (row) => members(during(db, now.user.id, now.session.id)).addPasskey(now.user.id, row));
            return;
          }
          const to = await people.destination(claim);
          if (!to || to.invitation !== user.id) throw new APIError('NOT_FOUND', { message: 'This link or code has ended.' });
          saving.set(credential, (row) => people.finish(claim, to.invitation, to.account, row));
          return { userId: to.account };
        },
      },
      schema: { passkey: { modelName: 'passkeys', fields: { publicKey: 'public_key', userId: 'account', credentialID: 'credential', deviceType: 'device_type', backedUp: 'backed_up', createdAt: 'created' } } },
    })],
    hooks: {
      // Someone who has just joined or recovered is signed in with the passkey they made.
      after: createAuthMiddleware(async (ctx) => {
        const ended = () => new APIError('UNAUTHORIZED', { message: 'This passkey was replaced. Sign in again.' });
        if (ctx.path === '/passkey/verify-authentication') {
          const made = ctx.context.newSession;
          if (made && !(await people.keepSession(made.session.id, String(ctx.body.response.id)))) throw ended();
          return;
        }
        if (ctx.path !== '/passkey/verify-registration' || !cookie(ctx.headers, CLAIM)) return;
        const made = ctx.context.returned as { userId?: string; credentialID?: string } | undefined;
        if (!made?.userId) return;
        const user = await ctx.context.internalAdapter.findUserById(made.userId), session = user && await ctx.context.internalAdapter.createSession(user.id);
        if (!user || !session) return;
        if (!(await people.keepSession(session.id, String(made.credentialID)))) throw ended();
        await setSessionCookie(ctx, { session, user });
      }),
    },
  });
}
