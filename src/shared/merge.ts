import { parse } from './parse';

/**
 * Compares and merges page texts, block by block: a paragraph, a list, a table and so on. The server merges, and the browser
 * shows differences. Both use this file, so a reviewer sees exactly what will be published.
 */

/** A change that fits, as text, or a place where both sides changed the same block. */
export type Piece = { text: string } | { mine: string; theirs: string };
export interface Words { title: string; body: string }
export interface Merge { title: Piece; pieces: Piece[]; /** The result, when nothing clashes. */ clean?: Words }
/** What happened to a block. A changed one has both texts. */
export interface Difference { kind: 'same' | 'added' | 'removed' | 'changed'; before?: string; after?: string }

/** Above this, matching costs too much time. The middle of the text then counts as one change. */
const MOST = 250_000;
/** Above this many lines, a person decides about the whole text, because reading every block takes too long. */
export const MAX_LINES = 10_000;
const JOIN = '\n\n';

/** The text of each top-level block. */
export function blocksOf(body: string): string[] {
  const lines = body.split('\n');
  return parse(body).map((b) => lines.slice(b.from, b.to).join('\n').trimEnd());
}

/** Pairs of equal blocks, in the order of both lists. */
function matches(a: string[], b: string[]): [number, number][] {
  const pairs: [number, number][] = [];
  let from = 0, ends = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) pairs.push([from, from++]);
  while (ends < a.length - from && ends < b.length - from && a[a.length - 1 - ends] === b[b.length - 1 - ends]) ends++;
  const n = a.length - from - ends, m = b.length - from - ends;
  if (n && m && n * m <= MOST) {
    // The longest common sequence of what is left. Numbers stand for the blocks, because long texts take time to compare.
    const known = new Map<string, number>(), number = (x: string) => { const old = known.get(x) ?? known.size; known.set(x, old); return old; };
    const left = Uint32Array.from({ length: n }, (_, i) => number(a[from + i])), right = Uint32Array.from({ length: m }, (_, j) => number(b[from + j]));
    const wide = m + 1, best = new Uint32Array((n + 1) * wide);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1, at = i * wide + j; j >= 0; j--, at--) {
      const below = best[at + wide], beside = best[at + 1];
      best[at] = left[i] === right[j] ? best[at + wide + 1] + 1 : below > beside ? below : beside;
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[from + i] === b[from + j]) pairs.push([from + i++, from + j++]);
      else if (best[(i + 1) * wide + j] >= best[i * wide + j + 1]) i++; else j++;
    }
  }
  for (let k = ends; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

const equal = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Merges two texts that started from `base`. Blocks that only one side changed take that change. */
export function merge(base: Words, mine: Words, theirs: Words): Merge {
  const title: Piece = mine.title === base.title || mine.title === theirs.title ? { text: theirs.title } : theirs.title === base.title ? { text: mine.title } : { mine: mine.title, theirs: theirs.title };
  const done = (pieces: Piece[], body?: string): Merge => ({ title, pieces, ...(body !== undefined && 'text' in title && { clean: { title: title.text, body } }) });
  // When only one side changed, its text stays exactly as it was written.
  if (mine.body === base.body || mine.body === theirs.body) return done([{ text: theirs.body }], theirs.body);
  if (theirs.body === base.body) return done([{ text: mine.body }], mine.body);

  if ([base, mine, theirs].some((x) => x.body.split('\n', MAX_LINES + 1).length > MAX_LINES)) return done([{ mine: mine.body, theirs: theirs.body }]);

  const o = blocksOf(base.body), a = blocksOf(mine.body), b = blocksOf(theirs.body);
  const inA = new Map(matches(o, a)), inB = new Map(matches(o, b)), pieces: Piece[] = [], all: string[] = [];
  const add = (texts: string[]) => {
    if (!texts.length) return;
    all.push(...texts);
    const last = pieces.at(-1), text = texts.join(JOIN);
    if (last && 'text' in last) last.text += JOIN + text; else pieces.push({ text });
  };
  const settle = (from: string[], x: string[], y: string[]) => {
    if (equal(x, from) || equal(x, y)) add(y);
    else if (equal(y, from)) add(x);
    // Both changed neighbours, but not the same block.
    else if (from.length > 1 && x.length === from.length && y.length === from.length) from.forEach((_, i) => settle([from[i]], [x[i]], [y[i]]));
    // One side only added blocks before or after those that the other side changed.
    else if (from.length && equal(x.slice(0, from.length), from)) add([...y, ...x.slice(from.length)]);
    else if (from.length && equal(y.slice(0, from.length), from)) add([...x, ...y.slice(from.length)]);
    else if (from.length && equal(x.slice(-from.length), from)) add([...x.slice(0, -from.length), ...y]);
    else if (from.length && equal(y.slice(-from.length), from)) add([...y.slice(0, -from.length), ...x]);
    else pieces.push({ mine: x.join(JOIN), theirs: y.join(JOIN) });
  };
  let i = 0, j = 0, k = 0;
  for (let at = 0; at <= o.length; at++) {
    const nextA = at === o.length ? a.length : inA.get(at), nextB = at === o.length ? b.length : inB.get(at);
    if (nextA === undefined || nextB === undefined) continue;
    // Everything between two blocks that nobody touched.
    settle(o.slice(i, at), a.slice(j, nextA), b.slice(k, nextB));
    if (at < o.length) add([o[at]]);
    i = at + 1; j = nextA + 1; k = nextB + 1;
  }
  if (!pieces.every((x) => 'text' in x)) return done(pieces);
  const body = pieces.map((x) => ('text' in x ? x.text : '')).join(JOIN);
  // A block without its closing line could swallow what follows it. Then a person decides.
  return equal(blocksOf(body), all) ? done(pieces, body) : done([{ mine: mine.body, theirs: theirs.body }]);
}

/** What someone sees who compares two texts. A block that was taken out next to one that was put in counts as changed. */
export function differences(before: string, after: string): Difference[] {
  const a = blocksOf(before), b = blocksOf(after), out: Difference[] = [];
  let i = 0, j = 0;
  for (const [x, y] of [...matches(a, b), [a.length, b.length]]) {
    for (; i < x && j < y; i++, j++) out.push({ kind: 'changed', before: a[i], after: b[j] });
    for (; i < x; i++) out.push({ kind: 'removed', before: a[i] });
    for (; j < y; j++) out.push({ kind: 'added', after: b[j] });
    if (x < a.length) out.push({ kind: 'same', before: a[x], after: b[y] });
    i = x + 1; j = y + 1;
  }
  return out;
}
