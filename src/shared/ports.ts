/** Host-independent storage. Cloudflare, Postgres and others implement these. */
export type Value = string | number | null;
export interface Statement { sql: string; params?: readonly Value[] }

/** SQL that is not the same in every database. It never holds a rule about access. */
export interface Dialect {
  /** Many texts as one parameter: a query with the column `value`. */
  list(values: readonly string[]): Required<Statement>;
  /** Many rows of `width` values as one parameter: a query with the columns `c0`, `c1` and so on. */
  rows(values: readonly (readonly Value[])[], width: number): Required<Statement>;
  /** Finds words in `texts t`. In `part`, U+0002 and U+0003 stand around each word that was found. `undefined` when there is no word to look for. */
  search(typed: string): { join: string; where: string; params: readonly Value[]; rank: string; part: string } | undefined;
}

export interface Db {
  dialect: Dialect;
  query<T>(sql: string, params?: readonly Value[]): Promise<T[]>;
  /** Runs every statement in one transaction, in order. Resolves to the number of rows each one changed. */
  batch(statements: readonly Statement[]): Promise<number[]>;
}

/** Slows down someone who asks too much. It may be approximate: limits on guessing a secret are counted in the database. */
export interface Pace {
  /** Counts `cost` against `key`. Answers whether the key is still within its budget for this minute. */
  take(key: string, cost: number): Promise<boolean>;
}

/** A file on its way in: how long it is, its first bytes, and the rest, which nobody has read yet. */
export interface Incoming { size: number; head: Uint8Array<ArrayBuffer>; rest: ReadableStream<Uint8Array> | null }

/** Holds files without knowing whose they are. It must be private: only `src/shared/files.ts` hands out what is in it. */
export interface FileStore {
  /** Fails, and keeps nothing, when fewer or more than `size` bytes arrive. */
  put(key: string, body: Incoming, contentType: string): Promise<void>;
  get(key: string, part?: { from: number; size: number }): Promise<ReadableStream<Uint8Array> | null>;
  delete(keys: readonly string[]): Promise<void>;
}
