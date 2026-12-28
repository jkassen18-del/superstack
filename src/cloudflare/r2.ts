import type { FileStore } from '../shared/ports';

/** The part of Cloudflare's R2 binding that is used here. */
export interface R2 {
  put(key: string, body: ReadableStream, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string, options?: { range: { offset: number; length: number } }): Promise<{ body: ReadableStream<Uint8Array> } | null>;
  delete(keys: string[]): Promise<void>;
}
/** Part of the Workers runtime. It fails when fewer or more bytes arrive. */
declare const FixedLengthStream: new (size: number) => TransformStream<Uint8Array, Uint8Array>;

export function r2(binding: R2): FileStore {
  return {
    async put(key, { size, head, rest }, type) {
      const { readable, writable } = new FixedLengthStream(size);
      // The runtime moves the bytes itself, so a large file takes almost no processor time.
      const send = async () => {
        const start = writable.getWriter();
        await start.write(head);
        if (!rest) return start.close();
        start.releaseLock();
        await rest.pipeTo(writable);
      };
      await Promise.all([binding.put(key, readable, { httpMetadata: { contentType: type } }), send()]);
    },
    get: async (key, part) => (await binding.get(key, part && { range: { offset: part.from, length: part.size } }))?.body ?? null,
    delete: (keys) => binding.delete([...keys]),
  };
}
