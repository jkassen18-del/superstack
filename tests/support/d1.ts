import { getPlatformProxy } from 'wrangler';
import { d1, type D1 } from '../../src/cloudflare/d1';
import { migrations } from './sqlite';

/** An empty D1 database on this computer. It has the limits of D1, which the database of the other tests does not have. */
export async function local() {
  const { env, dispose } = await getPlatformProxy<{ DB: D1 }>({ configPath: `${import.meta.dirname}/wrangler.jsonc`, persist: false });
  // One statement at a time. A trigger holds others, and ends with a line of its own.
  for (const sql of migrations) for (const one of sql.replace(/^\s*--.*$/gm, '').split(/;\s*\n(?!\s|END)/)) if (one.trim()) await env.DB.prepare(one).bind().all();
  return { db: d1(env.DB), dispose };
}
