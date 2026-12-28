import { expect, it } from 'vitest';
import { blocksOf, differences, MAX_LINES, merge } from '../src/shared/merge';

const page = (...blocks: string[]) => ({ title: 'T', body: blocks.join('\n\n') });
const both = (base: string[], mine: string[], theirs: string[]) => merge(page(...base), page(...mine), page(...theirs));

it('takes changes to different blocks from both sides', () => {
  expect(both(['a', 'b', 'c'], ['A', 'b', 'c'], ['a', 'b', 'C']).clean?.body).toBe('A\n\nb\n\nC');
  expect(both(['a', 'b'], ['a', 'b', 'mine'], ['a', 'theirs']).clean?.body).toBe('a\n\ntheirs\n\nmine');
  expect(both(['a', 'b'], ['theirs', 'b'], ['mine', 'a', 'b']).clean?.body).toBe('mine\n\ntheirs\n\nb');
  // Also when they are neighbours.
  expect(both(['a', 'b'], ['A', 'b'], ['a', 'B']).clean?.body).toBe('A\n\nB');
  expect(both(['a', 'b', 'c'], ['a', 'c'], ['a', 'b', 'c', 'd']).clean?.body).toBe('a\n\nc\n\nd');
  expect(both(['a', 'b'], ['new', 'a', 'b'], ['a', 'b', 'end']).clean?.body).toBe('new\n\na\n\nb\n\nend');
  // The same change on both sides is one change.
  expect(both(['a', 'b'], ['x', 'b'], ['x', 'b', 'c']).clean?.body).toBe('x\n\nb\n\nc');
});

it('leaves a text exactly as written when only one side changed', () => {
  const odd = { title: 'T', body: 'one\ntwo\n\n\n\nthree\n' };
  expect(merge(page('one'), odd, page('one')).clean).toEqual(odd);
  expect(merge(page('one'), page('one'), odd).clean).toEqual(odd);
});

it('asks when the same block changed twice, and shows both texts', () => {
  const clash = both(['a', 'b', 'c'], ['a', 'mine', 'c'], ['a', 'theirs', 'c']);
  expect(clash).toEqual({ title: { text: 'T' }, pieces: [{ text: 'a' }, { mine: 'mine', theirs: 'theirs' }, { text: 'c' }] });
  // Taken out on one side and changed on the other: nothing is dropped without being shown.
  expect(both(['a', 'b', 'c'], ['a', 'c'], ['a', 'B', 'c']).pieces).toEqual([{ text: 'a' }, { mine: '', theirs: 'B' }, { text: 'c' }]);
  expect(both(['a'], ['a', 'x'], ['a', 'y']).pieces).toEqual([{ text: 'a' }, { mine: 'x', theirs: 'y' }]);
});

it('merges the title in the same way', () => {
  const words = (title: string) => ({ title, body: 'x' });
  expect(merge(words('A'), words('B'), words('A')).clean?.title).toBe('B');
  expect(merge(words('A'), words('A'), words('C')).clean?.title).toBe('C');
  expect(merge(words('A'), words('B'), words('C'))).toMatchObject({ title: { mine: 'B', theirs: 'C' } });
  expect(merge(words('A'), words('B'), words('C')).clean).toBeUndefined();
});

it('asks when a block without an end would swallow what the other side added', () => {
  const base = page('a', 'b'), mine = page('a', 'b', '```\nnever closed'), theirs = page('a', 'b changed');
  expect(merge(base, mine, theirs).clean?.body).toBe('a\n\nb changed\n\n```\nnever closed');
  const swallows = page('a', 'b', '```\nnever closed'), more = page('new', 'a', 'b');
  expect(merge(page('a', 'b'), swallows, more).clean?.body).toBe('new\n\na\n\nb\n\n```\nnever closed');
  const open = merge(page('a', 'b'), page('a', '```\nnever closed'), page('a', 'b', 'added'));
  expect([open.clean, JSON.stringify(open.pieces).includes('added')]).toEqual([undefined, true]);
  // Here the open block of one side stands before a block of the other.
  const early = merge(page('a', '```\nx\n```', 'b', 'c'), page('a', '```\nx', 'b', 'c'), page('a', '```\nx\n```', 'b', 'c changed'));
  expect(early.clean).toBeUndefined();
  expect(JSON.stringify(early.pieces)).toContain('c changed');
});

