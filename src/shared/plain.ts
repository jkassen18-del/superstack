import { readInline } from './inline';
import { fileIn, parse, type Block } from './parse';

/** Titles are compared without looking at capitals or extra spaces. */
export const nameOf = (title: string) => title.replace(/\s+/g, ' ').trim().toLowerCase();

/** A label as it is kept: small letters, digits and hyphens. */
export const MAX_LABEL = 30;
export const labelOf = (typed: string) => typed.normalize('NFC').toLowerCase().trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{M}\p{N}-]/gu, '').slice(0, MAX_LABEL).replace(/^-+|-+$/g, '');

/** Most page links kept for one page. */
export const MAX_LINKS = 500;

/** What a page says without its Markdown, for search, and the names of the pages it links to. */
export function digest(body: string): { text: string; links: string[] } {
  const out: string[] = [], links = new Set<string>();
  const line = (text: string) => {
    // A long line without marks needs no reading.
    if (!/[[*`{\\]/.test(text)) { out.push(text); return; }
    out.push(readInline(text).map((p) => {
      if (p.type !== 'page') return p.type === 'status' ? p.label : p.text;
      const name = nameOf(p.title);
      if (name && links.size < MAX_LINKS) links.add(name);
      return p.label;
    }).join(''));
  };
  const read = (blocks: Block[]) => {
    for (const b of blocks) switch (b.type) {
      case 'heading': case 'paragraph': case 'quote': line(b.text); break;
      case 'code': out.push(b.text); break;
      case 'diagram': out.push(b.title, b.text); break;
      case 'bullets': case 'numbers': b.items.forEach(line); break;
      case 'checks': b.items.forEach((x) => line(x.text)); break;
      case 'table': b.rows.forEach((r) => r.forEach(line)); break;
      case 'chart': line(b.heading); b.rows.forEach((r) => r.forEach(line)); break;
      case 'details': line(b.summary); if (b.text !== undefined) line(b.text); else read(b.blocks); break;
      case 'embed': out.push(fileIn(b.value).words); break;
      default: b satisfies never;
    }
  };
  read(parse(body));
  // U+0002 and U+0003 mark the words that were found (src/sqlite/dialect.ts).
  return { text: out.join('\n').replace(/[\0\u0002\u0003]/g, ' '), links: [...links] };
}
