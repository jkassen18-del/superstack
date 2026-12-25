/** Reads OpenAPI 3 JSON into what the API pages need. Text from a specification is shown as text, never as markup. */
type Obj = Record<string, any>;

export interface Param { name: string; in: 'path' | 'query' | 'header'; required: boolean; about: string; type: string; example: string }
export interface Field { name: string; type: string; required: boolean; about: string }
export interface Reply { status: string; about: string; example?: unknown; fields: Field[] }
export interface Operation {
  id: string; method: string; path: string; tag: string; summary: string; about: string; secured: boolean;
  params: Param[]; body?: { type: string; required: boolean; example: string; fields: Field[] }; replies: Reply[];
}
export interface Api { id: string; title: string; version: string; about: string; servers: string[]; operations: Operation[] }

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
export const MAX_SPEC = 1_000_000;

/** Work allowed for one schema, and for all schemas of a file, so a hostile file cannot freeze the tab. */
const EACH = 400, WHOLE = 100_000;
/** Characters of a given example that count as one step of work. */
const STEP = 1000;

const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const slugId = (v: string) => v.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function parseSpec(source: string | Obj, id: string): Api {
  let doc: Obj;
  if (typeof source === 'string') {
    if (source.length > MAX_SPEC) throw new Error('This file is over 1 MB. Split it into smaller specifications.');
    try { doc = JSON.parse(source); } catch { throw new Error('This is not valid JSON. YAML is not supported yet, so convert it to JSON first.'); }
  } else doc = source;
  if (!isObj(doc) || !/^3\./.test(text(doc.openapi))) throw new Error('This is not an OpenAPI 3 specification. Look for "openapi": "3.x" at the top.');
  if (!isObj(doc.paths) || !Object.keys(doc.paths).length) throw new Error('This specification has no paths to show.');

  /** Follows references inside this document only. Nothing is fetched. */
  const deref = (node: any): Obj => {
    let at = node;
    for (let hops = 0; isObj(at) && typeof at.$ref === 'string'; hops++) {
      if (hops > 8 || !at.$ref.startsWith('#/')) return {};
      at = at.$ref.slice(2).split('/').reduce((o: any, k: string) => {
        const key = k.replace(/~1/g, '/').replace(/~0/g, '~');
        return isObj(o) && Object.hasOwn(o, key) ? o[key] : undefined;
      }, doc);
    }
    return isObj(at) ? at : {};
  };
  const types = new Map<Obj, string>();
  const typeOf = (raw: any): string => {
    const s = deref(raw);
    if (!types.has(s)) types.set(s, describe(s, 0));
    return types.get(s)!;
  };
  const describe = (raw: any, depth: number): string => {
    const s = deref(raw);
    if (Array.isArray(s.enum)) return s.enum.slice(0, 12).map((v) => String(v).slice(0, 80)).join(' or ');
    const type = Array.isArray(s.type) ? s.type.join(' or ') : text(s.type);
    if (type === 'array') return depth > 3 ? 'list' : `list of ${describe(s.items, depth + 1)}`;
    return [type || (s.properties ? 'object' : 'any'), text(s.format)].filter(Boolean).join(', ');
  };
  let left = 0, spare = WHOLE;
  const spend = (cost = 1) => { left -= cost; spare -= cost; return left >= 0 && spare >= 0; };
  /** Does the work for each schema once, however many operations use it. */
  const once = <T>(work: (s: Obj) => T) => {
    const done = new Map<Obj, T>();
    return (raw: any): T => {
      const s = deref(raw);
      if (!done.has(s)) { left = EACH; done.set(s, work(s)); }
      return done.get(s)!;
    };
  };
  const written = new Map<unknown, string>();
  const write = (v: unknown) => {
    if (typeof v !== 'object' || v === null) return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
    if (!written.has(v)) written.set(v, JSON.stringify(v, null, 2));
    return written.get(v)!;
  };
  /** Large examples inside other schemas count as more work, because each use repeats them. */
  const given = (v: unknown, inside: Obj[]) => (!inside.length || spend(Math.floor((write(v) ?? '').length / STEP)) ? v : null);
  /** Builds an example. Stops at schemas that contain themselves and after a fixed amount of work. */
  const sample = once((s) => build(s, []));
  const build = (raw: any, inside: Obj[]): unknown => {
    const s = deref(raw);
    if (inside.length > 6 || inside.includes(s) || !spend()) return null;
    const within = [...inside, s];
    if (s.example !== undefined) return given(s.example, inside);
    if (Array.isArray(s.examples) && s.examples.length) return given(s.examples[0], inside);
    if (s.default !== undefined) return given(s.default, inside);
    if (Array.isArray(s.enum)) return given(s.enum[0], inside);
    if (Array.isArray(s.allOf)) {
      const all = {};
      for (const x of s.allOf) { if (left <= 0 || spare <= 0) break; Object.assign(all, build(x, within)); }
      return all;
    }
    const either = s.oneOf ?? s.anyOf;
    if (Array.isArray(either) && either.length) return build(either[0], within);
    const type = Array.isArray(s.type) ? s.type[0] : s.type;
    if (type === 'array') return [build(s.items, within)];
    if (type === 'object' || s.properties) {
      const parts: [string, unknown][] = [];
      for (const k in isObj(s.properties) ? s.properties : {}) { if (left <= 0 || spare <= 0) break; parts.push([k, build(s.properties[k], within)]); }
      return Object.fromEntries(parts);
    }
    return type === 'integer' || type === 'number' ? 1 : type === 'boolean' ? true : type === 'null' ? null : 'text';
  };
  const fields = once((s) => { const out: Field[] = []; list(s, '', 0, out); return out; });
  const musts = new Map<Obj, Set<unknown>>();
  const list = (raw: any, prefix: string, depth: number, out: Field[]): void => {
    const s = deref(raw);
    if (s.type === 'array') { if (depth <= 3) list(s.items, `${prefix}[].`.replace('.[]', '[]'), depth + 1, out); return; }
    for (const each of Array.isArray(s.allOf) ? s.allOf : [s]) {
      if (left <= 0 || spare <= 0) return;
      const part = deref(each);
      if (!musts.has(part)) musts.set(part, new Set(Array.isArray(part.required) ? part.required : []));
      const required = musts.get(part)!;
      if (s.allOf) spend();
      for (const name in isObj(part.properties) ? part.properties : {}) {
        if (!spend()) return;
        const v = part.properties[name];
        out.push({ name: prefix + name, type: typeOf(v), required: required.has(name), about: text(deref(v).description) });
        if (depth < 3) list(v, `${prefix}${name}.`, depth + 1, out);
      }
    }
  };
  const content = (raw: any) => {
    const media = isObj(raw?.content) ? raw.content : {};
    const type = Object.keys(media).find((t) => t.includes('json')) ?? Object.keys(media)[0];
    if (!type) return undefined;
    const m = deref(media[type]);
    const named = isObj(m.examples) ? deref(Object.values(m.examples)[0]).value : undefined;
    return { type, example: m.example ?? named ?? sample(m.schema), fields: fields(m.schema) };
  };

  const used = new Set<string>();
  const operations: Operation[] = [];
  for (const [path, rawItem] of Object.entries(doc.paths)) {
    const item = deref(rawItem);
    for (const method of METHODS) {
      if (!isObj(item[method])) continue;
      const op = item[method] as Obj;
      const base = `${id}-${slugId(text(op.operationId) || `${method} ${path}`)}`;
      let opId = base;
      for (let n = 2; used.has(opId); n++) opId = `${base}-${n}`;
      used.add(opId);
      const params = new Map<string, Param>();
      for (const raw of [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])]) {
        const q = deref(raw);
        if (!['path', 'query', 'header'].includes(q.in) || !text(q.name)) continue;
        const given = q.example ?? deref(q.schema).example ?? deref(q.schema).default;
        const required = q.in === 'path' || q.required === true;
        params.set(`${q.in} ${q.name}`, { name: q.name, in: q.in, required, about: text(q.description), type: typeOf(q.schema), example: given === undefined ? (required ? String(sample(q.schema)) : '') : String(given) });
      }
      const request = op.requestBody ? deref(op.requestBody) : undefined;
      const body = request && content(request);
      const security = op.security ?? doc.security;
      operations.push({
        id: opId, method: method.toUpperCase(), path, tag: text(op.tags?.[0]) || 'Other',
        summary: text(op.summary) || `${method.toUpperCase()} ${path}`, about: text(op.description),
        secured: Array.isArray(security) && security.length > 0 && !security.some((s: unknown) => isObj(s) && !Object.keys(s).length),
        params: [...params.values()],
        body: body && { type: body.type, required: request!.required === true, fields: body.fields, example: write(body.example) },
        replies: Object.entries(isObj(op.responses) ? op.responses : {}).map(([status, raw]) => {
          const r = deref(raw), c = content(r);
          return { status, about: text(r.description), example: c?.example, fields: c?.fields ?? [] };
        }),
      });
    }
  }
  if (!operations.length) throw new Error('This specification has no operations to show.');
  const info = isObj(doc.info) ? doc.info : {};
  const servers = (Array.isArray(doc.servers) ? doc.servers : []).map((s: any) => text(s?.url)).filter((u: string) => /^(https?:\/\/|\/)/i.test(u) && !u.startsWith('//'));
  return { id, title: text(info.title) || 'Untitled API', version: text(info.version), about: text(info.description), servers: servers.length ? servers : ['/'], operations };
}

