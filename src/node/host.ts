import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { createApp } from '../shared/app';
import { backup } from '../shared/backup';
import { seal } from '../shared/seal';
import { disk } from './disk';
import { pages } from './pages';
import { sqlite } from './sqlite';

export interface Settings {
  ORIGIN?: string; AUTH_SECRET?: string; SETUP_SECRET?: string; ASSISTANTS?: string; CLOSED?: string;
  /** The folder for the database and the files. */ DATA?: string;
  /** Another folder, best on another disk, and the key that closes what goes into it. */ BACKUPS?: string; BACKUP_KEY?: string;
  /** Room for all files together, in GB. */ FILES_GB?: string;
  PORT?: string; HOST?: string;
  /** How many proxies stand in front. Each one adds the address of its caller to `X-Forwarded-For`. */ PROXIES?: string;
}
/** Where the parts of the app are. */
export interface Parts { app: string; migrations: string }

const MINUTE = 60_000;
class Unready extends Error {}
export const isUnready = (e: unknown): e is Error => e instanceof Unready;

function checked(env: Settings) {
  const proxies = Number(env.PROXIES ?? 0), port = Number(env.PORT ?? 8787), gigabytes = Number(env.FILES_GB ?? 50), data = env.DATA || 'data';
  if (!env.ORIGIN || !URL.canParse(env.ORIGIN) || !/^https?:$/.test(new URL(env.ORIGIN).protocol)) throw new Unready('Set ORIGIN to the address that people open, such as https://docs.example.com');
  const { protocol, hostname } = new URL(env.ORIGIN);
  if (protocol === 'http:' && hostname !== 'localhost') throw new Unready('ORIGIN must start with https://, because browsers allow passkeys only there. Only http://localhost works without it.');
  if ((env.AUTH_SECRET ?? '').length < 32) throw new Unready('Set AUTH_SECRET to at least 32 characters. Make one with: openssl rand -base64 32');
  if (!Number.isInteger(proxies) || proxies < 0 || proxies > 10) throw new Unready('PROXIES must be a number, such as 1 for one proxy in front.');
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Unready('PORT must be a number.');
  if (!(gigabytes > 0) || !Number.isFinite(gigabytes)) throw new Unready('FILES_GB must be a number, such as 50.');
  if (!!env.BACKUPS !== !!env.BACKUP_KEY) throw new Unready('Set BACKUPS and BACKUP_KEY together, or neither.');
  return { proxies, port, data, room: Math.floor(gigabytes * 1024 ** 3) };
}

function open(data: string, parts: Parts) {
  mkdirSync(join(data, 'files'), { recursive: true, mode: 0o700 });
  const store = sqlite(join(data, 'site.db'));
  try { store.migrate(parts.migrations); } catch (e) { store.close(); throw e; }
  return store;
}

/** Fills an empty site from the folder that `npm run restore` wrote. */
export function load(env: Settings, parts: Parts, from: string) {
  const { data } = checked(env), sql = join(from, 'restore.sql');
  if (!existsSync(sql)) throw new Unready(`There is no restore.sql in ${from}.`);
  if (existsSync(join(data, 'site.db'))) throw new Unready(`${data} already holds a site. Give the name of a new folder in DATA.`);
  const store = open(data, parts);
  try {
    store.fill(readFileSync(sql, 'utf8'));
    if (existsSync(join(from, 'files'))) cpSync(join(from, 'files'), join(data, 'files'), { recursive: true });
  } finally { store.close(); }
}

/** Serves one site from one folder, on any computer with Node. Something in front of it adds HTTPS. */
export async function start(env: Settings, parts: Parts) {
  const { proxies, port, data, room } = checked(env), key = env.BACKUPS ? await seal(env.BACKUP_KEY!) : undefined, show = pages(parts.app);
  const store = open(data, parts), files = disk(join(data, 'files')), callers = new WeakMap<Request, string | undefined>();
  const app = createApp({
    db: store.db, files, origin: env.ORIGIN, secret: env.AUTH_SECRET, setup: env.SETUP_SECRET || undefined,
    assistants: env.ASSISTANTS?.split(' ').filter(Boolean), backups: !!key, room, closed: !!env.CLOSED, caller: (r) => callers.get(r),
  });

  const answer = getRequestListener(async (request, { incoming }) => {
    const { pathname } = new URL(request.url);
    if (!/^\/(api(\/|$)|\.well-known\/oauth-)/.test(pathname)) return show(request);
    // A caller can write anything into this header. Only what the own proxies added at the end is true.
    const said = request.headers.get('x-forwarded-for')?.split(',').map((x) => x.trim()) ?? [];
    callers.set(request, (proxies ? said.at(-proxies) : undefined) || incoming.socket.remoteAddress);
    return app.fetch(request);
  }, { overrideGlobalObjects: false });
  // Sending a large file over a slow line may take long. The start of a request may not.
  const server = createServer({ requestTimeout: 30 * MINUTE, headersTimeout: 30_000 }, (req, res) => void answer(req, res));

  let ended = false, running: Promise<void> | undefined;
  // A restored site is not worth keeping before someone has checked it.
  const turn = key && !env.CLOSED ? backup(store.db, files, disk(env.BACKUPS!), key) : undefined;
  if (env.BACKUPS) mkdirSync(env.BACKUPS, { recursive: true, mode: 0o700 });
  /** Works until nothing is left, one small piece at a time, so people do not wait for it. */
  const work = async () => { try { while (!ended && await turn!()) await new Promise((next) => setImmediate(next)); } catch (e) { console.error(e); } };
  const tick = () => { running ??= work().finally(() => { running = undefined; }); };
  const timer = turn && setInterval(tick, MINUTE);

  await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(port, env.HOST || undefined, done); }).catch((e) => { clearInterval(timer); store.close(); throw e; });
  if (turn) tick();
  return {
    port: (server.address() as AddressInfo).port,
    /** Lets requests under way finish, then closes the database. */
    async close() {
      ended = true;
      clearInterval(timer);
      const late = setTimeout(() => server.closeAllConnections(), 8000);
      await new Promise((done) => { server.close(done); server.closeIdleConnections(); });
      clearTimeout(late);
      await running;
      store.close();
    },
  };
}
