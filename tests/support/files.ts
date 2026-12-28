import type { FileStore } from '../../src/shared/ports';

/** A file store in memory. Like the real one, it keeps nothing when the size is wrong. */
export function drawer(): FileStore & { all: Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }> } {
  const all = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }>();
  return {
    all,
    async put(key, { size, head, rest }, type) {
      const parts = [head], reader = rest?.getReader();
      for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) parts.push(new Uint8Array(part.value));
      const bytes = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
      if (bytes.length !== size) throw new Error('wrong size');
      let at = 0;
      for (const x of parts) { bytes.set(x, at); at += x.length; }
      all.set(key, { bytes, type });
    },
    async get(key, part) {
      const found = all.get(key);
      return found ? new Response(part ? found.bytes.slice(part.from, part.from + part.size) : found.bytes).body : null;
    },
    async delete(keys) { for (const key of keys) all.delete(key); },
  };
}

const bytes = (text: string, size = 0) => { const out = new Uint8Array(Math.max(size, text.length)); for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i); return out; };
/** The start of each kind of file. */
export const SAMPLES = {
  png: bytes('\x89PNG\r\n\x1a\n', 900), jpg: bytes('\xff\xd8\xff\xe0'), gif: bytes('GIF89a'), webp: bytes('RIFF\x10\0\0\0WEBPVP8 '), avif: bytes('\0\0\0\x20ftypavif'),
  mp4: bytes('\0\0\0\x20ftypisom', 5000), webm: bytes('\x1a\x45\xdf\xa3\x01\x42\x82\x84webm'), pdf: bytes('%PDF-1.7\n'), zip: bytes('PK\x03\x04'), svg: bytes('<svg onload="alert(1)">'), html: bytes('<!doctype html><script>1</script>'),
  exe: bytes('MZ\x90\0'), heic: bytes('\0\0\0\x20ftypheic'), text: bytes('a,b\n=1+1,2\n'),
};
