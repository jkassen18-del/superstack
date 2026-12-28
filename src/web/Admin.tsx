import { useState } from 'react';
import type { Account, Backups, Entry } from '../shared/answers';
import { sentence } from './activity';
import { ask, confirm } from './api';
import { Actions, Avatar, ConfirmDialog, Dialog } from './dialogs';
import { MainButton } from './MainButton';
import { reasonOf } from './page';
import { LeftPages } from './People';
import { useAnswer, useApp, when } from './state';

const TABS = { people: 'People', invitations: 'Invitations', activity: 'Activity', backups: 'Backups' };

export function AdminView() {
  const [tab, setTab] = useState<keyof typeof TABS>('people'), [inviting, setInviting] = useState(false), [round, setRound] = useState(0);
  return (
    <div className="admin">
      <h1>Admin</h1>
      <div className="site-bar">
        <div role="group" aria-label="Admin sections">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((t) => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{TABS[t]}</button>)}</div>
        <MainButton text="Invite someone" onClick={() => setInviting(true)} />
      </div>
      {tab === 'people' ? <Accounts /> : tab === 'invitations' ? <Invitations key={round} /> : tab === 'activity' ? <Activity /> : <Backup />}
      {inviting && <InviteDialog onClose={() => setInviting(false)} onMade={() => setRound((n) => n + 1)} />}
    </div>
  );
}

const day = (time: string) => new Date(time).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

function Accounts() {
  const { person } = useApp(), { value, problem, again } = useAnswer<{ accounts: Account[] }>('/accounts');
  const [words, setWords] = useState(''), [open, setOpen] = useState<Account>();
  const q = words.trim().toLowerCase(), found = value?.accounts.filter((x) => x.name.toLowerCase().includes(q) || x.email?.includes(q));
  return (
    <section>
      <LeftPages />
      <h2>People</h2>
      <input className="filter" type="search" aria-label="Find someone by name or email" placeholder="Name or email" value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
      {found?.length ? <ul className="people accounts">{found.map((x) => <li key={x.id} data-off={!!x.disabled || undefined}><Avatar name={x.name} /><span>{x.name}{x.id === person!.id && ' (you)'}<small>{x.email}</small></span>
        <small className="mark">{x.disabled ? 'Disabled' : x.admin ? 'Admin' : x.kind === 'guest' ? 'Guest' : 'Member'}</small>
        <button className="button" aria-label={`Manage ${x.name}`} onClick={() => setOpen(x)}>Manage</button></li>)}</ul>
        : <p className="hint" role="status">{problem ?? (found ? 'Nobody matches these words.' : 'Loading')}</p>}
      {open && <PersonDialog account={open} onChanged={again} onClose={() => setOpen(undefined)} />}
    </section>
  );
}

interface Change { label: string; about: string; danger?: string; done?: string; run: () => Promise<{ token: string; expires: string } | unknown> }

