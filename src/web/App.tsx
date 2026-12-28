import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ApiText, TeamLine } from '../shared/answers';
import { NewsView } from './collab';
import { ConnectScreen } from './Connect';
import { follow, here, parseRoute, SHORTCUT } from './address';
import { AdminView } from './Admin';
import { Boundary } from './Boundary';
import { Avatar, Palette, TeamDialog, TemplateDialog } from './dialogs';
import { GraphScreen } from './GraphScreen';
import { Icon } from './icons';
import { usePage } from './page';
import { ChangeView } from './Changes';
import { SignIn } from './SignIn';
import { focusSoon, HEADING, StoreProvider, useAnswer, useApp } from './state';
import { SideTree, TreeProvider } from './Tree';
import { DraftsView, EditView, HomeView, PageView, SiteView } from './views';

/** Loaded when someone opens an API, so pages stay quick. */
const ApiView = lazy(() => import('./ApiView').then((m) => ({ default: m.ApiView })));

function useRoute() {
  const [path, setPath] = useState(here);
  useEffect(() => follow(() => setPath((was) => {
    const now = here();
    if (now !== was) document.getElementById('main')?.scrollTo(0, 0);
    return now;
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
  const { find, setFind, creating, setCreating, person } = app;
  const [menu, setMenu] = useState(false), [making, setMaking] = useState(false);
  const { status, opened, problem, reload } = usePage('id' in route && route.view !== 'site' && route.view !== 'api' ? route.id : undefined, route.view === 'api' ? 'page' : route.view);
  const api = useAnswer<ApiText>(route.view === 'api' ? `/apis/${route.id}` : undefined);
  const site = app.teams.find((t) => t.id === (route.view === 'site' ? route.id : route.view === 'api' ? api.value?.team : opened?.team));
  /** Until the lists and the page are here, there is nothing to say about what exists. */
  const loading = route.view !== 'sign-in' && (app.status === 'loading' || (app.status === 'ready' && (status === 'loading' || (route.view === 'api' && !api.value && !api.problem))));
  const closePalette = useCallback(() => setFind(undefined), [setFind]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog[open]:not(.palette)')) setFind((open) => (open === undefined ? '' : undefined)); }
      if (e.key === 'Escape' && menu) { setMenu(false); focusSoon('.topbar button', true); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [setFind, menu]);
  /** Where to go back to after signing in. */
  useEffect(() => { if (route.view !== 'sign-in') app.last.current = here() + (route.view === 'connect' ? window.location.search : ''); }, [route, app.last]);
  const settled = useRef(route);
  /** A link in the phone menu was chosen. Focus waits until the menu has closed, because the page cannot take it before. */
  const landing = useRef(false), covered = useRef(menu);
  covered.current = menu;
  useEffect(() => {
    if (settled.current === route || loading) return;
    settled.current = route;
    if (covered.current) { landing.current = true; setMenu(false); } else focusSoon(HEADING);
  }, [route, loading]);
  useEffect(() => { if (!menu && landing.current) { landing.current = false; focusSoon(HEADING, true); } }, [menu]);
  useEffect(() => {
    const wide = matchMedia('(min-width: 821px)'), close = () => setMenu(false);
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);
  const mine = app.teams.filter((t) => t.role), others = app.teams.filter((t) => !t.role);
  const name = opened?.title ?? api.value?.title ?? (route.view === 'site' ? site?.name : undefined) ?? ({ home: 'Home', drafts: 'Drafts', news: 'Updates', graph: 'Graph', ...(person?.admin && { admin: 'Admin' }), 'sign-in': person ? 'Your account' : 'Sign in', connect: 'Connect an assistant' } as Record<string, string>)[route.view] ?? (loading ? 'Loading' : 'Not found');
  useEffect(() => { document.title = `${opened && route.view === 'edit' ? 'Edit ' : opened?.proposal ? 'Suggested change to ' : ''}${name} | Super Stack`; }, [name, opened, route]);

  const nav = (path: string, label: string, icon: 'home' | 'drafts' | 'news' | 'graph' | 'admin', count?: number) => (
    <a href={path} aria-current={route.view === icon ? 'page' : undefined}><Icon name={icon === 'drafts' ? 'draft' : icon === 'admin' ? 'team' : icon} />{label}{!!count && <small>{count}</small>}</a>
  );
  const sites = (list: TeamLine[]) => list.map((t) => (
      <div key={t.id}>
        <a href={`/d/${t.id}`} aria-current={route.view === 'site' && route.id === t.id ? 'page' : undefined}><i style={{ background: t.color }} />{t.name}</a>
        {t.id === site?.id && (
          <SideTree key={t.id} open={opened?.id} />
        )}
      </div>
  ));
  const blank = (title: string, text: string, again?: () => void) => <div className="blank"><h1>{title}</h1><p>{text}</p>{again ? <button className="button" onClick={again}>Try again</button> : <a className="button" href="/">Go to home</a>}</div>;
  const view = () => {
    if (route.view === 'sign-in') return <SignIn />;
    if (loading) return <p className="blank wait" role="status">Loading</p>;
    if (app.status === 'off') return blank('This site is not set up yet', 'It needs a database and sign-in before anyone can use it. The architecture document of the project explains how.', () => void app.reload());
    if (app.status === 'closed') return <div className="blank"><h1>Closed for now</h1><p>{app.problem}</p><a className="button" href="/sign-in">Sign in as an admin</a></div>;
    if (app.status === 'failed') return blank('Super Stack cannot be reached', app.problem, () => void app.reload());
    if (status === 'failed') return blank('This page cannot be opened now', problem!, () => void reload());
    if (route.view === 'connect') return <ConnectScreen />;
    if (route.view === 'home') return <HomeView onSearch={() => setFind('')} />;
    if (route.view === 'drafts') return <DraftsView />;
    if (route.view === 'news') return <NewsView />;
    if (route.view === 'graph') return <GraphScreen />;
    if (route.view === 'admin' && person?.admin) return <AdminView />;
    if (route.view === 'site' && site) return <SiteView team={site} part={route.part} />;
    if (route.view === 'api' && api.value) return <Suspense fallback={<p className="blank wait" role="status">Loading</p>}><ApiView api={api.value} endpoint={route.endpoint} again={api.again} /></Suspense>;
    if (route.view === 'api' && api.status !== 404) return blank('This API cannot be opened now', api.problem!, api.again);
    if (route.view === 'page' && opened) return <PageView opened={opened} reload={reload} />;
    if (route.view === 'change' && opened) return <ChangeView opened={opened} reload={reload} />;
    if ((route.view === 'edit' || route.view === 'change-edit') && opened) return <EditView opened={opened} />;
    return <div className="blank"><h1>Page not found</h1><p>It may have moved, or you may not have access.</p>{!person && <a className="button" href="/sign-in">Sign in</a>}<a className="button" href="/">Go to home</a></div>;
  };
  return (
    <TreeProvider team={site?.id}><div className="app" data-menu={menu} style={{ '--team': site?.color ?? '#1f5eff' } as CSSProperties}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className="topbar">
        <button className="icon-button" aria-label="Menu" aria-expanded={menu} aria-controls="sidebar" onClick={() => setMenu(!menu)}><Icon name={menu ? 'close' : 'menu'} size={18} /></button>
        <strong>{name}</strong>
        <button className="icon-button" aria-label="Search" onClick={() => setFind('')}><Icon name="search" size={18} /></button>
      </header>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <aside id="sidebar" className="sidebar">
        <a className="brand" href="/"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.500 18.500 6 10 10.500 1.500 6z" fill="currentColor" /><path d="m1.500 10 8.500 4.500L18.500 10M1.500 14l8.500 4.500 8.500-4.500" fill="none" stroke="currentColor" strokeWidth="1.700" /></svg>Super Stack</a>
        <button className="find" onClick={() => setFind('')}><Icon name="search" />Search<kbd>{SHORTCUT}</kbd></button>
        <nav aria-label="Super Stack">{nav('/', 'Home', 'home')}{person && nav('/drafts', 'Drafts', 'drafts', app.drafts.length)}{person?.kind === 'member' && nav('/news', 'Updates', 'news', app.fresh + app.waiting.length)}{!!app.published.length && nav('/graph', 'Graph', 'graph')}{person?.admin && nav('/admin', 'Admin', 'admin')}</nav>
        <nav aria-label="Team sites" className="sites">
          {([['Your teams', mine], [mine.length ? 'Other teams' : 'Teams', others]] as const).map(([heading, list]) => !!list.length && <section key={heading}>
            <h2>{heading}</h2>
            {sites(list)}
          </section>)}
          {person?.admin && !!app.teams.length && <button className="new-team" onClick={() => setMaking(true)}><Icon name="plus" />New team</button>}
        </nav>
        <footer>{person ? <a href="/sign-in" className="me" aria-current={route.view === 'sign-in' ? 'page' : undefined}><Avatar name={person.name} /><span>{person.name}<small>Your account</small></span></a> : <a href="/sign-in" className="me"><Icon name="private" /><span>Sign in</span></a>}<button className="icon-button" aria-label="Switch between light and dark" onClick={toggleTheme}><Icon name="theme" /></button></footer>
      </aside>
      <main id="main" tabIndex={-1} inert={menu}>
        <div className="view" key={`${route.view}-${'id' in route ? route.id : ''}`}>
          <Boundary reset={route} fallback={<div className="blank"><h1>This page could not be shown</h1><p>Your other pages and drafts are safe.</p><a className="button" href="/">Go to home</a></div>}>{view()}</Boundary>
        </div>
      </main>
      {making && <TeamDialog onClose={() => setMaking(false)} />}
      {creating && <TemplateDialog initial={creating} onClose={() => setCreating(undefined)} />}
      {find !== undefined && <Palette initial={find} onClose={closePalette} onTheme={toggleTheme} />}
      <div className="toast" role="status" data-show={!!app.toast}>{app.toast?.text}{app.toast?.action && <button onClick={() => { app.toast?.action?.run(); app.setToast(undefined); }}>{app.toast.action.label}</button>}</div>
    </div></TreeProvider>
  );
}

export const App = () => <StoreProvider><Shell /></StoreProvider>;
