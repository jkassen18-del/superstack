import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiLine, EndpointLine, Found, PageLine, RevisionLine, TeamLine } from '../shared/answers';
import type { Visibility } from '../shared/policy';
import { ask, confirm, patiently } from './api';
import { go } from './address';
import { templates } from './blocks';
import { readFile } from './front';
import type { Taken } from './intake';
import { upload } from './upload';
import { fileIn } from '../shared/parse';
import { drawings, printPage, save } from './export';
import { Icon, type IconName } from './icons';
import { fileName, tablesIn, toExcel, toMarkdown, toWord } from './office';
import { MainButton } from './MainButton';
import { reasonOf, type Opened } from './page';
import { FindPerson } from './People';
import { focusSoon, HEADING, levels, useAnswer, useApp, when, writes, type Spot } from './state';

export function Dialog({ title, onClose, children, className = '', bare }: { title: string; onClose: () => void; children: ReactNode; className?: string; /** Hides the title bar. The content must offer a way to close. */ bare?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => { const d = ref.current; const before = document.activeElement as HTMLElement | null; if (d && !d.open) { d.showModal(); d.querySelector<HTMLElement>('[data-first]')?.focus(); } return () => { d?.close(); if (before?.isConnected) before.focus(); focusSoon(HEADING); }; }, []);
  return (
    <dialog ref={ref} className={className} aria-labelledby={heading} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="sheet">
        {bare ? <h2 id={heading} className="sr">{title}</h2> : <header><h2 id={heading}>{title}</h2><button className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>}
        {children}
      </div>
    </dialog>
  );
}

const colors = [
  { name: 'Cobalt', value: '#1f5eff' },
  { name: 'Raspberry', value: '#c2255c' },
  { name: 'Rust', value: '#b8480f' },
  { name: 'Pine', value: '#0b7a53' },
  { name: 'Plum', value: '#7a3fc4' },
  { name: 'Graphite', value: '#3f4550' },
];

/** The buttons at the end of a dialog. The change runs once, and the reason stays on screen when it is refused. */
export function Actions({ text, busyText = text, disabled, onClose, run, children }: { text: string; busyText?: string; disabled?: boolean; onClose: () => void; run: () => Promise<unknown>; children?: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const start = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try { await run(); } catch (e) { if (open.current) setError(reasonOf(e)); } finally { if (open.current) setBusy(false); }
  };
  return <>{children}<p className="errors" role="alert">{error}</p><footer><button className="button" type="button" onClick={onClose}>Cancel</button><MainButton type="button" text={busy ? busyText : text} disabled={busy || disabled} onClick={() => void start()} /></footer></>;
}

export function ConfirmDialog({ title, about, action, run, onClose }: { title: string; about: string; action: string; run: () => Promise<unknown>; onClose: () => void }) {
  return <Dialog title={title} onClose={onClose}><p>{about}</p><Actions text={action} onClose={onClose} run={async () => { await run(); onClose(); }} /></Dialog>;
}

export const Level = ({ level, team, mine }: { level: Visibility; team?: string; /** The reader wrote the page. */ mine: boolean }) => (
  <span className="level" title={level === 'private' && !mine ? 'The author and people they share it with' : levels[level].about}><Icon name={level} size={14} />{level === 'team' && team ? team : levels[level].label}</span>
);

/** `held` keeps a private page private while it has edits that nobody else has seen. The server says which levels are allowed. */
export function LevelPicker({ value, onChange, team, allowed, held, guarded }: { value: Visibility; onChange: (v: Visibility) => void; team: TeamLine; allowed: readonly string[]; held?: boolean; guarded?: boolean }) {
  const name = useId();
  return (
    <fieldset className="levels">
      <legend>Who can read it</legend>
      {(Object.keys(levels) as Visibility[]).map((level) => {
        const waits = !!held && level !== 'private', blocked = waits || !allowed.includes(`to:${level}`);
        return (
          <label key={level} data-blocked={blocked}>
            <input type="radio" name={name} checked={value === level} disabled={blocked} onChange={() => onChange(level)} />
            <Icon name={level} />
            <span><strong>{level === 'team' ? team.name : levels[level].label}</strong>
              <small>{waits ? 'Publish or discard your changes first' : !blocked ? levels[level].about : level === 'public' ? 'Only a team owner can make it public' : level === 'private' ? guarded ? 'A protected page cannot be private' : 'Only the author can make it private' : 'Only an editor of the team can choose this'}</small></span>
          </label>
        );
      })}
    </fieldset>
  );
}

