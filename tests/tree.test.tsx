// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { atEnd, between } from '../src/shared/order';
import { grow } from '../src/web/Tree';
import { browser, screen, type Screen } from './support/screen';
import type { Who } from './support/site';

let at: Screen;
beforeAll(() => browser());
afterEach(async () => { await at?.close(); vi.unstubAllGlobals(); browser(); });

it('finds a place between any two, however often', () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const places = [atEnd(Date.parse('2026-01-01')), atEnd(Date.parse('2026-01-02'))];
  for (let i = 0; i < 1500; i++) {
    // Often at the start or beside the last one, where the room is smallest.
    const to = [0, 1, random(places.length)][random(3)], place = between(places[to - 1] ?? '', places[to]);
    places.splice(to, 0, place);
    expect(place.endsWith('0')).toBe(false);
  }
  expect([...places].sort()).toEqual(places);
  expect(new Set(places).size).toBe(places.length);
  expect(places.at(-1)! < atEnd(Date.now())).toBe(true);
  expect(atEnd(Date.parse('2059-01-01')) > atEnd(Date.now())).toBe(true);
});

describe('the tree on the server', () => {
  const make = async (title: string, level = 'team', parent?: string) => {
    const { body } = await at.call('eli', 'POST', '/pages', { team: 'eng', title, body: 'x', parent });
    expect((await at.call('eli', 'POST', `/pages/${body.id}/publish`, { version: 1, visibility: level })).status).toBe(200);
    return body.id as string;
  };
  const tree = async (who: Who) => { const { body, text } = await at.call(who, 'GET', '/teams/eng/tree'); return { pages: body.pages as { id: string; parent?: string }[], text }; };
  const move = (who: Who, id: string, parent: string | null, after: string | null = null) => at.call(who, 'PUT', `/pages/${id}/place`, { parent, after });

  it('keeps the order that people choose', async () => {
    at = await screen('eli');
    const [a, b, c, d] = [await make('A'), await make('B'), await make('C'), await make('D')];
    const order = async () => (await tree('vic')).pages.map((x) => x.id);
    expect(await order()).toEqual([a, b, c, d]);
    expect((await move('eli', d, null)).status).toBe(200);
    expect(await order()).toEqual([d, a, b, c]);
    await move('olu', a, null, b);
    expect(await order()).toEqual([d, b, a, c]);
    await move('eli', d, null, c);
    expect(await order()).toEqual([b, a, c, d]);
    await move('eli', d, a); await move('eli', c, a, d);
    expect((await tree('vic')).pages).toEqual(expect.arrayContaining([{ id: b }, { id: a }, { id: d, parent: a }, { id: c, parent: a }]));
    expect(grow((await at.call('vic', 'GET', '/pages')).body.pages, (await tree('vic')).pages).top.map((x) => [x.title, x.under.map((y) => y.title)])).toEqual([['B', []], ['A', ['D', 'C']]]);
  });

  it('never tells that a page is under one that the reader cannot open', async () => {
    at = await screen('eli');
    const secret = await make('Secret', 'private'), child = await make('Child', 'company', secret), grand = await make('Grandchild', 'company', child);
    expect((await tree('eli')).pages).toEqual(expect.arrayContaining([{ id: secret }, { id: child, parent: secret }, { id: grand, parent: child }]));
    for (const who of ['olu', 'mia', 'vic'] as const) {
      const seen = await tree(who);
      expect([who, [...seen.pages].sort((a, b) => Number(!!a.parent) - Number(!!b.parent))]).toEqual([who, [{ id: child }, { id: grand, parent: child }]]);
      expect(seen.text).not.toContain(secret);
    }
    for (const who of ['gus', null] as const) expect((await tree(who)).text).toBe('{"pages":[]}');
    // A team that does not exist looks the same.
    expect((await at.call('gus', 'GET', '/teams/none/tree')).text).toBe('{"pages":[]}');
    for (const id of [child, grand]) expect((await at.call('mia', 'GET', `/pages/${id}`)).text).not.toMatch(/parent|place/);
  });

  it('refuses a circle, another team, a hidden page and someone who may not move it', async () => {
    at = await screen('eli');
    await at.call('ana', 'POST', '/teams', { id: 'ops', name: 'Ops', color: '#1f5eff' });
    await at.db.batch([{ sql: "INSERT INTO roles (team, account, role) VALUES ('ops', 'eli', 'owner'), ('ops', 'olu', 'editor')" }]);
    const other = (await at.call('eli', 'POST', '/pages', { team: 'ops', title: 'Other', body: 'x' })).body.id;
    await at.call('eli', 'POST', `/pages/${other}/publish`, { version: 1, visibility: 'company' });
    const a = await make('A'), b = await make('B', 'team', a), c = await make('C', 'team', b), secret = await make('Secret', 'private');
    const before = await at.db.query('SELECT id, parent, place, version FROM pages ORDER BY id');
    for (const parent of [a, b, c, other, 'f'.repeat(32)]) expect([parent, (await move('eli', a, parent)).status]).toEqual([parent, 422]);
    // For olu, a hidden page and a missing one give one answer.
    expect((await move('olu', c, secret)).text).toBe((await move('olu', c, 'f'.repeat(32))).text);
    for (const parent of [other, secret, 'f'.repeat(32)]) expect([parent, (await at.call('olu', 'POST', '/pages', { team: 'eng', title: 'T', parent })).status]).toEqual([parent, 422]);
    for (const [who, answer] of [['vic', 403], ['mia', 404], ['ana', 404], ['gus', 404], [null, 401]] as const) expect([who, (await move(who, c, null)).status]).toEqual([who, answer]);
    expect((await move('olu', secret, null)).status).toBe(404);
    for (const parent of [undefined, 5, {}, true]) expect((await at.call('eli', 'PUT', `/pages/${c}/place`, { parent, after: null })).status).toBe(422);
    expect(await at.db.query('SELECT id, parent, place, version FROM pages ORDER BY id')).toEqual(before);
  });

  it('counts the pages below the one that moves against the limit of 20 levels', async () => {
    at = await screen('eli');
    const chain = async (n: number) => { const ids = [await make('Top')]; while (ids.length < n) { const id = await make(`Level ${ids.length}`); expect((await move('eli', id, ids.at(-1)!)).status).toBe(200); ids.push(id); } return ids; };
    const long = await chain(12), nine = await chain(9);
    expect((await move('eli', nine[0], long[11])).status).toBe(422);
    expect((await move('eli', nine[0], long[10])).status).toBe(200);
    const one = await make('One more');
    expect([(await move('eli', one, nine[8])).status, (await move('eli', one, nine[7])).status]).toEqual([422, 200]);
  });

  it('refuses two moves that together make a circle', async () => {
    at = await screen('eli');
    const a = await make('A'), b = await make('B'), batch = at.db.batch;
    let ran = false;
    // The second move is checked before the first one is written.
    at.db.batch = async (list) => { if (!ran) { ran = true; expect((await move('olu', b, a)).status).toBe(200); } return batch(list); };
    expect((await move('eli', a, b)).status).toBe(409);
    at.db.batch = batch;
    expect((await tree('eli')).pages).toEqual(expect.arrayContaining([{ id: a }, { id: b, parent: a }]));
  });

  it('stops at twenty pages deep', async () => {
    at = await screen('eli');
    let parent: string | undefined, answer = 0, n = 0;
    while (n < 30) { const made = await at.call('eli', 'POST', '/pages', { team: 'eng', title: `L${n}`, parent }); answer = made.status; if (answer !== 201) break; await at.call('eli', 'POST', `/pages/${made.body.id}/publish`, { version: 1, visibility: 'team' }); parent = made.body.id; n++; }
    expect([n, answer]).toEqual([20, 422]);
  });

  it('keeps subpages when the page above goes to the trash, comes back, or is deleted', async () => {
    at = await screen('eli');
    const a = await make('A'), b = await make('B', 'team', a);
    await at.call('eli', 'POST', `/pages/${a}/trash`);
    expect((await tree('eli')).pages).toEqual([{ id: b }]);
    await at.call('eli', 'POST', `/pages/${a}/restore`);
    expect((await tree('eli')).pages).toEqual(expect.arrayContaining([{ id: b, parent: a }]));
    await at.call('eli', 'POST', `/pages/${a}/trash`);
    expect((await at.call('olu', 'DELETE', `/pages/${a}`)).status).toBe(200);
    expect(await at.db.query('SELECT id, parent FROM pages')).toEqual([{ id: b, parent: null }]);
  });
});

