// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProposalText } from '../src/shared/answers';
import { assistant } from './support/assistant';
import { browser, screen, type Screen } from './support/screen';

let at: Screen;
beforeEach(() => { browser(); localStorage.clear(); localStorage.setItem('editor-mode', 'markdown'); });
afterEach(async () => { await at.close(); vi.unstubAllGlobals(); });

const theirs = async (who: 'olu' | 'eli' | 'vic' | 'mia', page: string) => (await at.call(who, 'GET', `/pages/${page}/proposals`)).body.proposals as { id: string; state: string; by: string }[];
const make = async (who: 'olu' | 'eli' | 'vic' | 'mia', page: string, body: string, title = 'Plan') => {
  const { id } = (await at.call(who, 'POST', `/pages/${page}/proposals`, {})).body;
  await at.call(who, 'PUT', `/proposals/${id}`, { version: 1, title, body });
  expect((await at.call(who, 'POST', `/proposals/${id}/send`, { version: 2, note: 'Because' })).status).toBe(200);
  return id as string;
};
const live = async (page: string) => (await at.call('eli', 'GET', `/pages/${page}`)).body;
const kinds = () => [...at.box.querySelectorAll('.change')].map((x) => (x as HTMLElement).dataset.kind);

it('lets a reader suggest a change, and an editor publish it', async () => {
  at = await screen('vic');
  const page = await at.page('Plan', 'team', 'One\n\nTwo\n\nThree\n\nFour\n\nFive\n\nSix\n\nSeven');
  await at.open(`/p/${page}`);
  expect(at.button('Edit')).toBeUndefined();
  await at.press('Suggest a change');
  expect(location.pathname).toMatch(/^\/s\/[0-9a-f]+\/edit$/);
  expect([at.button('Publish'), at.box.querySelector<HTMLInputElement>('#title')!.value]).toEqual([undefined, 'Plan']);
  await at.type('#body', 'One\n\nTwo\n\nThree\n\nFour\n\nFive\n\nSix\n\nSeven, better');
  await at.press('Send for review');
  await at.type('dialog textarea', 'Clearer end');
  await at.press('Send for review');
  const [sent] = await theirs('vic', page);
  expect([sent.state, location.pathname]).toEqual(['open', `/s/${sent.id}`]);
  expect(at.text()).toContain('Waiting for review.');
  expect(kinds()).toEqual(['changed']);
  expect(at.box.querySelector('.compare summary')!.textContent).toBe('5 blocks without changes');
  // The page shows it to its author, who has only one at a time.
  await at.visit(`/p/${page}`);
  expect(at.text()).toContain('Your suggested change');
  expect(at.button('Suggest a change')).toBeUndefined();

  await at.become('eli', '/news');
  expect(at.box.querySelector('#sidebar a[href="/news"] small')!.textContent).toBe('1');
  expect(at.text()).toContain('vic suggests a change to Plan');
  await act(async () => at.box.querySelector<HTMLElement>('.changes a')!.click()); await at.settle();
  expect([location.pathname, at.text().includes('Clearer end'), at.button('Edit'), at.button('Withdraw')]).toEqual([`/s/${sent.id}`, true, undefined, undefined]);
  await at.press('Publish');
  expect([location.pathname, (await live(page)).body.endsWith('Seven, better')]).toEqual([`/p/${page}`, true]);
  expect(at.box.querySelector('.changes')).toBe(null);
});

it('shows Markdown, so that a changed link address is seen', async () => {
  at = await screen('eli');
  const page = await at.page('Plan', 'team', 'Read [the guide](https://good.example)'), id = await make('vic', page, 'Read [the guide](https://evil.example)');
  await at.open(`/s/${id}`);
  expect(at.box.querySelector('.compare')!.textContent).not.toContain('evil.example');
  await at.press('Markdown');
  expect(at.box.querySelector('.compare')!.textContent).toContain('https://evil.example');
});

it('sends a change back with a reply, and the author sends it again', async () => {
  at = await screen('eli');
  const page = await at.page('Plan'), id = await make('vic', page, 'Mine');
  await at.open(`/s/${id}`);
  await at.press('Send back');
  await at.type('dialog textarea', 'Add a date');
  await act(async () => at.box.querySelector<HTMLElement>('dialog .main')!.click()); await at.settle();
  expect((await theirs('vic', page))[0].state).toBe('returned');
  await at.become('vic', '/drafts');
  expect(at.text()).toContain('Sent back');
  await at.visit(`/s/${id}/edit`);
  expect(at.text()).toContain('Add a date');
  await at.type('#body', 'Mine, on 3 May');
  await at.leave();
  await at.press('Close');
  await at.press('Send for review'); await at.press('Send for review');
  expect((await theirs('vic', page))[0].state).toBe('open');
  await at.press('Withdraw');
  await act(async () => at.box.querySelector<HTMLElement>('dialog .main')!.click()); await at.settle();
  expect([location.pathname, await theirs('vic', page)]).toEqual([`/p/${page}`, []]);
});

