import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sampleApis } from './api-sample';
import { templates, type Template } from './blocks';
import { parseSpec, type Api } from './openapi';
import { me, pages as samplePages, teams as sampleTeams, type Page, type Role, type Team, type Visibility } from './sample';

/** Hash routes keep the preview on one static file. Real paths (`/d/<team>`) come with OFF-146. */
export type Route = { view: 'home' | 'graph' | 'drafts' | 'missing' } | { view: 'site' | 'page' | 'edit' | 'team-apis' | 'reference' | 'operation'; id: string };

export function parseRoute(hash: string): Route {
  const found = /^#(d|p|e|a|apis|api)-([a-z0-9-]+)$/.exec(hash);
  if (found) return { view: ({ d: 'site', p: 'page', e: 'edit', a: 'operation', apis: 'team-apis', api: 'reference' } as const)[found[1] as 'd' | 'p' | 'e' | 'a' | 'apis' | 'api'], id: found[2] };
  return { view: (['graph', 'drafts'] as const).find((view) => hash === `#${view}`) ?? (/^#(?!home$|h-)./.test(hash) ? 'missing' : 'home') };
}
/** Puts focus somewhere useful when the control that had it has gone. */
export const focusSoon = (selector: string, always = false) => requestAnimationFrame(() => {
  if (!always && document.activeElement && document.activeElement !== document.body) return;
  const el = document.querySelector<HTMLElement>(selector);
  if (el && el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.tabIndex = -1;
  el?.focus({ preventScroll: !always });
});
export const HEADING = '#title, #main h1';
export const go = (hash: string) => { window.location.hash = hash; };

export const levels: Record<Visibility, { label: string; about: string }> = {
  public: { label: 'Public', about: 'Anyone on the internet' },
  company: { label: 'Company', about: 'Everyone who works here' },
  team: { label: 'Team', about: 'Members of this team' },
  private: { label: 'Private', about: 'You and people you share with' },
};

/** An API belongs to one team and is read by the same rules as a page. */
export interface TeamApi extends Api { team: string; visibility: Visibility; author: string; shares?: string[] }

export const startApis: TeamApi[] = sampleApis.map(({ spec, id, ...access }) => ({ ...parseSpec(spec, id), ...access }));

/** Reads a specification into a team's API section, or explains why it may not. */
export function newApi(source: string, id: string, team: Team, visibility: Visibility): TeamApi {
  if (!writes(team.role)) throw new Error(`Only owners and editors of ${team.name} can add an API to it.`);
  if (!canPublish(visibility, team)) throw new Error('Only a team owner can make an API public.');
  return { ...parseSpec(source, id), team: team.id, visibility, author: me };
}

function useStore() {
  const [allApis, setApis] = useState<TeamApi[]>(startApis);
  /** Search text while the palette is open. */
  const [find, setFind] = useState<string>();
  /** Team preselected while the template picker is open. */
  const [creating, setCreating] = useState<string>();
  const [all, setPages] = useState<Page[]>(samplePages);
  const [teams, setTeams] = useState<Team[]>(sampleTeams);
  const [toast, setToast] = useState<{ text: string; undo?: () => void }>();
  /** Unpublished edits to published pages, kept when you leave the editor. */
  const [work, setWork] = useState<Record<string, { title: string; body: string }>>({});
  const timer = useRef(0);
  const notify = useCallback((text: string, undo?: () => void) => {
    window.clearTimeout(timer.current);
    setToast({ text, undo });
    timer.current = window.setTimeout(() => setToast(undefined), undo ? 12000 : 4000);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const changePage = useCallback((id: string, change: Partial<Page>) =>
    setPages((all) => all.map((page) => (page.id === id ? { ...page, ...change } : page))), []);
  const changeTeam = useCallback((id: string, change: Partial<Team>) =>
    setTeams((all) => all.map((team) => (team.id === id ? { ...team, ...change } : team))), []);
  const keep = useCallback((id: string, edit?: { title: string; body: string }) =>
    setWork(({ [id]: _, ...rest }) => (edit ? { ...rest, [id]: edit } : rest)), []);
  const publish = useCallback((id: string, body: string, title: string, visibility?: Visibility) => {
    keep(id);
    setPages((all) => all.map((page) => page.id !== id ? page : {
      ...page, body, title, updated: 'Just now', draftFrom: undefined, visibility: visibility ?? page.visibility,
      history: [
        { by: me, when: 'Just now', note: page.draftFrom ? 'Published the draft' : 'Edited the page' },
        ...(page.history ?? [{ by: page.author, when: page.updated, note: 'Earlier version' }]).map((v, i) => (i === 0 && !v.body ? { ...v, body: page.body } : v)),
      ],
    }));
  }, [keep]);
  const create = useCallback((team: string, template: Template = templates[0]) => {
    const id = `new-${Date.now().toString(36)}`;
    setPages((all) => [...all, { id, team, title: template.title.trim() || 'Untitled', visibility: 'private', author: me, updated: 'Just now', body: template.body, draftFrom: 'you' }]);
    go(`#e-${id}`);
  }, []);
  const discard = useCallback((page: Page) => {
    setPages((all) => all.filter((x) => x.id !== page.id));
    notify('Draft discarded', () => { setPages((all) => [...all, page]); notify('Draft restored'); go(`#p-${page.id}`); });
  }, [notify]);

  const addApi = useCallback((source: string, team: Team, visibility: Visibility) => {
    const api = newApi(source, `import-${Date.now().toString(36)}`, team, visibility);
    setApis((all) => [...all, api]);
    return api;
  }, []);
  const changeApi = useCallback((id: string, change: Pick<TeamApi, 'visibility' | 'shares'>) =>
    setApis((all) => all.map((api) => (api.id === id ? { ...api, ...change } : api))), []);
  const removeApi = useCallback((api: TeamApi) => {
    setApis((all) => all.filter((x) => x.id !== api.id));
    go(`#apis-${api.team}`);
    notify(`${api.title} removed`, () => { setApis((all) => [...all, api]); notify('API restored'); go(`#api-${api.id}`); });
  }, [notify]);

  return useMemo(() => {
    const team = (id: string) => teams.find((t) => t.id === id)!;
    // Everything on screen starts from this list, so a hidden page is missing from every view.
    const pages = all.filter((page) => canRead(page, team(page.team).role));
    const published = pages.filter((page) => !page.draftFrom);
    const apis = allApis.filter((api) => canRead(api, team(api.team).role));
    return {
      pages, published, drafts: pages.filter((page) => page.draftFrom), teams, toast, notify, changePage, changeTeam, publish, create, discard, work, keep, apis, addApi, changeApi, removeApi, find, setFind, creating, setCreating, team,
      byTitle: (title: string) => published.find((page) => page.title.toLowerCase() === title.toLowerCase()),
    };
  }, [all, teams, toast, notify, changePage, changeTeam, publish, create, discard, work, keep, allApis, addApi, changeApi, removeApi, find, creating]);
}

const Store = createContext<ReturnType<typeof useStore> | null>(null);
export const StoreProvider = ({ children }: { children: ReactNode }) => <Store.Provider value={useStore()}>{children}</Store.Provider>;
export const useApp = () => useContext(Store)!;

/** These mirror decision 0003 for display only. The server decides. */
export const writes = (role: Role) => role === 'owner' || role === 'editor';
/** Company and public pages are open to every member. Team pages need a role there; private pages are the author's. A share adds a reader. */
type Access = Pick<Page, 'visibility' | 'author' | 'shares'>;
export const canRead = (page: Access, role: Role, who = me) =>
  page.visibility === 'public' || page.visibility === 'company' || !!page.shares?.includes(who)
  || (page.visibility === 'team' ? role !== 'none' : page.author === who);
export const canEdit = (page: Access, team: Team) => writes(team.role) && (page.visibility !== 'private' || page.author === me);
export const canPublish = (level: Visibility, team: Team) => level !== 'public' || team.role === 'owner';
