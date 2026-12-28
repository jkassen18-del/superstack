import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { blocks, templates } from '../src/web/blocks';
import { digest, nameOf } from '../src/shared/plain';
import { curve, drift, layout } from '../src/web/graph';
import { choose, MOST_SHOWN } from '../src/web/GraphScreen';
import { between, CORNER } from '../src/web/GraphView';
import { headings, Markdown, safeHref } from '../src/web/markdown';
import { parseRoute } from '../src/web/address';
import { readFile } from '../src/web/front';
import { parse } from '../src/shared/parse';
import { MainButton } from '../src/web/MainButton';
import { slug } from '../src/web/dialogs';
import { when } from '../src/web/state';
import { pages } from './support/sample';

const files = import.meta.glob<string>('../content/website/*.md', { query: '?raw', import: 'default', eager: true });
const render = (body: string) =>
  renderToStaticMarkup(<Markdown body={body} link={(t, label, key) => <a key={key} href={`#${t}`}>{label}</a>} embed={(kind, value) => <i>{kind}: {value}</i>} />);

describe('page rendering', () => {
  it('shows HTML as text instead of running it', () => {
    const html = render('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>');
    expect(html).not.toMatch(/<img|<script/);
    expect(html).toContain('&lt;script&gt;');
  });

  it.each(['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.example', 'http://plain.example'])('drops the link target %s', (href) => {
    expect(safeHref(href)).toBeUndefined();
    expect(render(`[click](${href})`)).not.toContain('<a');
  });

  it('keeps safe links, wiki links and lists', () => {
    expect(render('[site](https://example.com)')).toContain('href="https://example.com"');
    expect(render('See [[On-call|the rota]]')).toContain('>the rota</a>');
    expect(render('- [x] one\n- [ ] two')).toContain('data-done="true"');
  });
});

describe('page blocks', () => {
  it('draws status, panels, expand and API blocks', () => {
    expect(render('{status:Done|green}')).toContain('data-color="green">Done<');
    expect(render('> [!WARNING] Careful')).toContain('data-kind="warning"');
    expect(render(':::details More\n- one\n:::')).toContain('<summary>More</summary><div><ul><li>one</li></ul></div>');
    expect(render('@[api](GET /pages/{id})')).toContain('api: GET /pages/{id}');
  });

  it('keeps HTML inside blocks as text, and copes with an unclosed block', () => {
    expect(render(':::details <img src=x>\n<script>1</script>')).not.toMatch(/<img|<script/);
    expect(render('{status:<b>x</b>|red}')).not.toContain('<b>');
    expect(render('{status:x|url(evil)}')).not.toContain('class="status"');
  });

  it('has templates and blocks that render', () => {
    for (const t of templates) expect(() => render(t.body)).not.toThrow();
    for (const b of blocks) expect(render(b.before + b.sample + (b.after ?? '')), b.name).toContain(b.sample.split(' ')[0]);
  });
});

describe('tables', () => {
  it.each(['|', '||', '| |', '|---|', '|---|---|\n| a | b |', '| a |\n|---|', '| a | b |\n| c |'])('copes with %j', (body) => {
    expect(() => render(body)).not.toThrow();
  });

  it('keeps every row that is not the line under the headings', () => {
    const html = render('| A | B |\n|---|:-:|\n| - | - |');
    expect(html).toContain('<th scope="col">A</th>');
    expect(html).toContain('<td>-</td><td>-</td>');
    expect(html).not.toContain('---');
  });

  it('keeps a pipe that is escaped or inside code', () => {
    expect(render('| a \\| b | `x|y` |')).toContain('<th scope="col">a | b</th><th scope="col"><code>x|y</code></th>');
  });
});