it('protects a page, which then changes only with approval', async () => {
  at = await screen('olu');
  const page = await at.page('Plan', 'team', 'Agreed');
  await at.open(`/p/${page}`);
  await at.press('Protect');
  await act(async () => [...at.box.querySelectorAll<HTMLInputElement>('dialog .levels input')][1].click());
  expect(at.box.querySelector('dialog')!.textContent).toContain('your own changes will wait');
  await act(async () => [...at.box.querySelectorAll<HTMLLabelElement>('dialog .reviewers label')].find((x) => x.textContent!.includes('vic'))!.querySelector('input')!.click());
  await at.press('Save');
  expect((await at.call('olu', 'GET', `/pages/${page}/protection`)).body).toMatchObject({ on: true, reviewers: [{ id: 'vic' }] });
  expect(at.box.querySelector('.byline')!.textContent).toContain('Protected');
  expect([at.button('Edit'), !!at.button('Suggest a change')]).toEqual([undefined, true]);
  await at.visit(`/e/${page}`);
  expect(at.text()).toContain('This page is protected');

  const id = await make('olu', page, 'Agreed, and more');
  await at.visit(`/s/${id}`);
  expect([at.button('Approve'), at.button('Publish')]).toEqual([undefined, undefined]);
  expect(at.text()).toContain('must approve this change first');
  await at.become('eli', `/s/${id}`);
  expect([at.button('Approve'), at.button('Publish')]).toEqual([undefined, undefined]);
  await at.become('vic', `/s/${id}`);
  await at.press('Approve');
  expect(at.text()).toContain('vic approved this change.');
  expect(at.button('Publish')).toBeUndefined();
  await at.become('eli', `/s/${id}`);
  await at.press('Publish');
  expect((await live(page)).body).toBe('Agreed, and more');

  // An older version comes back in the same way.
  await at.become('olu', `/p/${page}`);
  await at.press('History');
  await act(async () => at.box.querySelectorAll<HTMLElement>('dialog .history li button')[1].click()); await at.settle();
  await at.press('Suggest this version');
  const [back] = await theirs('olu', page);
  expect([location.pathname, (await live(page)).body]).toEqual([`/s/${back.id}`, 'Agreed, and more']);
  expect(((await at.call('olu', 'GET', `/proposals/${back.id}`)).body as ProposalText).text.body).toBe('Agreed');
});

it('asks the author to choose when others changed the same part', async () => {
  at = await screen('eli');
  const page = await at.page('Plan', 'team', 'One\n\nTwo\n\nThree'), id = await make('vic', page, 'One, mine\n\nTwo\n\nThree, mine', 'My plan'), rival = await make('olu', page, 'One, theirs\n\nTwo\n\nThree, theirs', 'Their plan');
  await at.call('eli', 'POST', `/proposals/${rival}/publish`, { version: 3, revision: 1 });
  await at.open(`/s/${id}`);
  expect(at.text()).toContain('vic must choose what to keep');
  expect((at.button('Publish') as HTMLButtonElement).disabled).toBe(true);
  await at.become('vic', `/s/${id}`);
  const pick = async (place: number, choice: number) => act(async () => at.box.querySelectorAll('.clash')[place].querySelectorAll<HTMLInputElement>('input[type=radio]')[choice].click());
  expect([at.box.querySelectorAll('.clash').length, (at.button('Save my choices') as HTMLButtonElement).disabled]).toEqual([3, true]);
  await pick(0, 1); await pick(1, 0);
  expect(at.text()).toContain('1 to choose');
  await pick(2, 2);
  const own = at.box.querySelector<HTMLTextAreaElement>('.clash textarea')!;
  expect(own.value).toBe('Three, mine\n\nThree, theirs');
  await at.type('.clash textarea', 'Three, together');
  await at.press('Save my choices');
  expect(((await at.call('vic', 'GET', `/proposals/${id}`)).body as ProposalText).merged.clean).toEqual({ title: 'Their plan', body: 'One, mine\n\nTwo\n\nThree, together' });
  expect([at.box.querySelector('.clash'), kinds()]).toEqual([null, ['changed', 'changed']]);
});

