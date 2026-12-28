/** Reads the text inside a block. The page view and the visual editor both use it, so they always agree. */
export const COLOURS = ['grey', 'blue', 'green', 'amber', 'red'] as const;
export type Colour = (typeof COLOURS)[number];
export interface Marks { strong?: true; em?: true; /** Not checked here: use `safeHref` before showing it. */ href?: string }
export type Piece = Marks & (
  | { type: 'text' | 'code'; text: string }
  | { type: 'status'; label: string; colour: Colour }
  | { type: 'page'; title: string; label: string }
);

export const safeHref = (href: string) => (/^(https:\/\/|mailto:|#)/i.test(href) ? href : undefined);

const PUNCTUATION = /[!-/:-@[-`{-~]/;
/** Each pattern stops at the next opening mark, so hostile text cannot make the reader slow. */
const LINK = /\[((?:\\.|[^[\]\\])+)\]\(/y, MAX_HREF = 2000;
const PAGE = /\[\[([^[\]]+)\]\]/y;
const STATUS = /\{status:([^|{}]+)(?:\|(grey|blue|green|amber|red))?\}/y;

/** A run of `*`. `open` and `close` list the marks it starts and ends, outermost first and last. */
interface Star { at: number; left: number; size: number; opens: boolean; closes: boolean; open: ('strong' | 'em')[]; close: ('strong' | 'em')[] }
type Token = { piece: Piece } | { star: Star };

export function readInline(text: string, links = true): Piece[] {
  const tokens: Token[] = [], stars: Star[] = [];
  /** The last place each length of backtick run appears, so a run without a partner is not searched for twice. */
  const last = new Map<number, number>();
  if (text.includes('`')) for (const m of text.matchAll(/`+/g)) last.set(m[0].length, m.index);
  let plain = '', i = 0, stop = -1;
  const flush = () => { if (plain) tokens.push({ piece: { type: 'text', text: plain } }); plain = ''; };
  const hit = (pattern: RegExp) => { pattern.lastIndex = i; return pattern.exec(text); };
  /** A link at this place. It remembers where the last address ended, so many opening marks do not search the same text again. */
  const link = () => {
    const m = hit(LINK), from = i + (m?.[0].length ?? 0);
    if (!m) return undefined;
    if (stop < from) { const end = /[)\s]/g; end.lastIndex = from; stop = end.exec(text)?.index ?? text.length; }
    return text[stop] === ')' && stop > from && stop - from <= MAX_HREF ? { words: m[1], href: text.slice(from, stop), end: stop + 1 } : undefined;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '\\' && PUNCTUATION.test(text[i + 1] ?? '')) { plain += text[i + 1]; i += 2; continue; }
    if (c === '`') {
      let n = 1;
      while (text[i + n] === '`') n++;
      if ((last.get(n) ?? 0) > i) {
        let end = i + n;
        for (const run = /`+/g; ;) { run.lastIndex = end; const m = run.exec(text)!; end = m.index + m[0].length; if (m[0].length === n) break; }
        const inside = text.slice(i + n, end - n);
        flush();
        // A longer run needs spaces around text that starts or ends with a backtick.
        tokens.push({ piece: { type: 'code', text: n > 1 && /^ .*\S.* $/.test(inside) ? inside.slice(1, -1) : inside } });
        i = end;
      } else { plain += '`'.repeat(n); i += n; }
      continue;
    }
    if (c === '*') {
      let n = 1;
      while (text[i + n] === '*') n++;
      flush();
      const star: Star = { at: tokens.length, left: n, size: n, opens: /\S/.test(text[i + n] ?? ''), closes: /\S/.test(text[i - 1] ?? ''), open: [], close: [] };
      tokens.push({ star });
      stars.push(star);
      i += n;
      continue;
    }
    let m, l;
    if (c === '[' && (m = hit(PAGE))) {
      // Everything after the first pipe is shown, so a page cannot hold words that nobody sees.
      const [title, ...rest] = m[1].split('|'), label = rest.length ? rest.join('|') : undefined;
      flush();
      tokens.push({ piece: { type: 'page', title: title.trim(), label: (label ?? title).trim() } });
      i += m[0].length;
    } else if (c === '[' && links && (l = link())) {
      const { href } = l;
      flush();
      for (const piece of readInline(l.words, false)) tokens.push({ piece: { ...piece, href } });
      i = l.end;
    } else if (c === '{' && (m = hit(STATUS))) {
      flush();
      tokens.push({ piece: { type: 'status', label: m[1].trim(), colour: (m[2] as Colour | undefined) ?? 'grey' } });
      i += m[0].length;
    } else { plain += c; i++; }
  }
  flush();
  pair(stars);

  const pieces: Piece[] = [], on = { strong: 0, em: 0 };
  for (const token of tokens) {
    let piece: Piece;
    if ('star' in token) {
      for (const mark of token.star.close) on[mark]--;
      if (token.star.left) add({ type: 'text', text: '*'.repeat(token.star.left) });
      for (const mark of token.star.open) on[mark]++;
      continue;
    }
    piece = token.piece;
    add(piece);
  }
  return pieces;
  function add(piece: Piece) {
    const next: Piece = { ...piece, ...(on.strong > 0 && { strong: true as const }), ...(on.em > 0 && { em: true as const }) };
    const before = pieces.at(-1);
    if (before?.type === 'text' && next.type === 'text' && alike(before, next)) before.text += next.text;
    else pieces.push(next);
  }
}
export const alike = (a: Marks, b: Marks) => a.strong === b.strong && a.em === b.em && a.href === b.href;

/** Matches opening and closing stars, as CommonMark does, in a time that grows only with the length of the text. */
function pair(stars: Star[]) {
  const open: Star[] = [], floor = new Map<string, Star | undefined>();
  for (const closer of stars) {
    while (closer.closes && closer.left) {
      const key = `${closer.opens}${closer.size % 3}`, stop = floor.get(key);
      let n = open.length - 1;
      while (n >= 0 && open[n] !== stop) {
        const o = open[n];
        // The "rule of three" keeps text such as `a**b*c` from pairing in a surprising way.
        if (!((o.closes || closer.opens) && (o.size + closer.size) % 3 === 0 && (o.size % 3 || closer.size % 3))) break;
        n--;
      }
      if (n < 0 || open[n] === stop) { floor.set(key, open.at(-1)); break; }
      const opener = open[n], used = opener.left > 1 && closer.left > 1 ? 2 : 1, mark = used === 2 ? 'strong' : 'em';
      opener.open.unshift(mark);
      closer.close.push(mark);
      opener.left -= used;
      closer.left -= used;
      open.length = opener.left ? n + 1 : n;
    }
    if (closer.opens && closer.left) open.push(closer);
  }
}

const wordOf = (p: Piece) => ('text' in p ? p.text : p.label);
/** The words a reader sees, without marks. */
export const wordsOf = (text: string) => readInline(text).map(wordOf).join('');

const MARKS = ['href', 'strong', 'em'] as const;
type Mark = (typeof MARKS)[number];
const escape = (text: string) => text.replace(/[\\`*[\]{]/g, '\\$&');
const clean = (text: string, not: RegExp) => text.replace(not, ' ').replace(/\s+/g, ' ').trim();

function leaf(p: Piece, safe: boolean): string {
  if (p.type === 'text') return safe ? escape(p.text) : p.text;
  if (p.type === 'status') return `{status:${clean(p.label, /[|{}]/g) || 'Status'}|${p.colour}}`;
  if (p.type === 'page') {
    const title = clean(p.title, /[[\]|]/g) || 'Untitled', label = clean(p.label, /[[\]|]/g);
    return `[[${title}${label && label !== title ? `|${label}` : ''}]]`;
  }
  const runs = new Set([...p.text.matchAll(/`+/g)].map((m) => m[0].length));
  let n = 1;
  while (runs.has(n) || (n === 1 && /^`|`$/.test(p.text))) n++;
  const fence = '`'.repeat(n), space = n > 1 ? ' ' : '';
  return fence + space + p.text + space + fence;
}
/** Moves spaces out of bold and italic text, because a mark cannot start or end with a space. */
const loosen = (pieces: Piece[]) => pieces.flatMap((p): Piece[] => {
  if (p.type !== 'text' || (!p.strong && !p.em)) return [p];
  const [, a, b, c] = /^(\s*)([^]*?)(\s*)$/.exec(p.text)!;
  const bare = { href: p.href };
  return [{ ...bare, type: 'text' as const, text: a }, { ...p, text: b }, { ...bare, type: 'text' as const, text: c }].filter((x) => x.text);
});
function join(pieces: Piece[], safe: boolean): string {
  const open: { mark: Mark; value: string | true }[] = [];
  let out = '';
  /** Where each mark ends, worked out once from the right. The mark that lasts longest goes outside. */
  const reach = { strong: [] as number[], em: [] as number[] };
  for (const mark of ['strong', 'em'] as const) for (let i = pieces.length - 1; i >= 0; i--) reach[mark][i] = i + 1 < pieces.length && pieces[i + 1][mark] === pieces[i][mark] ? reach[mark][i + 1] : i + 1;
  const close = () => { const { mark, value } = open.pop()!; out += mark === 'href' ? `](${value})` : mark === 'strong' ? '**' : '*'; };
  pieces.forEach((p, i) => {
    while (open.some(({ mark, value }) => p[mark] !== value)) close();
    const start = (mark: Mark) => {
      if (p[mark] === undefined || open.some((o) => o.mark === mark)) return;
      open.push({ mark, value: p[mark] });
      out += mark === 'href' ? '[' : mark === 'strong' ? '**' : '*';
    };
    // A link goes outside bold and italic.
    if (p.href && !open.some((o) => o.mark === 'href')) while (open.length) close();
    start('href');
    for (const mark of ['strong' as const, 'em' as const].sort((a, b) => reach[b][i] - reach[a][i])) start(mark);
    out += leaf(p, safe);
  });
  while (open.length) close();
  return out;
}
/** A form to compare by: a mark on a space cannot be seen, so it does not count. */
const shape = (pieces: Piece[]) => pieces.flatMap((p) => {
  const marks = `${p.strong ? 'b' : ''}${p.em ? 'i' : ''}${p.href ?? ''}`;
  return p.type === 'text' ? [...p.text].map((c) => (/\s/.test(c) ? ' ' : c + marks)) : [JSON.stringify([p.type, wordOf(p), p.type === 'page' ? p.title : p.type === 'status' ? p.colour : '']) + marks];
}).join('\n');
export const sameInline = (a: Piece[], b: Piece[]) => shape(a) === shape(b);

/** Writes Markdown and reads it back to check it. If a mark cannot be written, the mark goes and the words stay.
 *  In a table row, a loose backtick is always escaped, so it cannot pair with one in another cell. */
export function writeInline(given: Piece[], row = false): string {
  const pieces = loosen(given.flatMap((p): Piece[] => {
    // A page link cannot sit inside another link.
    const href = p.href && p.type !== 'page' && safeHref(p.href)?.replace(/[\s)]/g, (c) => (c === ')' ? '%29' : encodeURIComponent(c)));
    const next = { ...p, href: href || undefined };
    if (next.type === 'text' || next.type === 'code') next.text = next.text.replace(/[\n\r\0]+/g, ' ');
    return (next.type === 'text' || next.type === 'code') && !next.text ? [] : [next];
  }));
  const without = (...marks: Mark[]) => pieces.map((p) => ({ ...p, ...Object.fromEntries(marks.map((m) => [m, undefined])) }) as Piece);
  const loose = row && pieces.some((p) => p.type === 'text' && p.text.includes('`'));
  for (const [tried, safe] of [[pieces, false], [pieces, true], [without('em'), true], [without('strong', 'em'), true], [without('href'), true]] as const) {
    if (loose && !safe) continue;
    const out = join(tried, safe);
    if (sameInline(readInline(out), tried)) return out;
  }
  return without('strong', 'em', 'href').map((p) => (p.type === 'code' ? escape(p.text) : leaf(p, true))).join('');
}
