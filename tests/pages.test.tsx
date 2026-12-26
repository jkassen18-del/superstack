// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/web/App';
import { GraphView } from '../src/web/GraphView';
import type { Page, Team } from '../src/web/sample';
import { useApp } from '../src/web/state';

/** These follow the QA findings in OFF-157. The signed-in sample person is an editor or owner of Engineering. */
let root: Root, box: HTMLElement, app: ReturnType<typeof useApp>, reduced = false;
const seen: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
const Spy = () => { app = useApp(); return null; };
const button = (name: string, within: ParentNode = box) => [...within.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.querySelector('span')?.textContent ?? b.textContent)!.startsWith(name))!;
const press = (name: string) => act(async () => button(name, box.querySelector('dialog') ?? box).click());
const visit = (path: string) => act(async () => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); });
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
const level = (name: string) => [...box.querySelectorAll<HTMLLabelElement>('dialog .levels label')].find((l) => l.textContent!.startsWith(name))!;
const choose = (name: string) => act(async () => level(name).querySelector('input')!.click());
const pageOf = (id: string) => app.pages.find((p) => p.id === id)!;

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { constructor(tell: never) { seen.push(tell); } observe() {} disconnect() {} });
});
beforeEach(() => {
  localStorage.clear();
  reduced = false;
  seen.length = 0;
  history.replaceState(null, '', '/p/on-call');
  document.body.append(box = document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); });
const open = () => act(async () => root.render(<App />));
const edit = (id: string, body: string) => act(async () => app.keep(id, { title: pageOf(id).title, body }));

/** `App` has a store of its own, so the spy sits inside it, beside the labels of the page. */
vi.mock('../src/web/collab', async (load) => {
  const real = await load<typeof import('../src/web/collab')>();
  return { ...real, Labels: (props: Parameters<typeof real.Labels>[0]) => <><Spy /><real.Labels {...props} /></> };
});

describe('sharing', () => {
  it('removes the people a page was shared with when it is published as private, and says so first', async () => {
    await open();
    await act(async () => { app.changePage('on-call', { author: 'Noor Ellis', shares: ['Tomas Varga'] }); });
    await edit('on-call', 'New text');
    await visit('/e/on-call');
    await press('Publish');
    expect(box.querySelector('dialog')!.textContent).not.toContain('removes everyone');
    await choose('Private');
    expect(box.querySelector('dialog')!.textContent).toContain('removes everyone it was shared with');
    await press('Publish');
    expect(pageOf('on-call')).toMatchObject({ visibility: 'private', body: 'New text' });
    expect(pageOf('on-call').shares ?? []).toEqual([]);
  });

  it('keeps the people when the level stays the same', async () => {
    await open();
    await act(async () => { app.publish('incident-response', 'x', 'Incident response'); });
    expect(pageOf('incident-response').shares).toEqual(['Tomas Varga']);
  });

  it('does not open a private page wider while it has unpublished changes', async () => {
    await open();
    await act(async () => { app.changePage('on-call', { author: 'Noor Ellis', visibility: 'private' }); });
    await edit('on-call', 'New text');
    await press('Share');
    for (const name of ['Company', 'Engineering']) {
      expect(level(name).querySelector('input')!.disabled, name).toBe(true);
      expect(level(name).textContent).toContain('Publish or discard your changes first');
    }
    await press('Cancel');
    await act(async () => app.keep('on-call'));
    await press('Share');
    expect(level('Engineering').querySelector('input')!.disabled).toBe(false);
  });

  it('says who can read a private page that someone else shared', async () => {
    await open();
    await visit('/p/tooling-budget');
    expect(box.querySelector('.byline .level')!.getAttribute('title')).toBe('The author and people they share it with');
    await act(async () => { app.changePage('tooling-budget', { author: 'Noor Ellis' }); });
    expect(box.querySelector('.byline .level')!.getAttribute('title')).toBe('You and people you share with');
  });
});

