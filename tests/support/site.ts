import { createApp } from '../../src/shared/app';
import { memory } from '../../src/shared/pace';
import { drawer } from './files';
import type { Db, FileStore } from '../../src/shared/ports';
import { sqlite } from './sqlite';

export const ORIGIN = 'https://docs.example.com';
export const SECRET = 'a-secret-only-for-these-tests-0123456789';
/** What two assistants say about themselves. */
export const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata', LOCAL = 'https://claude.ai/oauth/claude-code-client-metadata', BACK = 'https://claude.ai/api/mcp/auth_callback';
export const DOCUMENTS: Record<string, object> = {
  [CLAUDE]: { client_id: CLAUDE, client_name: 'Claude', redirect_uris: [BACK] },
  [LOCAL]: { client_id: LOCAL, client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'] },
};
/** The answer of the internet, which a test can change. */
export const net = { get: async (url: string): Promise<Response> => (DOCUMENTS[url] ? Response.json(DOCUMENTS[url]) : new Response('', { status: 404 })) };
export const PEOPLE = ['ana', 'olu', 'eli', 'vic', 'mia', 'gus', 'dan'] as const;
export type Who = typeof PEOPLE[number] | null;

/** The real API on a database in memory. ana: admin. olu, eli, vic: owner, editor and viewer of one team. mia: member elsewhere. gus: guest. dan: disabled. */
export async function site<T extends Db = ReturnType<typeof sqlite>>(db = sqlite() as Db as T, store?: FileStore) {
  let ahead = 0;
  const files = drawer(), app = createApp({ db, files: store ?? files, pace: memory(() => Date.now() + ahead), origin: ORIGIN, secret: SECRET, outside: (url) => net.get(url) }), cookies = new Map<string, string>();
  const later = new Date(Date.now() + 86_400_000).toISOString(), now = new Date().toISOString();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  for (const who of PEOPLE) {
    const token = `session-token-of-${who}`, signature = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token))).toString('base64');
    cookies.set(who, `__Host-superstack.session_token=${encodeURIComponent(`${token}.${signature}`)}`);
    await db.batch([
      { sql: 'INSERT INTO accounts (id, name, kind, admin, disabled, email, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', params: [who, who, who === 'gus' ? 'guest' : 'member', who === 'ana' ? 1 : 0, who === 'dan' ? 1 : 0, `${who}@example.com`, now, now] },
      { sql: 'INSERT INTO sessions (id, account, token, expires, created, updated) VALUES (?, ?, ?, ?, ?, ?)', params: [who, who, token, later, now, now] },
    ]);
  }
  /** Sends one request, as a browser on this site would. */
  const send = (who: Who, method: string, path: string, body?: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) => app.request(`${ORIGIN}/api${path}`, {
    method, body, headers: { ...(method !== 'GET' && { origin: ORIGIN, 'content-type': 'application/json' }), ...(who && { cookie: cookies.get(who)! }), ...headers },
  });
  async function call(who: Who, method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const res = await send(who, method, path, body === undefined ? undefined : JSON.stringify(body), headers), text = await res.text();
    return { status: res.status, text, body: text && JSON.parse(text), cache: res.headers.get('cache-control') };
  }
  /** Uploads a file for a page. */
  async function upload(who: Who, page: string, name: string, bytes: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) {
    const res = await send(who, 'POST', `/pages/${page}/files?name=${encodeURIComponent(name)}`, bytes, { 'content-type': 'application/octet-stream', 'content-length': `${bytes.length}`, ...headers });
    return { status: res.status, body: await res.json() as { id: string; kind: string; name: string; error?: string } };
  }
  return { /** Starts a new minute for the limits on requests. */ minute: () => { ahead += 60_000; }, db, app, send, call, files, upload, cookies };
}
export type Site = Awaited<ReturnType<typeof site<ReturnType<typeof sqlite>>>>;