const SharesGo = () => <p className="hint" role="status">Making it private removes everyone it was shared with.</p>;

export function PublishDialog({ page, team, title, run, onClose }: { page: Opened; team: TeamLine; title: string; run: (level: Visibility) => Promise<unknown>; onClose: () => void }) {
  const [level, setLevel] = useState<Visibility>(page.page ? page.visibility : 'team');
  return (
    <Dialog title={`Publish “${title}”`} onClose={onClose}>
      <LevelPicker value={level} onChange={setLevel} team={team} allowed={page.allowed} />
      {level === 'private' && page.visibility !== 'private' && <SharesGo />}
      <Actions text="Publish" busyText="Publishing" disabled={!page.allowed.includes(`to:${level}`)} onClose={onClose} run={() => run(level)} />
    </Dialog>
  );
}

interface Share { id: string; name: string; kind: 'member' | 'guest'; level: 'view' | 'edit' }
/** A page or an API. `at` is its address in the API of this site, and `edits` says that people can be let in to edit it. */
export interface Shared { at: string; title: string; visibility: Visibility; version: number; allowed: readonly string[]; author?: string; authorName?: string; guarded?: boolean; held?: boolean; edits?: boolean }
/** People are added and removed at once. The level changes with its own button. */
export function ShareDialog({ what, team, onChanged, onClose }: { what: Shared; team: TeamLine; onChanged: () => void; onClose: () => void }) {
  const { notify } = useApp();
  const { value, problem, again } = useAnswer<{ shares: Share[] }>(`${what.at}/shares`);
  const [level, setLevel] = useState(what.visibility);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  /** Each change gives it a new version, and the next change must name it. */
  const version = useRef(what.version);
  const shares = value?.shares ?? [];
  const change = async (work: () => Promise<{ version: number }>, done: string) => {
    if (busy) return;
    setBusy(true); setError('');
    try { version.current = (await work()).version; notify(done); again(); onChanged(); } catch (e) { setError(reasonOf(e)); onChanged(); again(); } finally { setBusy(false); }
  };
  const share = (person: { id: string; name: string }, to: Share['level']) => change(() => ask('PUT', `${what.at}/shares/${person.id}`, { level: to }), `Shared with ${person.name}`);
  return (
    <Dialog title={`Share “${what.title}”`} onClose={onClose}>
      <FindPerson label="Add someone by name" known={[what.author ?? '', ...shares.map((x) => x.id)]} busy={busy} onAdd={(x) => void share(x, 'view')} />
      <ul className="people">
        <li><Avatar name={what.authorName ?? '?'} /><span>{what.authorName ?? 'The author'}</span><small>Author</small></li>
        {shares.map((x) => <li key={x.id}><Avatar name={x.name} /><span>{x.name}{x.kind === 'guest' && <small> Guest</small>}</span>
          {x.kind === 'guest' || !what.edits ? <small>Can read</small> : <select aria-label={`What ${x.name} can do`} value={x.level} disabled={busy} onChange={(e) => void share(x, e.target.value as Share['level'])}><option value="view">Can read</option><option value="edit">Can edit</option></select>}
          <button className="text-button" disabled={busy} onClick={() => void change(() => ask('DELETE', `${what.at}/shares/${x.id}`), `${x.name} removed`)} aria-label={`Remove ${x.name}`}>Remove</button></li>)}
      </ul>
      {what.edits && <p className="hint">Colleagues you add also see the comments. Guests never do.</p>}
      <LevelPicker value={level} team={team} allowed={what.allowed} onChange={setLevel} guarded={what.guarded} held={what.held} />
      {level === 'private' && what.visibility !== 'private' && !!shares.length && <SharesGo />}
      <p className="errors" role="alert">{error || problem}</p>
      <footer><button className="button" onClick={onClose}>Close</button><MainButton text="Change who can read it" disabled={busy || level === what.visibility} onClick={() => void change(() => ask('PUT', `${what.at}/visibility`, { version: version.current, visibility: level }), 'Access changed')} /></footer>
    </Dialog>
  );
}

