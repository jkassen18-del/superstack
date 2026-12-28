import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ProposalLine, Protection, TeamLine } from '../shared/answers';
import { differences, type Difference, type Piece, type Words } from '../shared/merge';
import { go } from './address';
import { ask } from './api';
import { Actions, Avatar, ConfirmDialog, Dialog, Level } from './dialogs';
import { Icon } from './icons';
import { MainButton } from './MainButton';
import type { Opened } from './page';
import type { Member } from './People';
import { focusSoon, useAnswer, useApp, when } from './state';
import { useDoc } from './text';

export const STATE: Record<ProposalLine['state'], string> = { writing: 'Not sent yet', open: 'Waiting for review', returned: 'Sent back' };

/** Suggested changes, in a list. `titled` shows which page each one is for. */
export function ChangeRows({ changes, label, titled }: { changes: ProposalLine[]; label: string; titled?: boolean }) {
  const { person } = useApp();
  return (
    <section className="changes" aria-label={label}>
      {titled && <h2>{label}</h2>}
      <ul>{changes.map((x) => {
        const mine = x.by === person?.id;
        return (
          <li key={x.id}><a href={`/s/${x.id}`}><Icon name="suggest" />
            <span><strong>{mine ? 'Your suggested change' : `${x.name} suggests a change`}{titled && ` to ${x.title}`}</strong>{x.note && <small>{x.note}</small>}</span>
            <em>{STATE[x.state]}</em><time dateTime={x.saved}>{when(x.saved)}</time></a></li>
        );
      })}</ul>
    </section>
  );
}