it('keeps what the author wrote and chose when the choices cannot be saved', async () => {
  at = await screen('vic');
  const page = await at.page('Plan', 'team', 'One\n\nTwo\n\nThree'), id = await make('vic', page, 'One, mine\n\nTwo\n\nThree, mine');
  const change = async (body: string) => { const { version } = await live(page); await at.call('eli', 'PUT', `/pages/${page}/draft`, { version, title: 'Plan', body }); expect((await at.call('eli', 'POST', `/pages/${page}/publish`, { version: version + 1 })).status).toBe(200); };
  await change('One, theirs\n\nTwo\n\nThree, theirs');
  await at.open(`/s/${id}`);
  const clash = (place: number) => at.box.querySelectorAll('.clash')[place], pick = async (place: number, choice: number) => act(async () => clash(place).querySelectorAll<HTMLInputElement>('input[type=radio]')[choice].click());
  const chosen = () => [...at.box.querySelectorAll('.clash')].map((x) => [...x.querySelectorAll<HTMLInputElement>('input[type=radio]')].findIndex((y) => y.checked));
  await pick(0, 0); await pick(1, 2);
  await at.type('.clash textarea', 'My careful words');
  // The server asks to wait.
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (init?.method === 'PUT' && String(url).includes('/proposals/') ? Promise.resolve(Response.json({ error: 'Wait.', code: 'slow' }, { status: 429 })) : real(url, init)));
  await at.press('Save my choices');
  expect([chosen(), at.box.querySelector<HTMLTextAreaElement>('.clash textarea')?.value]).toEqual([[0, 2], 'My careful words']);
  vi.stubGlobal('fetch', real);
  // The page changes again in one place. Only that place needs a new answer, and the words are still there.
  await change('One, theirs\n\nTwo\n\nThree, theirs again');
  await at.press('Save my choices');
  expect(chosen()).toEqual([0, -1]);
  await pick(1, 2);
  expect(at.box.querySelector<HTMLTextAreaElement>('.clash textarea')!.value).toBe('My careful words');
  await at.press('Save my choices');
  expect(((await at.call('vic', 'GET', `/proposals/${id}`)).body as ProposalText).merged.clean?.body).toBe('One, mine\n\nTwo\n\nMy careful words');
});

it('offers a change to an editor too, who may want someone else to look at it', async () => {
  at = await screen('eli');
  await at.open(`/p/${await at.page('Plan')}`);
  expect([!!at.button('Edit'), !!at.button('Suggest a change')]).toEqual([true, true]);
});

it('turns what an assistant wrote into a suggested change of the person', async () => {
  at = await screen('eli');
  const page = await at.page('Plan', 'team', 'One\n\nTwo'), bot = assistant(at), { access } = await bot.connect('eli');
  const draft = (await bot.use(access, 'create_draft', { team: 'eng', title: 'Plan', text: 'One\n\nTwo\n\nFrom Claude', page })).out.id;
  await at.open(`/p/${draft}`);
  await at.press('Compare with that page');
  const [mine] = await theirs('eli', page);
  expect([location.pathname, kinds()]).toEqual([`/s/${mine.id}`, ['added']]);
  expect((await live(page)).body).toBe('One\n\nTwo');
  // An editor can publish it at once on an open page.
  await at.press('Publish');
  expect((await live(page)).body).toBe('One\n\nTwo\n\nFrom Claude');
});

it('says who else is writing, and offers a change of one’s own', async () => {
  at = await screen('eli');
  const page = await at.page('Plan');
  await at.call('olu', 'PUT', `/pages/${page}/editing`, { on: true });
  await at.open(`/p/${page}`);
  expect(at.text()).toContain('olu is editing this page now.');
  expect([!!at.button('Edit'), !!at.button('Suggest a change')]).toEqual([true, true]);
  await at.press('Edit');
  expect(at.text()).toContain('olu is editing this page now.');
  expect((await at.call('olu', 'GET', `/pages/${page}`)).body.editing).toEqual(['eli']);
  await at.press('Close');
  expect((await at.call('olu', 'GET', `/pages/${page}`)).body.editing).toBeUndefined();
});

it('keeps what someone typed when a change can no longer be saved', async () => {
  at = await screen('vic');
  const page = await at.page('Plan', 'company'), { id } = (await at.call('vic', 'POST', `/pages/${page}/proposals`, {})).body;
  await at.open(`/s/${id}/edit`);
  await at.db.batch([{ sql: 'DELETE FROM proposals' }]);
  await at.type('#body', 'Long text');
  await at.leave();
  expect(at.text()).toContain('Copy your text to keep it');
  expect(at.box.querySelector<HTMLTextAreaElement>('#body')!.value).toBe('Long text');
  await at.visit(`/s/${'f'.repeat(32)}`);
  expect(at.text()).toContain('Page not found');
});
