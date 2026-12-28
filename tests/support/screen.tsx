import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';
import { App } from '../../src/web/App';
import { site, type Site, type Who } from './site';

/** What a browser has and jsdom does not. */
export function browser(reduced = () => false, seen?: (tell: never) => void) {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced() && query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { constructor(tell: never) { seen?.(tell); } observe() {} unobserve() {} disconnect() {} });
}

/** The app in a page, talking to the real API as one person. */
export async function screen(who: Who = 'eli') {
  const api: Site = await site();
  await api.call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  for (const [person, role] of [['olu', 'owner'], ['eli', 'editor'], ['vic', 'viewer']]) await api.db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['eng', person, role] }]);
  /** `fail` answers instead of the API when it returns something. */
  const as = { who, fail: undefined as undefined | ((method: string, path: string) => Response | undefined), sent: [] as string[], busy: 0 };
  vi.stubGlobal('fetch', async (path: string, { method = 'GET', body }: { method?: string; body?: string | Blob } = {}) => {
    const place = path.replace(/^\/api/, '');
    as.sent.push(`${method} ${place}`);
    as.busy++;
    const bytes = body === undefined || typeof body === 'string' ? body : new Uint8Array(await new Promise<ArrayBuffer>((done) => { const read = new FileReader(); read.onload = () => done(read.result as ArrayBuffer); read.readAsArrayBuffer(body); }));
    try { return as.fail?.(method, place) ?? await api.send(as.who, method, place, bytes, typeof bytes === 'object' ? { 'content-length': `${bytes.length}`, 'content-type': 'application/octet-stream' } : undefined); } finally { as.busy--; }
  });
  const box = document.createElement('div');
  document.body.append(box);
  let root: Root = createRoot(box);
  const near = () => box.querySelector('dialog') ?? box;
  const button = (name: string, within: ParentNode = near()) => [...within.querySelectorAll<HTMLElement>('button, a.button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)!.trim().startsWith(name))!;
  const main = () => box.querySelector('main')!;
  /** Waits until the app has asked for all it needs. */
  const settle = async () => { for (let quiet = 0; quiet < 6; quiet = as.busy ? 0 : quiet + 1) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
  const signal = (state: string) => act(async () => { Object.defineProperty(document, 'visibilityState', { value: state, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  /** Waits until the check passes. */
  const until = (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); }, 8000);
  return {
    ...api, as, box, button, main, settle, until,
    open: async (path = '/') => { history.replaceState(null, '', path); await act(async () => root.render(<App />)); await settle(); },
    /** Someone else opens the site on their own computer. */
    become: async (person: Who, path: string) => { await settle(); await act(async () => root.unmount()); await settle(); as.who = person; root = createRoot(box); history.replaceState(null, '', path); await act(async () => root.render(<App />)); await settle(); },
    visit: async (path: string) => { await act(async () => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); }); await settle(); },
    press: async (name: string) => { const found = button(name); if (!found) throw new Error(`There is no button called ${name}`); await act(async () => found.click()); await settle(); },
    type: async (selector: string, value: string) => { await act(async () => {
      const el = near().querySelector<HTMLInputElement | HTMLTextAreaElement>(selector) ?? box.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }); },
    choose: async (level: string) => { await act(async () => [...box.querySelectorAll<HTMLLabelElement>('dialog .levels label')].find((l) => l.textContent!.startsWith(level))!.querySelector('input')!.click()); },
    /** Goes to another tab and back, which saves at once. */
    leave: async () => { await signal('hidden'); await signal('visible'); await settle(); },
    text: () => main().textContent!,
    /** A page by eli, published at this level. */
    page: async (title: string, level = 'team', body = `Words of ${title}`) => {
      const { id } = (await api.call('eli', 'POST', '/pages', { team: 'eng', title, body })).body;
      await api.call('eli', 'POST', `/pages/${id}/publish`, { version: 1, visibility: level === 'public' ? 'team' : level });
      if (level === 'public') await api.call('olu', 'PUT', `/pages/${id}/visibility`, { version: 2, visibility: 'public' });
      return id as string;
    },
    close: async () => { await act(async () => root.unmount()); await new Promise((r) => setTimeout(r, 20)); box.remove(); },
  };
}
export type Screen = Awaited<ReturnType<typeof screen>>;
