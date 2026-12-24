import { useEffect, useState } from 'react';
import { Avatar } from './dialogs';
import { Icon } from './icons';
import { me, type Comment, type Page } from './sample';
import { focusSoon, useApp } from './state';

export function Labels({ page, editable }: { page: Page; editable: boolean }) {
  const { changePage, setFind } = useApp();
  const [adding, setAdding] = useState(false);
  const labels = page.labels ?? [];
  if (!labels.length && !editable) return null;
  const add = (value: string) => {
    const label = value.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}-]/gu, '').slice(0, 30);
    if (label && !labels.includes(label)) changePage(page.id, { labels: [...labels, label] });
    setAdding(false);
  };
  return (
    <ul className="labels" aria-label="Labels">
      {labels.map((l) => (
        <li key={l}><button onClick={() => setFind(`label:${l}`)} title={`Find pages labelled ${l}`}>{l}</button>
          {editable && <button aria-label={`Remove label ${l}`} onClick={() => { changePage(page.id, { labels: labels.filter((x) => x !== l) }); focusSoon('#add-label', true); }}><Icon name="close" size={12} /></button>}</li>
      ))}
      {editable && <li className="add">{adding
        ? <input autoFocus aria-label="New label" maxLength={30} onBlur={(e) => add(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(e.currentTarget.value); if (e.key === 'Escape') setAdding(false); if (e.key === 'Enter' || e.key === 'Escape') focusSoon('#add-label', true); }} />
        : <button id="add-label" onClick={() => setAdding(true)}><Icon name="label" size={14} />Add label</button>}</li>}
    </ul>
  );
}

function Write({ label, button, onSend, onCancel }: { label: string; button: string; onSend: (text: string) => void; onCancel?: () => void }) {
  const [text, setText] = useState('');
  return (
    <form className="write-comment" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSend(text.trim()); setText(''); if (!onCancel) e.currentTarget.querySelector('textarea')?.focus(); } }}>
      <textarea aria-label={label} placeholder={label} rows={2} maxLength={2000} value={text} autoFocus={!!onCancel} onChange={(e) => setText(e.target.value)} />
      {(text || onCancel) && <div>{onCancel && <button type="button" className="button" onClick={onCancel}>Cancel</button>}<button className="button primary" disabled={!text.trim()}>{button}</button></div>}
    </form>
  );
}

export function Comments({ page }: { page: Page }) {
  const { changePage, notify } = useApp();
  const [all, setAll] = useState(false);
  const [replying, setReplying] = useState<string>();
  const [quote, setQuote] = useState<string>();
  const [pick, setPick] = useState<{ text: string; x: number; y: number }>();
  const list = page.comments ?? [];
  const open = list.filter((c) => !c.resolved), done = list.length - open.length;
  const save = (comments: Comment[]) => changePage(page.id, { comments });
  const change = (id: string, next: Partial<Comment>) => save(list.map((c) => (c.id === id ? { ...c, ...next } : c)));

  // Offer to comment on whatever the reader selects in the page text.
  useEffect(() => {
    const read = () => {
      const s = window.getSelection(), host = document.getElementById('page-text');
      const text = s?.toString().trim() ?? '';
      if (!s || !host || !text || s.isCollapsed || !host.contains(s.anchorNode) || !host.contains(s.focusNode)) return setPick(undefined);
      const box = s.getRangeAt(0).getBoundingClientRect();
      setPick({ text: text.length > 160 ? `${text.slice(0, 160)}…` : text, x: Math.max(70, Math.min(window.innerWidth - 70, box.left + box.width / 2)), y: Math.max(56, box.top - 8) });
    };
    const hide = () => setPick(undefined);
    document.addEventListener('selectionchange', read);
    document.getElementById('main')?.addEventListener('scroll', hide);
    return () => { document.removeEventListener('selectionchange', read); document.getElementById('main')?.removeEventListener('scroll', hide); };
  }, []);

  return (
    <section className="comments" aria-labelledby="comments-title">
      <header><h2 id="comments-title" tabIndex={-1}>{open.length ? `${open.length} open comment${open.length > 1 ? 's' : ''}` : 'Comments'}</h2>
        {!!done && <button className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Hide resolved' : `Show ${done} resolved`}</button>}</header>
      <ul>{list.filter((c) => all || !c.resolved).map((c) => (
        <li key={c.id} data-done={c.resolved || undefined}>
          {c.quote && <blockquote>{c.quote}</blockquote>}
          {[c, ...c.replies].map((r, i) => <div key={i} className="said"><Avatar name={r.by} /><div><p><strong>{r.by}</strong> <time>{r.when}</time></p><p>{r.text}</p></div></div>)}
          {replying === c.id
            ? <Write label={`Reply to ${c.by}`} button="Reply" onCancel={() => { setReplying(undefined); focusSoon(`#reply-${c.id}`, true); }} onSend={(text) => { change(c.id, { replies: [...c.replies, { by: me, when: 'Just now', text }] }); setReplying(undefined); focusSoon(`#reply-${c.id}`, true); }} />
            : <div className="on-comment">{!c.resolved && <button className="text-button" id={`reply-${c.id}`} onClick={() => setReplying(c.id)}>Reply</button>}<button className="text-button" onClick={() => { change(c.id, { resolved: !c.resolved }); notify(c.resolved ? 'Comment reopened' : 'Comment resolved'); focusSoon('#comments-title', true); }}>{c.resolved ? 'Reopen' : 'Resolve'}</button></div>}
        </li>
      ))}</ul>
      {quote && <div className="quoting"><blockquote>{quote}</blockquote><button className="icon-button" aria-label="Remove quote" onClick={() => setQuote(undefined)}><Icon name="close" /></button></div>}
      <Write key={quote} label={quote ? 'Comment on this text' : 'Add a comment'} button="Comment" onCancel={quote ? () => setQuote(undefined) : undefined}
        onSend={(text) => { save([...list, { id: `c-${Date.now()}`, by: me, when: 'Just now', text, quote, replies: [] }]); setQuote(undefined); focusSoon('.comments > .write-comment textarea', true); }} />
      {page.visibility === 'public' && <p className="hint">Only signed-in people see comments. Public visitors do not.</p>}
      {pick && <button className="button primary pick" style={{ left: pick.x, top: pick.y }} onPointerDown={(e) => e.preventDefault()}
        onClick={() => { setQuote(pick.text); setPick(undefined); window.getSelection()?.removeAllRanges(); requestAnimationFrame(() => document.querySelector('.comments > .write-comment')?.scrollIntoView({ block: 'center' })); }}><Icon name="comment" />Comment</button>}
    </section>
  );
}
