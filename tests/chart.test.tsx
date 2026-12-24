import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { blocks } from '../src/web/blocks';
import { kinds, readChart, show, ticks, toNumber } from '../src/web/chart';
import { draw, MAX_DIAGRAM } from '../src/web/Diagram';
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

  it('refuses text that is not a diagram, then draws the next one', async () => {
    await expect(draw('hello', false)).rejects.toThrow();
    await expect(draw(`flowchart LR\n${'A-->B\n'.repeat(MAX_DIAGRAM)}`, false)).rejects.toThrow();
    expect(await draw('flowchart LR\nA-->B', false)).toContain('<svg');
  });
});
