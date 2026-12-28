import { fileURLToPath } from 'node:url';
import { isUnready, load, start } from './host';

/** `npm run serve`, or `npm run serve -- --load <folder>` to fill an empty site from a backup. How to use it: docs/host.md */
const root = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url)), parts = { app: root('dist'), migrations: root('migrations') };
// Only this account of the computer may read what is written.
process.umask(0o077);
try {
  if (process.argv[2] === '--load' && process.argv[3]) {
    load(process.env, parts, process.argv[3]);
    console.log('The site is filled. Start it with CLOSED=yes, and check who has access before you open it.');
  } else {
    const site = await start(process.argv[2] === '--port' ? { ...process.env, PORT: process.argv[3] } : process.env, parts);
    console.log(`Super Stack answers on port ${site.port} for ${process.env.ORIGIN}`);
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void site.close().then(() => process.exit(0)));
  }
} catch (e) {
  console.error(isUnready(e) ? e.message : e);
  process.exit(1);
}
