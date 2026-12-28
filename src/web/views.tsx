import { Fragment, lazy, Suspense, useMemo, useRef, useState, useEffect } from 'react';
import type { ApiLine, Edge, PageLine, PageLinks, ProposalLine, TeamLine } from '../shared/answers';
import { go, SHORTCUT } from './address';
import { ask, confirm, Failed } from './api';
import { TeamApis } from './ApiFile';
import { Boundary } from './Boundary';
import { blocks, matching, type Block } from './blocks';
import { Comments, Labels } from './collab';
import { Avatar, ConfirmDialog, ExportDialog, HistoryDialog, Level, PublishDialog, ShareDialog, TeamDialog, ThemeDialog } from './dialogs';
import { openForPrint } from './export';
import { GraphView } from './GraphView';
import { Icon, type IconName } from './icons';
import { MainButton } from './MainButton';
import { headings } from './markdown';
import { Menu, step } from './Menu';
import { LeftPages, MembersDialog, ROLE, type Member } from './People';
import { useDraft, type Opened } from './page';
import { ChangeRows, ProtectDialog, SendDialog, STATE, useEditing, Writing } from './Changes';
import { MoveDialog, pathOf, useTree, type Leaf } from './Tree';
import { useDoc } from './text';
import { ACCEPTS, pickFiles, upload } from './upload';
import { focusSoon, HEADING, tone, useAnswer, useApp, when, writes } from './state';

/** Pages in a list. Subpages follow the page they are under, further to the right. */
function PageList({ pages, showTeam, depth = 0 }: { pages: (PageLine | Leaf)[]; showTeam?: boolean; depth?: number }) {
  const { team, person } = useApp();
  return (
    <ul className="page-list">
      {pages.map((page) => (
        <li key={page.id}><a href={`/p/${page.id}`} style={depth ? { paddingLeft: Math.min(depth, 6) * 20 } : undefined}>
          <i style={{ background: team(page.team).color }} /><strong>{page.title}</strong>
          {showTeam && <span>{team(page.team).name}</span>}<Level level={page.visibility} mine={page.author === person?.id} /><time dateTime={page.updated}>{when(page.updated)}</time>
        </a>{'under' in page && !!page.under.length && <PageList pages={page.under} depth={depth + 1} />}</li>
      ))}
    </ul>
  );
}

const count = (n: number) => (n === 1 ? '1 page' : `${n} pages`);

const Banner = ({ team, links }: { team: TeamLine; links?: Edge[] }) => {
  const { published, teams } = useApp();
  return team.banner === 'graph' ? <GraphView still label="" pages={published.filter((x) => x.team === team.id).slice(0, 40)} links={links} teams={teams} /> : null;
};

/** What someone sees before there is anything to read. Each step leads to the next one. */
function Start() {
  const { person } = useApp();
  const [making, setMaking] = useState(false);
  if (!person) return (
    <div className="blank"><h1>Nothing is public here</h1><p>Sign in to see what your teams have written.</p><MainButton text="Sign in" href="/sign-in" />
      <p>Is this a new installation? <a className="text-button" href="/sign-in#setup">Make the first admin</a></p></div>
  );
  if (!person.admin) return <div className="blank"><h1>There are no teams yet</h1><p>An admin makes the first team. Then you can read and write pages here.</p></div>;
  return (
    <div className="blank"><h1>Make your first team</h1><p>Each team has its own site, with its own pages, colour and people.</p><MainButton text="New team" onClick={() => setMaking(true)} />
      {making && <TeamDialog onClose={() => setMaking(false)} />}</div>
  );
}

