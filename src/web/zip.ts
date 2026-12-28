/** Word and Excel files are ZIP files with XML inside. This writes and reads the small part of both that the app needs. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
export function crc(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

export type Bytes = Uint8Array<ArrayBuffer>;
const encoder = new TextEncoder();

/** Packs files without making them smaller: pages are short, and images are compressed already. */
export function pack(files: Record<string, string | Bytes>, type: string): Blob {
  const parts: Bytes[] = [], list: Bytes[] = [];
  let at = 0, listed = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = encoder.encode(path), data = typeof content === 'string' ? encoder.encode(content) : content, sum = crc(data);
    // The same fields stand before each file and in the list at the end. The date is always 1 January 1980.
    const fields = (view: DataView, from: number) => { view.setUint16(from, 20, true); view.setUint16(from + 2, 0x800, true); view.setUint16(from + 8, 33, true); view.setUint32(from + 10, sum, true); view.setUint32(from + 14, data.length, true); view.setUint32(from + 18, data.length, true); view.setUint16(from + 22, name.length, true); };
    const head = new Uint8Array(30), one = new Uint8Array(46), a = new DataView(head.buffer), b = new DataView(one.buffer);
    a.setUint32(0, 0x04034b50, true); fields(a, 4);
    b.setUint32(0, 0x02014b50, true); b.setUint16(4, 20, true); fields(b, 6); b.setUint32(42, at, true);
    parts.push(head, name, data);
    list.push(one, name);
    at += 30 + name.length + data.length;
    listed += 46 + name.length;
  }
  const end = new Uint8Array(22), view = new DataView(end.buffer), count = list.length / 2;
  view.setUint32(0, 0x06054b50, true); view.setUint16(8, count, true); view.setUint16(10, count, true); view.setUint32(12, listed, true); view.setUint32(16, at, true);
  return new Blob([...parts, ...list, end], { type });
}

/** Thrown for a file that cannot be read. The words are shown to the reader. */
export class Unreadable extends Error {}
/** All that one import may unpack. A small ZIP file can hold gigabytes of zeros. */
const MOST = 60_000_000, MOST_FILES = 3000;

/** Opens a ZIP file. `get` unpacks one file inside, and stops when it is larger than allowed. */
export function unpack(bytes: Bytes): { names: string[]; get(name: string, most?: number): Promise<Bytes | undefined> } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), files = new Map<string, { at: number; size: number; method: number }>(), bad = () => new Unreadable('This file is damaged, or protected with a password.');
  let end = bytes.length - 22;
  for (const stop = Math.max(0, end - 65_535); end >= stop && view.getUint32(end, true) !== 0x06054b50;) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw bad();
  const decoder = new TextDecoder();
  let left = MOST;
  try {
    const count = view.getUint16(end + 10, true);
    if (count > MOST_FILES) throw new Unreadable('This file has too many parts.');
    for (let i = 0, at = view.getUint32(end + 16, true); i < count; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw bad();
      const long = view.getUint16(at + 28, true), locked = view.getUint16(at + 8, true) & 1;
      if (locked) throw bad();
      files.set(decoder.decode(bytes.subarray(at + 46, at + 46 + long)), { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true) });
      at += 46 + long + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  } catch (e) { throw e instanceof Unreadable ? e : bad(); }
  return {
    names: [...files.keys()],
    async get(name, most = 25_000_000) {
      const file = files.get(name);
      if (!file) return undefined;
      const room = Math.min(most, left), large = () => new Unreadable('This file is too large to import.');
      try {
        const from = file.at + 30 + view.getUint16(file.at + 26, true) + view.getUint16(file.at + 28, true), data = bytes.subarray(from, from + file.size);
        if (data.length !== file.size) throw bad();
        if (file.method !== 0 && file.method !== 8) throw bad();
        if (file.method === 0) { if (data.length > room) throw large(); left -= data.length; return data; }
        // The size that the file claims is not trusted. Reading stops at the limit.
        const { readable, writable } = new DecompressionStream('deflate-raw'), writer = writable.getWriter(), reader = readable.getReader(), parts: Uint8Array[] = [];
        // A fault in the data also reaches the reader, and is handled there.
        for (const step of [writer.write(data), writer.close()]) step.catch(() => {});
        let size = 0;
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          size += part.value.length;
          if (size > room) { void reader.cancel().catch(() => {}); throw large(); }
          parts.push(part.value);
        }
        left -= size;
        const out = new Uint8Array(size);
        let at = 0;
        for (const part of parts) { out.set(part, at); at += part.length; }
        return out;
      } catch (e) { throw e instanceof Unreadable ? e : bad(); }
    },
  };
}
