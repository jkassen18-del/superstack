import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import type { FileStore } from '../shared/ports';

/** Files in a folder. The names come from the app, never from a person, but nothing may leave the folder anyway. */
export function disk(folder: string): FileStore {
  // What was arriving when the computer stopped. Only one process writes here.
  if (existsSync(folder)) for (const name of readdirSync(folder)) if (/^\.[\w-]+\.part$/.test(name)) rmSync(join(folder, name));
  const place = (key: string) => {
    if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(key)) throw new Error('This is not the name of a file.');
    return resolve(folder, key);
  };
  return {
    async put(key, { size, head, rest }) {
      const to = place(key), part = join(resolve(folder), `.${randomUUID()}.part`);
      await mkdir(dirname(to), { recursive: true });
      try {
        const file = await open(part, 'wx');
        try {
          let left = size - head.length;
          await file.writeFile(head);
          if (rest) for await (const bytes of rest) {
            left -= bytes.length;
            if (left < 0) break;
            await file.writeFile(bytes);
          }
          if (left) throw new Error('The file has another size than it should.');
          await file.sync();
        } finally { await file.close(); }
        // A file has its name only when all of it is there.
        await rename(part, to);
      } catch (e) { await rm(part, { force: true }); throw e; }
    },
    async get(key, part) {
      const file = await open(place(key)).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
      if (!file) return null;
      return Readable.toWeb(file.createReadStream(part && { start: part.from, end: part.from + part.size - 1 })) as ReadableStream<Uint8Array>;
    },
    async delete(keys) { for (const key of keys) await rm(place(key), { force: true }); },
  };
}
