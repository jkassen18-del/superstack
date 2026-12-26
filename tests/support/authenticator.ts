const enc = new TextEncoder();
const join = (...parts: Uint8Array[]) => { const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; };
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const sha = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));

/** The little CBOR that a passkey needs: small numbers, text, bytes and maps. */
function cbor(x: number | string | Uint8Array | Map<unknown, unknown>): Uint8Array {
  const head = (type: number, n: number) => (n < 24 ? new Uint8Array([type << 5 | n]) : n < 256 ? new Uint8Array([type << 5 | 24, n]) : new Uint8Array([type << 5 | 25, n >> 8, n & 255]));
  if (typeof x === 'number') return x < 0 ? head(1, -1 - x) : head(0, x);
  if (typeof x === 'string') return join(head(3, x.length), enc.encode(x));
  if (x instanceof Uint8Array) return join(head(2, x.length), x);
  return join(head(5, x.size), ...[...x].flatMap(([k, v]) => [cbor(k as number), cbor(v as number)]));
}
/** WebCrypto gives r and s next to each other. A passkey signs with DER. */
function der(raw: Uint8Array) {
  const int = (n: Uint8Array) => { let i = 0; while (i < n.length - 1 && !n[i]) i++; const v = n[i] & 128 ? join(new Uint8Array([0]), n.slice(i)) : n.slice(i); return join(new Uint8Array([2, v.length]), v); };
  const both = join(int(raw.slice(0, 32)), int(raw.slice(32)));
  return join(new Uint8Array([0x30, both.length]), both);
}

/** A passkey device made of software. `verified` is false for a device that did not ask for a PIN or fingerprint. */
export async function device(origin: string, verified = true) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const id = crypto.getRandomValues(new Uint8Array(32)), rp = await sha(enc.encode(new URL(origin).hostname));
  let counter = 0;
  const count = () => { const n = ++counter; return new Uint8Array([n >> 24, n >> 16 & 255, n >> 8 & 255, n & 255]); };
  const client = (type: string, challenge: string, from: string) => enc.encode(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }));
  const base = { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform' };
  return {
    id: b64(id),
    get verified() { return verified; },
    set verified(on: boolean) { verified = on; },
    register(challenge: string, from = origin) {
      const key = cbor(new Map<unknown, unknown>([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x!, 'base64url'))], [-3, new Uint8Array(Buffer.from(jwk.y!, 'base64url'))]]));
      const data = join(rp, new Uint8Array([0x41 | (verified ? 4 : 0)]), count(), new Uint8Array(16), new Uint8Array([0, id.length]), id, key);
      return { ...base, response: { clientDataJSON: b64(client('webauthn.create', challenge, from)), attestationObject: b64(cbor(new Map<unknown, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]))), transports: ['internal'] } };
    },
    async sign(challenge: string, from = origin) {
      const data = join(rp, new Uint8Array([1 | (verified ? 4 : 0)]), count()), json = client('webauthn.get', challenge, from);
      const signature = der(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, join(data, await sha(json)) as BufferSource)));
      return { ...base, response: { clientDataJSON: b64(json), authenticatorData: b64(data), signature: b64(signature) } };
    },
  };
}