export interface Request { method: string; url: string; headers: [string, string][]; body?: string }

/** Encodes text for an address, even when it is not valid Unicode. */
const encode = (v: string) => encodeURIComponent(v.replace(/\p{Surrogate}/gu, '\uFFFD'));
const pathKey = (q: Param) => `${q.in} ${q.name}`;

/** The token is never written into the request: examples carry a placeholder instead. */
export function buildRequest(op: Operation, server: string, values: Record<string, string>, body: string): Request {
  const of = (q: Param) => values[pathKey(q)] ?? '';
  let path = op.path;
  for (const q of op.params) if (q.in === 'path') path = path.replaceAll(`{${q.name}}`, () => encode(of(q)));
  const query = op.params.filter((q) => q.in === 'query' && of(q)).map((q) => `${encode(q.name)}=${encode(of(q))}`).join('&');
  const headers: [string, string][] = op.params.filter((q) => q.in === 'header' && of(q)).map((q) => [q.name, of(q).replace(/[\r\n]+/g, ' ')]);
  if (op.secured) headers.push(['Authorization', 'Bearer YOUR_TOKEN']);
  if (op.body) headers.push(['Content-Type', op.body.type]);
  return { method: op.method, url: server.replace(/\/$/, '') + path + (query ? `?${query}` : ''), headers, ...(op.body && { body }) };
}

