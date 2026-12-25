import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blocks } from '../src/web/blocks';
import { kinds, readChart, show, showAll, ticks, toNumber } from '../src/web/chart';
import { drawing as draw, MAX_DIAGRAM } from '../src/web/drawing';
import { Again, makeDrawer, type Drawer } from '../src/web/drawer';
import { headings, Markdown } from '../src/web/markdown';

const render = (body: string) => renderToStaticMarkup(<Markdown body={body} link={(t, label, key) => <a key={key} href={`#${t}`}>{label}</a>} embed={(kind, value) => <i>{kind}: {value}</i>} />);
const table = (...rows: string[]) => rows.map((r) => r.split('|'));
const chart = (kind: string, rows: string, end = '\n:::') => `:::chart ${kind} Title\n${rows}${end}`;
const ROWS = '| Month | New | Solved |\n|---|---|---|\n| May | 4 | 3 |\n| June | 6 | 5 |';

describe('chart numbers', () => {
  it.each([['1,284', 1284], ['1 200', 1200], ['-3.5', -3.5], ['−4', -4], ['£1,200.50', 1200.5], ['-£5', -5], ['R 40', 40], ['42%', 42], ['.5', 0.5], ['**7**', 7], ['0', 0]])('reads %s', (text, value) => {
    expect(toNumber(text)?.value).toBe(value);
  });

  it.each(['12K', 'about 5', '1,2', '1.2.3', '--5', '3 to 4', '1e999', '<b>1</b>'])('refuses %s instead of guessing', (text) => {
    expect(toNumber(text)).toBeUndefined();
  });

  it('treats an empty cell as a gap, not a zero', () => {
    for (const text of ['', '-', '–']) expect(toNumber(text)?.value).toBeNull();
    const data = readChart('line T', table('Month|New', 'May|4', 'June|', 'July|6'));
    expect(typeof data === 'object' && data.series[0].values).toEqual([4, null, 6]);
  });

  it('chooses round steps that cover the numbers', () => {
    expect(ticks([3, 47], true)).toEqual([0, 10, 20, 30, 40, 50]);
    expect(ticks([-12, 30], true)).toEqual([-20, -10, 0, 10, 20, 30]);
    for (const set of [[0], [5], [-5], [0.001, 0.002], [1e9, 3e9], [0.1, 0.3]]) {
      const t = ticks(set, true);
      expect(t[0]).toBeLessThanOrEqual(Math.min(...set));
      expect(t.at(-1)).toBeGreaterThanOrEqual(Math.max(...set));
      expect(t.length).toBeLessThan(12);
    }
  });

  it('keeps the unit from the table', () => {
    expect(show(1200, ['£', ''])).toBe('£1,200');
    expect(show(-5, ['', '%'])).toBe('−5%');
  });
});

