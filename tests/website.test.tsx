// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/web/App';
import { files } from '../src/web/files';
import { StoreProvider } from '../src/web/state';
import { TAGLINE } from '../src/web/website';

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

const follow = (path: string) => act(async () => { box.querySelector<HTMLElement>(`a[href="${path}"]`)!.click(); });

it('turns the front page into the editor, keeps the change and returns to the button', async () => {
  expect(document.title).toBe(TAGLINE);
  await act(async () => button('Edit this website').click());
  await vi.waitFor(async () => { await act(async () => {}); expect(box.querySelector('.live-page .surface .doc')).not.toBeNull(); }, 8000);
  const text = box.querySelector<HTMLElement>('.surface .doc')!;
  expect(document.activeElement).toBe(text);
  await act(async () => { const e = new Event('paste', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? 'Written by a visitor. ' : ''), files: [] } }); text.dispatchEvent(e); });
  await act(async () => button('Done').click());
  expect(box.querySelector('.surface')).toBeNull();
  expect(box.querySelector('.live-page .doc')!.textContent).toContain('Written by a visitor.');
  await vi.waitFor(() => expect(document.activeElement?.id).toBe('edit-sheet'));
}, 15000);

it('changes the address, the title and the screen when a link is chosen', async () => {
  await follow('/write');
  expect(location.pathname).toBe('/write');
  expect(document.title).toBe('Write without Markdown | Super Stack');
  expect(box.querySelector('main h1')!.textContent).toBe('Write without Markdown');
  await visit('/e/write');
  expect(document.title).toBe('Edit Write without Markdown | Super Stack');
});

it('gives each file the title that the app shows', async () => {
  for (const f of files()) { await visit(f.path); expect(document.title, f.path).toBe(f.title); }
}, 30000);

it('shows the same screen for a hidden page as for one that does not exist', async () => {
  const screen = () => box.querySelector('main')!.innerHTML.replaceAll(' tabindex="-1"', '');
  await visit('/p/nothing-here');
  const missing = screen();
  expect(missing).toContain('Page not found');
  for (const path of ['/p/pay-review', '/e/pay-review', '/reference/payroll']) { await visit(path); expect(screen(), path).toBe(missing); }
});

it('leaves Ctrl+K to the editor when the editor used it', async () => {
  const press = (used: boolean) => act(async () => { const e = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }); if (used) e.preventDefault(); document.body.dispatchEvent(e); });
  await press(true);
  expect(box.querySelector('.palette')).toBeNull();
  await press(false);
  expect(box.querySelector('.palette')).not.toBeNull();
});

it('opens a page from the graph without loading the site again', async () => {
  const dot = box.querySelector<SVGAElement>('.welcome-top .graph a[href="/write"]')!;
  const e = new MouseEvent('click', { bubbles: true, cancelable: true });
  await act(async () => { dot.dispatchEvent(e); });
  expect(e.defaultPrevented).toBe(true);
  expect(location.pathname).toBe('/write');
});

it('leaves links to other sites to the browser', async () => {
  const click = (href: string) => { const a = document.createElement('a'); a.setAttribute('href', href); box.append(a); const e = new MouseEvent('click', { bubbles: true, cancelable: true }); let used = false; const stop = (x: Event) => { used = x.defaultPrevented; x.preventDefault(); }; window.addEventListener('click', stop, { once: true }); a.dispatchEvent(e); return used; };
  for (const href of ['//evil.example', '/\\evil.example', '/\t/evil.example', 'https://evil.example', '//[']) expect(click(href), href).toBe(false);
  await act(async () => { expect(click('/write')).toBe(true); });
  expect(location.pathname).toBe('/write');
});
