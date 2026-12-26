import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { blocks, templates } from '../src/web/blocks';
import { curve, drift, edgesOf, layout, linkTitles } from '../src/web/graph';
import { CORNER } from '../src/web/GraphView';
import { headings, Markdown, safeHref } from '../src/web/markdown';
import { me, pages, teams, type Page, type Role, type Visibility } from '../src/web/sample';
import { Endpoint } from '../src/web/ApiView';
import { website } from '../src/web/website';
import { sampleSpec } from '../src/web/api-sample';
import { apiAccess, canEdit, canRead, newApi, startApis, StoreProvider } from '../src/web/state';
import { at, parseRoute } from '../src/web/address';
import { files } from '../src/web/files';
import { parse } from '../src/web/parse';
import { MainButton } from '../src/web/MainButton';
import { SiteView } from '../src/web/views';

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

describe('who can read a page', () => {
  const page = (visibility: Visibility, shares?: string[]): Page => ({ id: 'x', team: 't', title: 'X', visibility, author: 'Author', updated: '', body: '', shares });
  const cases: [Visibility, Role, boolean][] = [
    ['public', 'none', true], ['company', 'none', true], ['team', 'none', false], ['private', 'none', false],
    ['team', 'viewer', true], ['team', 'editor', true], ['team', 'owner', true],
    ['private', 'viewer', false], ['private', 'editor', false], ['private', 'owner', false],
  ];
  it.each(cases)('%s page, role %s: %s', (visibility, role, allowed) => expect(canRead(page(visibility), role, 'Someone')).toBe(allowed));

  it('lets in the author of a private page and people it is shared with, and nobody else', () => {
    expect(canRead(page('private'), 'editor', 'Author')).toBe(true);
    expect(canRead(page('private', ['Someone']), 'none', 'Someone')).toBe(true);
    expect(canRead(page('team', ['Someone']), 'none', 'Someone')).toBe(true);
    expect(canRead(page('private', ['Someone']), 'owner', 'Other')).toBe(false);
  });

  it('does not let a reader from outside the team edit', () => {
    const outside = teams.find((t) => t.role === 'none')!;
    for (const level of ['public', 'company', 'team', 'private'] as const) expect(canEdit(page(level), outside)).toBe(false);
  });

  it('hides restricted sample pages of other teams, and shows the one shared by name', () => {
    const seen = pages.filter((x) => canRead(x, teams.find((t) => t.id === x.team)!.role)).map((x) => x.id);
    expect(seen).not.toContain('pay-review');
    expect(seen).not.toContain('hiring-notes');
    expect(seen).toContain('tooling-budget');
  });
});

describe('team APIs', () => {
  const team = (id: string) => teams.find((t) => t.id === id)!;
  const as = (role: Role) => ({ ...team('design'), role });
  const spec = JSON.stringify(sampleSpec);
  const inApp = (node: ReactNode) => renderToStaticMarkup(<StoreProvider>{node}</StoreProvider>);

  it('puts an imported API in the chosen team at the chosen level', () => {
    expect(newApi(spec, 'x', as('editor'), 'team')).toMatchObject({ id: 'x', team: 'design', visibility: 'team' });
    expect(newApi(spec, 'x', as('owner'), 'public').visibility).toBe('public');
  });

  it.each(['viewer', 'none'] as const)('refuses an import from a %s', (role) => {
    for (const level of ['public', 'company', 'team', 'private'] as const) expect(() => newApi(spec, 'x', as(role), level)).toThrow(/Only owners and editors/);
  });

  it('refuses a public import from an editor', () => {
    expect(() => newApi(spec, 'x', as('editor'), 'public')).toThrow(/Only a team owner/);
  });

  it('hides restricted APIs of other teams', () => {
    const seen = startApis.filter((api) => canRead(api, team(api.team).role)).map((api) => api.id);
    expect(seen).toEqual(['superstack', 'deploys', 'leave', 'expenses']);
  });

  it('gives a team site an API section only when the reader can open one of its APIs', () => {
    const site = (id: string, section?: 'api') => inApp(<SiteView team={team(id)} section={section} />);
    expect(site('finance')).toContain('>APIs</button>');
    const finance = site('finance', 'api');
    expect(finance).toContain('Expenses API');
    expect(finance).not.toMatch(/Payroll|Leave API|Super Stack API/);
    for (const section of [undefined, 'api'] as const) expect(site('operations', section)).not.toMatch(/>APIs<|Supplier contracts/);
  });

  it('offers adding an API to editors and not to outsiders', () => {
    expect(inApp(<SiteView team={team('design')} />)).toContain('Add API');
    expect(inApp(<SiteView team={team('finance')} section="api" />)).not.toContain('Add API');
  });

  it('shows an endpoint of a hidden API exactly like one that does not exist', () => {
    const at = (value: string) => inApp(<Endpoint value={value} home="finance" />).replace(value, '');
    expect(at('GET /runs')).toBe(at('GET /nowhere'));
    expect(at('GET /claims')).toContain('/a/expenses-');
  });

  it('opens only an API of the page\'s own team, unless the author names another', () => {
    const at = (value: string, home = 'finance') => inApp(<Endpoint value={value} home={home} />);
    expect(at('GET /health', 'engineering')).toContain('/a/superstack-');
    expect(at('GET /health in superstack')).toContain('/a/superstack-');
    const missing = at('GET /health').replace('GET /health', '');
    for (const value of ['GET /health in nowhere', 'GET /health of superstack', 'GET /health superstack', 'GET /health in superstack now', 'GET /health in', 'GET /runs in payroll']) expect(at(value).replace(value, '')).toBe(missing);
  });

  it('changes access to an API only for the people who may', () => {
    const base = startApis.find((api) => api.id === 'deploys')!, as = (role: Role) => ({ ...team('engineering'), role });
    const to = (role: Role, visibility: Visibility, from: Partial<typeof base> = {}) => () => apiAccess({ ...base, ...from }, as(role), { visibility, shares: ['Tomas Varga'] });
    for (const role of ['viewer', 'none'] as const) for (const level of ['public', 'company', 'team', 'private'] as const) expect(to(role, level)).toThrow(/cannot change/);
    expect(to('editor', 'company')()).toMatchObject({ id: 'deploys', visibility: 'company', shares: ['Tomas Varga'] });
    expect(to('editor', 'public')).toThrow(/Only a team owner/);
    expect(to('owner', 'public')().visibility).toBe('public');
    expect(to('editor', 'company', { visibility: 'public' })).toThrow(/cannot change/);
    expect(to('owner', 'private')).toThrow(/Only the author/);
    expect(to('owner', 'team', { visibility: 'private' })).toThrow(/cannot change/);
    expect(to('editor', 'private', { author: me })().visibility).toBe('private');
  });
});

