import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { at, follow, here, parseRoute, SHORTCUT } from './address';
import { ApiView } from './ApiView';
import { Boundary } from './Boundary';
import { Avatar, Palette, TemplateDialog } from './dialogs';
import { SITE, TAGLINE } from './website';
import { Icon } from './icons';
import { me } from './sample';
import { SignIn } from './SignIn';
import { focusSoon, HEADING, StoreProvider, useApp } from './state';
import { DraftsView, EditView, GraphPage, HomeView, PageView, SiteView } from './views';
import { Welcome } from './Welcome';

function useRoute() {
  const [path, setPath] = useState(here);
  useEffect(() => follow(() => setPath((was) => {
    const now = here();
    if (now !== was && !now.startsWith('/h-')) document.getElementById('main')?.scrollTo(0, 0);
    return now.startsWith('/h-') ? was : now; // a heading on the current page
  })), []);
  return useMemo(() => parseRoute(path), [path]);
}

function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
}

function Shell() {
  const app = useApp();
  const route = useRoute();
  const { find, setFind, creating, setCreating } = app;
  const [menu, setMenu] = useState(false);
  const page = route.view === 'page' || route.view === 'edit' ? app.pages.find((x) => x.id === route.id) : undefined;
  const api = app.apis.find((x) => (route.view === 'reference' ? x.id === route.id : route.view === 'operation' && x.operations.some((op) => op.id === route.id)));
  const siteId = route.view === 'site' || route.view === 'team-apis' ? route.id : route.view === 'welcome' ? SITE : page?.team ?? api?.team;
  const site = app.teams.find((t) => t.id === siteId);
  const operation = route.view === 'operation' ? api?.operations.find((op) => op.id === route.id) : undefined;
  const hasApis = app.apis.some((x) => x.team === siteId);
  const inApis = hasApis && (route.view === 'team-apis' || !!api);
  const closePalette = useCallback(() => setFind(undefined), [setFind]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog[open]:not(.palette)')) setFind((open) => (open === undefined ? '' : undefined)); }
      if (e.key === 'Escape' && menu) { setMenu(false); focusSoon('.topbar button', true); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [setFind, menu]);
  const first = useRef(route);
  /** A link in the phone menu was chosen. Focus waits until the menu has closed, because the page cannot take it before. */
  const landing = useRef(false), covered = useRef(menu);
  covered.current = menu;
  useEffect(() => {
    if (first.current === route) return;
    if (covered.current) { landing.current = true; setMenu(false); } else focusSoon(HEADING);
  }, [route]);
  useEffect(() => { if (!menu && landing.current) { landing.current = false; focusSoon(HEADING, true); } }, [menu]);
  useEffect(() => {
    const wide = matchMedia('(min-width: 821px)'), close = () => setMenu(false);
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);
  const mine = app.teams.filter((t) => t.role !== 'none' && t.id !== SITE), others = app.teams.filter((t) => t.role === 'none');
  const name = page?.title ?? operation?.summary ?? api?.title ?? (site && (inApis ? `${site.name} APIs` : site.name)) ?? ({ welcome: 'Super Stack', home: 'Home', graph: 'Graph', drafts: 'Drafts', 'sign-in': 'Sign in' } as Record<string, string>)[route.view] ?? 'Not found';
  useEffect(() => { document.title = route.view === 'welcome' ? TAGLINE : `${page && route.view === 'edit' ? 'Edit ' : ''}${name} | Super Stack`; }, [name, page, route]);

  const nav = (hash: string, label: string, icon: 'home' | 'graph' | 'drafts', count?: number) => (
    <a href={at(hash)} aria-current={route.view === icon ? 'page' : undefined}><Icon name={icon === 'drafts' ? 'draft' : icon} />{label}{!!count && <small>{count}</small>}</a>
  );
  const sites = (list: typeof app.teams) => list.map((t) => (
      <div key={t.id}>
        <a href={at(`/d/${t.id}`)} aria-current={(route.view === 'site' || (route.view === 'team-apis' && !hasApis)) && route.id === t.id ? 'page' : undefined}><i style={{ background: t.color }} />{t.name}</a>
        {t.id === siteId && (
          <ul>{hasApis && <li><a href={at(`/apis/${t.id}`)} aria-current={inApis ? 'page' : undefined}><span>APIs</span><Icon name="api" size={13} /></a></li>}{app.published.filter((x) => x.team === t.id).map((x) => <li key={x.id}><a href={at(`/p/${x.id}`)} aria-current={page?.id === x.id ? 'page' : undefined}><span>{x.title}</span>{x.visibility === 'private' && <Icon name="private" size={13} />}</a></li>)}</ul>
        )}
      </div>
  ));
  return (
    <div className="app" data-menu={menu} style={{ '--team': site?.color ?? '#1f5eff' } as CSSProperties}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className="topbar">
        <button className="icon-button" aria-label="Menu" aria-expanded={menu} aria-controls="sidebar" onClick={() => setMenu(!menu)}><Icon name={menu ? 'close' : 'menu'} size={18} /></button>
        <strong>{name}</strong>
        <button className="icon-button" aria-label="Search" onClick={() => setFind('')}><Icon name="search" size={18} /></button>
      </header>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <aside id="sidebar" className="sidebar">
        <a className="brand" href={at('/')}><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.500 18.500 6 10 10.500 1.500 6z" fill="currentColor" /><path d="m1.500 10 8.500 4.500L18.500 10M1.500 14l8.500 4.500 8.500-4.500" fill="none" stroke="currentColor" strokeWidth="1.700" /></svg>Super Stack</a>
        <button className="find" onClick={() => setFind('')}><Icon name="search" />Search<kbd>{SHORTCUT}</kbd></button>
        <nav aria-label="Super Stack" className="sites about-us">{sites([app.team(SITE)])}</nav>
        <nav aria-label="Sample organisation">
          <h2>Sample organisation</h2>
          {nav('/home', 'Home', 'home')}{nav('/graph', 'Graph', 'graph')}{nav('/drafts', 'Drafts', 'drafts', app.drafts.length)}
        </nav>
        <nav aria-label="Team sites" className="sites">
          {([['Your teams', mine], ['Other teams', others]] as const).map(([heading, list]) => !!list.length && <section key={heading}>
            <h2>{heading}</h2>
            {sites(list)}
          </section>)}
        </nav>
        <footer><Avatar name={me} /><span>{me}<small>Sample person</small></span><button className="icon-button" aria-label="Switch between light and dark" onClick={toggleTheme}><Icon name="theme" /></button></footer>
      </aside>
      <main id="main" tabIndex={-1} inert={menu}>
        <div className="view" key={api ? `api-${api.id}` : `${route.view === 'team-apis' ? 'site' : route.view}-${'id' in route ? route.id : ''}`}>
          <Boundary reset={route} fallback={<div className="blank"><h1>This page could not be shown</h1><p>Your other pages and drafts are safe.</p><a className="button" href={at('/home')}>Go to home</a></div>}>
          {route.view === 'welcome' && <Welcome />}
          {route.view === 'home' && <HomeView onSearch={() => setFind('')} />}
          {route.view === 'graph' && <GraphPage />}
          {route.view === 'drafts' && <DraftsView />}
          {route.view === 'sign-in' && <SignIn />}
          {api && <ApiView api={api} operation={operation} />}
          {(route.view === 'site' || route.view === 'team-apis') && site && <SiteView team={site} section={route.view === 'team-apis' ? 'api' : undefined} />}
          {route.view === 'page' && page && <PageView page={page} />}
          {route.view === 'edit' && page && <EditView page={page} />}
          {(route.view === 'missing' || ('id' in route && !site)) && <div className="blank"><h1>Page not found</h1><p>It may have moved, or you may not have access.</p><a className="button" href={at('/home')}>Go to home</a></div>}
          </Boundary>
        </div>
      </main>
      {creating && <TemplateDialog initial={creating} onClose={() => setCreating(undefined)} />}
      {find !== undefined && <Palette initial={find} onClose={closePalette} onTheme={toggleTheme} />}
      <div className="toast" role="status" data-show={!!app.toast}>{app.toast?.text}{app.toast?.undo && <button onClick={app.toast.undo}>Undo</button>}</div>
    </div>
  );
}

export const App = () => <StoreProvider><Shell /></StoreProvider>;
