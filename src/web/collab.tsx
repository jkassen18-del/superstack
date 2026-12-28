import { useEffect, useState } from 'react';
import type { Comment, News } from '../shared/answers';
import { labelOf, MAX_LABEL } from '../shared/plain';
import { LEVELS } from '../shared/policy';
import { ask, Failed } from './api';
import { Avatar, ConfirmDialog } from './dialogs';
import { Icon } from './icons';
import { MainButton } from './MainButton';
import { openPage, type Opened } from './page';
import { ChangeRows } from './Changes';
import { focusSoon, useAnswer, useApp, when } from './state';

/** Labels of a published page. Everyone who reads the page sees them, so only people who may publish it can change them. */
export function Labels({ opened, reload }: { opened: Opened; reload: () => Promise<void> }) {
  const { setFind, attempt } = useApp(), { id, page } = opened;
  const [adding, setAdding] = useState(false);
  const labels = page?.labels ?? [], editable = opened.allowed.includes(`to:${opened.visibility}`);
  if (!labels.length && !editable) return null;
  const change = (edit: (labels: string[]) => string[]) => attempt(async () => {
    const send = (seen: Opened) => ask('PUT', `/pages/${id}/labels`, { version: seen.version, labels: edit(seen.page?.labels ?? []) });
    try { await send(opened); } catch (e) {
      // Another change came first, such as a saved draft. Labels do not depend on it.
      const latest = e instanceof Failed && e.status === 409 ? await openPage(id) : undefined;
      if (!latest?.page) throw e;
      await send(latest);
    }
    await reload();
  });
  const add = (typed: string) => {
    const label = labelOf(typed);
    setAdding(false);
    if (label && !labels.includes(label)) void change((all) => [...all, label]);
  };
  return (
    <ul className="labels" aria-label="Labels">
      {labels.map((l) => (
        <li key={l}><button onClick={() => setFind(`label:${l}`)} title={`Find pages with the label ${l}`}>{l}</button>
          {editable && <button aria-label={`Remove label ${l}`} onClick={() => { void change((all) => all.filter((x) => x !== l)); focusSoon('#add-label', true); }}><Icon name="close" size={12} /></button>}</li>
      ))}
      {editable && <li className="add">{adding
        ? <input autoFocus aria-label="New label" maxLength={MAX_LABEL} onBlur={(e) => add(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(e.currentTarget.value); if (e.key === 'Escape') setAdding(false); if (e.key === 'Enter' || e.key === 'Escape') focusSoon('#add-label', true); }} />
        : <button id="add-label" onClick={() => setAdding(true)}><Icon name="label" size={14} />Add label</button>}</li>}
    </ul>
  );
}

function Write({ label, button, onSend, onCancel }: { label: string; button: string; onSend: (text: string) => Promise<boolean>; onCancel?: () => void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false);
  const send = async (form: HTMLFormElement) => {
    if (busy || !text.trim()) return;
    setBusy(true);
    const sent = await onSend(text.trim());
    setBusy(false);
    // Text that did not arrive stays where it is.
    if (sent) { setText(''); if (!onCancel) form.querySelector('textarea')?.focus(); }
  };
  return (
    <form className="write-comment" onSubmit={(e) => { e.preventDefault(); void send(e.currentTarget); }}>
      <textarea aria-label={label} placeholder={label} rows={2} maxLength={2000} value={text} autoFocus={!!onCancel} onChange={(e) => setText(e.target.value)} />
      {(text || onCancel) && <div>{onCancel && <button type="button" className="button" onClick={onCancel}>Cancel</button>}<MainButton text={button} disabled={busy || !text.trim()} /></div>}
    </form>
  );
}

