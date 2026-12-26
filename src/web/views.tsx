import { lazy, Suspense, useMemo, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { at, go, SHORTCUT } from './address';
import { Avatar, Dialog, HistoryDialog, Level, LevelPicker, ShareDialog, SharesGo, ThemeDialog } from './dialogs';
import { Endpoint, ImportDialog, TeamApis } from './ApiView';
import { Boundary } from './Boundary';
import { blocks, matching, type Block } from './blocks';
import { Menu, step } from './Menu';
import { Comments, Labels } from './collab';
import { edgesOf, lead, linkTitles } from './graph';
import { GraphView } from './GraphView';
import { Icon, type IconName } from './icons';
import { headings, Markdown, type LinkRenderer } from './markdown';
import type { Page, Team, Visibility } from './sample';
import { canEdit, canPublish, focusSoon, HEADING, useApp, writes } from './state';
import { MainButton } from './MainButton';
import { SITE } from './website';

export { lead };

const tone = (color: string) => ({ '--team': color }) as CSSProperties;

function PageList({ pages, showTeam }: { pages: Page[]; showTeam?: boolean }) {
  const { team } = useApp();
  return (
    <ul className="page-list">
      {pages.map((page) => (
        <li key={page.id}><a href={at(`/p/${page.id}`)}>
          <i style={{ background: team(page.team).color }} /><strong>{page.title}</strong>
          {showTeam && <span>{team(page.team).name}</span>}<Level level={page.visibility} author={page.author} /><time>{page.updated}</time>
        </a></li>
      ))}
    </ul>
  );
}

const count = (n: number) => (n === 1 ? '1 page' : `${n} pages`);

const Banner = ({ team }: { team: Team }) => {
  const { published, teams } = useApp();
  return team.banner === 'graph' ? <GraphView still label="" pages={published.filter((x) => x.team === team.id)} teams={teams} /> : null;
};

export function HomeView({ onSearch }: { onSearch: () => void }) {
  const app = useApp(), { drafts } = app;
  const published = app.published.filter((x) => x.team !== SITE), teams = app.teams.filter((t) => t.id !== SITE);
  const recent = ['incident-response', 'on-call', 'leave', 'equipment', 'expenses', 'writing'].map((id) => published.find((x) => x.id === id)).filter((x): x is Page => !!x);
  const news = teams.flatMap((t) => t.news.filter((n) => published.some((x) => x.id === n.page)).slice(0, 1).map((n) => ({ ...n, team: t })));
  return (
    <div className="home">
      <section className="hero">
        <header>
          <h1>Everything your teams know, connected</h1>
          <button className="big-search" onClick={onSearch}><Icon name="search" size={18} />Search pages and sites<kbd>{SHORTCUT}</kbd></button>
          <p className="sample">Sample data. Changes last until you reload.</p>
        </header>
        <GraphView pages={published} teams={teams} label="Pages and the links between them" />
      </section>
      <section>
        <h2>Team sites</h2>
        <ul className="site-cards">
          {teams.map((t) => (
            <li key={t.id} style={tone(t.color)}><a href={at(`/d/${t.id}`)}>
              <div className="cover"><Banner team={t} /></div>
              <div><h3>{t.name}</h3><p>{t.about}</p><small>{count(published.filter((x) => x.team === t.id).length)}</small></div>
            </a></li>
          ))}
        </ul>
      </section>
      <div className="split">
        <section><h2>Recently updated</h2><PageList pages={recent} showTeam /></section>
        <section>
          <h2>News</h2>
          <ul className="news">{news.map((n) => <li key={n.title} style={tone(n.team.color)}><a href={at(`/p/${n.page}`)}>{n.title}</a><small>{n.team.name}, {n.when}</small></li>)}</ul>
          {!!drafts.length && <a className="draft-call" href={at('/drafts')}><Icon name="draft" size={18} /><span><strong>{drafts.length === 1 ? '1 draft is' : `${drafts.length} drafts are`} waiting for you</strong><small>Read them before anyone else can</small></span><Icon name="chevron" /></a>}
        </section>
      </div>
    </div>
  );
}

export function SiteView({ team, section }: { team: Team; section?: 'api' }) {
  const { published, teams, setCreating, apis: readable } = useApp();
  const apis = readable.filter((api) => api.team === team.id);
  const [theme, setTheme] = useState(false);
  const [picked, setPicked] = useState<'overview' | 'pages' | 'graph'>('overview');
  const [importing, setImporting] = useState(false);
  const tab = section && apis.length ? section : picked;
  /** The API section has its own address, so it can be linked to. */
  const open = (next: typeof tab) => {
    if (next !== 'api') setPicked(next);
    if ((next === 'api') !== (tab === 'api')) go(next === 'api' ? `/apis/${team.id}` : `/d/${team.id}`);
  };
  const mine = published.filter((x) => x.team === team.id);
  const guides = mine.filter((x) => x.guide);
  const news = team.news.filter((n) => mine.some((x) => x.id === n.page));
  return (
    <div className="site">
      <header className="site-banner">
        <Banner team={team} />
        <div><h1>{team.name}</h1><p>{team.about}</p></div>
      </header>
      <div className="site-bar">
        <div role="group" aria-label={`${team.name} sections`}>
          {(['overview', 'pages', 'api', 'graph'] as const).filter((t) => t !== 'api' || apis.length).map((t) => <button key={t} aria-pressed={tab === t} onClick={() => open(t)}>{{ overview: 'Overview', pages: 'All pages', api: 'APIs', graph: 'Graph' }[t]}</button>)}
        </div>
        {team.role === 'owner' && <button className="button" onClick={() => setTheme(true)}><Icon name="palette" />Customise</button>}
        {writes(team.role) && tab !== 'api' && !apis.length && <button className="button" onClick={() => setImporting(true)}><Icon name="api" />Add API</button>}
        {writes(team.role) && tab === 'api' && <MainButton text="Add API" onClick={() => setImporting(true)} />}
        {writes(team.role) && tab !== 'api' && <MainButton text="New page" onClick={() => setCreating(team.id)} />}
      </div>
      {team.role === 'none' && <p className="hint outside">You are not in {team.name}. You see only the pages and APIs this team has opened to everyone, or shared with you.</p>}
      {tab === 'overview' && (
        <div className="split">
          <section><h2>Guides</h2>
            <ul className="guides">{guides.map((g) => <li key={g.id}><a href={at(`/p/${g.id}`)}><strong>{g.title}</strong><p>{lead(g)}</p></a></li>)}</ul>
          </section>
          <section>
            {!!news.length && <h2>News</h2>}
            <ul className="news">{news.map((n) => <li key={n.title}><a href={at(`/p/${n.page}`)}>{n.title}</a><small>{n.when}</small></li>)}</ul>
            <h2>{team.owners.length > 1 ? 'Owners' : 'Owner'}</h2>
            <ul className="people">{team.owners.map((o) => <li key={o}><Avatar name={o} /><span>{o}</span></li>)}</ul>
          </section>
        </div>
      )}
      {tab === 'api' && <TeamApis apis={apis} />}
      {tab === 'pages' && <section><PageList pages={mine} /></section>}
      {tab === 'graph' && <section className="site-graph"><GraphView pages={mine} teams={teams} label={`Pages in ${team.name}`} /></section>}
      {importing && <ImportDialog team={team} onClose={() => setImporting(false)} />}
      {theme && <ThemeDialog team={team} onClose={() => setTheme(false)} />}
    </div>
  );
}

/** Moves a link preview left so it never leaves the text column. */
function keepInside(e: SyntheticEvent<HTMLElement>) {
  const el = e.currentTarget, column = el.closest('.doc');
  if (!column) return;
  const room = column.getBoundingClientRect().right - el.getClientRects()[0].left - 270;
  el.style.setProperty('--shift', `${Math.min(0, room)}px`);
}

export function useDoc(home: string) {
  const { byTitle, team } = useApp();
  const link: LinkRenderer = (title, label, key) => {
    const to = byTitle(title);
    if (!to) return <span key={key} className="unlinked" title="This page does not exist, or you cannot open it">{label}</span>;
    return (
      <span key={key} className="wiki" style={tone(team(to.team).color)} onPointerEnter={keepInside} onFocus={keepInside}>
        <a href={at(`/p/${to.id}`)}>{label}</a>
        <span className="peek" aria-hidden="true"><strong>{to.title}</strong><span>{lead(to)}</span><small>{team(to.team).name}</small></span>
      </span>
    );
  };
  return (body: string) => <Markdown body={body} link={link} embed={(kind, value) => (kind === 'api' ? <Endpoint value={value} home={home} /> : <Video title={value} />)} />;
}

function Video({ title }: { title: string }) {
  const [asked, setAsked] = useState(false);
  return (
    <div className="video">
      {asked ? <p role="status">Sample page: no video is attached yet.</p>
        : <button onClick={() => setAsked(true)}><span><Icon name="play" size={22} /></span><strong>{title}</strong><small>Loads from the video host only when you press play</small></button>}
    </div>
  );
}

export function PageView({ page }: { page: Page }) {
  const app = useApp();
  const doc = useDoc(page.team);
  const team = app.team(page.team);
  const [open, setOpen] = useState<'share' | 'history' | 'export' | 'publish'>();
  const editable = canEdit(page, team);
  const close = () => setOpen(undefined);
  const back = app.published.filter((x) => x.id !== page.id && linkTitles(x.body).some((t) => t.toLowerCase() === page.title.toLowerCase()));
  const local = useMemo(() => {
    const all = app.published;
    const ids = new Set([page.id, ...edgesOf(all).flatMap((l) => (l.from === page.id ? [l.to] : l.to === page.id ? [l.from] : []))]);
    return all.filter((x) => ids.has(x.id));
  }, [app.published, page]);
  const toc = headings(page.body);
  const copy = async () => {
    try { await navigator.clipboard.writeText(new URL(at(`/p/${page.id}`), window.location.href).href); app.notify('Link copied'); } catch { app.notify('Your browser blocked copying the link'); }
  };
  const actions: [IconName, string, () => void, boolean][] = [
    ['edit', 'Edit', () => go(`/e/${page.id}`), editable],
    ['share', 'Share', () => setOpen('share'), editable && !page.draftFrom],
    ['history', 'History', () => setOpen('history'), editable && !page.draftFrom],
    ['watch', page.watching ? 'Stop watching' : 'Watch', () => { app.changePage(page.id, { watching: !page.watching }); app.notify(page.watching ? 'You stopped watching this page' : 'You are watching this page'); }, !page.draftFrom],
    ['export', 'Export', () => setOpen('export'), !page.draftFrom],
    ['link', 'Copy link', () => void copy(), !page.draftFrom],
  ];
  return (
    <div className="page">
      <article>
        <nav className="crumbs" aria-label="Breadcrumb"><a href={at(`/d/${team.id}`)}><i style={{ background: team.color }} />{team.name}</a><Icon name="chevron" size={13} /><span aria-current="page">{page.title}</span></nav>
        {page.draftFrom && (
          <div className="draft-bar"><Icon name="private" /><p><strong>Private draft from {page.draftFrom}.</strong> Nobody else can see it until you publish.</p>
            <button className="button" onClick={() => { app.discard(page); go('/drafts'); }}>Discard</button>
            <MainButton text="Publish" disabled={!page.body.trim()} onClick={() => setOpen('publish')} /></div>
        )}
        {app.work[page.id] && editable && <div className="draft-bar"><Icon name="edit" /><p><strong>You have unpublished changes.</strong> Nobody else can see them.</p><button className="button" onClick={() => { app.keep(page.id); app.notify('Changes discarded'); focusSoon(HEADING, true); }}>Discard changes</button><MainButton text="Continue" href={at(`/e/${page.id}`)} /></div>}
        <h1>{page.title}</h1>
        <div className="byline"><Avatar name={page.author} /><span>{page.author}</span><time>{page.updated}</time><Level level={page.visibility} team={team.name} author={page.author} /></div>
        <Labels page={page} editable={editable} />
        <div className="doc" id="page-text">{page.body ? doc(page.body) : <p className="hint">This page is empty. {editable && <a href={at(`/e/${page.id}`)}>Start writing</a>}</p>}</div>
        {!page.draftFrom && <Comments page={page} />}
      </article>
      <div className="actions" role="toolbar" aria-label="Page actions">
        {actions.filter((a) => a[3]).map(([icon, label, run]) => <button key={label} onClick={run} aria-label={label} data-on={label === 'Stop watching' || undefined}><Icon name={icon} size={18} /><span>{label}</span></button>)}
      </div>
      <aside className="rail" aria-label="About this page">
        {toc.length > 1 && <section><h2>On this page</h2><ul>{toc.map((t) => <li key={t.id}><a href={`#${t.id}`} onClick={(e) => { e.preventDefault(); const h = document.getElementById(t.id); h?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); h?.focus({ preventScroll: true }); }}>{t.text}</a></li>)}</ul></section>}
        {local.length > 1 && <section><h2>Nearby pages</h2><div className="local"><GraphView pages={local} teams={app.teams} focus={page.id} label="Pages linked to this one" /></div></section>}
        <section><h2>Linked from</h2>{back.length ? <ul>{back.map((b) => <li key={b.id}><a href={at(`/p/${b.id}`)}><i style={{ background: app.team(b.team).color }} />{b.title}</a></li>)}</ul> : <p>No pages link here yet.</p>}</section>
      </aside>
      {open === 'share' && <ShareDialog page={page} team={team} unpublished={!!app.work[page.id]} onSave={(change) => app.changePage(page.id, change)} onClose={close} />}
      {open === 'history' && <HistoryDialog page={page} editable={editable && canPublish(page.visibility, team)} onClose={close} preview={doc} />}
      {open === 'publish' && <PublishDialog page={page} team={team} body={page.body} title={page.title} onClose={close} />}
      {open === 'export' && (
        <Dialog title="Export" onClose={close}>
          <ul className="exports">{[['PDF', 'For reading and printing'], ['Word', 'An editable .docx file'], ['Excel', 'Tables on this page as .xlsx']].map(([kind, about]) => <li key={kind}><button onClick={() => { close(); app.notify(`${kind} export is not connected in this preview`); }}><strong>{kind}</strong><small>{about}</small></button></li>)}</ul>
        </Dialog>
      )}
    </div>
  );
}