describe('addresses', () => {
  it('opens team API sections and single APIs', () => {
    expect(parseRoute('/apis/finance')).toEqual({ view: 'team-apis', id: 'finance' });
    expect(parseRoute('/reference/expenses')).toEqual({ view: 'reference', id: 'expenses' });
    expect(parseRoute('/reference').view).toBe('missing');
  });

  it('sends unknown addresses to the not found page', () => {
    expect(parseRoute('/zzz').view).toBe('missing');
    expect(parseRoute('/').view).toBe('welcome');
    expect(parseRoute('/p/on-call')).toEqual({ view: 'page', id: 'on-call' });
  });
});

describe('addresses', () => {
  it('gives website pages short addresses that lead back to them', () => {
    for (const { id } of website) { expect(at(`/p/${id}`)).toBe(`/${id}`); expect(parseRoute(`/${id}/`)).toEqual({ view: 'page', id }); }
    expect(at('/p/on-call')).toBe('/p/on-call');
  });

  it('writes a file for each place that can be opened, and none for hidden pages', () => {
    const all = files(), paths = all.map((f) => f.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) expect(parseRoute(path).view, path).not.toBe('missing');
    for (const path of ['/', '/home', '/write', '/e/write', '/d/engineering', '/p/on-call', '/apis/engineering']) expect(paths).toContain(path);
    for (const path of ['/p/pay-review', '/e/pay-review', '/reference/payroll', '/e/expenses']) expect(paths).not.toContain(path);
    // Only the website is offered to search engines, not the invented organisation.
    expect(all.filter((f) => f.index).map((f) => f.path).sort()).toEqual(['/', ...website.map((x) => `/${x.id}`)].sort());
    for (const f of all.filter((x) => x.index)) expect(f.about.length, f.path).toBeGreaterThan(30);
  });
});

describe('website pages', () => {
  it('show what they describe', () => {
    const kinds = parse(website.find((x) => x.id === 'visuals')!.body).map((b) => b.type);
    expect(kinds).toContain('chart');
    expect(kinds).toContain('diagram');
    // A fence with the name of a block is a block written the wrong way.
    for (const x of website) expect(x.body, x.id).not.toMatch(/```(chart|table|note|details)/);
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

describe('links between pages', () => {
  it('finds wiki links once each', () => {
    expect(linkTitles('[[A]] then [[B|bee]] then [[A]]')).toEqual(['A', 'B']);
  });

  it('omits links to pages the viewer was not given', () => {
    const visible = [{ id: 'a', title: 'A', body: '[[B]] [[Hidden]]' }, { id: 'b', title: 'B', body: '[[A]]' }];
    expect(edgesOf(visible)).toEqual([{ from: 'a', to: 'b' }]);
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
    const nodes = pages.filter((page) => !page.draftFrom).map((page) => ({ id: page.id, group: page.team, room: page.title.length * 6.8 }));
    const points = layout(nodes, edgesOf(pages), w, h);
    const clashes = points.flatMap((a, i) => points.slice(i + 1).filter((b, j) =>
      Math.abs(a.x - b.x) < (nodes[i].room + nodes[i + 1 + j].room) / 2 && Math.abs(a.y - b.y) < 16).map((b) => `${a.id}/${b.id}`));
    expect(clashes).toEqual([]);
  });
});

describe('sample content', () => {
  it('has unique IDs, known teams and no broken links', () => {
    expect(new Set(pages.map((page) => page.id)).size).toBe(pages.length);
    const titles = new Set(pages.map((page) => page.title));
    const ids = new Set(pages.map((page) => page.id));
    for (const page of pages) {
      expect(teams.some((t) => t.id === page.team)).toBe(true);
      for (const title of linkTitles(page.body)) expect(titles, `${page.id}: ${title}`).toContain(title);
    }
    for (const team of teams) for (const item of team.news) expect(ids).toContain(item.page);
  });
});

describe('main button', () => {
  it('is a button or a link, and names itself once', () => {
    const button = renderToStaticMarkup(<MainButton text="Publish" disabled />);
    expect(button).toMatch(/^<button disabled="" class="button main"><span>Publish<\/span><span class="main-on" aria-hidden="true">Publish/);
    expect(renderToStaticMarkup(<MainButton text="Continue" href="#e-x" />)).toMatch(/^<a href="#e-x" class="button main">/);
  });
});