it('keeps every change of both sides, whatever they are', () => {
  let seed = 7;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let clean = 0;
  for (let round = 0; round < 400; round++) {
    const base = Array.from({ length: 1 + next(8) }, (_, i) => `block ${next(3) ? i : 'same'}`);
    const edit = (who: string) => base.flatMap((x, i) => { const what = next(8); return what === 0 ? [] : what === 1 ? [`${who} changed ${i}`] : what === 2 ? [x, `- ${who} added ${i}\n- item`] : [x]; });
    const mine = edit('mine'), theirs = edit('theirs'), { clean: done, pieces } = both(base, mine, theirs);
    const seen = done ? blocksOf(done.body) : pieces.flatMap((x) => ('text' in x ? blocksOf(x.text) : [...blocksOf(x.mine), ...blocksOf(x.theirs)]));
    // What someone wrote is in the result, or in the question.
    for (const x of [...mine, ...theirs]) if (/mine|theirs/.test(x)) expect([round, x, seen]).toEqual([round, x, expect.arrayContaining([x])]);
    // Nothing appears that neither side has.
    for (const x of seen) expect([...mine, ...theirs]).toContain(x);
    if (done) clean++;
    // It does not matter who is who.
    const back = both(base, theirs, mine);
    if (done) expect(back.clean?.body).toBe(done.body);
  }
  expect(clean).toBeGreaterThan(50);
});

it('shows what was added, taken out and changed', () => {
  expect(differences('a\n\nb\n\nc', 'a\n\nB\n\nc\n\nd')).toEqual([{ kind: 'same', before: 'a', after: 'a' }, { kind: 'changed', before: 'b', after: 'B' }, { kind: 'same', before: 'c', after: 'c' }, { kind: 'added', after: 'd' }]);
  expect(differences('a\n\nb', 'b')).toEqual([{ kind: 'removed', before: 'a' }, { kind: 'same', before: 'b', after: 'b' }]);
  expect(differences('', 'a')).toEqual([{ kind: 'added', after: 'a' }]);
  expect(differences('', '')).toEqual([]);
});

it('keeps as many blocks unchanged as there can be', () => {
  let seed = 3;
  const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; }, list = () => Array.from({ length: next(8) }, () => 'abcd'[next(4)]);
  /** The simple way, which is far too slow for a page. */
  const most = (a: string[], b: string[]): number => (!a.length || !b.length ? 0 : a[0] === b[0] ? 1 + most(a.slice(1), b.slice(1)) : Math.max(most(a.slice(1), b), most(a, b.slice(1))));
  for (let round = 0; round < 300; round++) {
    const a = list(), b = list();
    expect([a, b, differences(a.join('\n\n'), b.join('\n\n')).filter((x) => x.kind === 'same').length]).toEqual([a, b, most(a, b)]);
  }
});

it('stays quick on a very long page', () => {
  const long = Array.from({ length: 20_000 }, (_, i) => `line ${i}`), change = (at: number, to: string) => long.map((x, i) => (i === at ? to : x));
  const start = performance.now(), fits = long.slice(0, MAX_LINES / 2), edit = (at: number, to: string) => fits.map((x, i) => (i === at ? to : x));
  expect(both(fits, edit(5, 'mine'), edit(4990, 'theirs')).clean?.body.split('\n\n').filter((x) => !x.startsWith('line'))).toEqual(['mine', 'theirs']);
  // Above the limit, a person decides. A text that only one side changed is still taken as it is.
  expect(both(long, change(5, 'mine'), change(19_990, 'theirs')).pieces).toEqual([{ mine: change(5, 'mine').join('\n\n'), theirs: change(19_990, 'theirs').join('\n\n') }]);
  expect(both(long, change(5, 'mine'), long).clean?.body).toBe(change(5, 'mine').join('\n\n'));
  // Two texts with nothing in common cost no more.
  differences(long.map((x) => `a ${x}`).join('\n\n'), long.map((x) => `b ${x}`).join('\n\n'));
  expect(performance.now() - start).toBeLessThan(3000);
});

it('matches moved blocks up to a limit, and above it asks instead of taking long', () => {
  // The first and the last block change on both sides, so every block between them has to be matched.
  const long = (n: number, who: string) => [`${who} starts`, ...Array.from({ length: n }, (_, i) => `line ${i}`), `${who} ends`], at = (n: number, extra: string[]) => both(long(n, 'base'), [...long(n, 'mine').slice(0, 5), ...extra, ...long(n, 'mine').slice(5)], long(n, 'theirs'));
  expect(at(400, ['more']).pieces).toHaveLength(3);
  expect(at(600, ['more']).pieces).toHaveLength(1);
});
