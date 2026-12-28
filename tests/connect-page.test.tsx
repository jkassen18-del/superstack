// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import * as address from '../src/web/address';
import { assistant, question } from './support/assistant';
import { browser, screen, type Screen } from './support/screen';
import { LOCAL, type Who } from './support/site';

/** The screens for assistants, on the real API. */
let at: Screen, left: string[];
beforeAll(() => browser());
beforeEach(() => { left = []; vi.spyOn(address, 'leaveFor').mockImplementation((to) => { left.push(to); }); });
afterEach(async () => { await at?.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); browser(); });
const start = async (who: Who, path: string) => { at = await screen(who); await at.open(path); };
const place = (more?: Record<string, string>) => `/connect?${new URLSearchParams(question(more))}`;
const kept = () => at.db.query<{ drafts: number }>('SELECT drafts FROM connections');

it('says who asks and what it may do, and answers only when the person chooses', async () => {
  await start('eli', place());
  expect(at.box.querySelector('h1')!.textContent).toBe('Connect Claude?');
  for (const words of ['from claude.ai', 'act for you, eli', 'every page that you can read', 'Publish, share or delete', 'Your answer goes to claude.ai']) expect(at.text()).toContain(words);
  expect(at.text()).not.toContain('runs on your computer');
  // Writing drafts is off until the person turns it on.
  expect(at.box.querySelector<HTMLInputElement>('main input[type=checkbox]')!.checked).toBe(false);
  expect([left, await kept()]).toEqual([[], []]);
  await at.press('Connect Claude');
  expect(await kept()).toEqual([{ drafts: 0 }]);
  expect(left).toEqual([expect.stringMatching(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?code=[0-9a-f]{64}&state=state-1&iss=/)]);
});

it('gives drafts only with the box, and nothing with a no', async () => {
  await start('eli', place());
  await act(async () => at.box.querySelector<HTMLInputElement>('main input[type=checkbox]')!.click());
  await at.press('Connect Claude');
  expect(await kept()).toEqual([{ drafts: 1 }]);
  await at.close();
  await start('eli', place());
  await at.press('Do not connect');
  expect([left[1], await kept()]).toEqual([expect.stringContaining('error=access_denied'), []]);
});

it('warns about a program on the same computer, and hides drafts that were not asked for', async () => {
  await start('eli', place({ client_id: LOCAL, redirect_uri: 'http://localhost:51234/callback', scope: 'read' }));
  expect(at.text()).toContain('This one runs on your computer.');
  expect(at.box.querySelector('main input')).toBeNull();
});

it('asks a visitor to sign in first, tells them nothing, and comes back after', async () => {
  await start(null, place());
  expect(at.text()).toContain('Sign in first');
  expect(at.text()).not.toContain('Claude');
  expect(at.as.sent.filter((x) => x.includes('connect'))).toEqual([]);
  await at.visit('/sign-in');
  at.as.who = 'eli';
  await act(async () => { address.go(place()); });
  expect(location.search).toContain('client_id');
});

it('explains a request that it cannot accept', async () => {
  await start('eli', place({ client_id: 'https://evil.example/x' }));
  expect(at.text()).toContain('does not accept this assistant');
  expect(at.button('Connect')).toBeUndefined();
  await at.close();
  await start('eli', place({ code_challenge_method: 'plain' }));
  await at.press('Go back to Claude');
  expect(left).toEqual([expect.stringContaining('error=invalid_request')]);
});

it('shows a session that is too old that the passkey is needed', async () => {
  await start('eli', place());
  await at.db.batch([{ sql: 'UPDATE sessions SET created = ?', params: [new Date(Date.now() - 11 * 60_000).toISOString()] }]);
  await at.press('Connect Claude');
  expect([left, await kept()]).toEqual([[], []]);
  expect(at.box.querySelector('[role=alert]')!.textContent).not.toBe('');
});

it('lists connected assistants in the account, and disconnects one', async () => {
  at = await screen('eli');
  const bot = assistant(at), { access } = await bot.connect('eli');
  await at.open('/sign-in');
  for (const words of ['Connected assistants', '/api/mcp', 'From claude.ai', 'writes private drafts', 'connected an assistant from claude.ai']) expect(at.text()).toContain(words);
  await at.press('Disconnect Claude');
  expect(at.button('Disconnect')).toBeUndefined();
  expect((await bot.use(access, 'list_teams')).status).toBe(401);
});

it('says when an assistant wrote a draft, and turns a suggestion into a suggested change of the person', async () => {
  at = await screen('eli');
  const bot = assistant(at), { access } = await bot.connect('eli'), page = await at.page('Guide');
  const draft = (await bot.use(access, 'create_draft', { team: 'eng', title: 'Guide', text: 'Better words', page })).out.id;
  await at.open(`/p/${draft}`);
  expect(at.text()).toContain('Claude wrote this version for you');
  expect(at.text()).toContain('It suggests a change to Guide');
  await at.press('Compare with that page');
  const [mine] = (await at.call('eli', 'GET', `/pages/${page}/proposals`)).body.proposals;
  expect([location.pathname, mine.state]).toEqual([`/s/${mine.id}`, 'writing']);
  expect((await at.call('eli', 'GET', `/pages/${page}`)).body).toMatchObject({ body: 'Words of Guide' });
  expect((await at.call('eli', 'GET', '/pages?list=trash')).body.pages.map((x: { id: string }) => x.id)).toEqual([draft]);
  // A second one does not replace the change that waits, and stays where it is.
  const other = (await bot.use(access, 'create_draft', { team: 'eng', title: 'Guide', text: 'Other words', page })).out.id;
  await at.visit(`/p/${other}`);
  await at.press('Compare with that page');
  expect(at.box.querySelector('.toast')!.textContent).toContain('already have a suggested change');
  expect((await at.call('eli', 'GET', `/proposals/${mine.id}`)).body.text.body).toBe('Better words');
});