const QUOTE = 160;
/** What people say about a page. Comments are plain text, and only colleagues who can read the page see them. */
export function Comments({ opened }: { opened: Opened }) {
  const { attempt, notify, person, team } = useApp(), path = `/pages/${opened.id}/comments`;
  const { value, problem, again } = useAnswer<{ comments: Comment[] }>(path);
  const [all, setAll] = useState(false), [replying, setReplying] = useState<string>(), [quote, setQuote] = useState<string>(), [ending, setEnding] = useState<Comment>();
  const [pick, setPick] = useState<{ text: string; x: number; y: number }>();
  const list = value?.comments ?? [], threads = list.filter((x) => x.thread === null), open = threads.filter((x) => !x.resolved), done = threads.length - open.length;
  const answers = (x: Comment) => list.filter((y) => y.thread === x.id);
  const send = (text: string, more: object) => attempt(async () => { await ask('POST', path, { text, visibility: opened.visibility, ...more }); again(); });
  const resolve = (x: Comment) => attempt(async () => { await ask('PUT', `${path}/${x.id}`, { resolved: !x.resolved }); again(); notify(x.resolved ? 'Comment reopened' : 'Comment resolved'); focusSoon('#comments-title', true); });
  const said = (x: Comment) => (
    <div key={x.id} className="said"><Avatar name={x.name} /><div><p><strong>{x.name}</strong> <time dateTime={x.at}>{when(x.at)}</time>{x.removable && <button className="text-button" aria-label={`Delete ${x.by === person?.id ? 'your comment' : `the comment of ${x.name}`}: ${x.text.slice(0, 40)}`} onClick={() => setEnding(x)}>Delete</button>}</p><p>{x.text}</p></div></div>
  );

  // Offers to comment on what the reader selects in the page text.
  useEffect(() => {
    const read = () => {
      const s = window.getSelection(), host = document.getElementById('page-text'), text = s?.toString().replace(/\s+/g, ' ').trim() ?? '';
      if (!s || !host || !text || s.isCollapsed || !host.contains(s.anchorNode) || !host.contains(s.focusNode)) return setPick(undefined);
      const box = s.getRangeAt(0).getBoundingClientRect();
      setPick({ text: text.length > QUOTE ? `${text.slice(0, QUOTE).replace(/[\uD800-\uDBFF]$/, '')}…` : text, x: Math.max(70, Math.min(window.innerWidth - 70, box.left + box.width / 2)), y: Math.max(56, box.top - 8) });
    };
    const hide = () => setPick(undefined), main = document.getElementById('main');
    document.addEventListener('selectionchange', read);
    main?.addEventListener('scroll', hide);
    return () => { document.removeEventListener('selectionchange', read); main?.removeEventListener('scroll', hide); };
  }, []);

  return (
    <section className="comments" aria-labelledby="comments-title">
      <header><h2 id="comments-title" tabIndex={-1}>{open.length ? `${open.length} open comment${open.length > 1 ? 's' : ''}` : 'Comments'}</h2>
        {!!done && <button className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Hide resolved' : `Show ${done} resolved`}</button>}</header>
      {problem && <p className="hint" role="status">The comments could not be loaded. {problem}</p>}
      <ul>{threads.filter((x) => all || !x.resolved).map((x) => (
        <li key={x.id} data-done={!!x.resolved || undefined}>
          {LEVELS.indexOf(x.visibility) > Math.max(1, LEVELS.indexOf(opened.visibility)) && <p className="hint from-before"><Icon name={x.visibility} size={13} />Written while this page was {x.visibility === 'private' ? 'private' : `only for ${team(opened.team).name}`}. People who can read it since then do not see this.</p>}
          {x.quote && <blockquote>{x.quote}</blockquote>}
          {[x, ...answers(x)].map(said)}
          {replying === x.id
            ? <Write label={`Reply to ${x.name}`} button="Reply" onCancel={() => { setReplying(undefined); focusSoon(`#reply-${x.id}`, true); }} onSend={async (text) => { const sent = await send(text, { thread: x.id }); if (sent) { setReplying(undefined); focusSoon(`#reply-${x.id}`, true); } return sent; }} />
            : <div className="on-comment">{!x.resolved && <button className="text-button" id={`reply-${x.id}`} onClick={() => setReplying(x.id)}>Reply</button>}<button className="text-button" onClick={() => void resolve(x)}>{x.resolved ? 'Reopen' : 'Resolve'}</button></div>}
        </li>
      ))}</ul>
      {quote && <div className="quoting"><blockquote>{quote}</blockquote><button className="icon-button" aria-label="Remove quote" onClick={() => setQuote(undefined)}><Icon name="close" /></button></div>}
      <Write key={quote} label={quote ? 'Comment on this text' : 'Add a comment'} button="Comment" onCancel={quote ? () => setQuote(undefined) : undefined}
        onSend={async (text) => { const sent = await send(text, { quote }); if (sent) { setQuote(undefined); focusSoon('.comments > .write-comment textarea', true); } return sent; }} />
      {opened.visibility === 'public' && <p className="hint">Only colleagues see comments. Visitors and guests do not.</p>}
      {pick && <MainButton text="Comment" className="pick" style={{ left: pick.x, top: pick.y }} onPointerDown={(e) => e.preventDefault()}
        onClick={() => { setQuote(pick.text); setPick(undefined); window.getSelection()?.removeAllRanges(); requestAnimationFrame(() => document.querySelector('.comments > .write-comment')?.scrollIntoView({ block: 'center' })); }} />}
      {ending && <ConfirmDialog title="Delete this comment?" about={answers(ending).length ? 'Its replies are deleted too. Nobody can bring them back.' : 'Nobody can bring it back.'} action="Delete" onClose={() => setEnding(undefined)}
        run={async () => { await ask('DELETE', `${path}/${ending.id}`); again(); notify('Comment deleted'); focusSoon('#comments-title', true); }} />}
    </section>
  );
}

const DID = { comment: 'commented on', reply: 'replied on', page: 'changed' };
/** What others did on the pages that this person watches. Opening it marks all of it as seen. */
export function NewsView() {
  const { person, sawNews, waiting } = useApp(), member = person?.kind === 'member';
  const { value, problem } = useAnswer<{ news: News[] }>(member ? '/news' : undefined), newest = value?.news[0]?.at;
  useEffect(() => { if (newest) void sawNews(newest); }, [newest, sawNews]);
  if (!person) return <div className="blank"><h1>Sign in to see what is new</h1><MainButton text="Sign in" href="/sign-in" /></div>;
  return (
    <div className="narrow">
      <h1>Updates</h1>
      <p className="intro">New versions and comments on the pages you watch. You watch your own pages and those you comment on. Choose Watch on any other page to follow it.</p>
      {!!waiting.length && <ChangeRows changes={waiting} label="Waiting for you" titled />}
      {value?.news.length ? <ul className="news">{value.news.map((x, i) => (
        <li key={i}><a href={`/p/${x.page}`} data-fresh={x.fresh || undefined}><Avatar name={x.name} /><span><strong>{x.name}</strong> {DID[x.kind]} <strong>{x.title}</strong>{x.fresh && <em className="sr"> New</em>}</span><time dateTime={x.at}>{when(x.at)}</time></a></li>
      ))}</ul> : !value && member && !problem ? <p className="hint" role="status">Loading</p> : waiting.length ? <p className="hint">{problem ?? 'Nothing else is new.'}</p> : <div className="blank"><h2>{problem ?? 'Nothing new'}</h2></div>}
    </div>
  );
}