export function HomeView({ onSearch }: { onSearch: () => void }) {
  const { teams, published, drafts, person, setCreating } = useApp(), links = useAnswer<{ links: Edge[] }>(published.length ? '/links' : undefined).value?.links;
  if (!teams.length) return <Start />;
  const mine = teams.find((t) => writes(t.role));
  return (
    <div className="home">
      <header className="hero">
        <h1>Everything your teams know</h1>
        <button className="big-search" onClick={onSearch}><Icon name="search" size={18} />Search pages and sites<kbd>{SHORTCUT}</kbd></button>
      </header>
      <section>
        <h2>Team sites</h2>
        <ul className="site-cards">
          {teams.map((t) => (
            <li key={t.id} style={tone(t.color)}><a href={`/d/${t.id}`}>
              <div className="cover"><Banner team={t} links={links} /></div>
              <div><h3>{t.name}</h3><p>{t.about}</p><small>{count(published.filter((x) => x.team === t.id).length)}</small></div>
            </a></li>
          ))}
        </ul>
      </section>
      <section><h2>Recently updated</h2>
        {published.length ? <PageList pages={published.slice(0, 8)} showTeam /> : <p className="hint">No page is published yet. {mine && <button className="text-button" onClick={() => setCreating({ team: mine.id })}>Write the first one</button>}</p>}
      </section>
      {!!drafts.length && person && <a className="draft-call" href="/drafts"><Icon name="draft" size={18} /><span><strong>{drafts.length === 1 ? '1 draft is' : `${drafts.length} drafts are`} waiting</strong><small>Not published yet</small></span><Icon name="chevron" /></a>}
    </div>
  );
}

export function SiteView({ team, part = 'pages' }: { team: TeamLine; part?: 'pages' | 'apis' | 'trash' }) {
  const { person, setCreating, attempt, reload } = useApp();
  const [theme, setTheme] = useState(false), [managing, setManaging] = useState(false);
  const listed = useAnswer<{ apis: ApiLine[] }>(`/apis?team=${team.id}`), apis = listed.value?.apis;
  const tabs = (['pages', 'apis', 'trash'] as const).filter((t) => writes(team.role) || (t !== 'trash' && !!apis?.length)), tab = part === 'trash' && !writes(team.role) ? 'pages' : part;
  const member = person?.kind === 'member', { value, again } = useAnswer<{ members: Member[] }>(member ? `/teams/${team.id}/members` : undefined);
  const links = useAnswer<{ links: Edge[] }>('/links').value?.links;
  const { top: mine } = useTree(), people = value?.members, ownerless = !!people && !people.some((x) => x.role === 'owner');
  return (
    <div className="site">
      <header className="site-banner">
        <Banner team={team} links={links} />
        <div><h1>{team.name}</h1><p>{team.about}</p></div>
      </header>
      <div className="site-bar">
        <div role="group" aria-label={`${team.name} sections`}>
          {tabs.map((t) => <button key={t} aria-pressed={tab === t} onClick={() => go(`/d/${team.id}${t === 'pages' ? '' : `/${t}`}`)}>{{ pages: 'Pages', apis: 'APIs', trash: 'Trash' }[t]}</button>)}
        </div>
        {team.role === 'owner' && <button className="button" onClick={() => setTheme(true)}><Icon name="palette" />Customise</button>}
        {writes(team.role) && <MainButton text="New page" onClick={() => setCreating({ team: team.id })} />}
      </div>
      {person && !team.role && <p className="hint outside">You are not in {team.name}. You see only the pages this team has opened to everyone, or shared with you.</p>}
      {ownerless && person?.admin && <div className="draft-bar"><Icon name="team" /><p><strong>This team has no owner.</strong> Without one, nobody can look after its site.</p>
        <MainButton text="Become the owner" onClick={() => void attempt(async () => { await confirm(); await ask('PUT', `/teams/${team.id}/members/${person.id}`, { role: 'owner' }); again(); await reload(); })} /></div>}
      {(team.role === 'owner' || person?.admin) && <LeftPages team={team.id} />}
      <div className={people ? 'split' : undefined}>
        {tab === 'trash' ? <Trash team={team} onBack={listed.again} /> : tab === 'apis' ? <TeamApis team={team} apis={apis} problem={listed.problem} again={listed.again} /> : <section><h2>Pages</h2>{mine.length ? <PageList pages={mine} /> : <p className="hint">{writes(team.role) ? 'Nothing is published yet. Choose New page to write the first one.' : 'There is no page here that you can read.'}</p>}</section>}
        {people && <section><h2>People</h2>{(team.role === 'owner' || person?.admin) && <button className="button" onClick={() => setManaging(true)}>Manage people</button>}<ul className="people">{people.map((x) => <li key={x.id}><Avatar name={x.name} /><span>{x.name}</span><small>{ROLE[x.role].label}</small></li>)}</ul></section>}
      </div>
      {managing && <MembersDialog team={team} onChanged={() => { again(); void reload(); }} onClose={() => setManaging(false)} />}
      {theme && <ThemeDialog team={team} onClose={() => setTheme(false)} />}
    </div>
  );
}

