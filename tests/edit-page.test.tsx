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

beforeAll(() => {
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
