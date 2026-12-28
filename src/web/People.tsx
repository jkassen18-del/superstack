import { useEffect, useRef, useState } from 'react';
import type { Colleague, LeftPage, TeamLine } from '../shared/answers';
import type { Role } from '../shared/policy';
import { ask, confirm } from './api';
import { Actions, Avatar, Dialog } from './dialogs';
import { Icon } from './icons';
import { reasonOf } from './page';
import { focusSoon, useAnswer, useApp, when } from './state';

export interface Member { id: string; name: string; role: Role }
export const ROLE: Record<Role, { label: string; about: string }> = {
  viewer: { label: 'Viewer', about: 'Reads the pages of the team' },
  editor: { label: 'Editor', about: 'Writes and publishes pages' },
  owner: { label: 'Owner', about: 'Looks after the site, its people and what is public' },
};

/** Finds colleagues while someone types a name. `known` are left out, because they have been added. */
export function FindPerson({ label, known, busy, onAdd }: { label: string; known: string[]; busy: boolean; onAdd: (person: Colleague) => void }) {
  const [name, setName] = useState(''), [asked, setAsked] = useState('');
  useEffect(() => { const timer = window.setTimeout(() => setAsked(name.trim()), 250); return () => window.clearTimeout(timer); }, [name]);
  const found = useAnswer<{ people: Colleague[] }>(asked.length > 1 ? `/people?q=${encodeURIComponent(asked)}` : undefined);
  const choices = found.value?.people.filter((x) => !known.includes(x.id));
  return (
    <div className="add-person">
      <label htmlFor="person">{label}</label>
      <input id="person" type="search" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      {asked.length > 1 && choices && <ul className="people">{choices.map((x) => <li key={x.id}><Avatar name={x.name} /><span>{x.name}{x.teams && <small> {x.teams}</small>}</span><button className="button" disabled={busy} aria-label={`Add ${x.name}`} onClick={() => { onAdd(x); setName(''); setAsked(''); focusSoon('#person', true); }}>Add</button></li>)}</ul>}
      <p className="hint" role="status">{asked.length > 1 && choices && !choices.length ? `Nobody else is called “${asked}”.` : found.problem ?? ''}</p>
    </div>
  );
}

/** Owners manage viewers and editors. Only an admin appoints an owner, also in a team they are not in. */
export function MembersDialog({ team, onChanged, onClose }: { team: TeamLine; onChanged: () => void; onClose: () => void }) {
  const { person, notify } = useApp(), { value, problem, again } = useAnswer<{ members: Member[] }>(`/teams/${team.id}/members`);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [as, setAs] = useState<Role>(team.role === 'owner' ? 'viewer' : 'owner');
  const people = value?.members ?? [], may = (role: Role) => (role === 'owner' ? !!person?.admin : team.role === 'owner');
  const change = async (who: { id: string; name: string }, role: Role | null) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (role === 'owner') await confirm();
      await ask(role ? 'PUT' : 'DELETE', `/teams/${team.id}/members/${who.id}`, role ? { role } : undefined);
      notify(role ? `${who.name} is now ${role === 'viewer' ? 'a viewer' : `an ${role}`}` : `${who.name} is no longer in ${team.name}`);
    } catch (e) { setError(reasonOf(e)); }
    setBusy(false); again(); onChanged();
  };
  const options = (now?: Role) => (Object.keys(ROLE) as Role[]).map((r) => <option key={r} value={r} disabled={r !== now && !may(r)}>{ROLE[r].label}</option>);
  return (
    <Dialog title={`People in ${team.name}`} onClose={onClose}>
      <label className="field">New people join as<select value={as} disabled={busy} onChange={(e) => setAs(e.target.value as Role)}>{options()}</select><small>{ROLE[as].about}.{!person?.admin && ' Only an admin can appoint an owner.'}{team.role !== 'owner' && ' As an admin who is not an owner, you can only appoint owners.'}</small></label>
      <FindPerson label="Add someone by name" known={people.map((x) => x.id)} busy={busy} onAdd={(x) => void change(x, as)} />
      <ul className="people">{people.map((x) => <li key={x.id}><Avatar name={x.name} /><span>{x.name}</span>
        <select aria-label={`Role of ${x.name}`} value={x.role} disabled={busy || !(['viewer', 'editor', 'owner'] as const).some((r) => r !== x.role && may(r))} onChange={(e) => void change(x, e.target.value as Role)}>{options(x.role)}</select>
        {team.role === 'owner' && <button className="text-button" disabled={busy} aria-label={`Remove ${x.name}`} onClick={() => void change(x, null)}>Remove</button>}</li>)}</ul>
      {!people.length && <p className="hint" role="status">{value ? 'Nobody is in this team yet.' : problem ?? 'Loading'}</p>}
      <p className="errors" role="alert">{error}</p>
      <footer><button className="button" onClick={onClose}>Close</button></footer>
    </Dialog>
  );
}