function PublishDialog({ page, team, body, title, onClose }: { page: Page; team: Team; body: string; title: string; onClose: () => void }) {
  const { publish, notify } = useApp();
  const [level, setLevel] = useState<Visibility>(page.draftFrom ? 'team' : page.visibility);
  return (
    <Dialog title={`Publish “${title}”`} onClose={onClose}>
      <LevelPicker value={level} onChange={setLevel} team={team} author={page.author} />
      {level === 'private' && page.visibility !== 'private' && !!page.shares?.length && <SharesGo />}
      <footer><button className="button" onClick={onClose}>Cancel</button><MainButton text="Publish" onClick={() => { publish(page.id, body, title, level); notify('Published'); onClose(); go(`/p/${page.id}`); }} /></footer>
    </Dialog>
  );
}

/** Where a character sits inside a text area, measured with a hidden copy. */
function caret(el: HTMLTextAreaElement, index: number) {
  const copy = document.createElement('div'), mark = document.createElement('span'), css = getComputedStyle(el);
  copy.style.cssText = `position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;width:${el.clientWidth}px;padding:${css.padding};font:${css.font};line-height:${css.lineHeight}`;
  copy.textContent = el.value.slice(0, index);
  mark.textContent = '/';
  copy.append(mark);
  document.body.append(copy);
  const top = mark.offsetTop - el.scrollTop, line = mark.offsetHeight + 8;
  const x = Math.max(8, Math.min(mark.offsetLeft, el.clientWidth - 288));
  copy.remove();
  return { x, y: top + line + 250 > el.clientHeight ? Math.max(4, top - 254) : top + line };
}

