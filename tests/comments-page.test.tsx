// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { browser, screen, type Screen } from './support/screen';

let at: Screen;
beforeAll(() => browser());
afterEach(async () => { await at?.close(); vi.unstubAllGlobals(); browser(); });
const say = async (who: Parameters<Screen['call']>[0], id: string, text: string, more = {}) => (await at.call(who, 'POST', `/pages/${id}/comments`, { text, ...more })).body.id as string;
const comments = () => at.box.querySelector('.comments');
const said = () => [...at.box.querySelectorAll('.said p:last-child')].map((x) => x.textContent);
const send = async (label: string, text: string, button: string) => { await at.type(`textarea[aria-label="${label}"]`, text); await at.press(button); };

it('lets a reader comment, answer, resolve and open again, as plain text', async () => {
  at = await screen('vic');
  const id = await at.page('Plan'), first = await say('eli', id, 'See <img src=x onerror=alert(1)> **now** [[Secret]]', { quote: '<b>Words</b>' });
  await at.open(`/p/${id}`);
  expect(comments()!.querySelector('h2')!.textContent).toBe('1 open comment');
  expect(said()).toEqual(['See <img src=x onerror=alert(1)> **now** [[Secret]]']);
  expect(comments()!.querySelectorAll('img, b, a, strong')).toHaveLength(1);
  expect(comments()!.querySelector('blockquote')!.textContent).toBe('<b>Words</b>');
  await send('Add a comment', 'My\nown', 'Comment');
  expect(said()).toHaveLength(2);
  expect(at.box.querySelector<HTMLTextAreaElement>('.comments > .write-comment textarea')!.value).toBe('');
  await at.press('Reply');
  await send('Reply to eli', 'An answer', 'Reply');
  expect(said()).toEqual(['See <img src=x onerror=alert(1)> **now** [[Secret]]', 'An answer', 'My\nown']);
  // Only what this person may delete has the button.
  expect([...comments()!.querySelectorAll('.said .text-button')].map((x) => x.getAttribute('aria-label'))).toEqual(['Delete your comment: An answer', 'Delete your comment: My\nown']);
  await at.press('Resolve');
  expect(said()).toEqual(['My\nown']);
  await at.press('Show 1 resolved');
  await at.press('Reopen');
  expect((await at.db.query<{ resolved: string | null }>('SELECT resolved FROM comments WHERE id = ?', [first]))[0].resolved).toBeNull();
  await at.press('Delete your comment: My');
  await at.press('Delete');
  expect(said()).not.toContain('My\nown');
});

it('keeps the text when it could not be sent', async () => {
  at = await screen('vic');
  const id = await at.page('Plan');
  await at.open(`/p/${id}`);
  at.as.fail = (method, path) => (method === 'POST' && path.endsWith('/comments') ? new Response('{"error":"Too busy."}', { status: 503 }) : undefined);
  await send('Add a comment', 'Long thoughts', 'Comment');
  expect(at.box.querySelector<HTMLTextAreaElement>('.write-comment textarea')!.value).toBe('Long thoughts');
  expect(at.box.querySelector('.toast')!.textContent).toContain('Too busy.');
});

it('quotes the text that someone selects', async () => {
  at = await screen('vic');
  const id = await at.page('Plan', 'team', `Start ${'👍'.repeat(120)}`);
  await at.open(`/p/${id}`);
  await act(async () => { getSelection()!.selectAllChildren(at.box.querySelector('#page-text')!); document.dispatchEvent(new Event('selectionchange')); });
  await act(async () => at.box.querySelector<HTMLElement>('.pick')!.click());
  await send('Comment on this text', 'About this', 'Comment');
  const quote = comments()!.querySelector('li blockquote')!.textContent!;
  expect(quote).toMatch(/^Start 👍+…$/u);
  expect(quote.length).toBeLessThanOrEqual(161);
});

it('shows no comments to visitors and guests, and tells the author what new readers do not see', async () => {
  at = await screen('gus');
  const id = await at.page('Open', 'public');
  await say('eli', id, 'For colleagues');
  await at.open(`/p/${id}`);
  expect(at.text()).toContain('Words of Open');
  expect(comments()).toBeNull();
  expect(at.button('Watch')).toBeUndefined();
  expect(at.as.sent.filter((x) => /comments|news/.test(x))).toEqual([]);
  await at.close();
  at = await screen('eli');
  const own = await at.page('Mine', 'private');
  await say('eli', own, 'A private note');
  await at.call('eli', 'PUT', `/pages/${own}/visibility`, { version: 2, visibility: 'company' });
  await at.open(`/p/${own}`);
  expect(comments()!.textContent).toContain('Written while this page was private.');
});

it('adds and removes labels, and finds pages by them', async () => {
  at = await screen('eli');
  const id = await at.page('Plan');
  await at.open(`/p/${id}`);
  const labels = () => [...at.box.querySelectorAll('.labels li:not(.add) button:first-child')].map((x) => x.textContent);
  const add = async (text: string) => { await at.press('Add label'); await at.type('.labels input', text); await act(async () => { at.box.querySelector('.labels input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }); await at.settle(); };
  await add('How To');
  // Someone saves a draft meanwhile, which gives the page a new version.
  const { version } = (await at.call('olu', 'GET', `/pages/${id}`)).body;
  await at.call('olu', 'PUT', `/pages/${id}/draft`, { version, title: 'Plan', body: 'New words' });
  await add('Zebra');
  expect(labels()).toEqual(['how-to', 'zebra']);
  await at.press('Remove label how-to');
  expect(labels()).toEqual(['zebra']);
  await at.press('zebra');
  await at.until(() => expect([...at.box.querySelectorAll('#results strong')].map((x) => x.textContent)).toEqual(['Plan']));
  await at.close();
  at = await screen('vic');
  const other = await at.page('Other');
  await at.call('eli', 'PUT', `/pages/${other}/labels`, { version: 2, labels: ['x'] });
  await at.open(`/p/${other}`);
  expect(labels()).toEqual(['x']);
  expect(at.button('Add label')).toBeUndefined();
  expect(at.button('Remove label x')).toBeUndefined();
});

it('counts what is new until someone opens the updates', async () => {
  at = await screen('vic');
  const id = await at.page('Plan'), quiet = await at.page('Quiet');
  await at.call('vic', 'PUT', `/pages/${id}/watching`, { on: true });
  await new Promise((r) => setTimeout(r, 3));
  await say('eli', id, 'Look');
  await say('eli', quiet, 'Nobody hears this');
  await at.open('/');
  const count = () => at.box.querySelector('nav a[href="/news"]')!.textContent;
  expect(count()).toBe('Updates1');
  await at.visit('/news');
  expect([...at.main().querySelectorAll('.news a')].map((x) => [x.getAttribute('href'), x.textContent])).toEqual([[`/p/${id}`, expect.stringContaining('eli commented on Plan New')]]);
  expect(count()).toBe('Updates');
  await at.visit(`/p/${id}`);
  await at.press('Stop watching');
  expect(at.button('Watch')).toBeDefined();
  await at.visit('/news');
  expect(at.text()).toContain('Nothing new');
});
