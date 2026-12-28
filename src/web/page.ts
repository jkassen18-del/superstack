import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftText, PageText, ProposalText } from '../shared/answers';
import type { Action, Visibility } from '../shared/policy';
import { ask, Failed, maybe, messageOf } from './api';
import { focusSoon, useApp, type Words } from './state';

/** A page as this person may see it: the published text, a waiting draft, or both. */
export interface Opened {
  id: string; team: string; title: string; visibility: Visibility; version: number; allowed: Action[];
  page?: PageText;
  draft?: DraftText;
  /** A suggested change, opened instead of a page. `id`, `version` and `draft` are then those of the change. */
  proposal?: ProposalText;
}

export async function openPage(id: string): Promise<Opened | undefined> {
  const page = await maybe(ask<PageText>('GET', `/pages/${id}`));
  const draft = !page || page.draft ? await maybe(ask<DraftText>('GET', `/pages/${id}/draft`)) : undefined;
  const from = draft ?? page;
  return from && { id, team: from.team, title: (page ?? from).title, visibility: from.visibility, version: from.version ?? 0, allowed: from.allowed, page, draft };
}

export async function openProposal(id: string): Promise<Opened | undefined> {
  const proposal = await maybe(ask<ProposalText>('GET', `/proposals/${id}`));
  if (!proposal) return undefined;
  const { page, team, title, visibility, version, saved, text } = proposal, allowed: Action[] = proposal.allowed.includes('edit') ? ['editDraft'] : [];
  return { id, team, title, visibility, version, allowed, draft: { page, team, visibility, version, saved, allowed, ...text }, proposal };
}

/** Opens a page, and opens it again when `view`, the person or the page changes. */
export function usePage(id: string | undefined, view: string) {
  const { visit, saving } = useApp();
  const [found, setFound] = useState<{ key?: string; opened?: Opened; problem?: string }>({});
  const key = `${view} ${id} ${visit}`, now = useRef(key);
  now.current = key;
  const reload = useCallback(async () => {
    if (id === undefined) return;
    await saving.get(id);
    try { const opened = await (view.startsWith('change') ? openProposal : openPage)(id); if (now.current === key) setFound({ key, opened }); } catch (e) { if (now.current === key) setFound({ key, problem: messageOf(e) }); }
  }, [id, key, saving, view]);
  useEffect(() => { void reload(); }, [reload]);
  const ours = found.key === key ? found : {};
  return { status: id === undefined || ours.opened ? 'ready' as const : ours.problem ? 'failed' as const : ours.key ? 'missing' as const : 'loading' as const, opened: ours.opened, problem: ours.problem, reload };
}

const named = (title: string) => title.replace(/\s+/g, ' ').trim() || 'Untitled';
const same = (a: Words, b: Words) => named(a.title) === named(b.title) && a.body === b.body;
/** How long someone stops typing before the text is saved, and how long until a failed save is tried again. */
export const PAUSE = 1500, AGAIN = 10_000;
class Clash extends Error {}

/**
 * Keeps a draft on the server while someone writes. A save names the version it started from. When the server has a newer
 * one with other words, both texts are kept and the writer chooses: nothing is overwritten without a decision.
 */
