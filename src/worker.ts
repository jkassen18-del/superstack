import { d1, type D1 } from './cloudflare/d1';
import { createApp } from './shared/app';

interface Env { DB?: D1; ORIGIN?: string; AUTH_SECRET?: string; SETUP_SECRET?: string }

let made: { env: Env; app: ReturnType<typeof createApp> } | undefined;

/** Cloudflare calls this for `/api/*`. Every other address is a file from `dist/`. */
export default {
  fetch(request: Request, env: Env) {
    if (made?.env !== env) {
      // Cloudflare sets this header itself, and replaces one that the caller sends.
      made = { env, app: createApp({ db: env.DB && d1(env.DB), origin: env.ORIGIN, secret: env.AUTH_SECRET, setup: env.SETUP_SECRET, caller: (r) => r.headers.get('cf-connecting-ip') ?? undefined }) };
    }
    return made.app.fetch(request);
  },
};
