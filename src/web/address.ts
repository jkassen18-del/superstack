import { website } from './website';

export type Route = { view: 'welcome' | 'home' | 'graph' | 'drafts' | 'sign-in' | 'missing' } | { view: 'site' | 'page' | 'edit' | 'team-apis' | 'reference' | 'operation'; id: string };

/** A copy that is one file has a single address, so it keeps the place after a `#`. */
const ONE_FILE = import.meta.env?.VITE_ADDRESSES === 'hash';
const short = new Set(website.map((page) => page.id));
const views = { d: 'site', p: 'page', e: 'edit', a: 'operation', apis: 'team-apis', reference: 'reference' } as const;

export function parseRoute(path: string): Route {
  const clean = path.replace(/(.)\/$/, '$1'), found = /^\/(d|p|e|a|apis|reference)\/([a-z0-9-]+)$/.exec(clean);
  if (found) return { view: views[found[1] as keyof typeof views], id: found[2] };
  if (clean === '/') return { view: 'welcome' };
  if (short.has(clean.slice(1))) return { view: 'page', id: clean.slice(1) };
  return { view: (['home', 'graph', 'drafts', 'sign-in'] as const).find((view) => clean === `/${view}`) ?? 'missing' };
}

/** The address to show for a place in the app. Pages of the website have short ones. */
export function at(path: string) {
  if (ONE_FILE) return `#${path.slice(1).replace('/', '-') || 'welcome'}`;
  return path.startsWith('/p/') && short.has(path.slice(3)) ? path.slice(2) : path;
}
export function here() {
  if (!ONE_FILE) return window.location.pathname;
  const place = window.location.hash.slice(1);
  return place === 'welcome' ? '/' : `/${place.replace(/^(d|p|e|a|apis|reference)-/, '$1/').replace(/^api-/, 'reference/')}`;
}
export function go(path: string) {
  if (ONE_FILE) { window.location.hash = at(path); return; }
  if (at(path) !== window.location.pathname) window.history.pushState(null, '', at(path));
  window.dispatchEvent(new Event('popstate'));
}
/** Calls back after each move. A link inside the app changes the page without loading it again. */
export function follow(moved: () => void) {
  const click = (e: MouseEvent) => {
    const link = (e.target as Element).closest?.('a');
    if (!link || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || link.getAttribute('target')) return;
    const to = link.getAttribute('href') ?? '';
    // Links in the graph are SVG, which has no `origin` of its own.
    if (!to.startsWith('/') || !URL.canParse(to, window.location.href) || new URL(to, window.location.href).origin !== window.location.origin) return;
    e.preventDefault();
    go(to);
  };
  const event = ONE_FILE ? 'hashchange' : 'popstate';
  window.addEventListener(event, moved);
  document.addEventListener('click', click);
  return () => { window.removeEventListener(event, moved); document.removeEventListener('click', click); };
}

/** The keys that open search, as this computer writes them. */
export const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