/** Every change is explained first, and runs after the admin has read what it does. */
function PersonDialog({ account: x, onChanged, onClose }: { account: Account; onChanged: () => void; onClose: () => void }) {
  const app = useApp(), [chosen, setChosen] = useState<Change>(), [link, setLink] = useState<{ token: string; expires: string }>();
  const set = (body: object) => () => ask('PATCH', `/accounts/${x.id}`, body);
  const changes: Change[] = [
    ...(x.kind === 'member' && !x.disabled ? [x.admin
      ? { label: 'Remove as admin', about: `${x.name} stays a member, and keeps the roles in teams. Invitations that ${x.name} made and nobody has used stop working.`, done: `${x.name} is no longer an admin`, run: set({ admin: false }) }
      : { label: 'Make an admin', about: `${x.name} can then invite and disable people, make teams and appoint their owners. An admin cannot read private pages. The other admins get a notice.`, done: `${x.name} is now an admin`, run: set({ admin: true }) }] : []),
    ...(x.email && !x.disabled ? [{ label: 'Make a recovery link', about: `For someone who has lost every passkey. ${x.name} uses the link to make a new passkey. The old passkeys and recovery codes then stop working, and every session ends.`, run: () => ask('POST', `/accounts/${x.id}/reset`) }] : []),
    x.kind === 'member'
      ? { label: 'Change to a guest', about: `A guest sees only public pages and pages shared with them by name. ${x.name} loses every team role and everything that was shared.`, done: `${x.name} is now a guest`, run: () => ask('PUT', `/accounts/${x.id}/kind`, { kind: 'guest' }) }
      : { label: 'Change to a member', about: `A member reads everything that is open to the company, and can be in teams.`, done: `${x.name} is now a member`, run: () => ask('PUT', `/accounts/${x.id}/kind`, { kind: 'member' }) },
    x.disabled
      ? { label: 'Enable the account', about: `${x.name} can sign in again, with the same roles as before.`, done: `${x.name} can sign in again`, run: set({ disabled: false }) }
      : { label: 'Disable the account', about: `${x.name} is signed out everywhere at once and cannot sign in. Nothing that ${x.name} wrote is deleted, and you can enable the account again.`, done: `${x.name} can no longer sign in`, run: set({ disabled: true }) },
  ];
  if (link) return <LinkDialog key="link" title={`Recovery link for ${x.name}`} email={x.email!} link={link} onClose={onClose} />;
  if (chosen) return (
    <Dialog key="change" title={`${chosen.label}: ${x.name}`} onClose={onClose}>
      <p>{chosen.about}</p>
      <Actions text={chosen.label} onClose={() => setChosen(undefined)} run={async () => {
        await confirm();
        const made = await chosen.run();
        onChanged();
        if (!chosen.done) { setLink(made as { token: string; expires: string }); return; }
        app.notify(chosen.done);
        onClose();
        void app.reload();
      }} />
    </Dialog>
  );
  return (
    <Dialog key="choose" title={x.name} onClose={onClose}>
      <p className="hint">{x.email ?? 'No email address'}</p>
      <ul className="choices-list">{changes.map((c) => <li key={c.label}><button onClick={() => setChosen(c)}><strong>{c.label}</strong><small>{c.about}</small></button></li>)}</ul>
    </Dialog>
  );
}

/** The link is made once and never shown again: the server keeps only a hash of it. */
function LinkDialog({ title, email, link, onClose }: { title: string; email: string; link: { token: string; expires: string }; onClose: () => void }) {
  const [copied, setCopied] = useState(''), address = `${window.location.origin}/sign-in#${link.token}`;
  const copy = async () => { try { await navigator.clipboard.writeText(address); setCopied('Link copied'); } catch { setCopied('Your browser blocked copying. Select the link and copy it.'); } };
  return (
    <Dialog title={title} onClose={onClose}>
      <p>Send this link to {email} yourself, in a way that only they can read. It works once, with that address, until {day(link.expires)}. You cannot see it again.</p>
      <label className="field">Link<input data-first readOnly value={address} onFocus={(e) => e.target.select()} /></label>
      <p className="hint" role="status">{copied}</p>
      <footer><button className="button" onClick={onClose}>Close</button><MainButton text="Copy link" onClick={() => void copy()} /></footer>
    </Dialog>
  );
}

const KINDS = {
  member: { label: 'Member', about: 'Reads everything that is open to the company, and can be in teams' },
  admin: { label: 'Admin', about: 'A member who also manages people and teams' },
  guest: { label: 'Guest', about: 'Someone from outside. Sees public pages and pages shared by name' },
};
function InviteDialog({ onMade, onClose }: { onMade: () => void; onClose: () => void }) {
  const [email, setEmail] = useState(''), [kind, setKind] = useState<keyof typeof KINDS>('member'), [link, setLink] = useState<{ token: string; expires: string }>();
  if (link) return <LinkDialog key="link" title="The invitation is ready" email={email.trim()} link={link} onClose={onClose} />;
  return (
    <Dialog key="invite" title="Invite someone" onClose={onClose}>
      <label className="field">Email<input data-first type="email" value={email} autoComplete="off" onChange={(e) => setEmail(e.target.value)} /></label>
      <fieldset className="levels"><legend>They join as</legend>{(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => <label key={k}><input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} /><span><strong>{KINDS[k].label}</strong><small>{KINDS[k].about}</small></span></label>)}</fieldset>
      <Actions text="Make the link" busyText="Making the link" disabled={!email.trim()} onClose={onClose} run={async () => {
        await confirm();
        const made = await ask<{ token: string; expires: string }>('POST', '/invitations', { email, kind: kind === 'guest' ? 'guest' : 'member', admin: kind === 'admin' });
        onMade();
        setLink(made);
      }} />
    </Dialog>
  );
}

