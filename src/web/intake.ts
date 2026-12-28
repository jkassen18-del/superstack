import type { Mark, Node } from 'prosemirror-model';
import { safeHref } from '../shared/inline';
import { MAX_CELLS, MAX_PAGE_CELLS } from '../shared/parse';
import { closedOff, schema, write } from './doc';
import { readFile } from './front';
import { Unreadable, unpack, type Bytes } from './zip';

/**
 * Reads Word and Excel files in the browser. Only text, tables, links and images are taken: macros, comments, deleted text,
 * hidden sheets, rows and columns, and everything else stay behind. Nothing is sent to the server until the page is made.
 */
const N = schema.nodes, M = schema.marks;
export interface Taken { title: string; body: string; /** Images in the order of `PLACE`. */ images: File[]; /** What was left out. */ left?: string }
export const MAX_IMPORT = 40_000_000;
const MAX_IMAGES = 100;
/** Stands for an image until it is uploaded and has a real address. */
const PLACE = 'image-to-upload-';
/** Puts the addresses of uploaded images in the text. An image without one is left out. */
export const withImages = (body: string, ids: (string | undefined)[]) => body.replace(new RegExp(`^@\\[image\\]\\(${PLACE}(\\d+)( [^\\n]*)?\\)\\n*`, 'gm'), (_, n: string, words = '') => (ids[Number(n)] ? `@[image](${ids[Number(n)]}${words})\n\n` : ''));

type Zip = ReturnType<typeof unpack>;
const decoder = new TextDecoder();
async function tree(zip: Zip, path: string): Promise<Element | undefined> {
  const bytes = await zip.get(path);
  if (!bytes) return undefined;
  const text = decoder.decode(bytes);
  // Office never writes one. It could make a short file expand without end.
  if (/<!DOCTYPE/i.test(text)) throw new Unreadable('This file is not a normal Office file.');
  const found = new DOMParser().parseFromString(text, 'application/xml');
  if (found.getElementsByTagName('parsererror').length) throw new Unreadable('This file is damaged.');
  return found.documentElement;
}
const kids = (el: Element | undefined, name?: string) => [...el?.children ?? []].filter((x) => !name || x.localName === name);
const kid = (el: Element | undefined, name: string) => kids(el, name)[0] as Element | undefined;
/** An attribute by its plain name, whatever its prefix. */
const at = (el: Element | undefined, name: string) => { for (const a of el?.attributes ?? []) if (a.localName === name) return a.value; return undefined; };
const val = (el: Element | undefined, name: string) => at(kid(el, name), 'val');
const on = (el: Element | undefined, name: string) => !!kid(el, name) && !/^(0|false|off|none)$/.test(val(el, name) ?? '');
/** Where a part of the file points to, by ID. */
async function targets(zip: Zip, path: string) {
  const [, folder, name] = /^(.*\/)?([^/]*)$/.exec(path)!, list = await tree(zip, `${folder ?? ''}_rels/${name}.rels`);
  return new Map(kids(list).map((r) => {
    const target = at(r, 'Target') ?? '', outside = at(r, 'TargetMode') === 'External';
    const steps: string[] = [];
    if (!outside) for (const s of (target.startsWith('/') ? target.slice(1) : `${folder ?? ''}${target}`).split('/')) if (s === '..') steps.pop(); else if (s !== '.') steps.push(s);
    return [at(r, 'Id') ?? '', { target: outside ? target : steps.join('/'), outside, type: at(r, 'Type') ?? '' }];
  }));
}
const mainPart = async (zip: Zip) => [...(await targets(zip, '')).values()].find((r) => r.type.endsWith('/officeDocument') && !r.outside)?.target;