export function HistoryDialog({ page, onClose, onRestored, preview }: { page: Opened; onClose: () => void; onRestored: () => void; preview: (body: string) => ReactNode }) {
  const { notify } = useApp();
  const [older, setOlder] = useState<RevisionLine[]>([]), [more, setMore] = useState(true), [at, setAt] = useState<number>();
  const first = useAnswer<{ versions: RevisionLine[] }>(`/pages/${page.id}/history`);
  const list = [...first.value?.versions ?? [], ...older], chosen = at ?? list[0]?.n;
  const text = useAnswer<RevisionLine & { body: string }>(chosen === undefined ? undefined : `/pages/${page.id}/history/${chosen}`);
  const [error, setError] = useState('');
  const load = async () => { try { const { versions } = await ask<{ versions: RevisionLine[] }>('GET', `/pages/${page.id}/history?before=${list.at(-1)!.n}`); setOlder([...older, ...versions]); setMore(versions.length === 100); } catch (e) { setError(reasonOf(e)); } };
  /** The old text is published again as a new version, so nothing in the history changes. */
  const restore = async () => {
    const { version } = await ask<{ version: number }>('PUT', `/pages/${page.id}/draft`, { version: page.version, title: text.value!.title, body: text.value!.body });
    await ask('POST', `/pages/${page.id}/publish`, { version });
    notify('Version restored');
    onRestored();
    onClose();
  };
  /** On a protected page, the old text becomes a suggested change like any other. */
  const suggest = async () => {
    const { id, version } = await ask<{ id: string; version: number }>('POST', `/pages/${page.id}/proposals`);
    await ask('PUT', `/proposals/${id}`, { version, title: text.value!.title, body: text.value!.body });
    onClose();
    go(`/s/${id}`);
  };
  const old = chosen !== undefined && chosen !== list[0]?.n;
  return (
    <Dialog title="Version history" className="wide" onClose={onClose}>
      <div className="history">
        <div><ol>{list.map((v, i) => <li key={v.n}><button aria-pressed={v.n === chosen} onClick={() => setAt(v.n)}><strong>{i === 0 ? 'Current version' : when(v.saved)}</strong><span>{v.title}</span><small>{v.name}, {levels[v.visibility].label.toLowerCase()}</small></button></li>)}</ol>
          {list.length >= 100 && more && <button className="text-button" onClick={() => void load()}>Older versions</button>}</div>
        <div className="version doc" tabIndex={0} role="region" aria-label="Selected version">{text.value ? text.value.body ? preview(text.value.body) : <p className="hint">This version is empty.</p> : <p className="hint" role="status">{text.problem ?? first.problem ?? 'Loading'}</p>}</div>
      </div>
      <p className="errors" role="alert">{error}</p>
      {old && text.value && page.page?.guarded && <Actions text="Suggest this version" busyText="Preparing" onClose={onClose} run={suggest}><p className="hint">This page is protected, so someone else must approve it first.</p></Actions>}
      {old && text.value && !page.page?.guarded && page.allowed.includes(`to:${page.visibility}`) && <Actions text={page.draft ? 'Delete the changes and restore' : 'Restore this version'} busyText="Restoring" onClose={onClose} run={restore}>{page.draft && <p className="hint" role="status">This page has unpublished changes. Restoring deletes them.</p>}</Actions>}
    </Dialog>
  );
}

const Swatches = ({ value, onChange }: { value: string; onChange: (color: string) => void }) => (
  <fieldset className="swatches"><legend>Colour</legend>
    {colors.map((c) => <label key={c.value} style={{ background: c.value }} title={c.name}><input type="radio" name="colour" aria-label={c.name} checked={value === c.value} onChange={() => onChange(c.value)} /></label>)}
  </fieldset>
);

