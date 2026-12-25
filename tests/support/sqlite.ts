import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Db } from '../../src/shared/ports';

const folder = new URL('../../migrations/', import.meta.url);
export const migrations = readdirSync(folder).sort().map((name) => readFileSync(new URL(name, folder), 'utf8'));

/** A new database in memory, with the same rules for foreign keys as D1. */
export function sqlite(): Db & { count: number } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const sql of migrations) db.exec(sql);
  const self = {
    /** Statements run so far, to compare with the limit for one request. */
    count: 0,
    query: async <T>(sql: string, params: readonly (string | number | null)[] = []) => { self.count++; return db.prepare(sql).all(...params) as T[]; },
    batch: async (all: Parameters<Db['batch']>[0]) => {
      db.exec('BEGIN');
      try {
        const changes = all.map(({ sql, params = [] }) => { self.count++; return Number(db.prepare(sql).run(...params).changes); });
        db.exec('COMMIT');
        return changes;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  return self;
}