function Trash({ team, onBack }: { team: TeamLine; /** Something is no longer in the trash. */ onBack: () => void }) {
  const { attempt, notify, reload } = useApp();
  const pages = useAnswer<{ pages: PageLine[] }>(`/pages?list=trash&limit=100&team=${team.id}`), apis = useAnswer<{ apis: ApiLine[] }>(`/apis?list=trash&team=${team.id}`);
  const gone = [...(pages.value?.pages ?? []).map((x) => ({ ...x, at: `/pages/${x.id}`, opens: `/p/${x.id}`, api: false })), ...(apis.value?.apis ?? []).map((x) => ({ ...x, at: `/apis/${x.id}`, opens: `/a/${x.id}`, api: true }))];
  const again = () => { pages.again(); apis.again(); }, problem = pages.problem ?? apis.problem;
  const [ending, setEnding] = useState<typeof gone[number]>();
  const restore = (it: typeof gone[number]) => attempt(async () => { await ask('POST', `${it.at}/restore`); again(); onBack(); void reload(); notify(`${it.title} is back`, { label: 'Open', run: () => go(it.opens) }); focusSoon('.site h2', true); });
  return (
    <section>
      <h2>Trash</h2>
      <p className="hint">A page or an API comes back for {team.name}, or only for you if it was private. People it was shared with must be added again.</p>
      {!!gone.length && <ul className="page-list">{gone.map((it) => <li key={it.at} className="row"><strong>{it.title}</strong>{it.api && <small>API</small>}<button className="button" aria-label={`Restore ${it.title}`} onClick={() => void restore(it)}>Restore</button>
        {(team.role === 'owner' || it.visibility === 'private') && <button className="text-button" aria-label={`Delete ${it.title} for good`} onClick={() => setEnding(it)}>Delete for good</button>}</li>)}</ul>}
      {(!gone.length || problem) && <p className="hint" role="status">{problem ?? (pages.value && apis.value ? 'The trash is empty.' : 'Loading')}</p>}
      {ending && <ConfirmDialog title={`Delete “${ending.title}” for good?`} about={ending.api ? 'The API is deleted. Nobody can bring it back.' : 'The page and every earlier version are deleted. Nobody can bring them back.'} action="Delete for good" onClose={() => setEnding(undefined)}
        run={async () => { await ask('DELETE', ending.at); again(); notify(ending.api ? 'API deleted' : 'Page deleted'); }} />}
    </section>
  );
}