describe('chart blocks', () => {
  it.each(kinds)('draws a %s chart and keeps its table', (kind) => {
    const html = render(chart(kind, kind === 'scatter' ? '| X | Y |\n|---|---|\n| 1 | 4 |\n| 2 | 6 |' : '| Month | New |\n|---|---|\n| May | 4 |\n| June | 6 |'));
    expect(html).toContain('<svg');
    expect(html).toContain('<table>');
    expect(html).toContain('<figcaption>Title</figcaption>');
    expect(html).not.toMatch(/NaN|Infinity|undefined/);
  });

  it.each([
    ['bubble', 'Start with a kind'], ['pie', 'one column'], ['', 'Start with a kind'],
  ])('explains what to change for “%s”', (kind, message) => {
    const html = render(chart(kind, ROWS));
    expect(html).toContain(message);
    expect(html).toContain('<table>');
  });

  it('explains bad numbers, mixed units, negatives and missing tables', () => {
    expect(readChart('bar T', table('A|B', 'x|lots'))).toMatch(/Row 1, “B” is not a number/);
    expect(readChart('bar T', table('A|B|C', 'x|£1|2%'))).toMatch(/same unit/);
    expect(readChart('stacked T', table('A|B', 'x|-1'))).toMatch(/below zero/);
    expect(readChart('doughnut T', table('A|B', 'x|0'))).toMatch(/at least one number/);
    expect(readChart('scatter T', table('A|B', 'x|1'))).toMatch(/must be a number/);
    expect(readChart('line T', table('A|B', ...Array(201).fill('x|1')))).toMatch(/200 rows/);
    expect(render(':::chart bar T\n:::')).toContain('Add a table');
  });

  it('refuses numbers it cannot place truthfully', () => {
    expect(readChart('stacked T', table('A|B', `x|${'9'.repeat(308)}`))).toMatch(/too large/);
    expect(readChart('line T', table('A|B', 'x|0.0000000001'))).toMatch(/too small/);
    expect(readChart('bar T', table('A|B', 'x|1|99'))).toMatch(/more cells/);
    expect(readChart('scatter T', table('A|B', '£5|1', '7%|2'))).toMatch(/same unit.*first column/);
    expect(readChart('scatter T', table('A|B', 'Q1|1', 'Q2|2'))).toMatch(/must be a number/);
    expect(readChart('pie T', table('A|B', 'x|70%', 'y|70%'))).toMatch(/add up to 140%/);
    expect(readChart('scatter T', table('A|B', '£5|1', '£7|2'))).toMatchObject({ across: ['£', ''] });
  });

  it('never gives two axis steps the same label, or calls a small number zero', () => {
    for (const values of [[12001, 12009], [0.0000001, 0.0000002], [1e6, 1e6 + 3], [-12001, -12009]]) {
      const steps = ticks(values, false), names = showAll(steps, ['', '']);
      expect(new Set(names).size, names.join()).toBe(steps.length);
    }
    expect(show(0.0000001, ['', ''])).toBe('0.0000001');
    expect(showAll([10_000, 20_000], ['', ''])).toEqual(['10k', '20k']);
  });

  it('keeps numbers below the bars clear of the names', () => {
    const draw = (name: string) => render(`:::chart bar T\n| A | B |\n|---|---|\n| ${name} | -20 |\n| June | 30 |\n:::`);
    const place = (text: string) => new RegExp(`<text(?: class="c-value")? x="([\\d.]+)" y="([\\d.]+)"[^>]*>${text}<`, 'g');
    const spot = (html: string, text: string, value: boolean) => [...html.matchAll(place(text))].filter((m) => m[0].includes('c-value') === value).map((m) => [Number(m[1]), Number(m[2])])[0];
    const upright = draw('May');
    expect(spot(upright, 'May', false)[1] - spot(upright, '−20', true)[1]).toBeGreaterThan(12);
    const long = 'A long name that needs room '.repeat(3).trim(), beside = draw(long);
    const name = spot(beside, '[^<]*…', false), value = spot(beside, '−20', true);
    expect(value[1]).toBe(name[1]);
    // The value ends at its x and is about 24 wide; the name ends at its own x.
    expect(value[0] - 24).toBeGreaterThan(name[0]);
  });

  it('turns bars sideways before they become too thin to see', () => {
    const names = 'A|B|C|D|E|F|G|H', html = render(`:::chart bar T\n| M | ${names.replaceAll('|', ' | ')} |\n|${'---|'.repeat(9)}\n${Array.from({ length: 12 }, (_, i) => `| ${i + 1}m |${' 5 |'.repeat(8)}`).join('\n')}\n:::`);
    expect(html).toMatch(/text-anchor="end">1m</);
  });

  it('accepts shares that were rounded, and refuses ones that are wrong', () => {
    const pie = (share: number, rows: number) => readChart('pie T', table('A|B', ...Array.from({ length: rows }, (_, i) => `${i}x|${share}%`)));
    for (const [share, rows] of [[17, 6], [14, 7], [13, 8], [33, 3]]) expect(typeof pie(share, rows), `${rows} of ${share}`).toBe('object');
    for (const [share, rows] of [[70, 2], [30, 2], [20, 8]]) expect(typeof pie(share, rows), `${rows} of ${share}`).toBe('string');
  });

  it('reads very long cells quickly', () => {
    const from = performance.now();
    readChart('bar T', table('A|B', `${'['.repeat(40_000)}|1`));
    expect(performance.now() - from).toBeLessThan(500);
  });

  it.each(['| a |', '|---|---|', '| a | b |\n|---|---|', '| a | b |\n|---|---|\n| c |', '||', '| a | b |\n|---|---|\n| x | 0 |', '| a | b |\n|---|---|\n| x | -5 |'])('copes with %j', (rows) => {
    for (const kind of kinds) expect(render(chart(kind, rows)), kind).not.toMatch(/NaN|Infinity/);
  });

  it('keeps HTML in titles and cells as text', () => {
    const html = render(':::chart bar <img src=x onerror=alert(1)>\n| <script>a</script> | <b>n</b> |\n|---|---|\n| <img src=y> | 4 |\n:::');
    expect(html).not.toMatch(/<img|<script|<b>n/);
  });

  it('keeps the page after a chart with no closing line, and works inside an expandable block', () => {
    expect(render(`${chart('bar', ROWS, '')}\n\nThe rest`)).toContain('<p>The rest</p>');
    const body = `:::details More\n${chart('bar', ROWS)}\n## Hidden\n:::\n## Shown`;
    expect(render(body)).toMatch(/<details><summary>More<\/summary>.*<svg.*Hidden<\/h2><\/div><\/details><h2/s);
    expect(headings(body).map((h) => h.text)).toEqual(['Shown']);
  });

  it('keeps later headings and text when a closing line is missing', () => {
    const open = `## One\n${chart('bar', ROWS, '')}\n## Two\n## Three`;
    expect(headings(open).map((h) => h.text)).toEqual(['One', 'Two', 'Three']);
    const inside = `:::details More\n${chart('bar', ROWS, '')}\n:::\n## After\nText`;
    expect(render(inside)).toMatch(/<\/details><h2[^>]*>After<\/h2><p>Text<\/p>$/);
    expect(headings(inside).map((h) => h.text)).toEqual(['After']);
  });

  it('reads deeply nested and unclosed blocks quickly', () => {
    for (const part of [':::details a\n', ':::details a\n:::chart bar\n:::\n', ':::chart bar\n']) {
      const from = performance.now();
      headings(part.repeat(3000));
      expect(performance.now() - from, part).toBeLessThan(1500);
    }
  });
});