/** Loaded when someone edits, so reading a page stays quick. */
export const VisualEditor = lazy(() => import('./VisualEditor').then((m) => ({ default: m.VisualEditor })));
const MODE = 'editor-mode';
/** Longer pages would make each key press slow in the visual editor. */
const LONG = 200_000;
const savedMode = () => { try { return localStorage.getItem(MODE) === 'markdown' ? 'markdown' : 'visual'; } catch { return 'visual'; } };

export function EditView({ page }: { page: Page }) {
  const app = useApp();
  const doc = useDoc(page.team);
  const team = app.team(page.team);
  const kept = app.work[page.id];
  const [title, setTitle] = useState(kept?.title ?? (page.title === 'Untitled' ? '' : page.title));
  const [body, setBody] = useState(kept?.body ?? page.body);
  /** Every change is kept: a draft is updated, and edits to a published page wait beside it. */
  const update = (t: string, b: string) => {
    setTitle(t);
    setBody(b);
    if (page.draftFrom) app.changePage(page.id, { title: t.trim() || 'Untitled', body: b });
    else app.keep(page.id, t !== page.title || b !== page.body ? { title: t, body: b } : undefined);
  };
  const [mode, setMode] = useState<'visual' | 'markdown'>(savedMode);
  const choose = (next: typeof mode) => { setMode(next); try { localStorage.setItem(MODE, next); } catch { /* The choice then lasts until the page closes. */ } };
  /** A new number starts the visual editor again from the text. */
  const [round, setRound] = useState(0);
  /** Decided when the editor opens, so it does not close while someone types. */
  const long = useMemo(() => body.length > LONG, [mode, round]);
  const [show, setShow] = useState<'write' | 'read'>('write');
  const [asking, setAsking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const [slash, setSlash] = useState<{ from: number; query: string; at: number; x: number; y: number }>();
  if (!canEdit(page, team)) return <div className="blank"><h1>You can read this page, not edit it</h1><p>Ask an owner of {team.name} for the editor role.</p><a className="button" href={at(`/p/${page.id}`)}>Back to the page</a></div>;
  const insert = ({ before, after = '', sample, inline }: Block, from?: number) => {
    const own = !inline;
    const el = area.current!;
    const b = el.selectionEnd, a = from ?? el.selectionStart;
    const text = (from === undefined && body.slice(a, b)) || sample;
    // A block needs a line of its own. Words such as bold text go where the cursor is.
    const lead = own && body.slice(0, a).match(/[^\n]$/) ? '\n\n' : '';
    const start = a + lead.length + before.length;
    setSlash(undefined);
    el.focus();
    el.setSelectionRange(a, b);
    // Typing it in, rather than replacing the value, keeps the browser's undo working.
    if (!document.execCommand('insertText', false, lead + before + text + after)) update(title, body.slice(0, a) + lead + before + text + after + body.slice(b));
    requestAnimationFrame(() => el.setSelectionRange(start, start + text.length));
  };
  const found = slash ? matching(slash.query) : [];
  /** Opens the block menu when a line starts with `/`. */
  const look = () => {
    const el = area.current!, hit = /(?:^|\n)\/([a-z ]{0,20})$/i.exec(el.value.slice(0, el.selectionStart));
    if (!hit) return setSlash(undefined);
    const from = el.selectionStart - hit[1].length - 1;
    const { x, y } = caret(el, from);
    setSlash({ from, query: hit[1], at: 0, x, y });
  };
  const changed = body !== page.body || title !== (page.title === 'Untitled' ? '' : page.title);
  const blocked = !page.draftFrom && !canPublish(page.visibility, team);
  return (
    <div className="editor" data-show={show} data-mode={mode}>
      <header>
        <a className="button" href={at(page.body || !page.draftFrom ? `/p/${page.id}` : `/d/${team.id}`)}>Close</a>
        {changed && !page.draftFrom && <button className="button" onClick={() => { update(page.title, page.body); setRound(round + 1); app.notify('Changes discarded'); focusSoon('#title', true); }}>Discard changes</button>}
        <span className="hint">{page.draftFrom ? 'Kept in your drafts' : changed ? 'Kept for you, not published' : 'No changes yet'}</span>
        <div className="modes" role="group" aria-label="Way of writing"><button aria-pressed={mode === 'visual'} onClick={() => choose('visual')}>Visual</button><button aria-pressed={mode === 'markdown'} onClick={() => choose('markdown')}>Markdown</button></div>
        {mode === 'markdown' && <div className="toggle" role="group" aria-label="Editor view"><button aria-pressed={show === 'write'} onClick={() => setShow('write')}>Write</button><button aria-pressed={show === 'read'} onClick={() => setShow('read')}>Read</button></div>}
        {blocked ? <span className="hint">A {team.name} owner must publish public pages</span> : <MainButton text="Publish" disabled={!title.trim() || !body.trim() || !changed && !page.draftFrom} onClick={() => setAsking(true)} />}
      </header>
      <div className="panes">
        <div className="write">
          <label className="sr" htmlFor="title">Title</label>
          <input id="title" value={title} onChange={(e) => update(e.target.value, body)} placeholder="Page title" />
          <h1 className="sr">Edit {page.title}</h1>
          {mode === 'visual' && !long && body.length > LONG && <p className="hint wide" role="status">This page is very long. Next time it will open only in Markdown.</p>}
          {mode === 'visual' && long ? <p className="hint wide" role="status">This page is too long for the visual editor. Choose Markdown above to change it.</p> : mode === 'visual' ? (
            <Boundary reset={`${round}`} fallback={<p className="hint wide">This page cannot be shown in the visual editor. Your text is kept: choose Markdown above to change it.</p>}>
              <Suspense fallback={<p className="hint wide" role="status">Opening the editor</p>}><VisualEditor key={round} body={body} onChange={(b) => update(title, b)} preview={doc} titles={app.pages.filter((x) => x.id !== page.id).map((x) => x.title)} /></Suspense>
            </Boundary>
          ) : <>
          <div className="tools" role="toolbar" aria-label="Insert">
            {blocks.filter((x) => !x.more).map((x) => <button key={x.name} title={x.about} onClick={() => insert(x)}>{x.name}</button>)}
          </div>
          <label className="sr" htmlFor="body">Page text in Markdown</label>
          <div className="area">
            <textarea id="body" ref={area} value={body} onChange={(e) => { update(title, e.target.value); look(); }} placeholder="Write in Markdown. Type / to insert a block, or [[ ]] to link a page." spellCheck
              onBlur={() => setSlash(undefined)} onScroll={() => setSlash(undefined)}
              onKeyDown={(e) => {
                if (!slash || !found.length) return;
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setSlash({ ...slash, at: step(e.key, slash.at, found.length) }); }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(found[slash.at], slash.from); }
                if (e.key === 'Escape') { e.preventDefault(); setSlash(undefined); }
              }} />
            {slash && <Menu label="Insert a block" found={found} at={slash.at} x={slash.x} y={slash.y} pick={(x) => insert(x, slash.from)} />}
          </div>
          </>}
        </div>
        {mode === 'markdown' && <div className="read" tabIndex={0} role="region" aria-label="Preview"><h1>{title || 'Untitled'}</h1><div className="doc"><Boundary reset={body} fallback={<p className="hint">This text cannot be previewed yet. Your writing is kept.</p>}>{doc(body)}</Boundary></div></div>}
      </div>
      {asking && <PublishDialog page={page} team={team} body={body} title={title.trim()} onClose={() => setAsking(false)} />}
    </div>
  );
}

