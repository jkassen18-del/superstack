import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
};
const SMALLER = /^(text|application\/(json|manifest)|image\/svg)/, press = promisify(gzip);

/** The built app. Every file is read once at the start, so an address can never reach another file of the computer. */
export function pages(folder: string) {
  const files = new Map<string, { bytes: Buffer<ArrayBuffer>; type: string; tag: string; small?: Promise<Buffer<ArrayBuffer>> }>();
  for (const x of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!x.isFile() || x.name === '_headers') continue;
    const path = join(x.parentPath, x.name), bytes = readFileSync(path);
    files.set(`/${path.slice(join(folder, sep).length).split(sep).join('/')}`, { bytes, type: TYPES[extname(x.name)] ?? 'application/octet-stream', tag: `"${createHash('sha256').update(bytes).digest('base64url').slice(0, 22)}"` });
  }
  const start = files.get('/index.html');
  if (!start) throw new Error(`The app is not in ${folder}. Run "npm run build" first.`);
  // The same headers as on Cloudflare, from the same file.
  const always = [...readFileSync(join(folder, '_headers'), 'utf8').matchAll(/^ +([\w-]+): (.+)$/gm)].map((m) => [m[1], m[2]] as [string, string]);
  if (!always.some(([name]) => name === 'Content-Security-Policy')) throw new Error(`The headers in ${folder} are not complete.`);

  return async (request: Request): Promise<Response> => {
    const headers = new Headers(always), path = new URL(request.url).pathname;
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: [...headers, ['Allow', 'GET, HEAD']] });
    const found = files.get(path);
    // The app shows the right screen for every other address. Only a part of the app that is gone is an error.
    if (!found && path.startsWith('/assets/')) return new Response(null, { status: 404, headers });
    const file = found ?? start;
    headers.set('Content-Type', file.type);
    headers.set('ETag', file.tag);
    // The names of these change with what is in them.
    headers.set('Cache-Control', found && path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (SMALLER.test(file.type)) headers.set('Vary', 'Accept-Encoding');
    if (request.headers.get('if-none-match')?.split(/\s*,\s*/).some((x) => x.replace(/^W\//, '') === file.tag)) return new Response(null, { status: 304, headers });
    let { bytes } = file;
    if (SMALLER.test(file.type) && /\bgzip\b/.test(request.headers.get('accept-encoding') ?? '')) { bytes = await (file.small ??= press(file.bytes) as Promise<Buffer<ArrayBuffer>>); headers.set('Content-Encoding', 'gzip'); }
    headers.set('Content-Length', `${bytes.length}`);
    return new Response(request.method === 'HEAD' ? null : bytes, { headers });
  };
}