export function ThemeDialog({ team, onClose }: { team: TeamLine; onClose: () => void }) {
  const { reload, notify } = useApp();
  const [look, setLook] = useState({ name: team.name, about: team.about, color: team.color, banner: team.banner });
  return (
    <Dialog title={`Customise ${team.name}`} className="side" onClose={onClose}>
      <label className="field">Name<input value={look.name} maxLength={60} onChange={(e) => setLook({ ...look, name: e.target.value })} /></label>
      <label className="field">Description<input value={look.about} maxLength={90} onChange={(e) => setLook({ ...look, about: e.target.value })} /></label>
      <Swatches value={look.color} onChange={(color) => setLook({ ...look, color })} />
      <fieldset className="choices"><legend>Banner</legend>
        {(['graph', 'plain'] as const).map((b) => <label key={b}><input type="radio" name="banner" checked={look.banner === b} onChange={() => setLook({ ...look, banner: b })} /><span>{b === 'graph' ? 'A point for each page' : 'Plain colour'}</span></label>)}
      </fieldset>
      <Actions text="Save" busyText="Saving" disabled={!look.name.trim()} onClose={onClose} run={async () => { await ask('PATCH', `/teams/${team.id}`, look); await reload(); notify('Site changed'); onClose(); }} />
    </Dialog>
  );
}

/** The address of a site from its name: `Équipe Été 2` becomes `equipe-ete-2`. */
export const slug = (name: string) => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

export function TeamDialog({ onClose }: { onClose: () => void }) {
  const { reload, person, notify } = useApp();
  const [name, setName] = useState(''), [own, setOwn] = useState<string>(), [about, setAbout] = useState(''), [color, setColor] = useState(colors[0].value);
  const id = own ?? slug(name);
  const make = async () => {
    // A team with no owner cannot be used, so the admin who makes it starts as its owner. That needs a recent sign-in.
    await confirm();
    await ask('POST', '/teams', { id, name, color });
    onClose();
    try {
      await ask('PUT', `/teams/${id}/members/${person!.id}`, { role: 'owner' });
      if (about.trim()) await ask('PATCH', `/teams/${id}`, { about });
    } catch (e) { notify(`${name.trim()} is made, but has no owner yet. ${reasonOf(e)}`); }
    await reload();
    go(`/d/${id}`);
  };
  return (
    <Dialog title="New team" onClose={onClose}>
      <label className="field">Name<input data-first value={name} maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>
      <label className="field">Address<input value={id} maxLength={40} autoComplete="off" spellCheck={false} onChange={(e) => setOwn(e.target.value.toLowerCase())} /><small>People open the site at {window.location.host}/d/{id || 'address'}. It cannot be changed later.</small></label>
      <label className="field">Description<input value={about} maxLength={90} onChange={(e) => setAbout(e.target.value)} /></label>
      <Swatches value={color} onChange={setColor} />
      <Actions text="Create team" busyText="Creating" disabled={!name.trim() || !id} onClose={onClose} run={make} />
    </Dialog>
  );
}

