import { createHash } from 'node:crypto';
import { BACK, CLAUDE, ORIGIN, type Site, type Who } from './site';

export const NOW = '2026-07-28', RESOURCE = `${ORIGIN}/api/mcp`, VERIFIER = 'a-secret-that-only-the-assistant-knows-0123456789';
export const challenge = (verifier = VERIFIER) => createHash('sha256').update(verifier).digest('base64url');
export const question = (more: Record<string, string> = {}) => ({ client_id: CLAUDE, redirect_uri: BACK, response_type: 'code', code_challenge: challenge(), code_challenge_method: 'S256', scope: 'read draft', state: 'state-1', resource: RESOURCE, ...more });

/** An assistant that connects and calls tools the way Claude and ChatGPT do. */
export function assistant({ app, call }: Pick<Site, 'app' | 'call'>) {
  const self = {
    allow: async (who: Who, { drafts = true, ask = question() }: { drafts?: boolean; ask?: Record<string, string> } = {}) => call(who, 'POST', '/connect', { ask, allow: true, drafts }),
    async post(path: string, body: string, headers: Record<string, string>) {
      const res = await app.request(`${ORIGIN}/api${path}`, { method: 'POST', body, headers }), text = await res.text();
      return { status: res.status, text, body: (text ? JSON.parse(text) : undefined) as any, headers: res.headers };
    },
    form: (path: string, given: Record<string, string>) => self.post(path, new URLSearchParams(given).toString(), { 'content-type': 'application/x-www-form-urlencoded' }),
    exchange: (code: string, more: Record<string, string> = {}) => self.form('/token', { grant_type: 'authorization_code', code, redirect_uri: BACK, client_id: CLAUDE, code_verifier: VERIFIER, resource: RESOURCE, ...more }),
    renew: (refresh_token: string, more: Record<string, string> = {}) => self.form('/token', { grant_type: 'refresh_token', refresh_token, client_id: CLAUDE, ...more }),
    /** The whole way: yes, code, tokens. */
    async connect(who: Who, drafts = true): Promise<{ access: string; refresh: string }> {
      const said = await self.allow(who, { drafts }), code = new URL(said.body.to).searchParams.get('code')!, made = await self.exchange(code);
      return { access: made.body.access_token, refresh: made.body.refresh_token };
    },
    /** One request of the current protocol. */
    ask(token: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
      return self.post('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': NOW, 'io.modelcontextprotocol/clientCapabilities': {} } } }), {
        'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, 'mcp-protocol-version': NOW, 'mcp-method': method, ...(typeof params.name === 'string' && { 'mcp-name': params.name }), ...headers,
      });
    },
    async use(token: string, name: string, args: Record<string, unknown> = {}) {
      const res = await self.ask(token, 'tools/call', { name, arguments: args }), result = res.body?.result;
      return { status: res.status, text: res.text, failed: result?.isError as boolean | undefined, says: result?.content?.[0]?.text as string | undefined, out: result?.structuredContent };
    },
  };
  return self;
}