export function problems(op: Operation, values: Record<string, string>, body: string): string[] {
  const found = op.params.filter((q) => q.required && !(values[pathKey(q)] ?? '').trim()).map((q) => `Enter a value for ${q.name}`);
  if (op.body?.required && !body.trim()) found.push('Enter a request body');
  else if (op.body?.type.includes('json') && body.trim()) { try { JSON.parse(body); } catch { found.push('The request body is not valid JSON'); } }
  return found;
}

const shell = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`;
export const snippets = {
  curl: (r: Request) => [`curl -X ${r.method} ${shell(r.url)}`, ...r.headers.map(([k, v]) => `  -H ${shell(`${k}: ${v}`)}`), ...(r.body ? [`  --data-raw ${shell(r.body)}`] : [])].join(' \\\n'),
  JavaScript: (r: Request) => {
    const options = [`  method: ${JSON.stringify(r.method)},`, ...(r.headers.length ? [`  headers: ${JSON.stringify(Object.fromEntries(r.headers), null, 2).replace(/\n/g, '\n  ')},`] : []), ...(r.body ? [`  body: ${JSON.stringify(r.body)},`] : [])];
    return `const response = await fetch(${JSON.stringify(r.url)}, {\n${options.join('\n')}\n});\nconst data = await response.json();`;
  },
  Python: (r: Request) => `import requests\n\nresponse = requests.request(\n${[`    ${JSON.stringify(r.method)},`, `    ${JSON.stringify(r.url)},`, ...(r.headers.length ? [`    headers=${JSON.stringify(Object.fromEntries(r.headers), null, 4).replace(/\n/g, '\n    ')},`] : []), ...(r.body ? [`    data=${JSON.stringify(r.body)}.encode("utf-8"),`] : [])].join('\n')}\n)\nprint(response.json())`,
};
