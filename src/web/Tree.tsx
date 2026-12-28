import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Branch, PageLine } from '../shared/answers';
import { ask } from './api';
import { Actions, Dialog } from './dialogs';
import { Icon } from './icons';
import { useAnswer, useApp } from './state';

export interface Leaf extends PageLine { under: Leaf[]; above?: Leaf }

/** Joins the pages of a team into a tree. Pages that the order does not name yet, such as a new one, come last. */
export function grow(pages: PageLine[], order: Branch[]): { top: Leaf[]; byId: Map<string, Leaf> } {
  const byId = new Map(pages.map((page): [string, Leaf] => [page.id, { ...page, under: [] }])), top: Leaf[] = [];
  const named = new Set(order.map((x) => x.id));
  for (const { id, parent } of [...order, ...pages.filter((x) => !named.has(x.id))] as Branch[]) {
    const leaf = byId.get(id), above = parent ? byId.get(parent) : undefined;
    if (!leaf) continue;
    leaf.above = above;
    (above?.under ?? top).push(leaf);
  }
  return { top, byId };
}
export const pathOf = (leaf?: Leaf): Leaf[] => (leaf ? [...pathOf(leaf.above), leaf] : []);
/** The tree as lines with a depth, without `not` and what is under it. */
const flat = (list: Leaf[], depth = 0, not?: string): { leaf: Leaf; depth: number }[] => list.flatMap((leaf) => (leaf.id === not ? [] : [{ leaf, depth }, ...flat(leaf.under, depth + 1, not)]));

const Context = createContext<{ top: Leaf[]; byId: Map<string, Leaf>; again: () => void }>({ top: [], byId: new Map(), again: () => {} });
export const useTree = () => useContext(Context);
/** The tree of the team that is open. It loads again when the pages change. */
export function TreeProvider({ team, children }: { team?: string; children: ReactNode }) {
  const { published, visit } = useApp(), { value, again } = useAnswer<{ pages: Branch[] }>(team && `/teams/${team}/tree`);
  useEffect(() => { again(); }, [published, visit, again]);
  const tree = useMemo(() => ({ ...grow(published.filter((x) => x.team === team), value?.pages ?? []), again }), [published, team, value, again]);
  return <Context.Provider value={tree}>{children}</Context.Provider>;
}

/** The pages of the open team in the sidebar. The way to the open page is always unfolded. */
export function SideTree({ open }: { open?: string }) {
  const { top, byId } = useTree(), [chosen, setChosen] = useState<Record<string, boolean>>({});
  const way = new Set(pathOf(byId.get(open ?? '')).map((x) => x.id));
  const list = (leaves: Leaf[]) => <ul>{leaves.map((x) => {
    const shown = chosen[x.id] ?? way.has(x.id);
    return (
      <li key={x.id}><div><a href={`/p/${x.id}`} aria-current={x.id === open ? 'page' : undefined}><span>{x.title}</span>{x.visibility === 'private' && <Icon name="private" size={13} />}</a>
        {!!x.under.length && <button className="fold" aria-expanded={shown} aria-label={`Pages under ${x.title}`} onClick={() => setChosen({ ...chosen, [x.id]: !shown })}><Icon name="chevron" size={13} /></button>}</div>
        {shown && !!x.under.length && list(x.under)}</li>
    );
  })}</ul>;
  return top.length ? list(top) : null;
}

/** Puts a page somewhere else in its team, without dragging, so it works with a keyboard and on a phone. */
export function MoveDialog({ page, teamName, onMoved, onClose }: { page: { id: string; title: string }; teamName: string; onMoved: () => void; onClose: () => void }) {
  const { notify } = useApp(), { top, byId } = useTree(), now = byId.get(page.id);
  const [parent, setParent] = useState(now?.above?.id ?? '');
  const beside = (parent ? byId.get(parent)?.under ?? [] : top).filter((x) => x.id !== page.id);
  const here = now ? (now.above?.under ?? top).findIndex((x) => x.id === page.id) : 0;
  const [after, setAfter] = useState<string | undefined>(now && here ? (now.above?.under ?? top)[here - 1].id : now ? '' : undefined);
  const chosen = after ?? beside.at(-1)?.id ?? '';
  return (
    <Dialog title={`Move “${page.title}”`} onClose={onClose}>
      <label className="field">Under<select data-first value={parent} onChange={(e) => { setParent(e.target.value); setAfter(undefined); }}>
        <option value="">{teamName}, at the top</option>{flat(top, 0, page.id).map(({ leaf, depth }) => <option key={leaf.id} value={leaf.id}>{'\u2003'.repeat(depth)}{leaf.title}</option>)}
      </select></label>
      <label className="field">Position<select value={chosen} onChange={(e) => setAfter(e.target.value)}>
        <option value="">First</option>{beside.map((x) => <option key={x.id} value={x.id}>After {x.title}</option>)}
      </select></label>
      <p className="hint">Its subpages move with it. Who can read a page does not change.</p>
      <Actions text="Move" busyText="Moving" onClose={onClose} run={async () => { await ask('PUT', `/pages/${page.id}/place`, { parent: parent || null, after: chosen || null }); notify('Page moved'); onClose(); onMoved(); }} />
    </Dialog>
  );
}
