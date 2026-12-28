import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { News, PageLine, ProposalLine, TeamLine } from '../shared/answers';
import { nameOf } from '../shared/plain';
import type { Role, Visibility } from '../shared/policy';
import { go } from './address';
import { ask, Failed, messageOf } from './api';
import { templates, type Template } from './blocks';

/** Puts focus somewhere useful when the control that had it has gone. */
export const focusSoon = (selector: string, always = false) => requestAnimationFrame(() => {
  if (!always && document.activeElement && document.activeElement !== document.body) return;
  const el = document.querySelector<HTMLElement>(selector);
  if (el && el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.tabIndex = -1;
  el?.focus({ preventScroll: !always });
});
export const HEADING = '#title, #main h1';

export const levels: Record<Visibility, { label: string; about: string }> = {
  public: { label: 'Public', about: 'Anyone on the internet' },
  company: { label: 'Company', about: 'Everyone who works here' },
  team: { label: 'Team', about: 'Members of this team' },
  private: { label: 'Private', about: 'You and people you share with' },
};
/** The colour of a team, for everything inside. */
export const tone = (color: string) => ({ '--team': color }) as CSSProperties;
export const writes = (role: Role | null) => role === 'owner' || role === 'editor';

/** A time from the server, as a person would say it. */
export function when(time: string, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(time)) / 60_000), some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (Number.isNaN(minutes)) return '';
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return some(minutes, 'minute');
  if (minutes < 24 * 60) return some(Math.floor(minutes / 60), 'hour');
  const date = new Date(time);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(date.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
}

export interface Me { id: string; name: string; email: string | null; kind: 'member' | 'guest'; admin: boolean }
export interface Words { title: string; body: string }
/** Text that the server does not have yet, and what it was based on. */
export interface Kept extends Words { version: number; base: Words }

/** Most pages kept in the menu. The server searches all of them. */
export const MOST_PAGES = 1000;
const STEP = 100;
async function every(list: 'published' | 'drafts') {
  const all: PageLine[] = [];
  for (;;) {
    const last = all.at(-1), { pages } = await ask<{ pages: PageLine[] }>('GET', `/pages?list=${list}&limit=${STEP}${last ? `&updated=${encodeURIComponent(last.updated)}&after=${last.id}` : ''}`);
    all.push(...pages);
    if (pages.length < STEP || all.length >= MOST_PAGES) return all;
  }
}

/** A team, and the page that a new one goes under. */
export interface Spot { team: string; parent?: { id: string; title: string } }

interface Data { person: Me | null; teams: TeamLine[]; published: PageLine[]; drafts: PageLine[] }
const UNKNOWN: TeamLine = { id: '', name: 'Another team', about: '', color: '#1f5eff', banner: 'plain', role: null };

