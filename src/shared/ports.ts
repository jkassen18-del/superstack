/** Host-independent storage. Cloudflare, Postgres and others implement these. */
export interface Db {
  query<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
}

export interface FileStore {
  put(key: string, body: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<ArrayBuffer | null>;
  delete(key: string): Promise<void>;
}
