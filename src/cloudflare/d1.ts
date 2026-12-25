import type { Db, Statement } from '../shared/ports';

interface Prepared { bind(...values: unknown[]): Prepared; all<T>(): Promise<{ results: T[] }> }
/** The part of Cloudflare's D1 binding that is used here. */
export interface D1 { prepare(sql: string): Prepared; batch(all: Prepared[]): Promise<{ meta: { changes: number } }[]> }

export function d1(binding: D1): Db {
  const ready = ({ sql, params = [] }: Statement) => binding.prepare(sql).bind(...params);
  return {
    query: async <T>(sql: string, params?: Statement['params']) => (await ready({ sql, params }).all<T>()).results,
    // D1 runs a batch as one transaction and undoes all of it when one statement fails.
    batch: async (all) => (await binding.batch(all.map(ready))).map((r) => r.meta.changes),
  };
}