function useStore() {
  const [data, setData] = useState<Data>({ person: null, teams: [], published: [], drafts: [] });
  /** `off`: this site has no database or sign-in yet. */
  const [status, setStatus] = useState<'loading' | 'ready' | 'off' | 'closed' | 'failed'>('loading');
  const [problem, setProblem] = useState('');
  /** Rises when another person signs in, or someone signs out, so that open pages load again. */
  const [visit, setVisit] = useState(0);
  /** How much is new on the pages that this person watches. */
  const [fresh, setFresh] = useState(0);
  /** Suggested changes: this person's own, and those that wait for them. */
  const [proposals, setProposals] = useState<ProposalLine[]>([]);
  /** Search text while the palette is open. */
  const [find, setFind] = useState<string>();
  /** Where the new page goes, while the template picker is open. */
  const [creating, setCreating] = useState<Spot>();
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } }>();
  const timer = useRef(0), round = useRef(0), owner = useRef<string>(undefined), seen = useRef<string | null>(undefined);
  /** The last place that was not the sign-in screen. */
  const last = useRef('/');
  /** Text that is not saved yet, by page. It stays here when someone leaves the editor, never on the device. */
  const work = useRef(new Map<string, Kept>()).current;
  /** Saves under way, by page. Whoever opens the page waits for them. */
  const saving = useRef(new Map<string, Promise<boolean>>()).current;

  const notify = useCallback((text: string, action?: { label: string; run: () => void }) => {
    window.clearTimeout(timer.current);
    setToast({ text, action });
    timer.current = window.setTimeout(() => setToast(undefined), action ? 12000 : 4000);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const reload = useCallback(async () => {
    const mine = ++round.current;
    try {
      const [{ person }, { teams }, published, drafts] = await Promise.all([ask<{ person: Me | null }>('GET', '/session'), ask<{ teams: TeamLine[] }>('GET', '/teams'), every('published'), every('drafts')]);
      if (mine !== round.current) return;
      const id = person?.id ?? null;
      // Text that one person typed is never shown to the next.
      if (id && owner.current && owner.current !== id) work.clear();
      if (id) owner.current = id;
      if (seen.current !== undefined && seen.current !== id) setVisit((n) => n + 1);
      seen.current = id;
      setData({ person, teams, published, drafts });
      setStatus('ready');
      // Not needed to show anything else, so nothing waits for it.
      if (person?.kind !== 'member') { setFresh(0); setProposals([]); return; }
      const [{ news }, { proposals }] = await Promise.all([ask<{ news: News[] }>('GET', '/news').catch(() => ({ news: [] })), ask<{ proposals: ProposalLine[] }>('GET', '/proposals').catch(() => ({ proposals: [] }))]);
      if (mine !== round.current) return;
      setFresh(news.filter((x) => x.fresh).length);
      setProposals(proposals);
    } catch (e) {
      if (mine !== round.current) return;
      setProblem(messageOf(e));
      setStatus((was) => (was === 'ready' ? was : e instanceof Failed && e.status === 404 ? 'off' : e instanceof Failed && e.code === 'closed' ? 'closed' : 'failed'));
    }
  }, [work]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    let last = Date.now();
    // Others write too, so the lists load again when someone comes back to the tab.
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 60_000) { last = Date.now(); void reload(); } };
    const leave = (e: BeforeUnloadEvent) => { if (work.size) e.preventDefault(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('beforeunload', leave);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('beforeunload', leave); };
  }, [reload, work]);

  /** Runs a change and says why when it fails. Answers whether it worked. */
  const attempt = useCallback(async (change: () => Promise<unknown>) => {
    try { await change(); return true; } catch (e) {
      if (!(e instanceof Failed)) console.error(e);
      notify(messageOf(e), e instanceof Failed && e.status === 401 ? { label: 'Sign in', run: () => go('/sign-in') } : undefined);
      return false;
    }
  }, [notify]);
  const create = useCallback(({ team, parent }: Spot, template: Template = templates[0]) => attempt(async () => {
    const { id } = await ask<{ id: string }>('POST', '/pages', { team, title: template.title.trim() || 'Untitled', body: template.body, parent: parent?.id });
    void reload();
    go(`/e/${id}`);
  }), [attempt, reload]);
  /** Notes on the server what this person has seen. When that fails, it stays new. */
  const sawNews = useCallback(async (at: string) => { try { await ask('POST', '/news/seen', { at }); setFresh(0); } catch { /* Shown again next time. */ } }, []);
  /** Before signing out: nothing that was typed stays behind. */
  const forget = useCallback(() => { work.clear(); owner.current = undefined; }, [work]);

  return useMemo(() => {
    const byId = new Map(data.teams.map((t) => [t.id, t])), byTitle = new Map([...data.published].reverse().flatMap((page) => { const name = nameOf(page.title); return [[name, page], [`${page.team}/${name}`, page]] as const; }));
    return {
      ...data, fresh, sawNews, proposals,
      /** What someone else sent for review, and what came back to this person. */
      waiting: proposals.filter((x) => (x.by === data.person?.id ? x.state === 'returned' : x.state === 'open')),
      status, problem, visit, reload, notify, toast, setToast, attempt, create, forget, work, saving, last, find, setFind, creating, setCreating,
      team: (id: string) => byId.get(id) ?? { ...UNKNOWN, id },
      /** The page a link leads to: first one of the same team, as on the server. */
      byTitle: (title: string, team?: string) => byTitle.get(`${team}/${nameOf(title)}`) ?? byTitle.get(nameOf(title)),
    };
  }, [data, fresh, proposals, sawNews, status, problem, visit, reload, notify, toast, attempt, create, forget, work, saving, find, creating]);
}

const Store = createContext<ReturnType<typeof useStore> | null>(null);
export const StoreProvider = ({ children }: { children: ReactNode }) => <Store.Provider value={useStore()}>{children}</Store.Provider>;
export const useApp = () => useContext(Store)!;

/** Reads one address of the API while a part of the screen is open. `undefined` as the path reads nothing. */
export function useAnswer<T>(path: string | undefined) {
  // What one person was allowed to read is never shown to the next, so an answer belongs to the visit too.
  const { visit } = useApp(), key = path === undefined ? undefined : `${visit} ${path}`;
  const [found, setFound] = useState<{ key?: string; value?: T; problem?: string; status?: number }>({}), [turn, setTurn] = useState(0);
  useEffect(() => {
    let open = true;
    if (path !== undefined) void ask<T>('GET', path).then((value) => { if (open) setFound({ key, value }); }, (e) => { if (open) setFound({ key, problem: messageOf(e), status: e instanceof Failed ? e.status : undefined }); });
    return () => { open = false; };
  }, [path, key, turn]);
  return { ...(found.key === key ? found : {}), again: useCallback(() => setTurn((n) => n + 1), []) };
}
