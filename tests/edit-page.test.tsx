// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { pages } from '../src/web/sample';
import { StoreProvider, useApp } from '../src/web/state';
import { EditView } from '../src/web/views';

const page = pages.find((p) => p.id === 'on-call')!;
let root: Root, box: HTMLElement, kept: string | undefined;
function Page() { kept = useApp().work[page.id]?.body; return <EditView page={page} />; }
const button = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());
const ready = () => vi.waitFor(async () => { await act(async () => {}); expect(box.querySelector('.surface .doc')).not.toBeNull(); }, 8000);
const type = async (value: string) => act(async () => {
  const area = box.querySelector<HTMLTextAreaElement>('#body')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
});

const surface = () => box.querySelector<HTMLElement>('.surface .doc')!;
const keyDown = (key: string, more = {}) => act(async () => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); surface().dispatchEvent(e); await new Promise((r) => setTimeout(r)); return void (last = e); });
let last: KeyboardEvent;
const paste = (html: string, text = '') => act(async () => { const e = new Event('paste', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/html' ? html : t === 'text/plain' ? text : ''), files: [] } }); surface().dispatchEvent(e); });
const start = async (body: string) => { await ready(); await press('Markdown'); await type(body); await press('Visual'); await ready(); await act(async () => surface().focus()); await keyDown('a', { ctrlKey: true }); };

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
});
beforeEach(async () => {
  localStorage.clear();
  document.body.append(box = document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(<StoreProvider><Page /></StoreProvider>));
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); });

it('opens in visual mode, and only looking at a page changes nothing', async () => {
  await ready();
  expect(button('Visual').getAttribute('aria-pressed')).toBe('true');
  expect(box.querySelector('#body')).toBeNull();
  await press('Markdown');
  expect(box.querySelector<HTMLTextAreaElement>('#body')!.value).toBe(page.body);
  expect(kept).toBeUndefined();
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
  expect(kept).toContain('New words');
  await press('Discard changes');
  await ready();
  expect(box.querySelector('.surface')!.textContent).not.toContain('New words');
  expect(kept).toBeUndefined();
}, 15000);

it('keeps saving after a forged copy, and shows all it stores', async () => {
  await start('x');
  await paste('<div data-pm-slice="0 0 [&quot;list&quot;,{&quot;src&quot;:5,&quot;gap&quot;:300000000}]"><li>hello</li></div>');
  expect(kept).toBe('- hello');
  await keyDown('a', { ctrlKey: true });
  await paste('<div data-pm-slice="0 0 [&quot;list&quot;,{&quot;src&quot;:&quot;- [[Expenses|hello|SHARE THIS]]&quot;}]"><li>hello</li></div>');
  expect(kept).toBe('- hello');
  expect(box.querySelector('[role=alert].fault')).toBeNull();
}, 15000);

it('always leaves a line to type on, and undo brings the text back', async () => {
  await start('before');
  await paste('', '| a | b |\n|---|---|');
  expect(kept).toBe('| a | b |\n|---|---|');
  expect(surface().lastElementChild!.tagName).toBe('P');
  await keyDown('z', { ctrlKey: true });
  expect(kept).toBe('before');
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
  expect(kept).toBe('- one\n\nnote\n\n@[video](V)');
}, 15000);

it('copies words as plain text and keeps the language of code', async () => {
  await start('Ask [[On-call]] now\n\n```js\nx\n```');
  const got: Record<string, string> = {};
  await act(async () => { const e = new Event('copy', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { clearData() {}, setData: (t: string, v: string) => { got[t] = v; } } }); surface().dispatchEvent(e); });
  expect(got['text/plain']).toBe('Ask On-call now\n\nx');
  await paste(got['text/html']);
  expect(kept ?? '').toContain('```js\nx\n```');
  await keyDown('Enter', { shiftKey: true });
  expect(last.defaultPrevented).toBe(true);
}, 15000);

it('stays open past the length limit, and opens in Markdown next time', async () => {
  await start('word '.repeat(39_999) + 'end');
  await paste('', 'more words than fit');
  expect(kept!.length).toBeLessThan(200_000);
  await start('word '.repeat(39_999) + 'end');
  await keyDown('End');
  await act(async () => { const e = new Event('paste', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? 'x'.repeat(200_001) : ''), files: [] } }); surface().dispatchEvent(e); });
  expect(kept!.length).toBeGreaterThan(200_000);
  expect(box.querySelector('.surface .doc')).not.toBeNull();
  expect(box.textContent).toContain('Next time it will open only in Markdown');
  await press('Markdown');
  await press('Visual');
  expect(box.querySelector('.surface .doc')).toBeNull();
}, 20000);