export function useDraft(opened: Opened) {
  const app = useApp(), { id, proposal } = opened, { work, saving } = app, load = proposal ? openProposal : openPage;
  const [state, setState] = useState<'saved' | 'waiting' | 'saving' | 'failed' | 'clash'>('saved');
  const [problem, setProblem] = useState<{ text: string; signIn?: boolean }>();
  const [other, setOther] = useState<Words & { version: number }>();
  /** Rises when the text changes from outside, so that the editor starts again. */
  const [round, setRound] = useState(0);
  const [words, setWords] = useState<Words>(() => { const { title, body } = work.get(id) ?? opened.draft ?? opened.page!; return { title: title === 'Untitled' ? '' : title, body }; });
  const live = useRef<{ mine: Words; base: Words; version: number; draft: boolean; saved: boolean; clash: boolean }>(undefined!);
  live.current ??= { mine: words, base: work.get(id)?.base ?? opened.draft ?? opened.page!, version: work.get(id)?.version ?? opened.version, draft: !!opened.draft, saved: false, clash: false };
  const now = live.current, timer = useRef(0), open = useRef(true);
  const later = (wait: number) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(), wait); };

  /** The server has another version. When its words are the ones we know, only the number is new, and saving can go on. */
  async function catchUp() {
    const latest = await load(id), text = latest?.draft ?? latest?.page;
    if (!latest || !text || !latest.allowed.includes('editDraft')) throw new Error('gone');
    now.draft = !!latest.draft;
    if (same(text, now.base) || same(text, now.mine)) { now.version = latest.version; now.base = { title: text.title, body: text.body }; return; }
    now.clash = true;
    setOther({ title: text.title, body: text.body, version: latest.version });
    setState('clash');
    throw new Clash();
  }

  /** Saves until the server has what is on the screen. Answers whether it does. */
  async function save(): Promise<boolean> {
    window.clearTimeout(timer.current);
    const under = saving.get(id);
    if (under) return await under && (same(now.mine, now.base) || save());
    if (same(now.mine, now.base)) { work.delete(id); if (!now.clash) setState('saved'); return true; }
    if (now.clash) return false;
    const run = (async () => {
      setState('saving');
      try {
        for (let tries = 0; !same(now.mine, now.base);) {
          const sent = { title: named(now.mine.title), body: now.mine.body };
          try {
            now.version = (await ask<{ version: number }>('PUT', proposal ? `/proposals/${id}` : `/pages/${id}/draft`, { version: now.version, ...sent })).version;
            Object.assign(now, { base: sent, draft: true, saved: true });
          } catch (e) {
            if ((e as { status?: number }).status !== 409 || ++tries > 3) throw e;
            await catchUp();
          }
        }
        work.delete(id);
        setState('saved');
        setProblem(undefined);
        return true;
      } catch (e) {
        if (e instanceof Clash) { if (!open.current) app.notify('Someone else changed this page too. Open it again to choose which text to keep.'); return false; }
        const status = (e as { status?: number }).status;
        const gone = status === 404 || status === 403 || (e as Error).message === 'gone';
        setState('failed');
        setProblem({ text: gone ? 'This page can no longer be changed by you, or it was moved to the trash. Copy your text to keep it.' : status === 401 ? 'You are signed out, so your last changes are not saved.' : `Not saved: ${messageOf(e)}`, signIn: status === 401 });
        if (!open.current) app.notify('Your last changes to this page are not saved. Open it again before you close this tab.');
        else if (status === 0 || status === 500) later(AGAIN);
        return false;
      }
    })();
    saving.set(id, run);
    try { return await run; } finally { saving.delete(id); }
  }

  const change = (title: string, body: string) => {
    now.mine = { title, body };
    setWords(now.mine);
    if (same(now.mine, now.base)) work.delete(id); else work.set(id, { ...now.mine, base: now.base, version: now.version });
    if (now.clash) return;
    if (!saving.has(id)) setState('waiting');
    later(PAUSE);
  };
  const show = (text: Words) => { now.mine = text; setWords({ title: text.title === 'Untitled' ? '' : text.title, body: text.body }); setRound((n) => n + 1); };
  const choose = (mine: boolean) => {
    if (!other) return;
    Object.assign(now, { version: other.version, base: { title: other.title, body: other.body }, clash: false });
    setOther(undefined);
    if (!mine) { work.delete(id); show(now.base); setState('saved'); } else void save();
    focusSoon('#title', true);
  };
  /** Sends a change that names the version. When only the number moved on, it is sent once more. */
  const send = async (change: () => Promise<unknown>) => {
    try { await change(); } catch (e) {
      if ((e as { status?: number }).status !== 409) throw e;
      await catchUp().catch((x) => { throw x instanceof Clash ? new Clash('Someone else changed this page just now. Close this window and choose which text to keep.') : e; });
      await change();
    }
    now.saved = true;
  };
  /** Goes back to the published text. */
  const discard = async () => {
    window.clearTimeout(timer.current);
    await saving.get(id);
    if (now.draft) await send(() => ask('DELETE', `/pages/${id}/draft`, { version: now.version }));
    const fresh = await load(id), page = fresh?.page;
    if (!fresh || !page) throw new Failed('This page can no longer be opened.', 404);
    Object.assign(now, { version: fresh.version, base: { title: page.title, body: page.body }, draft: false, clash: false });
    work.delete(id);
    setOther(undefined); setProblem(undefined); setState('saved');
    show(now.base);
  };
  const publish = async (visibility: Visibility) => {
    if (!await save()) throw new Clash('Your text is not saved yet. Close this window to see why.');
    await send(() => ask('POST', `/pages/${id}/publish`, { version: now.version, visibility }));
  };
  /** Shows a suggested change to the people who can edit or review the page. */
  const sendOff = async (note: string) => {
    if (!await save()) throw new Clash('Your text is not saved yet. Close this window to see why.');
    await send(() => ask('POST', `/proposals/${id}/send`, { version: now.version, note }));
  };

  useEffect(() => {
    open.current = true;
    if (work.has(id)) void save();
    const hide = () => { if (document.visibilityState === 'hidden') void save(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      open.current = false;
      document.removeEventListener('visibilitychange', hide);
      void save().then(() => { if (now.saved) void app.reload(); });
    };
  }, []);

  return { ...words, state, problem, other, round, hasDraft: now.draft, unsaved: () => !same(now.mine, now.base), change, save, choose, discard, publish, sendOff, restart: () => setRound((n) => n + 1) };
}
/** What to tell someone about a change that failed. */
export const reasonOf = (e: unknown) => (e instanceof Clash ? e.message : messageOf(e));