async function fromWord(zip: Zip, name: string): Promise<Taken> {
  const path = await mainPart(zip) ?? 'word/document.xml', root = await tree(zip, path), body = kid(root, 'body');
  if (!body) throw new Unreadable('This is not a Word file.');
  const links = await targets(zip, path), part = (type: string) => [...links.values()].find((r) => r.type.endsWith(`/${type}`) && !r.outside)?.target;
  const styles = new Map(kids(await tree(zip, part('styles') ?? '-'), 'style').map((s) => [at(s, 'styleId') ?? '', s]));
  const numbering = await tree(zip, part('numbering') ?? '-'), plans = new Map(kids(numbering, 'abstractNum').map((a) => [at(a, 'abstractNumId'), a])), lists = new Map(kids(numbering, 'num').map((n) => [at(n, 'numId'), plans.get(val(n, 'abstractNumId'))]));
  const images: File[] = [], out: Node[] = [];
  let title = '', skipped = 0, cells = 0;

  /** The style of a paragraph and those it is based on, nearest first. */
  const line = (id: string | undefined) => { const found: Element[] = []; for (let s = styles.get(id ?? ''); s && found.length < 10; s = styles.get(val(s, 'basedOn') ?? '')) found.push(s); return found; };
  const spaced = (text: string) => text.replace(/[\s\u00a0]+/g, ' ');

  async function picture(el: Element): Promise<Node | undefined> {
    const from = links.get(at(el, 'embed') ?? ''), type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[/\.(\w+)$/.exec(from?.target ?? '')?.[1].toLowerCase() ?? ''];
    const bytes = from && !from.outside && type && images.length < MAX_IMAGES ? await zip.get(from.target) : undefined;
    if (!bytes) { skipped++; return undefined; }
    let box: Element | null = el;
    while (box && !kid(box, 'docPr')) box = box.parentElement;
    const about = spaced(at(kid(box ?? undefined, 'docPr'), 'descr') ?? '').trim().slice(0, 300);
    images.push(new File([bytes], from!.target.replace(/^.*\//, ''), { type }));
    return N.embed.create({ kind: 'image', value: `${PLACE}${images.length - 1}${about && ` ${about}`}` });
  }
  /** The text of a paragraph. Images in it go in `beside`, because an image is a block of its own. */
  async function inline(el: Element, beside: Node[], marks: readonly Mark[] = [], bare = false): Promise<Node[]> {
    const found: Node[] = [];
    for (const x of el.children) {
      switch (x.localName) {
        case 'r': {
          const look = kid(x, 'rPr'), mono = /^(code|html code|verbatim)/i.test(val(styles.get(val(look, 'rStyle') ?? ''), 'name') ?? '');
          let own = marks;
          if (!on(look, 'vanish')) {
            if (!bare && on(look, 'b')) own = M.strong.create().addToSet(own);
            if (!bare && on(look, 'i')) own = M.em.create().addToSet(own);
            if (mono) own = M.code.create().addToSet(own);
            for (const t of x.children) {
              if (t.localName === 't' && t.textContent) found.push(schema.text(t.textContent, own));
              else if (/^(tab|br|cr)$/.test(t.localName)) found.push(schema.text(t.localName === 'tab' ? ' ' : '\n', own));
              else if (t.localName === 'noBreakHyphen') found.push(schema.text('-', own));
              else if (/^(drawing|pict|AlternateContent|object)$/.test(t.localName)) for (const blip of (kid(t, 'Choice') ?? t).getElementsByTagNameNS('*', 'blip')) { const p = await picture(blip); if (p) beside.push(p); }
            }
          }
          break;
        }
        case 'hyperlink': { const to = links.get(at(x, 'id') ?? ''), href = to?.outside ? safeHref(to.target) : undefined; found.push(...await inline(x, beside, href ? M.link.create({ href }).addToSet(marks) : marks, bare)); break; }
        case 'ins': case 'smartTag': case 'fldSimple': case 'moveTo': found.push(...await inline(x, beside, marks, bare)); break;
        case 'sdt': { const inside = kid(x, 'sdtContent'); if (inside) found.push(...await inline(inside, beside, marks, bare)); }
      }
    }
    return found;
  }
  /** One line of text, with single spaces. */
  const tidy = (nodes: Node[]) => {
    const kept: Node[] = [];
    let space = true;
    for (const n of nodes) { let text = spaced(n.text!); if (space) text = text.trimStart(); if (text) { space = text.endsWith(' '); kept.push(schema.text(text, n.marks)); } }
    const last = kept.pop(), end = last?.text!.trimEnd();
    if (end) kept.push(schema.text(end, last!.marks));
    return kept;
  };
  /** Items that follow each other and share a plan are one list. Some programs give the first item a number of its own. */
  const add = (kind: 'bullets' | 'numbers' | 'checks', item: Node, list: unknown) => {
    const last = out.at(-1);
    if (last?.type === N.list && last.attrs.kind === kind && last === latest?.node && latest.list === list) out[out.length - 1] = last.copy(last.content.addToEnd(item)); else out.push(N.list.create({ kind }, item));
    latest = { node: out.at(-1)!, list };
  };
  let latest: { node: Node; list: unknown } | undefined;

  async function paragraph(p: Element) {
    const look = kid(p, 'pPr'), chain = line(val(look, 'pStyle')), names = chain.map((s) => (val(s, 'name') ?? '').toLowerCase()), beside: Node[] = [];
    const from = (name: string) => [look, ...chain.map((s) => kid(s, 'pPr'))].map((x) => kid(x, name)).find(Boolean);
    const level = names.map((n) => /^heading (\d)/.exec(n)?.[1]).find(Boolean), isTitle = names[0] === 'title';
    const raw = await inline(p, beside, [], !!level || isTitle);
    if (/^(code|html preformatted|source code|plain text)$/.test(names[0] ?? '')) {
      const text = raw.map((n) => n.text).join(''), last = out.at(-1);
      if (last?.type === N.pre && last === code) { const joined = `${last.textContent}\n${text}`; out[out.length - 1] = code = N.pre.create(null, schema.text(joined)); } else if (text) out.push(code = N.pre.create(null, schema.text(text)));
      out.push(...beside);
      return;
    }
    const content = tidy(raw), words = content.map((n) => n.text).join('');
    if (words) {
      const number = from('numPr'), list = val(number, 'numId'), check = /^[\u2610\u2611\u2612]\s*/.exec(words);
      if (isTitle && !title && !out.length) title = words;
      else if (level || isTitle) out.push(N.heading.create({ level: level && level > '1' ? 3 : 2 }, content));
      else if (check) add('checks', N.item.create({ done: check[0][0] !== '\u2610' }, tidy([...(content[0].text!.length > check[0].length ? [schema.text(content[0].text!.slice(check[0].length), content[0].marks)] : []), ...content.slice(1)])), 'checks');
      else if (list && list !== '0') { const plan = lists.get(list), step = kids(plan, 'lvl').find((l) => at(l, 'ilvl') === (val(number, 'ilvl') ?? '0')), kind = /^(bullet|none)$/.test(val(step, 'numFmt') ?? 'bullet') ? 'bullets' : 'numbers'; add(kind, N.item.create(null, content), plan ?? list); }
      else out.push((/quote/.test(names[0] ?? '') ? N.quote : N.paragraph).create(null, content));
    }
    out.push(...beside);
  }
  let code: Node | undefined;

  async function table(el: Element) {
    const rows: Node[][][] = [], beside: Node[] = [];
    for (const tr of [...kids(el, 'tr'), ...kids(el, 'sdt').flatMap((s) => kids(kid(s, 'sdtContent'), 'tr'))]) {
      const row: Node[][] = [];
      for (const tc of kids(tr, 'tc')) {
        const look = kid(tc, 'tcPr'), found: Node[] = [];
        // A cell joined with the one above stays empty. Its words are in the first one.
        if (!(kid(look, 'vMerge') && val(look, 'vMerge') !== 'restart')) for (const p of tc.getElementsByTagNameNS('*', 'p')) found.push(...(found.length ? [schema.text(' ')] : []), ...await inline(p, beside, [], !rows.length));
        row.push(tidy(found));
        for (let span = Math.min(60, Number(val(look, 'gridSpan') ?? 1)); span > 1; span--) row.push([]);
      }
      if (row.length) rows.push(row);
    }
    const wide = rows.reduce((n, r) => Math.max(n, r.length), 0);
    if (wide === 1) { for (const [c] of rows) if (c.length) out.push(N.paragraph.create(null, c)); } else if (wide) {
      const most = Math.min(rows.length, Math.floor(Math.min(MAX_CELLS, MAX_PAGE_CELLS - cells) / wide));
      if (most < rows.length) short = true;
      cells += most * wide;
      if (most) out.push(N.table.create(null, rows.slice(0, most).map((r, i) => (i ? N.row : N.head).create(null, Array.from({ length: wide }, (_, c) => (i ? N.cell : N.title).create(null, r[c] ?? []))))));
    }
    out.push(...beside);
  }
  let short = false;

  const walk = async (el: Element) => {
    for (const x of el.children) {
      if (x.localName === 'p') await paragraph(x);
      else if (x.localName === 'tbl') await table(x);
      else if (x.localName === 'sdt') { const inside = kid(x, 'sdtContent'); if (inside) await walk(inside); }
    }
  };
  await walk(body);
  return done(name, title, out, images, [skipped ? `${skipped} ${skipped === 1 ? 'picture' : 'pictures'}` : '', short ? 'some rows of a very large table' : '']);
}

/** Days since the end of 1899, as Excel counts them, written so that they sort well. */
function dateOf(days: number, since1904: boolean): string {
  const at = new Date(Math.round((days + (since1904 ? 1462 : 0) - 25_569) * 86_400) * 1000);
  if (Number.isNaN(at.getTime())) return `${days}`;
  const iso = at.toISOString(), time = iso.slice(11, 16);
  return days < 1 ? time : time === '00:00' ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${time}`;
}
const letters = (ref: string) => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
async function fromExcel(zip: Zip, name: string): Promise<Taken> {
  const path = await mainPart(zip) ?? 'xl/workbook.xml', book = await tree(zip, path), links = await targets(zip, path), part = (type: string) => [...links.values()].find((r) => r.type.endsWith(`/${type}`) && !r.outside)?.target;
  if (!kid(book, 'sheets')) throw new Unreadable('This is not an Excel file.');
  const plain = (el: Element | undefined) => [...el?.getElementsByTagNameNS('*', 't') ?? []].filter((t) => t.parentElement?.localName !== 'rPh').map((t) => t.textContent).join('');
  const shared = kids(await tree(zip, part('sharedStrings') ?? '-'), 'si').map(plain), look = await tree(zip, part('styles') ?? '-');
  const own = new Map(kids(kid(look, 'numFmts')).map((f) => [Number(at(f, 'numFmtId')), at(f, 'formatCode') ?? '']));
  const formats = kids(kid(look, 'cellXfs')).map((x) => { const id = Number(at(x, 'numFmtId') ?? 0), sign = /\p{Sc}/u.exec(own.get(id)?.replace(/\[\$-[^\]]*\]/g, '') ?? '')?.[0], code = own.get(id)?.replace(/"[^"]*"|\\.|\[(?!h|m|s)[^\]]*\]/gi, '') ?? ''; return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dmyhs]/i.test(code) ? 'date' : id === 9 || id === 10 || code.includes('%') ? 'percent' : sign ?? ''; });
  const early = /^(1|true)$/.test(at(kid(book, 'workbookPr'), 'date1904') ?? ''), out: Node[] = [], left: string[] = [];
  let room = MAX_PAGE_CELLS, hidden = 0, cut = false;
  for (const sheet of kids(kid(book, 'sheets'))) {
    if (/hidden/i.test(at(sheet, 'state') ?? '')) { hidden++; continue; }
    const to = links.get(at(sheet, 'id') ?? ''), root = to && !to.outside ? await tree(zip, to.target) : undefined, rows: string[][] = [];
    const away = new Set<number>();
    for (const c of kids(kid(root, 'cols'))) if (/^(1|true)$/.test(at(c, 'hidden') ?? '')) for (let n = Number(at(c, 'min')); n <= Math.min(Number(at(c, 'max')), 1000); n++) away.add(n - 1);
    for (const row of kids(kid(root, 'sheetData'), 'row')) {
      if (/^(1|true)$/.test(at(row, 'hidden') ?? '')) continue;
      if (rows.length > MAX_CELLS) { cut = true; break; }
      const line: string[] = [];
      let next = 0;
      for (const c of kids(row, 'c')) {
        const ref = at(c, 'r'), col = ref ? letters(ref) : next, kind = at(c, 't'), value = kid(c, 'v')?.textContent ?? '';
        next = col + 1;
        if (away.has(col) || !(col >= 0)) continue;
        if (col > 200) { cut = true; continue; }
        const number = Number(value), format = formats[Number(at(c, 's') ?? 0)];
        // A formula brings its last result, not itself.
        line[col] = kind === 's' ? shared[number] ?? '' : kind === 'inlineStr' ? plain(kid(c, 'is')) : kind === 'b' ? (value === '1' ? 'Yes' : 'No') : (kind && kind !== 'n') || !value || !Number.isFinite(number) ? value : format === 'date' ? dateOf(number, early) : format === 'percent' ? `${Number((number * 100).toPrecision(12))}%` : `${number < 0 && format ? '-' : ''}${format ?? ''}${format ? Math.abs(Number(number.toPrecision(15))) : Number(number.toPrecision(15))}`;
      }
      rows.push(Array.from(line, (x) => (x ?? '').replace(/\s+/g, ' ').trim()));
    }
    // Empty rows and columns at the edges, and columns that are hidden, are not part of the table.
    const used = [...new Set(rows.flatMap((r) => r.flatMap((v, c) => (v ? [c] : []))))].sort((a, b) => a - b), filled = rows.filter((r) => r.some(Boolean));
    if (!filled.length) continue;
    const most = Math.min(filled.length, Math.floor(Math.min(MAX_CELLS, room) / used.length));
    if (most < filled.length) cut = true;
    if (!most) continue;
    room -= most * used.length;
    const title = (at(sheet, 'name') ?? '').trim();
    if (title) out.push(N.heading.create({ level: 2 }, schema.text(title)));
    out.push(N.table.create(null, filled.slice(0, most).map((r, i) => (i ? N.row : N.head).create(null, used.map((c) => (i ? N.cell : N.title).create(null, r[c] ? schema.text(r[c]) : null))))));
  }
  if (hidden) left.push(hidden === 1 ? '1 hidden sheet' : `${hidden} hidden sheets`);
  if (cut) left.push('rows or columns over the limit of a page');
  return done(name, '', out, [], left);
}

function done(name: string, title: string, blocks: Node[], images: File[], left: string[]): Taken {
  if (!blocks.length) throw new Unreadable('There is no text in this file.');
  if (closedOff(blocks.at(-1)!)) blocks.push(N.paragraph.create());
  const missing = left.filter(Boolean);
  return { title: title || readFile('', name).title, body: write(N.doc.create(null, blocks)), images, ...(missing.length && { left: `Left out: ${missing.join(', ')}` }) };
}

/** Reads a file to import. It throws `Unreadable`, with words for the reader, when it cannot. */
export async function takeIn(file: File): Promise<Taken> {
  if (file.size > MAX_IMPORT) throw new Unreadable('This file is too large to import.');
  const bytes = new Uint8Array(await file.arrayBuffer().catch(() => { throw new Unreadable('This file cannot be read.'); })) as Bytes, ending = /\.(\w+)$/.exec(file.name)?.[1].toLowerCase();
  if (ending === 'docx') return fromWord(unpack(bytes), file.name);
  if (ending === 'xlsx') return fromExcel(unpack(bytes), file.name);
  if (!/^(md|markdown|txt)$/.test(ending ?? '')) throw new Unreadable('Use a .docx, .xlsx, .md or .txt file.');
  if (bytes.length > 1_600_000) throw new Unreadable('This file is too long.');
  return { ...readFile(decoder.decode(bytes), file.name), images: [] };
}