const listed = (names: string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} others` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
/** Says who else is writing. It never stops anyone. */
export const Writing = ({ names }: { names: string[] }) => <p className="writing" role="status"><Icon name="edit" size={14} />{listed(names)} {names.length > 1 ? 'are' : 'is'} editing this page now.</p>;

/** Shorter than the time after which the server forgets that someone is writing. */
const TELL = 120_000;
/** Tells the server that this person is writing a page, and answers who else is. */
export function useEditing(page: string) {
  const [others, setOthers] = useState<string[]>([]);
  useEffect(() => {
    let open = true;
    const path = `/pages/${page}/editing`;
    // Without an answer, writing goes on as before.
    const tell = () => { if (document.visibilityState !== 'hidden') void ask<{ others: string[] }>('PUT', path, { on: true }).then((x) => { if (open) setOthers(x.others); }, () => {}); };
    tell();
    const timer = window.setInterval(tell, TELL);
    return () => { open = false; window.clearInterval(timer); void ask('PUT', path, { on: false }).catch(() => {}); };
  }, [page]);
  return others;
}

/** Longest note or reply, as on the server. */
const MOST = 2000;
export function SendDialog({ title, run, onClose }: { title: string; run: (note: string) => Promise<unknown>; onClose: () => void }) {
  const [note, setNote] = useState('');
  return (
    <Dialog title={`Send your change to “${title}”`} onClose={onClose}>
      <label className="field">What did you change, and why?<textarea data-first rows={4} maxLength={MOST} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="hint">People who can edit or review the page see your change and this note.</p>
      <Actions text="Send for review" busyText="Sending" onClose={onClose} run={() => run(note)} />
    </Dialog>
  );
}

/** An owner decides whether a page takes only approved changes, and who may approve them. */
export function ProtectDialog({ page, team, onChanged, onClose }: { page: Opened; team: TeamLine; onChanged: () => void; onClose: () => void }) {
  const { notify } = useApp(), path = `/pages/${page.id}/protection`;
  const now = useAnswer<Protection>(path), people = useAnswer<{ members: Member[] }>(`/teams/${team.id}/members`).value?.members;
  const [on, setOn] = useState(!!page.page?.guarded), [picked, setPicked] = useState<string[]>();
  const reviewers = picked ?? now.value?.reviewers.map((x) => x.id) ?? [], others = people?.filter((x) => x.role !== 'owner');
  return (
    <Dialog title={`Protect “${page.title}”`} onClose={onClose}>
      <fieldset className="levels"><legend>Who can change it</legend>
        {([[false, 'edit', 'Open', 'Editors publish their changes themselves'], [true, 'protect', 'Protected', 'Someone else approves every change first']] as const).map(([value, icon, name, about]) => (
          <label key={name}><input type="radio" name="protect" checked={on === value} onChange={() => setOn(value)} /><Icon name={icon} /><span><strong>{name}</strong><small>{about}</small></span></label>
        ))}
      </fieldset>
      {on && <fieldset className="reviewers"><legend>Who can approve, besides the owners</legend>
        {others?.map((x) => <label key={x.id}><input type="checkbox" checked={reviewers.includes(x.id)} disabled={!now.value} onChange={(e) => setPicked(e.target.checked ? [...reviewers, x.id] : reviewers.filter((y) => y !== x.id))} /><Avatar name={x.name} />{x.name}</label>)}
        {others && !others.length && <p className="hint">Everyone in {team.name} is an owner.</p>}
        <p className="hint">Nobody can approve their own change.{people && people.filter((x) => x.role === 'owner').length + reviewers.length < 2 && ' Choose at least one more person, or your own changes will wait.'}</p></fieldset>}
      {on && page.draft && <p className="hint" role="status">This page has unpublished changes. Publish or discard them first.</p>}
      <Actions text="Save" busyText="Saving" disabled={!now.value || (on && !!page.draft)} onClose={onClose}
        run={async () => { await ask('PUT', path, { version: page.version, on, reviewers: on ? reviewers : [] }); notify(on ? 'Every change now needs approval' : 'Editors can publish changes again'); onChanged(); onClose(); }} />
    </Dialog>
  );
}

/** Unchanged blocks beside a change stay visible. Longer runs between them can be opened. */
const NEAR = 1;
function runs(list: Difference[]) {
  const near = (i: number) => list.slice(Math.max(0, i - NEAR), i + NEAR + 1).some((x) => x.kind !== 'same'), out: (Difference | Difference[])[] = [];
  list.forEach((x, i) => {
    if (near(i)) return out.push(x);
    const last = out.at(-1);
    if (Array.isArray(last)) last.push(x); else out.push([x]);
  });
  // Hiding one block saves nothing.
  return out.flatMap((x) => (Array.isArray(x) && x.length === 1 ? x : [x]));
}
const NAMED = { added: 'Added', removed: 'Removed', changed: 'Changed' };

/** Two versions of a page, block by block. */
export function Compare({ before, after, show }: { before: Words; after: Words; show: (text: string) => ReactNode }) {
  const list = useMemo(() => runs(differences(before.body, after.body)), [before.body, after.body]);
  const block = (x: Difference, key: number | string) => (x.kind === 'same' ? <div key={key} className="doc">{show(x.after!)}</div> : (
    <div key={key} className="change" data-kind={x.kind}>
      <h3>{NAMED[x.kind]}</h3>
      {x.before !== undefined && <div className="was">{x.kind === 'changed' && <h4>Before</h4>}<div className="doc">{show(x.before)}</div></div>}
      {x.after !== undefined && <div className="now">{x.kind === 'changed' && <h4>After</h4>}<div className="doc">{show(x.after)}</div></div>}
    </div>
  ));
  return (
    <div className="compare">
      {before.title !== after.title && <div className="change" data-kind="changed"><h3>Title changed</h3><div className="was"><h4>Before</h4><p>{before.title}</p></div><div className="now"><h4>After</h4><p>{after.title}</p></div></div>}
      {list.map((x, i) => (Array.isArray(x) ? <details key={i}><summary>{x.length} blocks without changes</summary>{x.map((y, j) => <Fragment key={j}>{block(y, j)}</Fragment>)}</details> : block(x, i)))}
    </div>
  );
}

type Choice = { from: 'mine' | 'theirs' } | { from: 'own'; text: string };
const textOf = (piece: Piece, choice?: Choice) => ('text' in piece ? piece.text : choice?.from === 'own' ? choice.text : choice?.from === 'theirs' ? piece.theirs : piece.mine);

/** Shown to the author when others changed the same blocks. Every place has an answer before the text is saved. */
function Clashes({ opened, show, done }: { opened: Opened; show: (text: string) => ReactNode; done: () => Promise<void> }) {
  const app = useApp(), change = opened.proposal!, { title, pieces } = change.merged;
  const all: Piece[] = [title, ...pieces], open = all.flatMap((x, i) => ('text' in x ? [] : [i]));
  /** By the texts of the place, so a choice stays while both are as they were when it was made. */
  const [choices, setChoices] = useState<Record<string, Choice>>({}), [busy, setBusy] = useState(false);
  /** What someone wrote for a place, by the author's side of it. It stays when the page changes again. */
  const [written, setWritten] = useState<Record<string, string>>({});
  const place = (i: number) => { const x = all[i] as { mine: string; theirs: string }; return JSON.stringify([!i, x.mine, x.theirs]); }, mineAt = (i: number) => JSON.stringify([!i, (all[i] as { mine: string }).mine]);
  const chosen: Record<number, Choice | undefined> = Object.fromEntries(open.map((i) => [i, choices[place(i)]]));
  const choose = (i: number, choice: Choice) => { setChoices((was) => ({ ...was, [place(i)]: choice })); if (choice.from === 'own') setWritten((was) => ({ ...was, [mineAt(i)]: choice.text })); };
  const lost = Object.entries(written).filter(([key]) => !open.some((i) => mineAt(i) === key)).map(([, text]) => text), left = open.filter((i) => !chosen[i]).length;
  const save = async () => {
    setBusy(true);
    const [head, ...rest] = all.map((x, i) => textOf(x, chosen[i]));
    const saved = await app.attempt(() => ask('PUT', `/proposals/${opened.id}`, { version: change.version, title: head, body: rest.filter((x) => x.trim()).join('\n\n'), base: change.revision }));
    setBusy(false);
    if (saved) { setWritten({}); app.notify('Your choices are saved'); }
    await done();
  };
  return (
    <div className="clashes">
      <p className="intro">Someone changed the same part of the page after you started. Choose what to keep in each place.</p>
      {open.map((i, at) => {
        const x = all[i] as { mine: string; theirs: string }, choice = chosen[i], view = (text: string) => (text ? i ? <div className="doc">{show(text)}</div> : <p>{text}</p> : <p className="hint">Taken out</p>);
        return (
          <fieldset key={i} className="clash"><legend>{i ? `Place ${at + 1} of ${open.length}` : 'Title'}</legend>
            {([['mine', 'Your text'], ['theirs', 'Their text']] as const).map(([from, name]) => (
              <div key={from} data-on={choice?.from === from || undefined}><label><input type="radio" name={`clash-${i}`} checked={choice?.from === from} onChange={() => choose(i, { from })} />{name}</label>{view(x[from])}</div>
            ))}
            <div data-on={choice?.from === 'own' || undefined}><label><input type="radio" name={`clash-${i}`} checked={choice?.from === 'own'} onChange={() => choose(i, { from: 'own', text: written[mineAt(i)] ?? [x.mine, x.theirs].filter(Boolean).join(i ? '\n\n' : ' ') })} />Write it myself</label>
              {choice?.from === 'own' && <textarea aria-label={i ? `Text for place ${at + 1}, in Markdown` : 'Title'} rows={i ? 6 : 1} value={choice.text} onChange={(e) => choose(i, { from: 'own', text: e.target.value })} />}</div>
          </fieldset>
        );
      })}
      {lost.map((text, i) => <label key={i} className="field">You wrote this for a place that has changed. Copy what you need.<textarea readOnly rows={4} value={text} /></label>)}
      <footer><span className="hint" role="status">{left ? `${left} to choose` : 'Every place has an answer'}</span><MainButton text="Save my choices" disabled={busy || !!left} onClick={() => void save()} /></footer>
    </div>
  );
}

/** A suggested change, next to the page as it is now. */
export function ChangeView({ opened, reload }: { opened: Opened; reload: () => Promise<void> }) {
  const app = useApp(), change = opened.proposal!, { id, allowed: may, merged, now, state, version, revision } = change, team = app.team(change.team), doc = useDoc(change.team);
  const [open, setOpen] = useState<'send' | 'return' | 'withdraw'>(), [source, setSource] = useState(false), [busy, setBusy] = useState(false);
  const mine = change.by === app.person?.id, clean = merged.clean, close = () => setOpen(undefined);
  /** What the page would become. Until its author has chosen, the author's text stands in each contested place. */
  const after = clean ?? { title: textOf(merged.title), body: merged.pieces.map((x) => textOf(x)).join('\n\n') };
  const show = (text: string) => (source ? <pre className="source" tabIndex={0}>{text}</pre> : doc(text));
  const same = now.title === after.title && now.body === after.body, needs = change.guarded && !change.approved;
  const refresh = async () => { await Promise.all([reload(), app.reload()]); };
  const run = async (work: () => Promise<unknown>, said: string, then: () => unknown = refresh) => {
    if (busy) return;
    setBusy(true);
    const done = await app.attempt(work);
    setBusy(false);
    if (!done) return void refresh();
    app.notify(said);
    await then();
    focusSoon('#main h1', true);
  };
  const act = (what: string, body: object) => ask('POST', `/proposals/${id}/${what}`, { version, ...body });
  const publish = () => run(() => act('publish', { revision }), 'Published', () => { go(`/p/${change.page}`); void app.reload(); });
  const says = state === 'writing' ? <><strong>Only you can see this.</strong> Send it when it is ready.</>
    : state === 'returned' ? <><strong>{mine ? 'This change was sent back.' : `Sent back to ${change.name}.`}</strong> {change.reply}</>
    : !clean ? <><strong>Someone else changed the same part.</strong> {mine ? 'Choose what to keep below.' : `${change.name} must choose what to keep before this can be published.`}</>
    : change.approved ? <><strong>{change.approved} approved this change.</strong> {may.includes('publish') ? 'You can publish it now.' : `An editor of ${team.name} can publish it now.`}</>
    : change.guarded ? <><strong>This page is protected.</strong> {may.includes('approve') ? 'Read the change, then approve it or send it back.' : 'An owner or a named reviewer must approve this change first.'}</>
    : <><strong>{may.includes('publish') ? 'Ready to publish.' : 'Waiting for review.'}</strong> {may.includes('publish') ? 'The page takes in this change and keeps what others wrote.' : `An editor of ${team.name} publishes it or sends it back.`}</>;
  return (
    <div className="page change-view">
      <article>
        <nav className="crumbs" aria-label="Breadcrumb"><a href={`/d/${team.id}`}><i style={{ background: team.color }} />{team.name}</a><Icon name="chevron" size={13} /><a href={`/p/${change.page}`}>{change.title}</a><Icon name="chevron" size={13} /><span aria-current="page">Suggested change</span></nav>
        <h1>Change to {change.title}</h1>
        <div className="byline"><Avatar name={change.name} /><span>{change.name}</span><time dateTime={change.saved}>{when(change.saved)}</time><Level level={change.visibility} team={team.name} mine={mine} /></div>
        {change.note && <p className="why">{change.note}</p>}
        <div className="draft-bar" role="status"><Icon name={change.guarded ? 'protect' : 'suggest'} /><p>{says}</p></div>
        <div className="on-change">
          {may.includes('edit') && <a className="button" href={`/s/${id}/edit`}>Edit</a>}
          {mine && <button className="button" onClick={() => setOpen('withdraw')}>Withdraw</button>}
          {may.includes('return') && <button className="button" onClick={() => setOpen('return')}>Send back</button>}
          {mine && state !== 'open' && <MainButton text="Send for review" disabled={same || !clean} onClick={() => setOpen('send')} />}
          {change.guarded && !change.approved && may.includes('approve') && <MainButton text="Approve" disabled={busy || !clean} onClick={() => void run(() => act('approve', { revision }), 'Approved')} />}
          {may.includes('publish') && !needs && <MainButton text="Publish" disabled={busy || !clean || same || change.draft} onClick={() => void publish()} />}
        </div>
        {change.draft && may.includes('publish') && <p className="hint">The page has unpublished changes. <a href={`/p/${change.page}`}>Publish or discard them</a> first.</p>}
        {!clean && mine ? <Clashes opened={opened} show={doc} done={refresh} /> : <>
          <div className="compare-bar"><h2>What changes</h2><div className="toggle" role="group" aria-label="Show the text as"><button aria-pressed={!source} onClick={() => setSource(false)}>Page</button><button aria-pressed={source} onClick={() => setSource(true)}>Markdown</button></div></div>
          {same ? <p className="hint">Nothing is different from the page yet.</p> : <Compare before={now} after={after} show={show} />}
        </>}
      </article>
      {open === 'send' && <SendDialog title={change.title} onClose={close} run={async (note) => { await act('send', { note }); close(); app.notify('Sent for review'); await refresh(); }} />}
      {open === 'return' && <ReturnDialog name={change.name} onClose={close} run={async (reply) => { await act('return', { reply }); close(); app.notify(`Sent back to ${change.name}`); await refresh(); }} />}
      {open === 'withdraw' && <ConfirmDialog title="Withdraw your change?" about="Its text is deleted. The page stays as it is." action="Withdraw" onClose={close} run={async () => { await ask('DELETE', `/proposals/${id}`); app.work.delete(id); app.notify('Change withdrawn'); go(`/p/${change.page}`); void app.reload(); }} />}
    </div>
  );
}

function ReturnDialog({ name, run, onClose }: { name: string; run: (reply: string) => Promise<unknown>; onClose: () => void }) {
  const [reply, setReply] = useState('');
  return (
    <Dialog title={`Send it back to ${name}`} onClose={onClose}>
      <label className="field">What should be different?<textarea data-first rows={4} maxLength={MOST} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
      <Actions text="Send back" busyText="Sending" disabled={!reply.trim()} onClose={onClose} run={() => run(reply)} />
    </Dialog>
  );
}
