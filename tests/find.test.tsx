// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { browser, screen, type Screen } from './support/screen';

let at: Screen;
beforeAll(() => browser());
afterEach(async () => { await at?.close(); vi.unstubAllGlobals(); browser(); });
const results = () => [...at.box.querySelectorAll('#results li')].map((x) => x.querySelector('strong')!.textContent);

it('finds pages by their text, marks the words, and opens the right one', async () => {
  at = await screen('vic');
  await at.page('Holidays', 'team', 'You have twenty days <b>of</b> leave.');
  await at.page('Leave policy', 'team', 'Ask first.');
  await at.page('Secret', 'private', 'leave the company');
  await at.open('/');
  await at.press('Search');
  await at.type('.palette input', 'leave');
  expect(results()).toEqual(['Leave policy']);
  await at.until(() => expect(results()).toEqual(['Leave policy', 'Holidays']));
  const part = at.box.querySelectorAll('#results li')[1].querySelector('p')!;
  expect(part.querySelector('mark')!.textContent).toBe('leave');
  // Text from a page is never read as HTML.
  expect(part.textContent).toBe('You have twenty days <b>of</b> leave.');
  expect(part.querySelector('b')).toBeNull();
  await at.type('.palette input', 'nothing at all');
  await at.until(() => expect(at.box.querySelector('.nothing')!.textContent).toContain('Nothing matches'));
});

it('still finds titles when the server cannot search', async () => {
  at = await screen('vic');
  await at.page('Leave policy');
  await at.open('/');
  at.as.fail = (_, path) => (path.startsWith('/search') ? new Response('{"error":"Too busy."}', { status: 503 }) : undefined);
  await at.press('Search');
  await at.type('.palette input', 'leave');
  await at.until(() => expect(at.box.querySelector('.palette .more')!.textContent).toContain('could not be searched'));
  expect(results()).toEqual(['Leave policy']);
});

it('shows where a page is linked from, and follows a link to a page with a new title', async () => {
  at = await screen('eli');
  const b = await at.page('Leave'), a = await at.page('Handbook', 'team', 'See [[Leave]] and [[Missing]].');
  const { version } = (await at.call('eli', 'GET', `/pages/${b}`)).body;
  await at.call('eli', 'PUT', `/pages/${b}/draft`, { version, title: 'Time off', body: 'x' });
  await at.call('eli', 'POST', `/pages/${b}/publish`, { version: version + 1 });
  await at.open(`/p/${a}`);
  expect(at.box.querySelector('.doc a')!.getAttribute('href')).toBe(`/p/${b}`);
  expect(at.box.querySelector('.unlinked')!.textContent).toBe('Missing');
  await at.visit(`/p/${b}`);
  expect([...at.box.querySelectorAll('.subpages h2')].map((x) => x.textContent)).toEqual(['Linked from']);
  expect(at.box.querySelector('.subpages li a')!.getAttribute('href')).toBe(`/p/${a}`);
});

it('draws the pages someone can read and the links between them', async () => {
  at = await screen('vic');
  await at.page('Leave'); await at.page('Handbook', 'team', '[[Leave]] [[Secret]]'); await at.page('Secret', 'private', '[[Leave]]');
  await at.open('/graph');
  expect([...at.box.querySelectorAll('.graph a')].map((x) => x.getAttribute('aria-label')).sort()).toEqual(['Handbook', 'Leave']);
  expect(at.box.querySelectorAll('.graph .link')).toHaveLength(1);
  expect(at.text()).toContain('2 pages. Choose one to open it.');
  await at.type('#graph-find', 'nothing');
  expect(at.text()).toContain('No page has this title.');
});
