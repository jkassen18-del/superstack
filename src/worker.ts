import { d1, type D1 } from './cloudflare/d1';
import { pace, type RateLimit } from './cloudflare/pace';
import { r2, type R2 } from './cloudflare/r2';
import { createApp } from './shared/app';
import { backup } from './shared/backup';
import { seal } from './shared/seal';

interface Env {
  DB?: D1; FILES?: R2; PACE?: RateLimit; ORIGIN?: string; AUTH_SECRET?: string; SETUP_SECRET?: string;
  /** Hosts of assistants, with spaces between them. */ ASSISTANTS?: string;
  /** A second private bucket, and the key that closes what goes into it. */ BACKUPS?: R2; BACKUP_KEY?: string;
  /** Set to `yes` to let only admins in, after a restore. */ CLOSED?: string;
}

let made: { env: Env; app: ReturnType<typeof createApp> } | undefined;

export default {
  /** Cloudflare calls this for `/api/*`, and where assistants look up how to sign in. Every other address is a file from `dist/`. */
  fetch(request: Request, env: Env) {
    if (made?.env !== env) {
      made = {
        env,
        app: createApp({
          db: env.DB && d1(env.DB), files: env.FILES && r2(env.FILES), pace: env.PACE && pace(env.PACE), origin: env.ORIGIN, secret: env.AUTH_SECRET, setup: env.SETUP_SECRET,
          assistants: env.ASSISTANTS?.split(' ').filter(Boolean), backups: !!(env.BACKUPS && env.BACKUP_KEY), closed: !!env.CLOSED,
          // Cloudflare sets this header itself, and replaces one that the caller sends.
          caller: (r) => r.headers.get('cf-connecting-ip') ?? undefined,
        }),
      };
    }
    return made.app.fetch(request);
  },
  /** Cloudflare calls this every minute. Each call does one small piece of the backup. */
  async scheduled(_: unknown, env: Env) {
    // A restored site is not worth keeping before someone has checked it.
    if (env.DB && env.BACKUPS && env.BACKUP_KEY && !env.CLOSED) await backup(d1(env.DB), env.FILES && r2(env.FILES), r2(env.BACKUPS), await seal(env.BACKUP_KEY))();
  },
};