describe('unpublished changes', () => {
  it('are not deleted by restoring a version without saying so', async () => {
    await open();
    await visit('/p/incident-response');
    const old = pageOf('incident-response').history!.findIndex((v, i) => i > 0 && v.body);
    await edit('incident-response', 'My unpublished words');
    await press('History');
    await act(async () => box.querySelectorAll<HTMLElement>('dialog .history li button')[old].click());
    expect(button('Restore this version', box.querySelector('dialog')!)).toBeUndefined();
    expect(box.querySelector('dialog')!.textContent).toContain('Restoring deletes them');
    await press('Close');
    expect(app.work['incident-response'].body).toBe('My unpublished words');
    await act(async () => app.keep('incident-response'));
    await press('History');
    await act(async () => box.querySelectorAll<HTMLElement>('dialog .history li button')[old].click());
    expect(button('Restore this version', box.querySelector('dialog')!)).toBeDefined();
  });
});

describe('keyboard focus', () => {
  it('moves to the page after choosing a link in the phone menu', async () => {
    await open();
    await act(async () => box.querySelector<HTMLElement>('.topbar button')!.click());
    const link = box.querySelector<HTMLElement>('.sidebar a[href="/graph"]')!;
    link.focus();
    await act(async () => link.click());
    await frame();
    expect(document.activeElement).toBe(box.querySelector('main h1'));
  });

  it('stays on the page after "Discard changes", when reading and when editing', async () => {
    await open();
    await edit('on-call', 'x');
    button('Discard changes').focus();
    await press('Discard changes');
    await frame();
    expect(document.activeElement).toBe(box.querySelector('main h1'));
    localStorage.setItem('editor-mode', 'markdown');
    await edit('on-call', 'x');
    await visit('/e/on-call');
    button('Discard changes').focus();
    await press('Discard changes');
    await frame();
    expect(document.activeElement?.id).toBe('title');
  });
});

describe('graph movement', () => {
  const team: Team = { id: 't', name: 'T', color: '#000', banner: 'plain', about: '', role: 'viewer', news: [] } as unknown as Team;
  const make = (n: number): Page[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, team: 't', title: `P${i}`, visibility: 'team', author: 'A', updated: '', body: `[[P${(i + 1) % n}]]` }));
  const show = async (n = 4) => { await act(async () => root.render(<GraphView pages={make(n)} teams={[team]} label="Graph" />)); };
  const near = (yes: boolean) => act(async () => { for (const tell of seen) tell([{ isIntersecting: yes }]); });
  const place = () => [...box.querySelectorAll('[data-page]')].map((el) => el.getAttribute('transform')).join();
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

  it('starts when the graph is on screen, and stops when it is not', async () => {
    await show();
    await wait(150);
    expect(place()).not.toMatch(/translate\(-?\d*\.\d*[1-9]/);
    await near(true);
    await wait(200);
    const moving = place();
    expect(moving).toMatch(/translate/);
    await wait(200);
    expect(place()).not.toBe(moving);
    await near(false);
    expect(box.querySelector<HTMLElement>('.graph')!.dataset.seen).toBe('false');
    const still = place();
    await wait(200);
    expect(place()).toBe(still);
  });

  it('settles when paused, remembers the choice and starts again', async () => {
    await show();
    await near(true);
    await wait(150);
    await press('Pause the movement');
    expect(localStorage.getItem('graph-motion')).toBe('off');
    await wait(500);
    const still = place();
    await wait(150);
    expect(place()).toBe(still);
    await press('Play the movement');
    await wait(250);
    expect(place()).not.toBe(still);
    expect(localStorage.getItem('graph-motion')).toBe('on');
  });

  it('never starts for people who asked for reduced motion', async () => {
    reduced = true;
    await show();
    await near(true);
    await wait(150);
    expect(place()).not.toMatch(/translate/);
    expect(button('Pause the movement')).toBeUndefined();
  });

  it('stays still above 120 pages', async () => {
    await show(120);
    expect(button('Pause the movement')).toBeDefined();
    await show(121);
    expect(button('Pause the movement')).toBeUndefined();
  });
});

