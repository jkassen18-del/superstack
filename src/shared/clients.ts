import { Refusal } from './refusal';

/**
 * Who asks to connect (OFF-151). An assistant is known by the address of a small public document about itself. Only hosts
 * that the deployment names are read, so nobody can make the server open an address of their choice (T42), and nobody can
 * ask people to connect something unknown (T36).
 */
export const HOSTS = ['claude.ai', 'chatgpt.com'];
const MAX_DOCUMENT = 64 * 1024, PATIENCE = 5000;
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

/** Fetches an address outside. It must not follow a redirect. */
export type Outside = (url: string, signal: AbortSignal) => Promise<Response>;
export const outside: Outside = (url, signal) => fetch(url, { redirect: 'manual', signal, headers: { accept: 'application/json' } });

export interface Client { id: string; name: string; host: string; back: string; local: boolean }

const unknown = () => new Refusal(422, 'This site does not accept this assistant.', 'client');
const parsed = (text: string) => (URL.canParse(text) ? new URL(text) : undefined);

/** Reads what arrives, up to a limit, so a large answer costs no memory. */
async function limited(answer: Response) {
  const reader = answer.body?.getReader(), decoder = new TextDecoder();
  let all = '', size = 0;
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    size += part.value.length;
    if (size > MAX_DOCUMENT) { await reader!.cancel(); throw unknown(); }
    all += decoder.decode(part.value, { stream: true });
  }
  return all + decoder.decode();
}

/** The address without its port, for a program on the reader's own computer. It takes any free port when it starts. */
function samePlace(asked: URL, listed: string) {
  const known = parsed(listed);
  if (!known || known.protocol !== 'http:' || known.hostname !== asked.hostname) return false;
  return known.pathname === asked.pathname && known.search === asked.search;
}

/** Checks an assistant and the place that the answer goes to, letter by letter (T35). */
export async function readClient(id: string, redirect: string, hosts: readonly string[], get: Outside): Promise<Client> {
  const at = parsed(id), back = parsed(redirect);
  if (!at || at.protocol !== 'https:' || at.port || at.username || at.password || at.hash || at.search || at.pathname === '/' || at.href !== id || !hosts.includes(at.hostname)) throw unknown();
  if (!back || back.username || back.password || back.hash || redirect.includes('#')) throw unknown();
  const local = back.protocol === 'http:' && LOCAL.includes(back.hostname);
  // The answer goes to the host that the document is from, or to this computer.
  if (!local && (back.protocol !== 'https:' || back.host !== at.host)) throw unknown();
  let about: Record<string, unknown>;
  try {
    const answer = await get(id, AbortSignal.timeout(PATIENCE));
    if (answer.status !== 200) throw unknown();
    about = JSON.parse(await limited(answer)) as Record<string, unknown>;
  } catch { throw new Refusal(422, 'This assistant could not be checked. Try again.', 'client'); }
  const { client_id: self, client_name: called, redirect_uris: places } = about ?? {};
  if (self !== id || !Array.isArray(places)) throw unknown();
  if (!places.some((x) => typeof x === 'string' && (x === redirect || (local && samePlace(back, x))))) throw unknown();
  // Letters that turn or hide text could make the name look like another one.
  const name = typeof called === 'string' ? called.replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, 60) : '';
  return { id, name: name || at.hostname, host: at.hostname, back: redirect, local };
}