interface Invitation { id: string; email: string; kind: 'member' | 'guest'; admin: number; reset: number; expires: string }
function Invitations() {
  const { notify } = useApp(), { value, problem, again } = useAnswer<{ invitations: Invitation[] }>('/invitations'), [ending, setEnding] = useState<Invitation>();
  return (
    <section>
      <h2>Open invitations</h2>
      {value?.invitations.length ? <ul className="people accounts">{value.invitations.map((x) => <li key={x.id}><Avatar name={x.email} /><span>{x.email}<small>Works until {day(x.expires)}</small></span>
        <small className="mark">{x.reset ? 'Recovery link' : x.admin ? 'Admin' : x.kind === 'guest' ? 'Guest' : 'Member'}</small>
        <button className="text-button" aria-label={`Withdraw ${x.email}`} onClick={() => setEnding(x)}>Withdraw</button></li>)}</ul>
        : <p className="hint" role="status">{problem ?? (value ? 'Nobody has a link that waits to be used.' : 'Loading')}</p>}
      {ending && <ConfirmDialog title={`Withdraw the link for ${ending.email}?`} about="The link stops working at once. You can make a new one later." action="Withdraw" onClose={() => setEnding(undefined)}
        run={async () => { await ask('DELETE', `/invitations/${ending.id}`); again(); notify('Link withdrawn'); }} />}
    </section>
  );
}

const STEP = 50;
function Activity() {
  const { person } = useApp(), first = useAnswer<{ entries: Entry[] }>(`/audit?limit=${STEP}`);
  const [older, setOlder] = useState<Entry[]>([]), [more, setMore] = useState(true), [error, setError] = useState('');
  const list = [...first.value?.entries ?? [], ...older];
  const load = async () => {
    const last = list.at(-1)!;
    try { const { entries } = await ask<{ entries: Entry[] }>('GET', `/audit?limit=${STEP}&at=${encodeURIComponent(last.at)}&after=${last.id}`); setOlder([...older, ...entries]); setMore(entries.length === STEP); } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <section>
      <h2>Activity</h2>
      <p className="hint">Changes to access, people and teams. Nobody can change or delete this log here. What assistants read is kept for 90 days. It names pages only by their address, because an admin may not know their titles.</p>
      <Entries list={list} me={person!.id} />
      {!list.length && <p className="hint" role="status">{first.problem ?? (first.value ? 'Nothing has happened yet.' : 'Loading')}</p>}
      {list.length >= STEP && more && <button className="button" onClick={() => void load()}>Show older</button>}
      <p className="errors" role="alert">{error}</p>
    </section>
  );
}

const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : `${(bytes / 1e6).toFixed(1)} MB`);
/** The job runs every day, so after two days something is wrong. */
const LATE = 2 * 86_400_000;
function Backup() {
  const { value, problem } = useAnswer<Backups>('/backups'), last = value?.last, late = !last || Date.now() - Date.parse(last.finished) > LATE;
  return (
    <section>
      <h2>Backups</h2>
      {!value ? <p className="hint" role="status">{problem ?? 'Loading'}</p> : <>
        {last && <p>The last backup finished on {day(last.finished)} at {new Date(last.finished).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. It takes {size(last.size)}, without images and other files.</p>}
        {!value.on ? <p className="caution">Nothing makes backups of this site. Whoever runs it can turn them on.</p>
          : late && <p className="caution">{last ? 'There has been no new backup since then. Ask whoever runs this site to look at its log.' : 'There is no finished backup yet. The first one starts within a minute after the site is set up.'}</p>}
        {value.on && (value.waiting ? <p>{value.waiting === 1 ? '1 file waits' : `${value.waiting.toLocaleString('en-GB')} files wait`} for a copy. This goes on in the background.</p> : <p>Every image and file has a copy.</p>)}
        <p className="hint">A backup starts every day. It stays for a week, and one of each week stays for four weeks. Nobody can open a backup here, not even an admin.</p>
      </>}
    </section>
  );
}

export const Entries = ({ list, me }: { list: Entry[]; me: string }) => (
  <ul className="entries">{list.map((x) => <li key={x.id}><span>{sentence(x, me)}</span>{x.page && !x.action.endsWith('.purge') && <a className="text-button" href={`/${x.action.startsWith('api.') ? 'a' : 'p'}/${x.page}`} aria-label={`Open the ${x.action.startsWith('api.') ? 'API' : 'page'} of: ${sentence(x, me)}`}>Open</a>}<time dateTime={x.at} title={new Date(x.at).toLocaleString('en-GB')}>{when(x.at)}</time></li>)}</ul>
);
