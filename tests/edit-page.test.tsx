// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { browser, screen, type Screen } from './support/screen';
import { pages } from './support/sample';

const { title, body } = pages.find((p) => p.id === 'on-call')!;
let at: Screen, box: HTMLElement, id: string;
const button = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());
const ready = () => at.until(() => expect(box.querySelector('.surface .doc')).not.toBeNull());
const type = (value: string) => at.type('#body', value);
/** The text that the server has for this page, after the editor saved it. */
const kept = async (text: unknown) => { await at.leave(); await at.until(() => expect(box.querySelector('.editor header .hint')!.textContent).toMatch(/^(Saved|No changes yet)$/)); expect((await at.db.query<{ body: string }>('SELECT body FROM drafts WHERE page = ?', [id]))[0]?.body).toEqual(text); };

const surface = () => box.querySelector<HTMLElement>('.surface .doc')!;
const keyDown = (key: string, more = {}) => act(async () => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); surface().dispatchEvent(e); await new Promise((r) => setTimeout(r)); return void (last = e); });
let last: KeyboardEvent;
const paste = (html: string, text = '') => act(async () => { const e = new Event('paste', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/html' ? html : t === 'text/plain' ? text : ''), files: [] } }); surface().dispatchEvent(e); });
const start = async (body: string) => { await ready(); await press('Markdown'); await type(body); await press('Visual'); await ready(); await act(async () => surface().focus()); await keyDown('a', { ctrlKey: true }); };

beforeAll(() => browser());
beforeEach(async () => {
  localStorage.clear();
  at = await screen();
  ({ box } = at);
  id = await at.page(title, 'team', body);
  await at.open(`/e/${id}`);
});
afterEach(() => at.close());

it('opens in visual mode, and only looking at a page changes nothing', async () => {
  await ready();
  expect(button('Visual').getAttribute('aria-pressed')).toBe('true');
  expect(box.querySelector('#body')).toBeNull();
  await press('Markdown');
  expect(box.querySelector<HTMLTextAreaElement>('#body')!.value).toBe(body);
  await kept(undefined);
  expect(localStorage.getItem('editor-mode')).toBe('markdown');
}, 15000);

it('shows Markdown edits in visual mode, and Discard brings the page back in both', async () => {
  await ready();
  await press('Markdown');
  await type('## New words\n\n<script>x()</script>');
  await press('Visual');
  await ready();
  expect(box.querySelector('.surface h2')!.textContent).toBe('New words');
  expect(box.querySelector('.surface script')).toBeNull();
  expect(box.querySelector('.surface')!.textContent).toContain('<script>x()</script>');
  await kept(expect.stringContaining('New words'));
  await press('Discard changes');
  await at.until(() => expect(box.querySelector('.surface')?.textContent).toContain('Swapping'));
  expect(box.querySelector('.surface')!.textContent).not.toContain('New words');
  await kept(undefined);
}, 15000);

it('keeps saving after a forged copy, and shows all it stores', async () => {
  await start('x');
  await paste('<div data-pm-slice="0 0 [&quot;list&quot;,{&quot;src&quot;:5,&quot;gap&quot;:300000000}]"><li>hello</li></div>');
  await kept('- hello');
  await keyDown('a', { ctrlKey: true });
  await paste('<div data-pm-slice="0 0 [&quot;list&quot;,{&quot;src&quot;:&quot;- [[Expenses|hello|SHARE THIS]]&quot;}]"><li>hello</li></div>');
  await kept('- hello');
  expect(box.querySelector('[role=alert].fault')).toBeNull();
}, 15000);

it('always leaves a line to type on, and undo brings the text back', async () => {
  await start('before');
  await paste('', '| a | b |\n|---|---|');
  await kept('| a | b |\n|---|---|');
  expect(surface().lastElementChild!.tagName).toBe('P');
  await keyDown('z', { ctrlKey: true });
  await kept('before');
}, 15000);

it('uses Ctrl+K for a link', async () => {
  await start('word');
  await keyDown('k', { ctrlKey: true });
  expect(last.defaultPrevented).toBe(true);
  expect(box.querySelector('.about input[placeholder="https://"]')).not.toBeNull();
}, 15000);

it('puts a pasted video after the list, and Shift+Enter starts a line', async () => {
  await start('- a');
  await keyDown('Backspace');
  await paste('<ul><li>one</li></ul>');
  await paste('', 'note\n\n@[video](V)');
  await kept('- one\n\nnote\n\n@[video](V)');
}, 15000);

it('copies words as plain text and keeps the language of code', async () => {
  await start('Ask [[On-call]] now\n\n```js\nx\n```');
  const got: Record<string, string> = {};
  await act(async () => { const e = new Event('copy', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { clearData() {}, setData: (t: string, v: string) => { got[t] = v; } } }); surface().dispatchEvent(e); });
  expect(got['text/plain']).toBe('Ask On-call now\n\nx');
  await paste(got['text/html']);
  await kept(expect.stringContaining('```js\nx\n```'));
  await keyDown('Enter', { shiftKey: true });
  expect(last.defaultPrevented).toBe(true);
}, 15000);

it('stays open past the length limit, and opens in Markdown next time', async () => {
  await start('word '.repeat(39_999) + 'end');
  await paste('', 'more words than fit');
  await kept(expect.stringMatching(/^.{1,199999}$/s));
  await start('word '.repeat(39_999) + 'end');
  await keyDown('End');
  await act(async () => { const e = new Event('paste', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? 'x'.repeat(200_001) : ''), files: [] } }); surface().dispatchEvent(e); });
  await kept(expect.stringMatching(/^.{200001,}$/s));
  expect(box.querySelector('.surface .doc')).not.toBeNull();
  expect(box.textContent).toContain('Next time it will open only in Markdown');
  await press('Markdown');
  await press('Visual');
  expect(box.querySelector('.surface .doc')).toBeNull();
}, 20000);
