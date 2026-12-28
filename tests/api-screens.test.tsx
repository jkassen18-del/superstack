// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SPEC } from './support/addresses';
import { browser, screen, type Screen } from './support/screen';
import { sampleSpec } from './support/spec';

/** API references on screen, with the real API behind them. */
let at: Screen;
beforeEach(() => browser());
afterEach(async () => { await at?.close(); vi.unstubAllGlobals(); });
const DOCS = JSON.stringify(sampleSpec);
const add = async (visibility = 'team', source = DOCS, who: 'eli' | 'olu' = 'eli') => (await at.call(who, 'POST', '/apis', { team: 'eng', visibility, source })).body.id as string;
const paste = (text: string) => at.type('.sheet textarea', text);
const title = () => at.main().querySelector('h1')!.textContent;

it('adds an API from its team site, and shows its endpoints', async () => {
  at = await screen('eli');
  await at.open('/d/eng');
  await at.press('APIs');
  expect(location.pathname).toBe('/d/eng/apis');
  expect(at.text()).toContain('No API is here yet');
  await at.press('Add an API');
  // An editor cannot make it public.
  expect([...at.box.querySelectorAll<HTMLOptionElement>('dialog option')].map((x) => x.value)).toEqual(['company', 'team', 'private']);
  await paste('openapi: 3.1.0');
  expect(at.box.querySelector('dialog [role=alert]')!.textContent).toMatch('not valid JSON');
  expect((at.button('Add') as HTMLButtonElement).disabled).toBe(true);
  await paste(DOCS);
  expect(at.box.querySelector('dialog .hint')!.textContent).toBe('Docs API, 8 endpoints.');
  await at.press('Add');
  await at.until(() => expect(title()).toBe('Docs API'));
  expect(at.main().querySelectorAll('.endpoints tbody tr')).toHaveLength(8);
  await act(async () => at.main().querySelector<HTMLElement>('.endpoints a[href$="/get-page"]')!.click());
  await at.settle();
  expect([title(), document.title]).toEqual(['Get a page', 'Docs API | Super Stack']);
  // The console shows the example in the file, and sends nothing.
  const sent = at.as.sent.length;
  await at.press('Get example response');
  expect(at.main().querySelector('.reply pre')!.textContent).toContain('"id": "incident-response"');
  expect(at.as.sent.length).toBe(sent);
  await at.visit('/d/eng/apis');
  expect(at.main().querySelector('.api-list a')!.textContent).toContain('Docs API');
});