/** Files in one import. */
const MOST_FILES = 100;
/** Turns Markdown files into pages of one team. Files whose title is already there are left out, so an import can be run again. */
export function ImportDialog({ team, parent, onClose }: { team: TeamLine; parent?: Spot['parent']; onClose: () => void }) {
  const { published, drafts, reload, notify } = useApp();
  const [files, setFiles] = useState<(Omit<Taken, 'left'> & { name: string; left?: string; skip?: string; done?: boolean; error?: string })[]>([]), [reading, setReading] = useState(false), [level, setLevel] = useState<Visibility | 'draft'>('draft');
  const waiting = files.filter((f) => !f.skip && !f.done), open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const read = async (list: FileList | null) => {
    const known = new Set([...published, ...drafts].filter((x) => x.team === team.id).map((x) => x.title.toLowerCase())), all: typeof files = [];
    const { takeIn } = await import('./intake');
    setReading(true);
    const chosen = [...list ?? []];
    for (const file of chosen.slice(0, MOST_FILES)) {
      let fault: string | undefined;
      const text = await takeIn(file).catch((e: Error): Taken => { fault = e.name === 'Error' ? e.message : 'This file cannot be read.'; return { ...readFile('', file.name), images: [] }; });
      const skip = fault ?? (text.body.length > 400_000 ? 'This file is too long.' : text.title.length > 200 ? 'The title is too long' : known.has(text.title.toLowerCase()) ? `${team.name} has a page with this title` : undefined);
      if (!skip) known.add(text.title.toLowerCase());
      all.push({ name: file.name, ...text, skip });
    }
    for (const file of chosen.slice(MOST_FILES)) all.push({ name: file.name, ...readFile('', file.name), images: [], skip: `Only ${MOST_FILES} files at a time. Import this one after these` });
    if (!open.current) return;
    setReading(false);
    setFiles(all);
  };
  const run = async () => {
    const { withImages } = await import('./intake');
    let failed = 0;
    for (const file of waiting) {
      if (!open.current) break;
      let change: Partial<typeof file> = { done: true, error: undefined };
      try {
        const made = await patiently(() => ask<{ id: string; version: number }>('POST', '/pages', { team: team.id, title: file.title, body: withImages(file.body, []), parent: parent?.id })), { id } = made;
        let { version } = made;
        if (file.images.length) {
          // Images need a page to belong to, so the text gets them in a second step.
          const ids: (string | undefined)[] = [];
          for (const image of file.images) ids.push(await patiently(() => upload(id, image)).then((line) => fileIn(line.slice(9, -1)).id).catch(() => undefined));
          const lost = ids.filter((x) => !x).length;
          if (lost) change = { done: true, error: `Imported without ${lost === 1 ? '1 image' : `${lost} images`}` };
          if (lost < ids.length) ({ version } = await patiently(() => ask<{ version: number }>('PUT', `/pages/${id}/draft`, { version, title: file.title, body: withImages(file.body, ids) })));
        }
        if (level !== 'draft') await patiently(() => ask('POST', `/pages/${id}/publish`, { version, visibility: level })).catch((e) => { change = { done: true, error: `Kept as a draft. ${reasonOf(e)}` }; });
      } catch (e) { change = { error: reasonOf(e) }; }
      if (change.error) failed++;
      setFiles((all) => all.map((f) => (f.name === file.name && f.title === file.title ? { ...f, ...change } : f)));
    }
    await reload();
    if (!open.current || failed) return;
    notify(waiting.length === 1 ? '1 page imported' : `${waiting.length} pages imported`);
    onClose();
    if (level === 'draft') go('/drafts');
  };
  return (
    <Dialog title={`Import pages ${parent ? `under ${parent.title}` : `into ${team.name}`}`} onClose={onClose}>
      <label className="field">Word, Excel or Markdown files, up to 100<input type="file" accept=".docx,.xlsx,.md,.markdown,.txt,text/markdown,text/plain" multiple onChange={(e) => void read(e.target.files)} /></label>
      {!!files.length && <ul className="files" tabIndex={0} aria-label="Chosen files">{files.map((f, i) => <li key={i} data-off={!!f.skip || undefined}><strong>{f.title}</strong><small>{f.error ?? f.skip ?? (f.done ? 'Imported' : f.left ?? f.name)}</small></li>)}</ul>}
      <label className="field">Who can read them<select value={level} onChange={(e) => setLevel(e.target.value as typeof level)}><option value="draft">Only me, as drafts</option>{(['team', 'company', ...(team.role === 'owner' ? ['public' as const] : [])] as const).map((l) => <option key={l} value={l}>{l === 'team' ? `Everyone in ${team.name}` : `${levels[l].label}: ${levels[l].about.toLowerCase()}`}</option>)}</select></label>
      <Actions text={waiting.length === 1 ? 'Import 1 page' : `Import ${waiting.length} pages`} busyText="Importing" disabled={!waiting.length || reading} onClose={onClose} run={run} />
    </Dialog>
  );
}

