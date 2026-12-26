import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { go } from './address';
import { Icon, type IconName } from './icons';
import { templates } from './blocks';
import { linkTitles } from './graph';
import { colors, me, type Page, type Team, type Visibility } from './sample';
import { canPublish, focusSoon, HEADING, levels, useApp, writes } from './state';
import { MainButton } from './MainButton';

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

export const Level = ({ level, team, author }: { level: Visibility; team?: string; author: string }) => (
  <span className="level" title={level === 'private' && author !== me ? 'The author and people they share it with' : levels[level].about}><Icon name={level} size={14} />{level === 'team' && team ? team : levels[level].label}</span>
);

/** `held` keeps a private page private while it has edits that nobody else has seen. */
export function LevelPicker({ value, onChange, team, author, held }: { value: Visibility; onChange: (v: Visibility) => void; team: Team; author: string; held?: boolean }) {
  const name = useId();
  return (
    <fieldset className="levels">
      <legend>Who can read it</legend>
      {(Object.keys(levels) as Visibility[]).map((level) => {
        const waits = !!held && level !== 'private';
        const blocked = waits || (level === 'private' ? author !== me && value !== 'private' : !canPublish(level, team));
        return (
          <label key={level} data-blocked={blocked}>
            <input type="radio" name={name} checked={value === level} disabled={blocked} onChange={() => onChange(level)} />
            <Icon name={level} />
            <span><strong>{level === 'team' ? team.name : levels[level].label}</strong>
              <small>{waits ? 'Publish or discard your changes first' : blocked ? (level === 'public' ? 'Only a team owner can make it public' : 'Only the author can make it private') : levels[level].about}</small></span>
          </label>
        );
      })}
    </fieldset>
  );
}

export const SharesGo = () => <p className="hint" role="status">Making it private removes everyone it was shared with.</p>;

/** Shares a page or an API. */
export function ShareDialog({ page, team, unpublished, onSave, onClose }: { page: Pick<Page, 'title' | 'author' | 'visibility' | 'shares'>; team: Team; /** The page has edits that are not published. */ unpublished?: boolean; /** Answers `false` when the change was refused, and says why itself. */ onSave: (change: { visibility: Visibility; shares: string[] }) => boolean | void; onClose: () => void }) {
  const { notify } = useApp();
  const [level, setLevel] = useState(page.visibility);
  const [people, setPeople] = useState(page.shares ?? []);
  const [name, setName] = useState('');
  /** People removed by choosing Private, put back if another level is chosen before saving. */
  const [held, setHeld] = useState<string[]>([]);
  const pick = (next: Visibility) => {
    if (page.visibility !== 'private' && (next === 'private') !== (level === 'private')) {
      setPeople(next === 'private' ? [] : [...new Set([...held, ...people])]);
      setHeld(next === 'private' ? people : []);
    }
    setLevel(next);
  };
  const add = () => { const n = name.trim(); if (n && !people.includes(n)) setPeople([...people, n]); setName(''); };
  return (
    <Dialog title={`Share “${page.title}”`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); add(); }} className="add-person">
        <label htmlFor="person">Add someone by name</label>
        <div><input id="person" value={name} onChange={(e) => setName(e.target.value)} placeholder="Amara Osei" autoComplete="off" /><button className="button" disabled={!name.trim()}>Add</button></div>
      </form>
      <ul className="people">
        <li><Avatar name={page.author} /><span>{page.author}</span><small>Author</small></li>
        {people.map((n) => <li key={n}><Avatar name={n} /><span>{n}</span><button className="text-button" onClick={() => setPeople(people.filter((x) => x !== n))} aria-label={`Remove ${n}`}>Remove</button></li>)}
      </ul>
      <LevelPicker value={level} team={team} author={page.author} onChange={pick} held={unpublished && page.visibility === 'private'} />
      {level === 'private' && page.visibility !== 'private' && !!held.length && <SharesGo />}
      <footer><button className="button" onClick={onClose}>Cancel</button><MainButton text="Save sharing" onClick={() => { if (onSave({ visibility: level, shares: people }) !== false) notify('Sharing updated'); onClose(); }} /></footer>
    </Dialog>
  );
}

