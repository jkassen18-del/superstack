import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sampleSpec } from './api-sample';
import { templates, type Template } from './blocks';
import { parseSpec, type Api } from './openapi';
import { me, pages as samplePages, teams as sampleTeams, type Page, type Team, type Visibility } from './sample';

/** Hash routes keep the preview on one static file. Real paths (`/d/<team>`) come with OFF-146. */
export type Route = { view: 'home' | 'graph' | 'drafts' | 'api' } | { view: 'site' | 'page' | 'edit' | 'operation'; id: string };

export function parseRoute(hash: string): Route {
  const found = /^#(d|p|e|a)-([a-z0-9-]+)$/.exec(hash);
  if (found) return { view: ({ d: 'site', p: 'page', e: 'edit', a: 'operation' } as const)[found[1] as 'd' | 'p' | 'e' | 'a'], id: found[2] };
  return { view: (['graph', 'drafts', 'api'] as const).find((view) => hash === `#${view}`) ?? 'home' };
}
export const go = (hash: string) => { window.location.hash = hash; };

export const levels: Record<Visibility, { label: string; about: string }> = {
  public: { label: 'Public', about: 'Anyone on the internet' },
  company: { label: 'Company', about: 'Everyone who works here' },
  team: { label: 'Team', about: 'Members of this team' },
  private: { label: 'Private', about: 'You and people you share with' },
};

const sampleApi = parseSpec(sampleSpec, 'superstack');

function useStore() {
  const [apis, setApis] = useState<Api[]>([sampleApi]);
  /** Search text while the palette is open. */
  const [find, setFind] = useState<string>();
  /** Team preselected while the template picker is open. */
  const [creating, setCreating] = useState<string>();
  const [pages, setPages] = useState<Page[]>(samplePages);
  const [teams, setTeams] = useState<Team[]>(sampleTeams);
  const [toast, setToast] = useState('');
  const timer = useRef(0);
  const notify = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    setToast(text);
    timer.current = window.setTimeout(() => setToast(''), 4000);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const changePage = useCallback((id: string, change: Partial<Page>) =>
    setPages((all) => all.map((page) => (page.id === id ? { ...page, ...change } : page))), []);
  const changeTeam = useCallback((id: string, change: Partial<Team>) =>
    setTeams((all) => all.map((team) => (team.id === id ? { ...team, ...change } : team))), []);
  const publish = useCallback((id: string, body: string, title: string, visibility?: Visibility) =>
    setPages((all) => all.map((page) => page.id !== id ? page : {
      ...page, body, title, updated: 'Just now', draftFrom: undefined, visibility: visibility ?? page.visibility,
      history: [
        { by: me, when: 'Just now', note: page.draftFrom ? 'Published the draft' : 'Edited the page' },
        ...(page.history ?? [{ by: page.author, when: page.updated, note: 'Earlier version' }]).map((v, i) => (i === 0 && !v.body ? { ...v, body: page.body } : v)),
      ],
    })), []);
  const create = useCallback((team: string, template: Template = templates[0]) => {
    const id = `new-${Date.now().toString(36)}`;
    setPages((all) => [...all, { id, team, title: template.title.trim() || 'Untitled', visibility: 'private', author: me, updated: 'Just now', body: template.body, draftFrom: 'you' }]);
    go(`#e-${id}`);
  }, []);
  const remove = useCallback((id: string) => setPages((all) => all.filter((page) => page.id !== id)), []);

  const addApi = useCallback((source: string) => {
    const api = parseSpec(source, `import-${Date.now().toString(36)}`);
    setApis((all) => [...all, api]);
    return api;
  }, []);

  return useMemo(() => {
    const published = pages.filter((page) => !page.draftFrom);
    return {
      pages, published, drafts: pages.filter((page) => page.draftFrom), teams, toast, notify, changePage, changeTeam, publish, create, remove, apis, addApi, find, setFind, creating, setCreating,
      team: (id: string) => teams.find((t) => t.id === id)!,
      byTitle: (title: string) => published.find((page) => page.title.toLowerCase() === title.toLowerCase()),
    };
  }, [pages, teams, toast, notify, changePage, changeTeam, publish, create, remove, apis, addApi, find, creating]);
}

const Store = createContext<ReturnType<typeof useStore> | null>(null);
export const StoreProvider = ({ children }: { children: ReactNode }) => <Store.Provider value={useStore()}>{children}</Store.Provider>;
export const useApp = () => useContext(Store)!;

/** Mirrors decision 0003 for display only. The server decides. */
export const canEdit = (page: Page, team: Team) => (page.visibility === 'private' ? page.author === me : team.role !== 'viewer');
export const canPublish = (level: Visibility, team: Team) => level !== 'public' || team.role === 'owner';