const pages = (n: number) => (n === 1 ? '1 private page' : `${n} private pages`);

/** Private pages stay hidden when their author leaves the team. An owner or an admin gives them to someone, without reading them. */
export function LeftPages({ team }: { team?: string }) {
  const { value, again } = useAnswer<{ pages: LeftPage[] }>('/left-pages'), app = useApp();
  const [open, setOpen] = useState<LeftPage[]>();
  const groups = new Map<string, LeftPage[]>();
  for (const page of value?.pages ?? []) if (!team || page.team === team) groups.set(`${page.team} ${page.authorName}`, [...groups.get(`${page.team} ${page.authorName}`) ?? [], page]);
  return <>{[...groups].map(([key, list]) => (
    <div className="draft-bar" key={key}><Icon name="private" /><p><strong>{pages(list.length)} by {list[0].authorName} {list.length === 1 ? 'has' : 'have'} no author any more.</strong> {list[0].authorName} no longer writes in {app.team(list[0].team).name}, so nobody can open {list.length === 1 ? 'it' : 'them'}.</p>
      <button className="button" onClick={() => setOpen(list)}>Choose a new author</button></div>
  ))}{open && <GiveDialog list={open} onDone={again} onClose={() => setOpen(undefined)} />}</>;
}

function GiveDialog({ list, onDone, onClose }: { list: LeftPage[]; onDone: () => void; onClose: () => void }) {
  const app = useApp(), { value, problem } = useAnswer<{ members: Member[] }>(`/teams/${list[0].team}/members`);
  const [to, setTo] = useState(''), given = useRef(new Set<string>()).current, writers = value?.members.filter((x) => x.role !== 'viewer') ?? [];
  const run = async () => {
    await confirm();
    try { for (const page of list) if (!given.has(page.id)) { await ask('POST', `/pages/${page.id}/transfer`, { to }); given.add(page.id); } } finally { onDone(); }
    app.notify(`${pages(list.length)} given to ${writers.find((x) => x.id === to)?.name}`);
    onClose();
    void app.reload();
  };
  return (
    <Dialog title={`Give ${pages(list.length)} to someone`} onClose={onClose}>
      <p>The new author can read {list.length === 1 ? 'it' : 'them'} and decide what to do next. You do not see the text. {list[0].authorName}, the owners of the team and the admins get a notice.</p>
      <p className="hint">Last changed {when(list[0].updated).replace(/^J/, 'j')}.</p>
      <label className="field">New author<select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose an editor or owner</option>{writers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>{(problem || (value && !writers.length)) && <small>{problem ?? 'This team has no editor or owner. Add one first.'}</small>}</label>
      <Actions text={list.length === 1 ? 'Give the page' : 'Give the pages'} busyText="Giving" disabled={!to} onClose={onClose} run={run} />
    </Dialog>
  );
}