export function HistoryDialog({ page, editable, onClose, preview }: { page: Page; editable: boolean; onClose: () => void; preview: (body: string) => ReactNode }) {
  const { publish, notify, work } = useApp();
  const waiting = !!work[page.id];
  const list = page.history ?? [{ by: page.author, when: page.updated, note: 'Current version' }];
  const [at, setAt] = useState(0);
  const body = at === 0 ? page.body : list[at].body;
  return (
    <Dialog title="Version history" className="wide" onClose={onClose}>
      <div className="history">
        <ol>{list.map((v, i) => <li key={i}><button aria-pressed={i === at} onClick={() => setAt(i)}><strong>{i === 0 ? 'Current version' : v.when}</strong><span>{v.note}</span><small>{v.by}</small></button></li>)}</ol>
        <div className="version doc" tabIndex={0} role="region" aria-label="Selected version">{body ? preview(body) : <p className="hint">The text of this version is not part of the sample data.</p>}</div>
      </div>
      {at > 0 && body && editable && <footer>{waiting && <p className="hint" role="status">You have unpublished changes to this page. Restoring deletes them.</p>}<MainButton text={waiting ? 'Delete my changes and restore' : 'Restore this version'} onClick={() => { publish(page.id, body, page.title); notify('Version restored'); onClose(); }} /></footer>}
    </Dialog>
  );
}

export function ThemeDialog({ team, onClose }: { team: Team; onClose: () => void }) {
  const { changeTeam } = useApp();
  return (
    <Dialog title={`Customise ${team.name}`} className="side" onClose={onClose}>
      <fieldset className="swatches"><legend>Colour</legend>
        {colors.map((c) => <label key={c.value} style={{ background: c.value }} title={c.name}><input type="radio" name="colour" aria-label={c.name} checked={team.color === c.value} onChange={() => changeTeam(team.id, { color: c.value })} /></label>)}
      </fieldset>
      <fieldset className="choices"><legend>Banner</legend>
        {(['graph', 'plain'] as const).map((b) => <label key={b}><input type="radio" name="banner" checked={team.banner === b} onChange={() => changeTeam(team.id, { banner: b })} /><span>{b === 'graph' ? 'Page graph' : 'Plain colour'}</span></label>)}
      </fieldset>
      <label className="field">Description<input value={team.about} maxLength={90} onChange={(e) => changeTeam(team.id, { about: e.target.value })} /></label>
      <footer><MainButton text="Done" onClick={onClose} /></footer>
    </Dialog>
  );
}

