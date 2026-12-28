import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { Db, Statement } from '../shared/ports';
import { sqlite as dialect } from '../sqlite/dialect';

/** One database file. Only one process may serve a site from it, because the limits on requests are counted in memory. */
export function sqlite(file: string) {
  const raw = new DatabaseSync(file);
  // Readers do not wait for a writer, a power cut loses nothing that was saved, and a deleted text is overwritten.
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON; PRAGMA trusted_schema = OFF;');
  const known = new Map<string, StatementSync>();
  const ready = (sql: string) => {
    let one = known.get(sql);
    if (!one) {
      one = raw.prepare(sql);
      if (known.size >= 500) known.clear();
      known.set(sql, one);
    }
    return one;
  };
  const together = <T>(work: () => T): T => {
    raw.exec('BEGIN IMMEDIATE');
    try { const done = work(); raw.exec('COMMIT'); return done; } catch (e) { raw.exec('ROLLBACK'); throw e; }
  };
  const db: Db = {
    dialect,
    query: async <T>(sql: string, params: Statement['params'] = []) => ready(sql).all(...params) as T[],
    // Nothing else runs in between, because this never waits.
    batch: async (all) => together(() => all.map(({ sql, params = [] }) => Number(ready(sql).run(...params).changes))),
  };
  return {
    db,
    /** Brings the tables up to date, one file at a time, in the order of their names. Answers which ones were new. */
    migrate(folder: string) {
      raw.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, at TEXT NOT NULL)');
      const done = new Set(raw.prepare('SELECT name FROM migrations').all().map((x) => x.name));
      const fresh = readdirSync(folder).filter((name) => name.endsWith('.sql') && !done.has(name)).sort();
      for (const name of fresh) together(() => { raw.exec(readFileSync(join(folder, name), 'utf8')); raw.prepare('INSERT INTO migrations (name, at) VALUES (?, ?)').run(name, new Date().toISOString()); });
      return fresh;
    },
    /** Runs what `npm run restore` wrote, all of it or nothing. */
    fill: (sql: string) => { together(() => raw.exec(sql)); },
    close: () => raw.close(),
  };
}
