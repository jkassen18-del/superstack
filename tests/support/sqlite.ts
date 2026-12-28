import { readFileSync, readdirSync } from 'node:fs';
import { sqlite as dialect } from '../../src/sqlite/dialect';
import type { Db } from '../../src/shared/ports';

// Asked for at run time, because the tests of screens cannot import what only Node has.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const folder = `${import.meta.dirname}/../../migrations/`;
export const migrations = readdirSync(folder).sort().map((name) => readFileSync(folder + name, 'utf8'));

/** A new database in memory, with the same rules for foreign keys as D1. */
export function sqlite(): Db & { count: number } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const sql of migrations) db.exec(sql);
  const self = {
    dialect,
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