it('does not add an API when the dialog closes while a file is read', async () => {
  at = await screen('eli');
  await at.open('/d/eng/apis');
  await at.press('Add an API');
  let give = (_: string) => {};
  const file = new File(['{}'], 'api.json');
  file.text = () => new Promise((done) => { give = done; });
  const input = at.box.querySelector<HTMLInputElement>('dialog input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  // Text that is typed meanwhile is not replaced by the file.
  await paste(SPEC);
  await act(async () => give(DOCS));
  await at.settle();
  expect(at.box.querySelector('dialog .hint')!.textContent).toBe('Small API, 1 endpoint.');
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await at.press('Cancel');
  await act(async () => give(DOCS));
  await at.settle();
  expect((await at.call('eli', 'GET', '/apis')).body.apis).toEqual([]);
});

it('shows an endpoint in a page only to people who can open the API', async () => {
  at = await screen('eli');
  const id = await add('team'), other = await add('team', SPEC);
  const page = await at.page('Guide', 'company', ['@[api](GET /pages/{id})', '@[api](get /a in ' + other + ')', '@[api](GET /none)', '@[api](hello)'].join('\n\n'));
  await at.open(`/p/${page}`);
  await at.until(() => expect(at.main().querySelectorAll('a.endpoint')).toHaveLength(2));
  expect([...at.main().querySelectorAll('a.endpoint')].map((x) => x.getAttribute('href'))).toEqual([`/a/${id}/get-page`, `/a/${other}/get-a`]);
  // One request for all of them.
  expect(at.as.sent.filter((x) => x.includes('/endpoints/linked'))).toHaveLength(1);
  await at.become('mia', `/p/${page}`);
  await at.until(() => expect(at.text()).not.toContain('Loading'));
  expect(at.main().querySelectorAll('a.endpoint')).toHaveLength(0);
  expect([...at.main().querySelectorAll('.endpoint small')].map((x) => x.textContent)).toEqual(Array(4).fill('This endpoint does not exist, or you cannot open it.'));
  await at.visit(`/a/${id}`);
  const hidden = at.text();
  await at.visit(`/a/${'f'.repeat(32)}`);
  expect([title(), at.text()]).toEqual(['Page not found', hidden]);
});

it('shows nothing of an API after its reader has signed out', async () => {
  at = await screen('eli');
  const id = await add('team');
  await at.open(`/a/${id}`);
  await at.until(() => expect(title()).toBe('Docs API'));
  await at.visit('/sign-in');
  await act(async () => [...at.main().querySelectorAll('button')].find((x) => x.textContent === 'Sign out')!.click());
  await at.settle();
  expect((await at.call('eli', 'GET', '/session')).body.person).toBeNull();
  let seen = '';
  const watch = new MutationObserver(() => { seen += at.box.textContent; });
  watch.observe(at.box, { childList: true, subtree: true, characterData: true });
  await at.visit(`/a/${id}`);
  watch.disconnect();
  expect([title(), seen.includes('Docs API')]).toEqual(['Page not found', false]);
});

it('shares, opens, replaces, removes and brings back an API', async () => {
  at = await screen('eli');
  const id = await add('team');
  await at.open(`/a/${id}`);
  await at.until(() => expect(title()).toBe('Docs API'));
  await at.press('Share');
  await at.type('#person', 'mia');
  await at.until(() => expect(at.button('Add mia')).toBeTruthy());
  await at.press('Add mia');
  await at.until(() => expect(at.box.querySelector('dialog .people')!.textContent).toContain('miaCan read'));
  expect((await at.call('mia', 'GET', `/apis/${id}`)).status).toBe(200);
  expect(at.box.querySelector('dialog')!.textContent).not.toContain('comments');
  await at.choose('Company');
  await at.press('Change who can read it');
  expect((await at.call('ana', 'GET', `/apis/${id}`)).status).toBe(200);
  await at.press('Close');
  await at.press('Replace the file');
  await paste(SPEC);
  expect(at.box.querySelector('dialog .hint')!.textContent).toBe('Small API, 1 endpoint. 8 endpoints of the old file are not in it. Links to them stop working.');
  await at.press('Replace');
  await at.until(() => expect(title()).toBe('Small API'));
  await at.press('Move to trash');
  await act(async () => [...at.box.querySelectorAll<HTMLElement>('dialog footer button')].at(-1)!.click());
  await at.settle();
  expect([location.pathname, (await at.call('eli', 'GET', `/apis/${id}`)).status]).toEqual(['/d/eng/apis', 404]);
  await at.press('Trash');
  await at.press('Restore Small API');
  expect((await at.call('vic', 'GET', `/apis/${id}`)).body.visibility).toBe('team');
  await at.press('APIs');
  expect(at.box.querySelector('.api-list')!.textContent).toContain('Small API');
});

it('says when the APIs of a team cannot be loaded, and tries again', async () => {
  at = await screen('eli');
  await add();
  const real = globalThis.fetch;
  let broken = true;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (broken && String(url).includes('/apis?team=') ? Promise.reject(new TypeError('offline')) : real(url, init)));
  await at.open('/d/eng/apis');
  expect(at.main().textContent).not.toContain('Loading');
  broken = false;
  await at.press('Try again');
  await at.until(() => expect(at.box.querySelector('.api-list')!.textContent).toContain('Docs API'));
});

it('leads from the activity log to an API, and not to one that is deleted', async () => {
  at = await screen('ana');
  const id = await add('company'), gone = await add('company', SPEC);
  await at.call('eli', 'POST', `/apis/${gone}/trash`);
  await at.call('olu', 'DELETE', `/apis/${gone}`);
  await at.open('/admin');
  await at.press('Activity');
  const links = [...at.box.querySelectorAll('.entries li')].map((x) => [/for good/.test(x.textContent!), x.querySelector('a')?.getAttribute('href')]);
  expect(links).toContainEqual([false, `/a/${id}`]);
  expect(links.filter(([ended]) => ended)).toEqual([[true, undefined]]);
});

it('finds APIs and endpoints from the search window, and offers no change to a reader', async () => {
  at = await screen('vic');
  const id = await add('team');
  await at.open('/');
  await at.press('Search');
  await at.type('dialog input', 'get a pa');
  await at.until(() => expect(at.box.querySelector('dialog [role=option]')?.textContent).toContain('GET /pages/{id}'));
  await act(async () => at.box.querySelector<HTMLElement>('dialog [role=option]')!.click());
  await at.until(() => expect(title()).toBe('Get a page'));
  expect(location.pathname).toBe(`/a/${id}/get-page`);
  await at.visit(`/a/${id}`);
  for (const name of ['Share', 'Replace the file', 'Move to trash']) expect([name, at.button(name)]).toEqual([name, undefined]);
  await at.visit('/d/eng');
  expect([...at.main().querySelectorAll('.site-bar [role=group] button')].map((x) => x.textContent)).toEqual(['Pages', 'APIs']);
});