describe('diagram blocks', () => {
  it('shows the text beside the drawing, as text', () => {
    const html = render('```mermaid A <b>title</b>\nflowchart LR\nA["<img src=x>"]-->B\n```');
    expect(html).toContain('A &lt;b&gt;title&lt;/b&gt;</figcaption>');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).not.toMatch(/<img|<svg/);
    expect(render('```\nflowchart LR\n```')).toContain('<pre');
  });

  const diagrams = blocks.filter((b) => b.before.startsWith('```mermaid'));
  it.each(diagrams.map((b) => [b.name, b.after!.replace(/^\n|\n```$/g, '')]))('draws the %s in the insert menu', async (_, source) => {
    for (const dark of [false, true]) expect(await draw(source, dark)).toMatch(/^<svg[^>]*viewBox=/);
  });

  it.each([
    ['html label', 'flowchart LR\nA["<img src=x onerror=alert(1)><script>alert(1)</script>"]-->B'],
    ['script link', 'flowchart LR\nA-->B\nclick A "javascript:alert(1)"'],
    ['loosened settings', '%%{init: {"securityLevel":"loose","htmlLabels":true}}%%\nflowchart LR\nA["<iframe src=x></iframe>"]-->B\nclick A call alert(1)'],
    ['loosened front matter', '---\nconfig:\n  securityLevel: loose\n---\nflowchart LR\nA["<svg onload=alert(1)>"]-->B'],
  ])('puts no live markup in a drawing: %s', async (_, source) => {
    expect(await draw(source, false)).not.toMatch(/<script|<iframe|<img|<foreignObject|\son\w+\s*=\s*["']|(?:href|src)="javascript:/i);
  });

  it.each([
    ['a directive', '%%{init: {"x":"%\nflowchart\n"}}%%\nvenn-beta\nset A'],
    ['front matter', '---\ntitle: flowchart\n---\nvenn-beta\nset A'],
    ['another diagram', 'flowchart LR\nmermaid X {\nvenn-beta\nset A\n}'],
    ['another diagram inside a state', 'stateDiagram-v2\nstate Q {\nmermaid X {\nvenn-beta\nset A\n}\n}'],
  ])('refuses a kind that is not in the menu, hidden in %s', async (_, source) => {
    await expect(draw(source, false)).rejects.toThrow(/Start with a kind|its own block/);
  });

  it.each([
    ['class', 'classDiagram\nclass mermaid {\n+name string\n}'],
    ['table', 'erDiagram\nmermaid {\nstring name\n}'],
  ])('allows a %s with the name mermaid', async (_, source) => expect(await draw(source, false)).toContain('<svg'));

  it('takes settings before the kind of diagram only', async () => {
    const set = '%%{init: {"theme":"forest"}}%%';
    for (const head of [set, `%% note\n\n${set}`, `---\ntitle: T\n---\n${set}\n${set}`]) expect(await draw(`${head}\nflowchart LR\nA-->B`, false), head).toContain('<svg');
    for (const late of [`flowchart LR\nA-->B\n${set}\nB-->C`, `flowchart LR\nA-->B ${set}`, `${set}\nflowchart LR\n%% note\n${set}\nA-->B`]) await expect(draw(late, false), late).rejects.toThrow(/before the kind/);
    const from = performance.now();
    for (const slow of ['%%{'.repeat(3300), '%%\n'.repeat(3300), '%% \n \n'.repeat(1600)]) await draw(`${slow}flowchart LR`, false).catch(() => {});
    expect(performance.now() - from).toBeLessThan(1500);
  });

  it('ignores a layout chosen by the page', async () => {
    const plain = (await draw('flowchart LR\nA-->B', false)).length;
    for (const source of ['%%{init: {"layout":"swimlane"}}%%\nflowchart LR\nA-->B', '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nA-->B']) expect(Math.abs((await draw(source, false)).length - plain)).toBeLessThan(20);
  });

  it('refuses text that is not a diagram, then draws the next one', async () => {
    await expect(draw('hello', false)).rejects.toThrow(/Start with a kind/);
    await expect(draw('venn-beta\nset A', false)).rejects.toThrow(/Start with a kind/);
    await expect(draw('%%{init: {"theme":"dark"}}%%\nvenn-beta\nset A', false)).rejects.toThrow(/Start with a kind/);
    await expect(draw(`flowchart LR\n${'A-->B\n'.repeat(MAX_DIAGRAM)}`, false)).rejects.toThrow();
    expect(await draw('flowchart LR\nA-->B', false)).toContain('<svg');
  });

  it('keeps no outside address in a drawing', async () => {
    const svg = await draw('flowchart LR\nA@{ img: "https://example.com/a.png", label: "x" }-->B\nclick B "https://example.com/b"', false).catch(() => '');
    expect(svg).not.toContain('example.com');
  });
});

describe('drawing in a worker', () => {
  const made: (Drawer & { sent: { source: string }[]; ended: boolean })[] = [];
  const setup = () => {
    made.length = 0;
    return makeDrawer(() => {
      const one = { sent: [] as { source: string }[], ended: false, onmessage: null, onerror: null, postMessage(m: { source: string }) { one.sent.push(m); }, terminate() { one.ended = true; } };
      made.push(one as never);
      return one as unknown as Drawer;
    }, 3000, 30_000);
  };
  const say = (data: unknown, which = made.length - 1) => (made[which].onmessage as (e: unknown) => void)({ data });
  const live = () => new AbortController().signal;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('stops a worker that goes quiet, explains why, and draws the next diagram in a new one', async () => {
    const draw = setup();
    const slow = expect(draw('slow', false, live())).rejects.toThrow(/too long/), next = draw('next', false, live());
    say('working');
    await vi.advanceTimersByTimeAsync(2900);
    expect(made[0].ended).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await slow;
    expect(made[0].ended).toBe(true);
    say({ svg: '<svg/>' });
    expect(await next).toBe('<svg/>');
    await expect(draw('slow', false, live())).rejects.toThrow(/too long/);
    expect(made.flatMap((m) => m.sent.map((s) => s.source))).toEqual(['slow', 'next']);
  });

  it('waits for a slow connection, but not for ever', async () => {
    const draw = setup();
    const result = expect(draw('a', false, live())).rejects.toThrow(/too long/);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(made[0].ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    await result;
  });

  it('ends a drawing the reader left, without calling it slow, and starts the next', async () => {
    const draw = setup(), left = new AbortController();
    const gone = expect(draw('a', false, left.signal)).rejects.toThrow(/could not be drawn/), next = draw('b', false, live());
    say('working');
    left.abort();
    await vi.advanceTimersByTimeAsync(400);
    await gone;
    expect(made[0].ended).toBe(true);
    // A late answer from the stopped worker belongs to nobody.
    say({ svg: 'late' }, 0);
    say({ svg: 'b' });
    expect(await next).toBe('b');
    const again = draw('a', false, live());
    say({ svg: 'a' });
    expect(await again).toBe('a');
  });

  it('keeps a worker that is still loading while someone types, then draws the last text', async () => {
    const draw = setup();
    for (let i = 0; i < 3; i++) {
      const typing = new AbortController();
      void draw(`t${i}`, false, typing.signal).catch(() => {});
      typing.abort();
      await vi.advanceTimersByTimeAsync(400);
    }
    const last = draw('last', false, live());
    expect(made).toHaveLength(1);
    expect(made[0].ended).toBe(false);
    say('working');
    say({ svg: 'old' });
    say({ svg: 'new' });
    expect(await last).toBe('new');
    expect(made).toHaveLength(1);
  });

  it('still ends an unwanted slow drawing once the worker has begun', async () => {
    const draw = setup(), left = new AbortController();
    const gone = expect(draw('a', false, left.signal)).rejects.toThrow(/could not be drawn/);
    left.abort();
    await vi.advanceTimersByTimeAsync(5000);
    expect(made[0].ended).toBe(false);
    say('working');
    await vi.advanceTimersByTimeAsync(400);
    await gone;
    expect(made[0].ended).toBe(true);
  });

  it('draws a diagram again after the worker did not load', async () => {
    const draw = setup();
    const failed = draw('a', false, live()).catch((e) => e);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await failed).toBeInstanceOf(Again);
    const again = draw('a', false, live());
    say('working');
    say({ svg: 'a' });
    expect(await again).toBe('a');
  });

  it('skips very many cancelled drawings', async () => {
    const draw = setup(), left = new AbortController();
    const first = draw('first', false, live());
    for (let i = 0; i < 50_000; i++) void draw(`${i}`, false, left.signal);
    const last = draw('last', false, live());
    left.abort();
    say({ svg: '1' });
    say({ svg: '2' });
    expect([await first, await last]).toEqual(['1', '2']);
  });

  it('has the worker report before it starts, so the limit covers its first diagram', async () => {
    const posted: unknown[] = [];
    vi.stubGlobal('postMessage', (m: unknown) => posted.push(m));
    vi.stubGlobal('onmessage', undefined);
    await import('../src/web/diagram.worker');
    void (globalThis as unknown as { onmessage: (e: unknown) => unknown }).onmessage({ data: { source: 'flowchart LR\nA-->B', dark: false } });
    expect(posted).toEqual(['working']);
    vi.unstubAllGlobals();
  });

  it('skips drawings nobody is waiting for', async () => {
    const draw = setup(), left = new AbortController();
    const first = draw('first', false, live());
    void draw('left', false, left.signal);
    const last = draw('last', false, live());
    left.abort();
    say({ svg: '1' });
    expect(await first).toBe('1');
    say({ svg: '3' });
    expect(await last).toBe('3');
    expect(made[0].sent.map((s) => s.source)).toEqual(['first', 'last']);
  });
});
