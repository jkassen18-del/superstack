import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { go } from './address';
import { sampleApis } from './api-sample';
import { templates, type Template } from './blocks';
import { parseSpec, type Api } from './openapi';
import { me, pages as samplePages, teams as sampleTeams, type Page, type Role, type Team, type Visibility } from './sample';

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

/** An API belongs to one team and is read by the same rules as a page. */
export interface TeamApi extends Api { team: string; visibility: Visibility; author: string; shares?: string[] }

export const startApis: TeamApi[] = sampleApis.map(({ spec, id, ...access }) => ({ ...parseSpec(spec, id), ...access }));

/** Reads a specification into a team's API section, or explains why it may not. */
export function newApi(source: string, id: string, team: Team, visibility: Visibility): TeamApi {
  if (!writes(team.role)) throw new Error(`Only owners and editors of ${team.name} can add an API to it.`);
  if (!canPublish(visibility, team)) throw new Error('Only a team owner can make an API public.');
  return { ...parseSpec(source, id), team: team.id, visibility, author: me };
}

/** Who may share, change or remove an API: the people who could publish it at its present level. */
export const managesApi = (api: TeamApi, team: Team) => canEdit(api, team) && canPublish(api.visibility, team);

/** The API after a change of access, or the reason it is refused. The rules are those for a page. */
export function apiAccess(api: TeamApi, team: Team, { visibility, shares }: Pick<TeamApi, 'visibility' | 'shares'>): TeamApi {
  if (!managesApi(api, team)) throw new Error(`You cannot change who reads ${api.title}.`);
  if (!canPublish(visibility, team)) throw new Error('Only a team owner can make an API public.');
  if (visibility === 'private' && api.visibility !== 'private' && api.author !== me) throw new Error('Only the author can make an API private.');
  return { ...api, visibility, shares };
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
  /** What is true now, for checks made when an action runs and not when its button was drawn. */
  const now = useRef({ apis: allApis, teams });
  now.current = { apis: allApis, teams };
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
      // Making a page private removes everyone it was shared with (decision 0003).
      shares: visibility === 'private' && page.visibility !== 'private' ? undefined : page.shares,
      history: [
        { by: me, when: 'Just now', note: page.draftFrom ? 'Published the draft' : 'Edited the page' },
        ...(page.history ?? [{ by: page.author, when: page.updated, note: 'Earlier version' }]).map((v, i) => (i === 0 && !v.body ? { ...v, body: page.body } : v)),
      ],
    }));
  }, [keep]);
  const create = useCallback((team: string, template: Template = templates[0]) => {
    const id = `new-${Date.now().toString(36)}`;
    setPages((all) => [...all, { id, team, title: template.title.trim() || 'Untitled', visibility: 'private', author: me, updated: 'Just now', body: template.body, draftFrom: 'you' }]);
    go(`/e/${id}`);
  }, []);
  const discard = useCallback((page: Page) => {
    setPages((all) => all.filter((x) => x.id !== page.id));
    notify('Draft discarded', () => { setPages((all) => [...all, page]); notify('Draft restored'); go(`/p/${page.id}`); });
  }, [notify]);

  const addApi = useCallback((source: string, team: Team, visibility: Visibility) => {
    const api = newApi(source, `import-${Date.now().toString(36)}`, now.current.teams.find((t) => t.id === team.id)!, visibility);
    setApis((all) => [...all, api]);
    return api;
  }, []);
  /** Changes and removals check access themselves, whatever the screen shows. They answer whether it was allowed. */
  const changeApi = useCallback((id: string, change: Pick<TeamApi, 'visibility' | 'shares'>) => {
    const { apis, teams } = now.current, api = apis.find((x) => x.id === id);
    if (!api) return false;
    try {
      const next = apiAccess(api, teams.find((t) => t.id === api.team)!, change);
      setApis((all) => all.map((x) => (x.id === id ? next : x)));
      return true;
    } catch (e) { notify((e as Error).message); return false; }
  }, [notify]);
  const removeApi = useCallback((id: string) => {
    const allowed = (api: TeamApi) => managesApi(api, now.current.teams.find((t) => t.id === api.team)!);
    const api = now.current.apis.find((x) => x.id === id);
    if (!api) return false;
    if (!allowed(api)) { notify(`You cannot remove ${api.title}.`); return false; }
    setApis((all) => all.filter((x) => x.id !== id));
    go(`/apis/${api.team}`);
    notify(`${api.title} removed`, () => {
      if (!allowed(api)) return notify(`You can no longer restore ${api.title}.`);
      setApis((all) => (all.some((x) => x.id === id) ? all : [...all, api]));
      notify('API restored');
      go(`/reference/${id}`);
    });
    return true;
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