/** Findings F1 to F4 of the security review of the team APIs (OFF-159). */
describe('team APIs', () => {
  const spec = (title: string, paths: string[]) => JSON.stringify({ openapi: '3.1.0', info: { title, version: '1' }, paths: Object.fromEntries(paths.map((p) => [p, { get: { summary: `Read ${p}`, responses: { 200: { description: 'Yes' } } } }])) });
  const api = (id: string) => app.apis.find((x) => x.id === id);
  const role = (id: string, value: Team['role']) => act(async () => app.changeTeam(id, { role: value }));
  const toast = () => box.querySelector('.toast')?.textContent;
  /** The spy lives on pages, so the store is read again from one. */
  const back = () => visit('/p/on-call');

  it('does not let another team take over an endpoint link', async () => {
    await open();
    await act(async () => { app.addApi(spec('Copy', ['/health']), app.team('design'), 'company'); });
    await act(async () => app.changePage('on-call', { body: '@[api](GET /health)' }));
    expect(box.querySelector('a.endpoint')!.getAttribute('href')).toContain('/a/superstack-');
    await act(async () => app.changePage('on-call', { team: 'people', visibility: 'company' }));
    expect(box.querySelector('.endpoint')!.className).toContain('missing');
  });

  it('checks access again when an API is shared, removed or restored', async () => {
    await open();
    await role('engineering', 'viewer');
    await act(async () => { expect(app.changeApi('deploys', { visibility: 'company', shares: [] })).toBe(false); });
    expect(toast()).toContain('You cannot change who reads Deploys API');
    await act(async () => { expect(app.removeApi('deploys')).toBe(false); });
    expect(toast()).toContain('You cannot remove Deploys API');
    expect(api('deploys')!.visibility).toBe('team');
    await role('engineering', 'editor');
    // A public API belongs to the owners.
    await act(async () => { expect(app.removeApi('superstack')).toBe(false); expect(app.removeApi('nowhere')).toBe(false); });
    await act(async () => { expect(app.removeApi('deploys')).toBe(true); });
    await back();
    expect(api('deploys')).toBeUndefined();
    const undo = app.toast!.undo!;
    await role('engineering', 'viewer');
    await act(async () => undo());
    expect(toast()).toContain('You can no longer restore');
    expect(api('deploys')).toBeUndefined();
    await role('engineering', 'editor');
    await act(async () => { undo(); undo(); });
    await back();
    expect(app.apis.filter((x) => x.id === 'deploys')).toHaveLength(1);
  });

  it('refuses an import into a team where the role has just ended', async () => {
    await open();
    const before = app.team('engineering');
    await role('engineering', 'viewer');
    expect(() => app.addApi(spec('Late', ['/late']), before, 'team')).toThrow(/Only owners and editors/);
  });

  it('shows at most 50 results, and does not list every endpoint for the name of a team', async () => {
    await open();
    await act(async () => { app.addApi(spec('Big', Array.from({ length: 120 }, (_, i) => `/thing/${i}`)), app.team('engineering'), 'team'); });
    const search = async (text: string) => { await act(async () => app.setFind(undefined)); await act(async () => app.setFind(text)); return [...box.querySelectorAll('#results li')].map((x) => x.textContent!); };
    expect(await search('/thing/')).toHaveLength(50);
    expect(box.querySelector('.palette .more')!.textContent).toContain('first 50 of 120');
    const named = await search('engineering');
    expect(named.filter((x) => x.includes('/thing/'))).toEqual([]);
    expect(named.some((x) => x.startsWith('Big'))).toBe(true);
    expect((await search('read /thing/7')).length).toBeGreaterThan(5);
    expect(box.querySelector('.palette .more')).toBeNull();
  });

  it.each(['Cancel', 'typing'])('does not import a file that is still being read after %s', async (stop) => {
    await open();
    await visit('/d/design');
    await press('Add API');
    let finish!: (text: string) => void;
    const input = box.querySelector<HTMLInputElement>('dialog input[type=file]')!, count = app.apis.length;
    Object.defineProperty(input, 'files', { value: [{ size: 10, text: () => new Promise<string>((r) => { finish = r; }) }] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    if (stop === 'Cancel') await press('Cancel');
    else await act(async () => { const area = box.querySelector('dialog textarea')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, 'x'); area.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => finish(spec('Late', ['/late'])));
    expect(location.pathname).toBe('/d/design');
    await back();
    expect(app.apis).toHaveLength(count);
  });
});