export function TemplateDialog({ initial, onClose }: { initial: Spot; onClose: () => void }) {
  const { teams, create } = useApp();
  const mine = teams.filter((t) => writes(t.role));
  const { parent } = initial, [team, setTeam] = useState(initial.team), [importing, setImporting] = useState(false);
  if (importing) return <ImportDialog team={mine.find((t) => t.id === team)!} parent={parent} onClose={onClose} />;
  return (
    <Dialog title="Create a page" className="wide templates" onClose={onClose}>
      {parent ? <p className="hint">It goes under {parent.title}.</p> : <label className="field">Site<select value={team} onChange={(e) => setTeam(e.target.value)}>{mine.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
      <ul>{templates.map((t, i) => (
        <li key={t.name}><button data-first={i === 0 || undefined} onClick={() => { onClose(); void create({ team, parent }, t); }}>
          <span className="sheet-art" aria-hidden="true">{(t.body ? t.body.split('\n').filter(Boolean).slice(0, 9) : []).map((l, n) => <span key={n} data-kind={l.startsWith('##') ? 'h' : l.startsWith('{') ? 's' : l.startsWith('|') ? 't' : 'p'} style={{ width: `${l.startsWith('##') ? 45 : 60 + ((n * 17) % 35)}%` }} />)}</span>
          <strong>{t.name}</strong><small>{t.about}</small>
        </button></li>
      ))}</ul>
      <footer><button className="button" onClick={() => setImporting(true)}>Import files</button></footer>
    </Dialog>
  );
}

export const Avatar = ({ name }: { name: string }) => <span className="avatar" aria-hidden="true">{name.split(' ').map((w) => [...w][0]).slice(0, 2).join('')}</span>;

/** Most results shown for one search. */
export const MAX_RESULTS = 50;

interface Item { key: string; label: string; detail: string; icon: IconName; color?: string; /** Words from the text, with marks around those that were found. */ part?: string; run: () => void }
const Part = ({ text }: { text: string }) => <p>{text.split(/\u0002([^\u0003]*)\u0003/).map((x, i) => (i % 2 ? <mark key={i}>{x}</mark> : x))}</p>;
/** How long someone stops typing before the server searches. */
const CALM = 200;

/** Finds pages by title at once, and then what only the server knows: their text, and APIs with their endpoints. */
export function Palette({ initial, onClose, onTheme }: { initial: string; onClose: () => void; onTheme: () => void }) {
  const { published, drafts, teams, team, person, setCreating } = useApp();
  const [query, setQuery] = useState(initial);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const [asked, setAsked] = useState(''), words = query.trim();
  useEffect(() => { const timer = window.setTimeout(() => setAsked(words), CALM); return () => window.clearTimeout(timer); }, [words]);
  const { value, problem } = useAnswer<{ pages: Found[] }>(asked.length > 1 ? `/search?q=${encodeURIComponent(asked)}` : undefined);
  const apis = useAnswer<{ apis: ApiLine[]; endpoints: EndpointLine[] }>(asked.length > 1 ? `/endpoints?q=${encodeURIComponent(asked)}` : undefined);
  const waits = words.length > 1 && (asked !== words || (!value && !problem) || (!apis.value && !apis.problem));
  const found = useMemo(() => {
    const q = query.trim().toLowerCase(), jump = (path: string) => () => go(path), mine = teams.find((t) => writes(t.role));
    const actions: Item[] = [
      ...(mine ? [{ key: 'a-new', label: 'Create a page', detail: mine.name, icon: 'plus' as const, run: () => setCreating({ team: mine.id }) }] : []),
      { key: 'a-home', label: 'Go to home', detail: 'All sites', icon: 'home', run: jump('/') },
      ...(person ? [{ key: 'a-drafts', label: 'Review drafts', detail: `${drafts.length} waiting`, icon: 'draft' as const, run: jump('/drafts') }] : [{ key: 'a-sign-in', label: 'Sign in', detail: 'With a passkey', icon: 'private' as const, run: jump('/sign-in') }]),
      ...(person?.admin ? [{ key: 'a-admin', label: 'Manage people', detail: 'Admin', icon: 'team' as const, run: jump('/admin') }] : []),
      ...(published.length ? [{ key: 'a-graph', label: 'Open the graph', detail: 'Pages and links', icon: 'graph' as const, run: jump('/graph') }] : []),
      { key: 'a-theme', label: 'Switch between light and dark', detail: 'Appearance', icon: 'theme', run: onTheme },
    ];
    const sites: Item[] = teams.map((t) => ({ key: `d-${t.id}`, label: t.name, detail: 'Team site', icon: 'team', color: t.color, run: jump(`/d/${t.id}`) }));
    if (!q) return [...actions, ...sites];
    const match = (i: { label: string }) => i.label.toLowerCase().includes(q), first = (i: Item) => Number(i.label.toLowerCase().startsWith(q));
    const parts = new Map((asked === query.trim() ? value?.pages ?? [] : []).map((x) => [x.id, x]));
    const item = (page: PageLine): Item => ({ key: page.id, label: page.title, detail: team(page.team).name, icon: page.visibility, color: team(page.team).color, part: parts.get(page.id)?.part, run: jump(`/p/${page.id}`) });
    const named = published.map(item).filter(match).sort((a, b) => first(b) - first(a)), known = new Set(named.map((x) => x.key));
    const other = asked === query.trim() ? apis.value : undefined;
    const calls: Item[] = [
      ...(other?.apis ?? []).map((x) => ({ key: x.id, label: x.title, detail: `API of ${team(x.team).name}`, icon: 'api' as const, color: team(x.team).color, run: jump(`/a/${x.id}`) })),
      ...(other?.endpoints ?? []).map((x) => ({ key: `${x.api}/${x.id}`, label: `${x.method} ${x.path}`, detail: `${x.title}, ${team(x.team).name}`, icon: 'api' as const, color: team(x.team).color, run: jump(`/a/${x.api}/${x.id}`) })),
    ];
    return [...sites.filter(match), ...named, ...[...parts.values()].filter((x) => !known.has(x.id)).map(item), ...calls, ...actions.filter(match)];
  }, [query, asked, value, apis.value, published, drafts, teams, team, person, setCreating, onTheme]);
  const items = found.slice(0, MAX_RESULTS);
  const choose = (item?: Item) => { if (item) { onClose(); item.run(); } };
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);
  return (
    <Dialog title="Search and commands" className="palette" bare onClose={onClose}>
      <div className="query"><Icon name="search" size={18} />
        <input data-first role="combobox" aria-expanded="true" aria-controls="results" aria-activedescendant={items[at] ? `r-${at}` : undefined} aria-label="Search pages and commands" placeholder="Search pages, sites and commands" value={query}
          onChange={(e) => { setQuery(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); }
            if (e.key === 'Enter') { e.preventDefault(); choose(items[at]); }
          }} />
        <button className="esc" aria-label="Esc, close" onClick={onClose}><kbd>Esc</kbd></button></div>
      <ul id="results" role="listbox" aria-label="Results" ref={list}>
        {items.map((item, i) => (
          <li key={item.key} id={`r-${i}`} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => choose(item)}>
            <span style={{ color: item.color ? `color-mix(in oklab, ${item.color} var(--tint), var(--ink))` : undefined }}><Icon name={item.icon} /></span><div><strong>{item.label}</strong><small>{item.detail}</small>{item.part && <Part text={item.part} />}</div>
          </li>
        ))}
      </ul>
      {found.length > items.length && <p className="hint more" role="status">Showing the first {MAX_RESULTS} of {found.length}. Add a word to narrow the search.</p>}
      {problem || apis.problem ? <p className="hint more" role="status">{problem ? 'The text of pages' : 'APIs'} could not be searched. {problem ?? apis.problem}</p> : !items.length && <p className="nothing" role="status">{waits ? 'Searching' : `Nothing matches “${query}”. Try a shorter word.`}</p>}
    </Dialog>
  );
}

