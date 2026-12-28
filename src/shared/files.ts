import type { Context, Hono } from 'hono';
import type { FileStore } from './ports';
import type { Reads, Store } from './pages-api';
import type { ViewerId } from './policy';
import { Refusal } from './refusal';

export type FileKind = 'image' | 'video' | 'file';
const MB = 1024 * 1024;
/** Cloudflare refuses a request of more than 100 MB. */
export const MOST: Record<FileKind, number> = { image: 10 * MB, file: 25 * MB, video: 90 * MB };
/** Enough of the start of a file to know what it is. */
const HEAD = 512;

const TEXTS: Record<string, string> = { csv: 'text/csv', txt: 'text/plain', md: 'text/markdown', json: 'application/json' };
const OFFICE = 'application/vnd.openxmlformats-officedocument';
const PACKED: Record<string, string> = { docx: `${OFFICE}.wordprocessingml.document`, xlsx: `${OFFICE}.spreadsheetml.sheet`, pptx: `${OFFICE}.presentationml.presentation` };

/**
 * What a file is, from its own bytes (T21). The name only tells apart kinds that look the same inside, and none of those is
 * ever shown in the browser. SVG and HTML can hold scripts, so they are not accepted.
 */
export function kindOf(head: Uint8Array, name: string): { kind: FileKind; type: string; ending: string } | undefined {
  const start = String.fromCharCode(...head.subarray(0, 64)), ending = name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase() ?? '';
  const image = (type: string) => ({ kind: 'image' as const, type: `image/${type}`, ending: type === 'jpeg' ? 'jpg' : type });
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return image('png');
  if (start.startsWith('\xff\xd8\xff')) return image('jpeg');
  if (/^GIF8[79]a/.test(start)) return image('gif');
  if (/^RIFF[^]{4}WEBP/.test(start)) return image('webp');
  if (/^[^]{4}ftypavi[fs]/.test(start)) return image('avif');
  if (/^[^]{4}ftyp(?:iso[m\d]|mp4\d|avc1|M4V |dash|MSNV)/.test(start)) return { kind: 'video', type: 'video/mp4', ending: 'mp4' };
  if (/^\x1a\x45\xdf\xa3[^]*webm/.test(start)) return { kind: 'video', type: 'video/webm', ending: 'webm' };
  if (start.startsWith('%PDF-')) return { kind: 'file', type: 'application/pdf', ending: 'pdf' };
  if (start.startsWith('PK\x03\x04') && Object.hasOwn(PACKED, ending)) return { kind: 'file', type: PACKED[ending], ending };
  if (Object.hasOwn(TEXTS, ending) && !/[\0-\x08\x0e-\x1f]/.test(String.fromCharCode(...head))) {
    try { new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true }); return { kind: 'file', type: `${TEXTS[ending]}; charset=utf-8`, ending }; } catch { /* Not text. */ }
  }
  return undefined;
}

/** A name that is safe in a header and on any computer. Its ending always tells what the file is. */
export function nameFor(given: string, ending: string) {
  // Characters that turn the direction of text can make `exe` look like `pdf`.
  const plain = given.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}"\\/:*?<>|%]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  const bare = plain.toLowerCase().endsWith(`.${ending}`) ? plain.slice(0, -ending.length - 1) : plain;
  return `${[...bare].slice(0, 100).join('').trim() || 'file'}.${ending}`;
}
const disposition = (kind: string, name: string) => `${kind === 'file' ? 'attachment' : 'inline'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/** The start of a request, and the rest, which is not read here. */
async function open(request: Request) {
  const reader = request.body?.getReader();
  let head = new Uint8Array();
  for (let part = await reader?.read(); part && !part.done;) {
    const all = new Uint8Array(head.length + part.value.length);
    all.set(head);
    all.set(part.value, head.length);
    head = all;
    if (head.length >= HEAD) break;
    part = await reader!.read();
  }
  reader?.releaseLock();
  return { head, rest: request.body };
}

interface Asks { viewer: (c: Context) => Promise<ViewerId>; member: (c: Context) => Promise<{ who: string; store: Store }> }

/** Deletes files that no page uses any more. It never stops the request that it runs in. */
export async function sweep(who: string, store: Store, files?: FileStore) {
  if (!files) return;
  try {
    const old = await store.unusedFiles(who);
    if (!old.length) return;
    await files.delete(old);
    await store.dropFiles(who, old);
  } catch (e) { console.error(e); }
}

/** Addresses for files. The bytes only ever leave through here, after the repository has said yes (T22). */
export function filesApi(app: Hono, reads: Reads, { viewer, member }: Asks, files?: FileStore) {
  app.post('/pages/:id/files', async (c) => {
    const { who, store } = await member(c), size = Number(c.req.header('content-length') ?? 0), given = c.req.query('name') ?? '';
    await store.editable(who, c.req.param('id'));
    if (!files) throw new Refusal(422, 'This site has no place for files yet. An admin can set one up.');
    if (!Number.isSafeInteger(size) || size < 1) throw new Refusal(422, 'This file is empty.');
    if (size > MOST.video) throw new Refusal(422, `Use a file of ${MOST.video / MB} MB or less.`);
    const { head, rest } = await open(c.req.raw), what = kindOf(head.subarray(0, HEAD), given);
    if (!what) throw new Refusal(422, 'This kind of file cannot be added. Use PNG, JPEG, GIF, WebP or AVIF images, MP4 or WebM videos, PDF, Word, Excel, PowerPoint or text files.');
    if (size > MOST[what.kind]) throw new Refusal(422, `Use ${what.kind === 'file' ? 'a file' : `${what.kind === 'image' ? 'an' : 'a'} ${what.kind}`} of ${MOST[what.kind] / MB} MB or less.`);
    const name = nameFor(given, what.ending), id = await store.addFile(who, c.req.param('id'), { name, kind: what.kind, type: what.type, size });
    try { await files.put(id, { size, head, rest }, what.type); } catch (e) { console.error(e); throw new Refusal(422, 'Not all of the file arrived. Try again.'); }
    await store.fileArrived(who, id);
    await sweep(who, store, files);
    return c.json({ id, kind: what.kind, name }, 201);
  });

  app.get('/files/:id', async (c) => {
    const file = await reads.file(await viewer(c), c.req.param('id'));
    const headers: Record<string, string> = { 'content-type': file.type, 'content-disposition': disposition(file.kind, file.name), 'accept-ranges': 'bytes' };
    // A video asks for a part at a time, so that someone can jump to a place in it.
    const asked = (c.req.header('range') ?? '').match(/^bytes=(\d{0,15})-(\d{0,15})$/);
    let from = 0, to = file.size - 1;
    if (asked && (asked[1] || asked[2])) {
      if (asked[1]) { from = Number(asked[1]); if (asked[2]) to = Math.min(to, Number(asked[2])); } else from = Math.max(0, file.size - Number(asked[2]));
      if (from > to) return c.body(null, 416, { 'content-range': `bytes */${file.size}` });
      headers['content-range'] = `bytes ${from}-${to}/${file.size}`;
    }
    headers['content-length'] = `${to - from + 1}`;
    if (c.req.method === 'HEAD') return c.body(null, 200, headers);
    const body = await files?.get(c.req.param('id'), headers['content-range'] ? { from, size: to - from + 1 } : undefined);
    if (!body) throw new Refusal(404, 'Not found.');
    return c.body(body, headers['content-range'] ? 206 : 200, headers);
  });
}
