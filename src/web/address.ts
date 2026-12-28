export type Route = { view: 'home' | 'drafts' | 'news' | 'graph' | 'admin' | 'sign-in' | 'connect' | 'missing' } | { view: 'page' | 'edit' | 'change' | 'change-edit'; id: string } | { view: 'site'; id: string; part?: 'apis' | 'trash' } | { view: 'api'; id: string; endpoint?: string };

const views = { d: 'site', a: 'api', p: 'page', e: 'edit', s: 'change' } as const;

export function parseRoute(path: string): Route {
  const clean = path.replace(/(.)\/$/, '$1'), found = /^\/(d|a|p|e|s)\/([a-z0-9-]+)$/.exec(clean), change = /^\/s\/([a-z0-9-]+)\/edit$/.exec(clean);
  if (change) return { view: 'change-edit', id: change[1] };
  const part = /^\/d\/([a-z0-9-]+)\/(apis|trash)$/.exec(clean), endpoint = /^\/a\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(clean);
  if (part) return { view: 'site', id: part[1], part: part[2] as 'apis' | 'trash' };
  if (endpoint) return { view: 'api', id: endpoint[1], endpoint: endpoint[2] };
  if (found) return { view: views[found[1] as keyof typeof views], id: found[2] };
  return { view: clean === '/' ? 'home' : clean === '/drafts' ? 'drafts' : clean === '/news' ? 'news' : clean === '/graph' ? 'graph' : clean === '/admin' ? 'admin' : clean === '/sign-in' ? 'sign-in' : clean === '/connect' ? 'connect' : 'missing' };
}

export const here = () => window.location.pathname;
/** Leaves the app. Only for an address that the server gave. */
export const leaveFor = (address: string) => window.location.assign(address);
export function go(path: string) {
  if (path !== here() + window.location.search) window.history.pushState(null, '', path);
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
  window.addEventListener('popstate', moved);
  document.addEventListener('click', click);
  return () => { window.removeEventListener('popstate', moved); document.removeEventListener('click', click); };
}

/** The keys that open search, as this computer writes them. */
export const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
