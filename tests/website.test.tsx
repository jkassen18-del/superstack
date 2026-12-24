// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/web/App';
import { StoreProvider } from '../src/web/state';

let root: Root, box: HTMLElement;
const button = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith(name))!;
const visit = (path: string) => act(async () => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); });

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('scrollTo', () => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
});
beforeEach(async () => {
  localStorage.clear();
  history.replaceState(null, '', '/');
  document.body.append(box = document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(<StoreProvider><App /></StoreProvider>));
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); });

it('turns the front page into the editor', async () => {
  expect(document.title).toMatch(/^Super Stack/);
  await act(async () => button('Edit this website').click());
  await vi.waitFor(async () => { await act(async () => {}); expect(box.querySelector('.live-page .surface .doc')).not.toBeNull(); }, 8000);
  await act(async () => button('Done').click());
  expect(box.querySelector('.surface')).toBeNull();
}, 15000);

it('shows the same screen for a hidden page as for one that does not exist', async () => {
  await visit('/p/nothing-here');
  const missing = box.querySelector('main')!.innerHTML;
  expect(missing).toContain('Page not found');
  await visit('/p/pay-review');
  expect(box.querySelector('main')!.innerHTML).toBe(missing);
});

it('leaves Ctrl+K to the editor when the editor used it', async () => {
  const press = (used: boolean) => act(async () => { const e = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }); if (used) e.preventDefault(); document.body.dispatchEvent(e); });
  await press(true);
  expect(box.querySelector('.palette')).toBeNull();
  await press(false);
  expect(box.querySelector('.palette')).not.toBeNull();
});
