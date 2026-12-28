/** Encrypts backups. The name of a part is protected too, so a part cannot take the place of another one (T27). */
export interface Seal { mark: string; close(name: string, bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>>; open(name: string, bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> }

const MARK = 8, NONCE = 12, text = new TextEncoder();
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The key is 32 random bytes in Base64: `openssl rand -base64 32`. */
export async function seal(secret: string): Promise<Seal> {
  const raw = /^[A-Za-z0-9+/]{43}=$/.test(secret.trim()) ? Uint8Array.from(atob(secret.trim()), (c) => c.charCodeAt(0)) : undefined;
  if (raw?.length !== 32) throw new Error('The key for backups must be 32 bytes in Base64. Make one with: openssl rand -base64 32');
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const mark = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...text.encode('superstack backup key:'), ...raw]))).slice(0, MARK);
  return {
    mark: hex(mark),
    async close(name, bytes) {
      const iv = crypto.getRandomValues(new Uint8Array(NONCE));
      const closed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(name) }, key, bytes as BufferSource));
      const out = new Uint8Array(MARK + NONCE + closed.length);
      out.set(mark); out.set(iv, MARK); out.set(closed, MARK + NONCE);
      return out;
    },
    async open(name, bytes) {
      if (hex(bytes.subarray(0, MARK)) !== hex(mark)) throw new Error(`"${name}" was made with another key.`);
      try {
        return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(MARK, MARK + NONCE), additionalData: text.encode(name) }, key, bytes.slice(MARK + NONCE)));
      } catch { throw new Error(`"${name}" is damaged or was changed.`); }
    },
  };
}