/** Saves the published text as a file, or prints it. Everything happens in the browser. */
export function ExportDialog({ title, body, onClose }: { title: string; body: string; onClose: () => void }) {
  const { notify } = useApp(), [busy, setBusy] = useState(''), [error, setError] = useState(''), tables = useMemo(() => tablesIn(body).length, [body]);
  const start = async (name: string, run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(name); setError('');
    try { await run(); } catch { setError('This page could not be exported. Try again.'); setBusy(''); }
  };
  const file = (ending: string, make: () => Promise<Blob> | Blob) => async () => { save(await make(), `${fileName(title)}.${ending}`); notify('Exported'); onClose(); };
  const ways: [string, string, () => Promise<unknown>, boolean?][] = [
    ['Word', 'Text, tables and images', file('docx', () => toWord(title, body, drawings))],
    ['Excel', tables ? `${tables === 1 ? '1 table' : `${tables} tables`}, each on its own sheet` : 'This page has no tables', file('xlsx', () => toExcel(body)), !tables],
    ['PDF or paper', 'Opens the print window of your browser', async () => { onClose(); await printPage(); }],
    ['Markdown', 'The text as it is stored', file('md', () => toMarkdown(title, body))],
  ];
  return (
    <Dialog title={`Export “${title}”`} onClose={onClose}>
      <ul className="ways">{ways.map(([name, about, run, off], i) => <li key={name}><button data-first={i ? undefined : ''} disabled={off || !!busy} onClick={() => void start(name, run)}><strong>{name}</strong><small>{busy === name ? 'Working on it' : about}</small></button></li>)}</ul>
      <p className="hint">The file holds the published text. Once it is saved, anyone who gets the file can read it.</p>
      <p className="errors" role="alert">{error}</p>
    </Dialog>
  );
}