describe('headings and expandable blocks', () => {
  it('gives repeated and non-Latin headings their own IDs, matching the contents list', () => {
    const body = '## Steps\n\n## Steps\n\n## Ελληνικά\n\n## 日本語\n\n:::details More\n## Steps\n:::';
    const ids = [...render(body).matchAll(/<h2 id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(5);
    expect(headings(body).map((h) => h.id)).toEqual(ids.slice(0, 4));
  });

  it('nests blocks, and stops at a sensible depth', () => {
    const html = render(':::details One\n:::details Two\ninside\n:::\nafter\n:::\nend');
    expect(html).toContain('<summary>Two</summary><div><p>inside</p></div></details><p>after</p></div></details><p>end</p>');
    expect(() => render(':::details x\n'.repeat(3000))).not.toThrow();
  });
});

describe('addresses', () => {
  it('opens each place, and sends the rest to the not found page', () => {
    expect(parseRoute('/')).toEqual({ view: 'home' });
    expect(parseRoute('/drafts/')).toEqual({ view: 'drafts' });
    expect(parseRoute('/sign-in')).toEqual({ view: 'sign-in' });
    expect(parseRoute('/d/eng')).toEqual({ view: 'site', id: 'eng' });
    expect(parseRoute('/p/0af')).toEqual({ view: 'page', id: '0af' });
    expect(parseRoute('/e/0af/')).toEqual({ view: 'edit', id: '0af' });
    for (const path of ['/zzz', '/p', '/p/', '/p/a/b', '/p/..%2Fsession', '/p/A?x', '//p/a', '/x/a']) expect(parseRoute(path), path).toEqual({ view: 'missing' });
  });

  it('makes the address of a team from its name', () => {
    for (const [name, id] of [['Engineering', 'engineering'], ['  Équipe Été 2 ', 'equipe-ete-2'], ['R&D / Labs', 'r-d-labs'], ['日本', ''], [`${'a'.repeat(39)} b`, 'a'.repeat(39)]]) expect(slug(name)).toBe(id);
  });
});

describe('times', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  it.each([['2026-12-26T11:59:40Z', 'Just now'], ['2026-12-26T12:00:09Z', 'Just now'], ['2026-12-26T11:59:00Z', '1 minute ago'], ['2026-12-26T09:00:00Z', '3 hours ago'], ['2026-12-20T09:00:00Z', '20 Dec'], ['2024-01-05T09:00:00Z', '5 Jan 2024'], ['x', '']])('%s is shown as %j', (time, text) => expect(when(time, now)).toBe(text));
});

describe('Markdown files', () => {
  it('take their title from the top, the first heading or the name', () => {
    expect(readFile('---\ntitle: "On call"\ntags: x\n---\n\nText', 'a.md')).toEqual({ title: 'On call', body: 'Text' });
    expect(readFile('\uFEFF# Leave\r\n\r\nTake it.', 'a.md')).toEqual({ title: 'Leave', body: 'Take it.' });
    expect(readFile('---\ntitle: A\n---\n# B\n\nText', 'a.md')).toEqual({ title: 'A', body: '# B\n\nText' });
    expect(readFile('Text', 'first-week_plan.md')).toEqual({ title: 'First week plan', body: 'Text' });
    // A line across the page is not the start of a header.
    expect(readFile('---\n\nText', '.md')).toEqual({ title: 'Untitled', body: '---\n\nText' });
  });

  it('hold the pages of the website, which are read whole and link to each other', () => {
    const site = Object.entries(files).map(([name, source]) => readFile(source, name)), titles = site.map((x) => x.title), names = titles.map(nameOf);
    expect(site.length).toBeGreaterThan(5);
    expect(new Set(titles).size).toBe(titles.length);
    for (const page of site) {
      for (const name of digest(page.body).links) expect(names, `${page.title}: ${name}`).toContain(name);
      // A fence with the name of a block is a block written the wrong way.
      expect(page.body, page.title).not.toMatch(/```(chart|table|note|details)/);
      expect(render(page.body), page.title).not.toContain('class="chart-fault"');
    }
    expect(parse(site.find((x) => x.title === 'Charts and diagrams from text')!.body).map((b) => b.type)).toEqual(expect.arrayContaining(['chart', 'diagram']));
  });
});

describe('very large tables', () => {
  it('are shown as text by the page view', () => {
    const start = performance.now(), html = renderToStaticMarkup(<Markdown body={`Intro\n\n|${'a|'.repeat(5000)}\n${'|\n'.repeat(5000)}`} link={() => null} embed={() => null} />);
    expect(html).not.toContain('<table');
    expect(html).toContain('too large to show as a table');
    expect(renderToStaticMarkup(<Markdown body={`:::chart bar Sales\n|${'a|'.repeat(70)}\n${'|\n'.repeat(70)}:::`} link={() => null} embed={() => null} />)).toContain('<strong>Sales</strong>');
    expect(performance.now() - start).toBeLessThan(2000);
    const many = renderToStaticMarkup(<Markdown body={`|${'a|'.repeat(60)}\n${'|\n'.repeat(60)}\n`.repeat(50)} link={() => null} embed={() => null} />);
    expect(many.match(/<table/g)!.length).toBe(5);
  });
});

/** The links between sample pages, as the server finds them. */
function edgesOf(list: typeof pages) {
  const byName = new Map(list.map((x) => [nameOf(x.title), x.id]));
  return between(list, list.flatMap((x) => digest(x.body).links.flatMap((name) => { const to = byName.get(name); return to ? [{ from: x.id, to }] : []; })));
}

describe('links between pages', () => {
  it('draws one line for two pages, and none to a page that is not shown', () => {
    const shown = ['a', 'b'].map((id) => ({ id, title: id, team: 't' }));
    expect(between(shown, [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'a', to: 'hidden' }, { from: 'a', to: 'a' }])).toEqual([{ from: 'b', to: 'a' }]);
  });

  it('filters the graph by team and title, with the pages next to them', () => {
    const page = (id: string, team: string) => ({ id, team, title: `Page ${id}`, visibility: 'team' as const, updated: '' }), all = [page('a', 'x'), page('b', 'y'), page('c', 'y'), page('d', 'y')];
    const links = [{ from: 'a', to: 'b' }, { from: 'c', to: 'a' }], ids = (team: string, words: string) => choose(all, links, team, words).shown.map((x) => x.id);
    expect(ids('', '')).toEqual(['a', 'b', 'c', 'd']);
    expect(ids('x', '')).toEqual(['a', 'b', 'c']);
    expect(ids('', 'PAGE B')).toEqual(['a', 'b']);
    expect(ids('x', 'page b')).toEqual([]);
    const many = Array.from({ length: 400 }, (_, i) => page(`${i}`, 'x')), most = choose(many, [{ from: '399', to: '398' }], '', '');
    expect([most.all, most.shown.length]).toEqual([400, MOST_SHOWN]);
    expect(most.shown.slice(0, 2).map((x) => x.id).sort()).toEqual(['398', '399']);
  });

  it('keeps the corner with the pause button free of pages and labels', () => {
    for (const [w, h] of [[266, 218], [330, 520], [700, 460], [1300, 700]]) for (let n = 2; n <= 24; n++) {
      const nodes = Array.from({ length: n }, (_, i) => ({ id: `${i}`, group: `${i % 5}`, room: w > 600 ? 60 + (i % 4) * 30 : 20 }));
      const links = nodes.slice(1).map((x, i) => ({ from: `${i >> 1}`, to: x.id }));
      layout(nodes, links, w, h, CORNER).forEach((q, i) => expect(q.x + nodes[i].room / 2 > w - CORNER && q.y > h - CORNER - 32, `${n} at ${w}`).toBe(false));
    }
  });

  it('curves links between their pages, even when two share a place', () => {
    expect(curve({ x: 0, y: 0 }, { x: 100, y: 0 })).toBe('M0 0Q50 13 100 0');
    expect(curve({ x: 5, y: 5 }, { x: 5, y: 5 })).toBe('M5 5Q5 5 5 5');
  });

  it('keeps drifting pages within 4 pixels, moving slowly', () => {
    for (let i = 0; i < 40; i++) for (let t = 0; t < 60; t += 0.7) {
      const [x, y] = drift(i, t), [x2, y2] = drift(i, t + 0.1);
      expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(4);
      expect(Math.hypot(x - x2, y - y2)).toBeLessThan(0.4);
    }
  });

  it('lays the graph out the same way each time, inside its frame', () => {
    const nodes = pages.map((page) => ({ id: page.id, group: page.team }));
    const run = () => layout(nodes, edgesOf(pages), 800, 500);
    expect(run()).toEqual(run());
    for (const q of run()) {
      expect(q.x).toBeGreaterThan(0); expect(q.x).toBeLessThan(800);
      expect(q.y).toBeGreaterThan(0); expect(q.y).toBeLessThan(500);
    }
  });
});

describe('graph labels', () => {
  it.each([[1100, 600], [900, 330], [700, 420]])('do not overlap at %d by %d', (w, h) => {
    const nodes = pages.filter((page) => !page.id.startsWith('draft-')).map((page) => ({ id: page.id, group: page.team, room: page.title.length * 6.8 }));
    const points = layout(nodes, edgesOf(pages), w, h);
    const clashes = points.flatMap((a, i) => points.slice(i + 1).filter((b, j) =>
      Math.abs(a.x - b.x) < (nodes[i].room + nodes[i + 1 + j].room) / 2 && Math.abs(a.y - b.y) < 16).map((b) => `${a.id}/${b.id}`));
    expect(clashes).toEqual([]);
  });
});

describe('main button', () => {
  it('is a button or a link, and names itself once', () => {
    const button = renderToStaticMarkup(<MainButton text="Publish" disabled />);
    expect(button).toMatch(/^<button disabled="" class="button main"><span>Publish<\/span><span class="main-on" aria-hidden="true">Publish/);
    expect(renderToStaticMarkup(<MainButton text="Continue" href="#e-x" />)).toMatch(/^<a href="#e-x" class="button main">/);
  });
});