describe('the tree on the screen', () => {
  const pick = async (n: number, value: string) => { await act(async () => { const el = at.box.querySelectorAll<HTMLSelectElement>('dialog select')[n]; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }); await at.settle(); };
  const side = () => [...at.box.querySelectorAll('.sites li a')].map((x) => x.textContent);

  it('makes a subpage from the page above', async () => {
    at = await screen('eli');
    const a = await at.page('Handbook');
    await at.open(`/p/${a}`);
    expect(at.box.querySelector('.fold')).toBeNull();
    await at.press('New subpage');
    expect(at.box.querySelector('dialog')!.textContent).toContain('It goes under Handbook.');
    await at.press('Blank page');
    const child = location.pathname.split('/')[2];
    expect(await at.db.query('SELECT parent FROM pages WHERE id = ?', [child])).toEqual([{ parent: a }]);
  });

  it('unfolds the way to the open page, and moves a page with two choices', async () => {
    at = await screen('eli');
    const a = await at.page('Handbook'), b = await at.page('Leave'), c = await at.page('Sick days');
    await at.call('eli', 'PUT', `/pages/${c}/place`, { parent: b, after: null });
    await at.open(`/p/${a}`);
    expect(side()).toEqual(['Handbook', 'Leave']);
    await at.press('Pages under Leave');
    expect(side()).toEqual(['Handbook', 'Leave', 'Sick days']);
    await at.visit(`/p/${c}`);
    expect([...at.box.querySelectorAll('.crumbs a, .crumbs [aria-current]')].map((x) => x.textContent)).toEqual(['Engineering', 'Leave', 'Sick days']);
    await at.visit(`/p/${b}`);
    expect(at.box.querySelector('.subpages')!.textContent).toContain('Sick days');
    await at.press('Move');
    const options = (n: number) => [...at.box.querySelectorAll<HTMLSelectElement>('dialog select')[n].options].map((x) => x.textContent!.trim());
    // Neither the page itself nor what is under it is offered.
    expect(options(0)).toEqual(['Engineering, at the top', 'Handbook']);
    expect(options(1)).toEqual(['First', 'After Handbook']);
    await pick(0, a);
    expect(options(1)).toEqual(['First']);
    await at.press('Move');
    await at.press('Move');
    expect(await at.db.query('SELECT parent FROM pages WHERE id = ?', [b])).toEqual([{ parent: a }]);
    expect([...at.box.querySelectorAll('.crumbs a')].map((x) => x.textContent)).toEqual(['Engineering', 'Handbook']);
    await at.visit('/d/eng');
    expect([...at.box.querySelectorAll('.page-list .page-list .page-list strong')].map((x) => x.textContent)).toEqual(['Sick days']);
  });

  it('offers no move and no subpage to a reader', async () => {
    at = await screen('vic');
    const a = await at.page('Handbook');
    await at.open(`/p/${a}`);
    expect(at.button('Move')).toBeUndefined();
    expect(at.button('New subpage')).toBeUndefined();
  });
});
