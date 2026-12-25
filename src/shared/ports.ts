/** Host-independent storage. Cloudflare, Postgres and others implement these. */
export type Value = string | number | null;
export interface Statement { sql: string; params?: readonly Value[] }

export interface Db {
  query<T>(sql: string, params?: readonly Value[]): Promise<T[]>;
  /** Runs every statement in one transaction, in order. Resolves to the number of rows each one changed. */
  batch(statements: readonly Statement[]): Promise<number[]>;
}

export interface FileStore {
  put(key: string, body: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<ArrayBuffer | null>;
  delete(key: string): Promise<void>;
}