export function GraphPage() {
  const app = useApp(), published = app.published.filter((x) => x.team !== SITE), teams = app.teams.filter((t) => t.id !== SITE);
  const [off, setOff] = useState<string[]>([]);
  const pages = published.filter((x) => !off.includes(x.team));
  return (
    <div className="graph-page">
      <header><h1>Graph</h1>
        <div role="group" aria-label="Teams shown">{teams.map((t) => <button key={t.id} aria-pressed={!off.includes(t.id)} onClick={() => setOff(off.includes(t.id) ? off.filter((x) => x !== t.id) : [...off, t.id])}><i style={{ background: t.color }} />{t.name}</button>)}</div>
      </header>
      {pages.length ? <GraphView pages={pages} teams={teams} label="All pages and the links between them" /> : <div className="blank"><h2>No teams selected</h2><button className="button" onClick={() => setOff([])}>Show every team</button></div>}
      <p className="hint">Drag a page to rearrange the graph, or select it to open.</p>
    </div>
  );
}

export function DraftsView() {
  const { drafts, team } = useApp();
  return (
    <div className="narrow">
      <h1>Drafts</h1>
      <p className="intro">Pages your AI assistants wrote for you, and ones you started. Only you can see them until you publish.</p>
      {drafts.length ? (
        <ul className="drafts">{drafts.map((d) => <li key={d.id} style={tone(team(d.team).color)}><a href={at(`/p/${d.id}`)}><strong>{d.title}</strong><p>{lead(d) || 'Nothing written yet.'}</p><small><i style={{ background: team(d.team).color }} />{team(d.team).name}<span>From {d.draftFrom}</span><time>{d.updated}</time></small></a></li>)}</ul>
      ) : <div className="blank"><h2>No drafts waiting</h2><p>Ask Claude or ChatGPT to write a page, and it will appear here.</p></div>}
    </div>
  );
}