export function PageView({ opened, reload }: { opened: Opened; reload: () => Promise<void> }) {
  const app = useApp(), { id, page, draft, allowed } = opened;
  const links = useAnswer<PageLinks>(page && `/pages/${id}/links`).value, doc = useDoc(opened.team, links?.to);
  const team = app.team(opened.team), text = page ?? draft!;
  const [open, setOpen] = useState<'share' | 'protect' | 'history' | 'publish' | 'trash' | 'move' | 'export'>();
  const tree = useTree(), leaf = tree.byId.get(id), adds = !!page && writes(team.role);
  const editable = allowed.includes('editDraft'), mine = !page || page.author === app.person?.id;
  const close = () => setOpen(undefined);
  const proposes = !!page && allowed.includes('propose'), changes = useAnswer<{ proposals: ProposalLine[] }>(proposes ? `/pages/${id}/proposals` : undefined).value?.proposals;
  const own = changes?.find((x) => x.by === app.person?.id);
  const suggests = proposes && !!changes && !own;
  const suggest = () => app.attempt(async () => { const made = await ask<{ id: string }>('POST', `/pages/${id}/proposals`); go(`/s/${made.id}/edit`); void app.reload(); });
  useEffect(() => {
    let shut = () => {};
    const before = () => { shut = openForPrint(); }, after = () => { shut(); };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);
  const refresh = async () => { await Promise.all([reload(), app.reload()]); };
  const toc = headings(text.body);
  const copy = async () => {
    try { await navigator.clipboard.writeText(new URL(`/p/${id}`, window.location.href).href); app.notify('Link copied'); } catch { app.notify('Your browser blocked copying the link'); }
  };
  const watch = (on: boolean) => app.attempt(async () => { await ask('PUT', `/pages/${id}/watching`, { on }); app.notify(on ? 'You will see changes and comments in Updates' : 'You no longer watch this page'); await reload(); });
  /** Turns what an assistant wrote into this person's own suggested change to that page. */
  const use = (to: string) => app.attempt(async () => {
    const made = await ask<{ id: string }>('POST', `/pages/${to}/proposals`, { from: id });
    await ask('POST', `/pages/${id}/trash`);
    app.work.delete(id);
    go(`/s/${made.id}`);
    await app.reload();
  });
  const discard = () => app.attempt(async () => { await ask('DELETE', `/pages/${id}/draft`, { version: opened.version }); app.work.delete(id); app.notify('Changes discarded'); await refresh(); focusSoon(HEADING, true); }).then((done) => { if (!done) void reload(); });
  const actions: [IconName, string, () => void, boolean][] = [
    ['edit', 'Edit', () => go(`/e/${id}`), editable],
    ['suggest', 'Suggest a change', () => void suggest(), suggests],
    ['share', 'Share', () => setOpen('share'), !!page && allowed.includes('shareMember')],
    ['protect', page?.guarded ? 'Protected' : 'Protect', () => setOpen('protect'), !!page && allowed.includes('protect')],
    ['history', 'History', () => setOpen('history'), !!page && allowed.includes('history')],
    ['watch', page?.watching ? 'Stop watching' : 'Watch', () => void watch(!page?.watching), !!page && allowed.includes('comment')],
    ['link', 'Copy link', () => void copy(), !!page],
    ['export', 'Export', () => setOpen('export'), !!page],
    ['tree', 'Move', () => setOpen('move'), !!page && allowed.includes('move')],
    ['trash', 'Move to trash', () => setOpen('trash'), allowed.includes('trash')],
  ];
  return (
    <div className="page">
      <article>
        <nav className="crumbs" aria-label="Breadcrumb"><a href={`/d/${team.id}`}><i style={{ background: team.color }} />{team.name}</a><Icon name="chevron" size={13} />{pathOf(leaf?.above).map((x) => <Fragment key={x.id}><a href={`/p/${x.id}`}>{x.title}</a><Icon name="chevron" size={13} /></Fragment>)}<span aria-current="page">{text.title}</span></nav>
        {!page && <div className="draft-bar"><Icon name="private" /><p><strong>This is a private draft.</strong> {draft?.assistant ? `${draft.assistant} wrote this version for you, so read it before you use it.` : 'Nobody else can see it until you publish.'}{draft?.proposes && <> It suggests a change to <a href={`/p/${draft.proposes.id}`}>{draft.proposes.title}</a>.</>}</p>
          {draft?.proposes ? <MainButton text="Compare with that page" disabled={!text.body.trim()} onClick={() => void use(draft.proposes!.id)} /> : <MainButton text="Publish" disabled={!text.body.trim()} onClick={() => setOpen('publish')} />}</div>}
        {page && draft && <div className="draft-bar"><Icon name="edit" /><p><strong>There are unpublished changes.</strong> Only people who can edit this page can see them.</p><button className="button" onClick={() => void discard()}>Discard changes</button><MainButton text="Continue" href={`/e/${id}`} /></div>}
        {page?.editing && <Writing names={page.editing} />}
        {!!changes?.length && <ChangeRows changes={changes} label="Suggested changes" />}
        <h1>{text.title}</h1>
        <div className="byline">{page?.authorName && <><Avatar name={page.authorName} /><span>{page.authorName}</span></>}<time dateTime={page?.updated ?? draft!.saved}>{when(page?.updated ?? draft!.saved)}</time><Level level={opened.visibility} team={team.name} mine={mine} />{page?.guarded && <span className="level" title="Every change needs approval"><Icon name="protect" size={14} />Protected</span>}</div>
        {page && <Labels opened={opened} reload={refresh} />}
        <div className="doc" id="page-text">{text.body ? doc(text.body) : <p className="hint">This page is empty. {editable && <a href={`/e/${id}`}>Start writing</a>}</p>}</div>
        {(!!leaf?.under.length || adds) && <section className="subpages">{!!leaf?.under.length && <><h2>Subpages</h2><PageList pages={leaf.under} /></>}
          {adds && <button className="button" onClick={() => app.setCreating({ team: team.id, parent: { id, title: text.title } })}><Icon name="plus" />New subpage</button>}</section>}
        {!!links?.from.length && <section className="subpages"><h2>Linked from</h2><PageList pages={links.from} showTeam /></section>}
        {page && allowed.includes('comment') && <Comments opened={opened} />}
      </article>
      {actions.some((a) => a[3]) && <div className="actions" role="toolbar" aria-label="Page actions">
        {actions.filter((a) => a[3]).map(([icon, label, run]) => <button key={label} onClick={run} aria-label={label} data-on={(icon === 'watch' && page?.watching) || (icon === 'protect' && page?.guarded) || undefined}><Icon name={icon} size={18} /><span>{label}</span></button>)}
      </div>}
      {toc.length > 1 && <aside className="rail" aria-label="About this page">
        <section><h2>On this page</h2><ul>{toc.map((t) => <li key={t.id}><a href={`#${t.id}`} onClick={(e) => { e.preventDefault(); const h = document.getElementById(t.id); h?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); h?.focus({ preventScroll: true }); }}>{t.text}</a></li>)}</ul></section>
      </aside>}
      {open === 'export' && page && <ExportDialog title={page.title} body={page.body} onClose={close} />}
      {open === 'move' && <MoveDialog page={{ id, title: text.title }} teamName={team.name} onClose={close} onMoved={() => { tree.again(); void reload(); }} />}
      {open === 'share' && <ShareDialog what={{ ...opened, at: `/pages/${id}`, author: page?.author, authorName: page?.authorName, guarded: page?.guarded, held: !!draft && opened.visibility === 'private', edits: true }} team={team} onChanged={() => void refresh()} onClose={close} />}
      {open === 'protect' && page && <ProtectDialog page={opened} team={team} onChanged={() => void refresh()} onClose={close} />}
      {open === 'history' && <HistoryDialog page={opened} onRestored={() => { app.work.delete(id); void refresh(); }} onClose={close} preview={doc} />}
      {open === 'publish' && <PublishDialog page={opened} team={team} title={text.title} onClose={close} run={async (level) => { await ask('POST', `/pages/${id}/publish`, { version: opened.version, visibility: level }); app.notify('Published'); close(); await refresh(); }} />}
      {open === 'trash' && <ConfirmDialog title={`Move “${text.title}” to the trash?`} about={`Nobody can read it there. You can bring it back from the trash of ${team.name}, but without the people it was shared with.${leaf?.under.length ? ' Until then, its subpages are at the top.' : ''}`} action="Move to trash" onClose={close}
        run={async () => { await ask('POST', `/pages/${id}/trash`); app.work.delete(id); app.notify('Moved to the trash'); go(page ? `/d/${team.id}` : '/drafts'); await app.reload(); }} />}
    </div>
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

export function EditView({ opened }: { opened: Opened }) {
  const app = useApp(), team = app.team(opened.team);
  if (!opened.allowed.includes('editDraft')) {
    const back = <a className="button" href={opened.proposal ? `/s/${opened.id}` : `/p/${opened.id}`}>Back</a>;
    if (opened.proposal) return <div className="blank"><h1>Only {opened.proposal.name} can edit this change</h1><p>You can send it back with a reply.</p>{back}</div>;
    return <div className="blank"><h1>{opened.page?.guarded ? 'This page is protected' : 'You can read this page, not edit it'}</h1><p>{opened.page?.guarded ? 'Choose Suggest a change on the page. Someone else approves it before it is published.' : opened.allowed.includes('propose') ? `Choose Suggest a change on the page, or ask an owner of ${team.name} for the editor role.` : `Ask an owner of ${team.name} for the editor role.`}</p>{back}</div>;
  }
  return <Editor opened={opened} team={team} />;
}

const SAYS = { saved: 'Saved', waiting: 'Not saved yet', saving: 'Saving', failed: 'Not saved', clash: 'Not saved' };

function Editor({ opened, team }: { opened: Opened; team: TeamLine }) {
  const app = useApp(), { id, page, proposal } = opened, others = useEditing(proposal?.page ?? id);
  const doc = useDoc(opened.team);
  const draft = useDraft(opened), { title, body, change: update, round, state, problem, other } = draft;
  const [mode, setMode] = useState<'visual' | 'markdown'>(savedMode);
  const choose = (next: typeof mode) => { setMode(next); try { localStorage.setItem(MODE, next); } catch { /* The choice then lasts until the page closes. */ } };
  /** Decided when the editor opens, so it does not close while someone types. */
  const long = useMemo(() => body.length > LONG, [mode, round]);
  const [show, setShow] = useState<'write' | 'read'>('write');
  const [asking, setAsking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const [slash, setSlash] = useState<{ from: number; query: string; at: number; x: number; y: number }>();
  const [sending, setSending] = useState('');
  /** Sends a file, and answers with the line that shows it. */
  const bring = async (file: File) => {
    let line: string | undefined;
    setSending(file.name);
    await app.attempt(async () => {
      try { line = await upload(proposal?.page ?? id, file); } catch (e) { throw proposal && e instanceof Failed && e.status === 403 ? new Failed('Only people who can edit the page can add files to it.', 403) : e; }
    });
    setSending('');
    return line;
  };
  /** In Markdown, each file goes in as a line where the cursor is when it has arrived. */
  const take = async (files: File[]) => { for (const file of files) { const line = await bring(file); if (line && area.current) insert({ name: '', about: '', before: line, sample: '', after: '\n' }); } };
  const insert = ({ before, after = '', sample, inline, pick }: Block, from?: number) => {
    if (pick) {
      setSlash(undefined);
      if (from !== undefined) update(title, body.slice(0, from) + body.slice(area.current!.selectionEnd));
      return void pickFiles(ACCEPTS[pick]).then(take);
    }
    const own = !inline;
    const el = area.current!;
    const b = el.selectionEnd, a = from ?? el.selectionStart;
    const text = (from === undefined && el.value.slice(a, b)) || sample;
    // A block needs a line of its own. Words such as bold text go where the cursor is.
    const lead = own && el.value.slice(0, a).match(/[^\n]$/) ? '\n\n' : '';
    const start = a + lead.length + before.length;
    setSlash(undefined);
    el.focus();
    el.setSelectionRange(a, b);
    // Typing it in, rather than replacing the value, keeps the browser's undo working.
    if (!document.execCommand('insertText', false, lead + before + text + after)) update(title, el.value.slice(0, a) + lead + before + text + after + el.value.slice(b));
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
  const changed = draft.hasDraft || draft.unsaved(), blocked = !opened.allowed.includes(`to:${opened.visibility}`), publishes = opened.allowed.some((x) => x.startsWith('to:'));
  return (
    <div className="editor" data-show={show} data-mode={mode}>
      <header>
        <a className="button" href={proposal ? `/s/${id}` : page || body ? `/p/${id}` : `/d/${team.id}`}>Close</a>
        {changed && page && !other && <button className="button" onClick={() => void app.attempt(draft.discard).then((done) => { if (done) { app.notify('Changes discarded'); focusSoon('#title', true); } })}>Discard changes</button>}
        <span className="hint" role="status">{sending ? `Uploading ${sending}` : changed ? SAYS[state] : 'No changes yet'}</span>
        <div className="modes" role="group" aria-label="Way of writing"><button aria-pressed={mode === 'visual'} onClick={() => choose('visual')}>Visual</button><button aria-pressed={mode === 'markdown'} onClick={() => choose('markdown')}>Markdown</button></div>
        {mode === 'markdown' && <div className="toggle" role="group" aria-label="Editor view"><button aria-pressed={show === 'write'} onClick={() => setShow('write')}>Write</button><button aria-pressed={show === 'read'} onClick={() => setShow('read')}>Read</button></div>}
        {proposal ? proposal.state === 'open' ? <span className="hint">Reviewers see what you save</span> : <MainButton text="Send for review" disabled={!title.trim() || !body.trim() || !!other} onClick={() => setAsking(true)} /> : page && blocked ? <span className="hint">{publishes ? `A ${team.name} owner must publish public pages` : `An editor of ${team.name} publishes your changes`}</span> : <MainButton text="Publish" disabled={!title.trim() || !body.trim() || !changed || !!other} onClick={() => setAsking(true)} />}
      </header>
      {!!others.length && <Writing names={others} />}
      {proposal?.reply && <div className="draft-bar"><Icon name="suggest" /><p><strong>It was sent back:</strong> {proposal.reply}</p></div>}
      {problem && state === 'failed' && <div className="draft-bar notice" role="alert"><p>{problem.text}</p>{problem.signIn ? <a className="button" href="/sign-in">Sign in</a> : <button className="button" onClick={() => void draft.save()}>Try again</button>}</div>}
      {other && <div className="draft-bar notice" role="alert"><p><strong>Someone else changed this page while you were writing.</strong> Your text is still here. Choose which one to keep.</p>
        <button className="button" onClick={() => draft.choose(false)}>Use their text</button><button className="button" onClick={() => draft.choose(true)}>Keep my text</button>
        <details><summary>Read their text</summary><div><h2>{other.title}</h2><div className="doc">{doc(other.body)}</div></div></details></div>}
      <div className="panes">
        <div className="write">
          <label className="sr" htmlFor="title">Title</label>
          <input id="title" value={title} onChange={(e) => update(e.target.value, body)} placeholder="Page title" />
          <h1 className="sr">{proposal ? 'Suggest a change to' : 'Edit'} {opened.title}</h1>
          {mode === 'visual' && !long && body.length > LONG && <p className="hint wide" role="status">This page is very long. Next time it will open only in Markdown.</p>}
          {mode === 'visual' && long ? <p className="hint wide" role="status">This page is too long for the visual editor. Choose Markdown above to change it.</p> : mode === 'visual' ? (
            <Boundary reset={`${round}`} fallback={<p className="hint wide">This page cannot be shown in the visual editor. Your text is kept: choose Markdown above to change it.</p>}>
              <Suspense fallback={<p className="hint wide" role="status">Opening the editor</p>}><VisualEditor key={round} body={body} onChange={(b) => update(title, b)} preview={doc} upload={bring} titles={app.published.filter((x) => x.id !== (proposal?.page ?? id)).map((x) => x.title)} /></Suspense>
            </Boundary>
          ) : <>
          <div className="tools" role="toolbar" aria-label="Insert">
            {blocks.filter((x) => !x.more).map((x) => <button key={x.name} title={x.about} onClick={() => insert(x)}>{x.name}</button>)}
          </div>
          <label className="sr" htmlFor="body">Page text in Markdown</label>
          <div className="area">
            <textarea id="body" ref={area} value={body} onChange={(e) => { update(title, e.target.value); look(); }} placeholder="Write in Markdown. Type / to insert a block, or [[ ]] to link a page." spellCheck
              onPaste={(e) => { const files = [...e.clipboardData.files]; if (files.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); void take(files); } }}
              onDrop={(e) => { const files = [...e.dataTransfer.files]; if (files.length) { e.preventDefault(); void take(files); } }}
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
      {asking && proposal && <SendDialog title={opened.title} onClose={() => setAsking(false)} run={async (note) => { await draft.sendOff(note); app.notify('Sent for review'); setAsking(false); go(`/s/${id}`); void app.reload(); }} />}
      {asking && !proposal && <PublishDialog page={opened} team={team} title={title.trim()} onClose={() => setAsking(false)} run={async (level) => { await draft.publish(level); app.notify('Published'); setAsking(false); go(`/p/${id}`); }} />}
    </div>
  );
}

export function DraftsView() {
  const { drafts, team, published, person, proposals } = useApp(), changes = proposals.filter((x) => x.by === person?.id);
  if (!person) return <div className="blank"><h1>Sign in to see drafts</h1><MainButton text="Sign in" href="/sign-in" /></div>;
  const live = new Set(published.map((x) => x.id));
  return (
    <div className="narrow">
      <h1>Drafts</h1>
      <p className="intro">A new page is yours alone until you publish it. Changes to a published page can be seen by the people who can edit it.</p>
      {drafts.length || changes.length ? (
        <ul className="drafts">{changes.map((x) => <li key={x.id} style={tone(team(x.team).color)}><a href={`/s/${x.id}`}><strong>{x.title}</strong><small><i style={{ background: team(x.team).color }} />{team(x.team).name}<span>Your suggested change</span><span>{STATE[x.state]}</span></small></a></li>)}{drafts.map((d) => <li key={d.id} style={tone(team(d.team).color)}><a href={`/e/${d.id}`}><strong>{d.title}</strong><small><i style={{ background: team(d.team).color }} />{team(d.team).name}<span>{live.has(d.id) ? 'Changes to a published page' : 'New page'}</span></small></a></li>)}</ul>
      ) : <div className="blank"><h2>No drafts waiting</h2><p>Pages you start appear here until you publish them.</p></div>}
    </div>
  );
}
