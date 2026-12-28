import type { Context, Hono } from 'hono';
import type { Asking } from './answers';
import { readClient, type Client, type Outside } from './clients';
import { LASTS, type Connections } from './connections';
import { Refusal } from './refusal';

type Input = Record<string, unknown>;
export const SCOPES = ['read', 'draft'];
const scopeOf = (drafts: boolean) => (drafts ? 'read draft' : 'read');

interface Connect {
  /** The address of this site, which is also the name of its sign-in server. */ site: string;
  /** The address that tokens work for. */ resource: string;
  hosts: readonly string[]; outside: Outside; tokens: Connections;
  /** Refuses a visitor. With `fresh`, also a session that is older than ten minutes. */
  member: (c: Context, fresh?: boolean) => Promise<{ who: string; connections: Connections }>;
  body: (c: Context) => Promise<Input>;
  /** Counts a request whose token is not valid. */ stranger: (c: Context) => Promise<void>;
  /** The text of a request, up to a limit. */ read: (request: Request, most: number) => Promise<string>;
}

/** Public facts for an assistant: where it signs in, and what it can ask for (RFC 9728 and RFC 8414). */
export function discovery(all: Hono, { site, resource }: Pick<Connect, 'site' | 'resource'>) {
  const about = { resource, authorization_servers: [site], scopes_supported: SCOPES, bearer_methods_supported: ['header'], resource_name: 'Super Stack' };
  all.get('/.well-known/oauth-protected-resource', (c) => c.json(about));
  all.get(`/.well-known/oauth-protected-resource${new URL(resource).pathname}`, (c) => c.json(about));
  all.get('/.well-known/oauth-authorization-server', (c) => c.json({
    issuer: site, authorization_endpoint: `${site}/connect`, token_endpoint: `${site}/api/token`, revocation_endpoint: `${site}/api/revoke`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'],
    scopes_supported: [...SCOPES, 'offline_access'], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
  }));
}

/**
 * Where an assistant changes its code and its refresh token for new tokens. It is not a browser and sends no cookie, so
 * these come before the check that a request is from this site.
 */
export function tokenApi(app: Hono, { resource, tokens, read, stranger }: Connect) {
  const form = async (c: Context) => {
    if (!/^application\/x-www-form-urlencoded\b/i.test(c.req.header('content-type') ?? '')) return undefined;
    const given = new URLSearchParams(await read(c.req.raw, 16 * 1024)), names = [...given.keys()];
    return names.length === new Set(names).size ? given : undefined;
  };
  const no = (c: Context, error: string) => c.json({ error }, 400);
  app.post('/token', async (c) => {
    const given = await form(c), client = given?.get('client_id');
    if (!given || !client) return no(c, 'invalid_request');
    if ((given.get('resource') ?? resource) !== resource) return no(c, 'invalid_target');
    const kind = given.get('grant_type');
    let made;
    if (kind === 'authorization_code') {
      const code = given.get('code'), redirect = given.get('redirect_uri'), verifier = given.get('code_verifier');
      if (!code || !redirect || !verifier) return no(c, 'invalid_request');
      made = await tokens.exchange(code, client, redirect, await challengeOf(verifier));
    } else if (kind === 'refresh_token') {
      const refresh = given.get('refresh_token');
      if (!refresh) return no(c, 'invalid_request');
      made = await tokens.renew(refresh, client);
    } else return no(c, 'unsupported_grant_type');
    if (!made) { await stranger(c); return no(c, 'invalid_grant'); }
    return c.json({ access_token: made.access, token_type: 'Bearer', expires_in: LASTS, refresh_token: made.refresh, scope: scopeOf(made.drafts) });
  });
  app.post('/revoke', async (c) => {
    const token = (await form(c))?.get('token');
    if (!token) return no(c, 'invalid_request');
    await tokens.revoke(token);
    return c.json({});
  });
}
/** What an assistant sends first, made from the secret that it shows later (PKCE). */
export async function challengeOf(verifier: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** The questions of the screen where a person allows an assistant, and the list in their account. */
export function connectApi(app: Hono, { site, resource, hosts, outside, tokens, member, body }: Connect) {
  const given = (ask: Input, name: string) => { const value = ask[name]; return typeof value === 'string' && value.length <= 2000 ? value : ''; };
  /** The way back, with an answer for the assistant. The browser never puts this address together. */
  const leads = (client: Client, ask: Input, answer: Record<string, string>) => {
    const to = new URL(client.back), state = given(ask, 'state');
    for (const [name, value] of Object.entries({ ...answer, ...(state && { state }), iss: site })) to.searchParams.set(name, value);
    return to.href;
  };
  async function check(ask: Input): Promise<{ client: Client; drafts: boolean; wrong?: string }> {
    const client = await readClient(given(ask, 'client_id'), given(ask, 'redirect_uri'), hosts, outside);
    const wrong = given(ask, 'response_type') !== 'code' ? 'unsupported_response_type'
      : given(ask, 'code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(given(ask, 'code_challenge')) ? 'invalid_request'
        : (given(ask, 'resource') || resource) !== resource ? 'invalid_target' : undefined;
    const scopes = given(ask, 'scope').split(' ').filter(Boolean);
    return { client, wrong, drafts: !scopes.length || scopes.includes('draft') };
  }

  // The visitor signs in first, so only people of this site can make the server read a document.
  app.get('/connect', async (c) => {
    await member(c);
    const ask = c.req.query(), { client, drafts, wrong } = await check(ask);
    if (wrong) return c.json({ to: leads(client, ask, { error: wrong }), name: client.name });
    return c.json({ name: client.name, host: client.host, back: new URL(client.back).host, local: client.local, drafts } satisfies Asking);
  });
  // This opens a new way into the account, so an old session is not enough (T14).
  app.post('/connect', async (c) => {
    await member(c);
    const { ask, allow, drafts } = await body(c), asked = (ask && typeof ask === 'object' ? ask : {}) as Input;
    const { who, connections } = await member(c, allow === true), found = await check(asked), { client } = found;
    if (found.wrong) return c.json({ to: leads(client, asked, { error: found.wrong }) });
    if (allow !== true) return c.json({ to: leads(client, asked, { error: 'access_denied' }) });
    return c.json({ to: leads(client, asked, { code: await connections.allow(who, client, given(asked, 'code_challenge'), found.drafts && drafts === true) }) });
  });
  app.get('/connections', async (c) => c.json({ connections: await tokens.list((await member(c)).who), address: resource }));
  app.delete('/connections/:id', async (c) => {
    const { who, connections } = await member(c), id = c.req.param('id');
    if (!id) throw new Refusal(404, 'Not found.');
    await connections.end(who, id);
    return c.json({ ok: true });
  });
}