export function TemplateDialog({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { teams, create } = useApp();
  const mine = teams.filter((t) => writes(t.role));
  const [team, setTeam] = useState(initial);
  return (
    <Dialog title="Create a page" className="wide templates" onClose={onClose}>
      <label className="field">Site<select value={team} onChange={(e) => setTeam(e.target.value)}>{mine.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <ul>{templates.map((t, i) => (
        <li key={t.name}><button data-first={i === 0 || undefined} onClick={() => { onClose(); create(team, t); }}>
          <span className="sheet-art" aria-hidden="true">{(t.body ? t.body.split('\n').filter(Boolean).slice(0, 9) : []).map((l, n) => <span key={n} data-kind={l.startsWith('##') ? 'h' : l.startsWith('{') ? 's' : l.startsWith('|') ? 't' : 'p'} style={{ width: `${l.startsWith('##') ? 45 : 60 + ((n * 17) % 35)}%` }} />)}</span>
          <strong>{t.name}</strong><small>{t.about}</small>
        </button></li>
      ))}</ul>
    </Dialog>
  );
}

export const Avatar = ({ name }: { name: string }) => <span className="avatar" aria-hidden="true">{name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>;

/** Most results shown for one search. */
export const MAX_RESULTS = 50;

interface Item { key: string; label: string; detail: string; /** What an endpoint does, without the name of its team. */ about?: string; icon: IconName; color?: string; run: () => void }

export function Palette({ initial, onClose, onTheme }: { initial: string; onClose: () => void; onTheme: () => void }) {
  const { published, drafts, teams, team, setCreating, apis } = useApp();
  const [query, setQuery] = useState(initial);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    const jump = (hash: string) => () => go(hash);
    const mine = teams.find((t) => writes(t.role))!;
    const actions: Item[] = [
      { key: 'a-new', label: 'Create a page', detail: mine.name, icon: 'plus', run: () => setCreating(mine.id) },
      { key: 'a-home', label: 'Go to home', detail: 'All sites', icon: 'home', run: jump('/home') },
      { key: 'a-graph', label: 'Open the graph', detail: 'Every page and link', icon: 'graph', run: jump('/graph') },
      { key: 'a-drafts', label: 'Review drafts', detail: `${drafts.length} waiting`, icon: 'draft', run: jump('/drafts') },
      { key: 'a-theme', label: 'Switch between light and dark', detail: 'Appearance', icon: 'theme', run: onTheme },
    ];
    const sites: Item[] = teams.map((t) => ({ key: `d-${t.id}`, label: t.name, detail: 'Team site', icon: 'team', color: t.color, run: jump(`/d/${t.id}`) }));
    const docs = published.map((page) => {
      const text = page.body.replace(/\{status:([^|}]*)[^}]*\}/g, '$1').replace(/^:::(details)?/gm, '').replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').replace(/^#+ |[*`>|]|@?\[[^\]]*\]/gm, '').replace(/\s+/g, ' ');
      const hit = q ? text.toLowerCase().indexOf(q) : -1;
      const inTitle = page.title.toLowerCase().includes(q);
      const labelled = page.labels?.find((l) => `label:${l}`.includes(q));
      const detail = !inTitle && labelled ? `Label: ${labelled}` : !inTitle && hit >= 0 ? `${hit > 24 ? '…' : ''}${text.slice(Math.max(0, hit - 24), hit + 48)}…` : team(page.team).name;
      return { rank: page.title.toLowerCase().startsWith(q) ? 0 : inTitle || labelled ? 1 : hit >= 0 ? 2 : 9, links: linkTitles(page.body).length,
        item: { key: page.id, label: page.title, detail, icon: page.visibility, color: team(page.team).color, run: jump(`/p/${page.id}`) } as Item };
    });
    if (!q) return [...actions, ...sites];
    const calls: Item[] = apis.flatMap((api) => {
      const { name, color } = team(api.team);
      return [
        { key: `api-${api.id}`, label: api.title, detail: `API, ${name}`, icon: 'api', color, run: jump(`/reference/${api.id}`) } as Item,
        ...api.operations.map((op): Item => ({ key: op.id, label: `${op.method} ${op.path}`, detail: `${op.summary}, ${name}`, about: op.summary, icon: 'api', color, run: jump(`/a/${op.id}`) })),
      ];
    });
    // A team's name finds its APIs, not each of their endpoints.
    const call = (i: Item) => match(i) || (i.key.startsWith('api-') ? i.detail : i.about ?? '').toLowerCase().includes(q);
    const match = (i: Item) => i.label.toLowerCase().includes(q);
    return [...sites.filter(match), ...docs.filter((d) => d.rank < 9).sort((a, b) => a.rank - b.rank || b.links - a.links).map((d) => d.item), ...calls.filter(call), ...actions.filter(match)];
  }, [query, published, drafts, teams, team, setCreating, apis, onTheme]);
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
            <span style={{ color: item.color ? `color-mix(in oklab, ${item.color} var(--tint), var(--ink))` : undefined }}><Icon name={item.icon} /></span><strong>{item.label}</strong><small>{item.detail}</small>
          </li>
        ))}
      </ul>
      {found.length > items.length && <p className="hint more" role="status">Showing the first {MAX_RESULTS} of {found.length}. Add a word to narrow the search.</p>}
      {!items.length && <p className="nothing">Nothing matches “{query}”. Try a shorter word.</p>}
    </Dialog>
  );
}
