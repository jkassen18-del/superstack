/**
 * What the server and the browser both need to know about an OpenAPI 3 file. The server refuses a file here, before it keeps
 * it (T48). The browser reads the rest of it in `src/web/openapi.ts`. Text from a file is always shown as text.
 */
export type Obj = Record<string, any>;

/** Bytes, because that is what the database counts. */
export const MAX_SPEC = 1_000_000;
export const MAX_ENDPOINTS = 1000;
/** Lists and objects inside each other. A real file needs about 20. */
export const MAX_NESTING = 100;
const MAX_PATH = 500;
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

export const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const slugId = (v: string) => v.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 100).replace(/^-|-$/g, '');
/** One line of text, for lists. */
const short = (v: string, most: number) => v.slice(0, most * 4).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, most);

/** Counts brackets outside texts. It runs before the file is read, so a deep file costs almost nothing. */
function nesting(source: string) {
  let depth = 0, most = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (c === 34) {
      for (i = source.indexOf('"', i + 1); i > 0; i = source.indexOf('"', i + 1)) { let n = i; while (source.charCodeAt(n - 1) === 92) n--; if ((i - n) % 2 === 0) break; }
      if (i < 0) return most;
    } else if (c === 123 || c === 91) { if (++depth > most) most = depth; } else if (c === 125 || c === 93) depth--;
  }
  return most;
}

/** Reads the file, or says why it cannot be used. */
export function openSpec(source: string): Obj {
  if (source.length > MAX_SPEC || new TextEncoder().encode(source).length > MAX_SPEC) throw new Error('This file is over 1 MB. Split it into smaller specifications.');
  if (nesting(source) > MAX_NESTING) throw new Error('This specification is nested too deeply.');
  let doc: unknown;
  try { doc = JSON.parse(source); } catch { throw new Error('This is not valid JSON. YAML is not supported, so convert it to JSON first.'); }
  if (!isObj(doc) || !/^3\./.test(text(doc.openapi))) throw new Error('This is not an OpenAPI 3 specification. Look for "openapi": "3.x" at the top.');
  const paths = isObj(doc.paths) ? Object.keys(doc.paths).length : 0;
  if (!paths) throw new Error('This specification has no paths to show.');
  // Paths without an endpoint cost time too.
  if (paths > MAX_ENDPOINTS) throw tooMany();
  return doc;
}
const tooMany = () => new Error(`This specification has more than ${MAX_ENDPOINTS.toLocaleString('en-GB')} endpoints. Split it into smaller ones.`);

/** Follows references inside this file only. Nothing is fetched. It looks each one up once, because a file can use a long one very often. */
export const follower = (doc: Obj) => {
  const known = new Map<string, unknown>();
  const find = (ref: string) => ref.slice(2).split('/').reduce((o: any, k: string) => {
    const key = k.replace(/~1/g, '/').replace(/~0/g, '~');
    return isObj(o) && Object.hasOwn(o, key) ? o[key] : undefined;
  }, doc);
  return (node: any): Obj => {
    let at = node;
    for (let hops = 0; isObj(at) && typeof at.$ref === 'string'; hops++) {
      if (hops > 8 || !at.$ref.startsWith('#/')) return {};
      const ref: string = at.$ref;
      if (!known.has(ref)) known.set(ref, find(ref));
      at = known.get(ref);
    }
    return isObj(at) ? at : {};
  };
};

export interface Endpoint { /** Its part of the address in the app, which no other endpoint of the file has. */ id: string; method: string; path: string; summary: string }
/** What search looks through. */
export const wordsOf = (x: Endpoint) => `${x.method} ${x.path} ${x.summary}`.toLowerCase();
/** Every endpoint, in the order of the file, with the objects that describe it. */
export function endpointsIn(doc: Obj, deref: (node: any) => Obj): (Endpoint & { item: Obj; op: Obj })[] {
  const used = new Map<string, number>(), all: ReturnType<typeof endpointsIn> = [];
  for (const [path, raw] of Object.entries(doc.paths as Obj)) {
    const item = deref(raw);
    for (const method of METHODS) {
      if (!isObj(item[method])) continue;
      if (all.length === MAX_ENDPOINTS) throw tooMany();
      if (path.length > MAX_PATH || /[\s\u0000-\u001f\u007f]/.test(path)) throw new Error('This specification has a path that is too long or has a space in it.');
      const op = item[method] as Obj, base = slugId(text(op.operationId) || `${method} ${path}`) || method;
      let n = (used.get(base) ?? 0) + 1, id = n === 1 ? base : `${base}-${n}`;
      while (used.has(id)) id = `${base}-${++n}`;
      used.set(base, n);
      used.set(id, used.get(id) ?? 1);
      all.push({ id, method: method.toUpperCase(), path, summary: short(text(op.summary), 200) || `${method.toUpperCase()} ${path}`, item, op });
    }
  }
  if (!all.length) throw new Error('This specification has no operations to show.');
  return all;
}

export const about = (doc: Obj) => { const info = isObj(doc.info) ? doc.info : {}; return { title: short(text(info.title), 200) || 'Untitled API', release: short(text(info.version), 40) }; };

/** What the server keeps beside the file. */
export function outline(source: string): { title: string; release: string; endpoints: Endpoint[] } {
  const doc = openSpec(source);
  return { ...about(doc), endpoints: endpointsIn(doc, follower(doc)).map(({ id, method, path, summary }) => ({ id, method, path, summary })) };
}
