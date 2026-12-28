import { useMemo, useState } from 'react';
import type { Edge, PageLine } from '../shared/answers';
import { GraphView } from './GraphView';
import { useAnswer, useApp } from './state';

/** Most pages drawn at once. More would be slow, and nobody could read them. */
export const MOST_SHOWN = 150;
const none: Edge[] = [];

/** The pages to draw: those that match, and the pages directly linked to them. The best connected ones win when there are too many. */
export function choose(pages: PageLine[], links: Edge[], team: string, words: string): { shown: PageLine[]; all: number } {
  const q = words.trim().toLowerCase(), hit = new Set(pages.filter((x) => (!team || x.team === team) && (!q || x.title.toLowerCase().includes(q))).map((x) => x.id));
  const filtered = !!team || !!q, near = new Set(filtered ? links.flatMap(({ from, to }) => [...(hit.has(from) ? [to] : []), ...(hit.has(to) ? [from] : [])]) : []);
  const degree = new Map<string, number>();
  for (const { from, to } of links) for (const id of [from, to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const all = pages.filter((x) => hit.has(x.id) || near.has(x.id)), weight = (x: PageLine) => (degree.get(x.id) ?? 0) + (filtered && hit.has(x.id) ? 1e6 : 0);
  return { shown: all.length > MOST_SHOWN ? [...all].sort((a, b) => weight(b) - weight(a)).slice(0, MOST_SHOWN) : all, all: all.length };
}

/** Every page this person can open, and the links between them. */
export function GraphScreen() {
  const { published, teams } = useApp(), { value, problem } = useAnswer<{ links: Edge[] }>('/links'), links = value?.links ?? none;
  const [team, setTeam] = useState(''), [words, setWords] = useState('');
  const { shown, all } = useMemo(() => choose(published, links, team, words), [published, links, team, words]);
  const used = teams.filter((t) => published.some((x) => x.team === t.id));
  return (
    <div className="graph-screen">
      <header><h1>Graph</h1>
        <label className="sr" htmlFor="graph-find">Find a page by title</label><input id="graph-find" className="filter" type="search" placeholder="Find a page by title" value={words} onChange={(e) => setWords(e.target.value)} />
        {used.length > 1 && <div className="teams" role="group" aria-label="Team"><button aria-pressed={!team} onClick={() => setTeam('')}>All teams</button>{used.map((t) => <button key={t.id} aria-pressed={team === t.id} onClick={() => setTeam(t.id)}><i style={{ background: t.color }} />{t.name}</button>)}</div>}
      </header>
      <p className="hint" role="status">{problem ?? (!value ? 'Loading' : all > shown.length ? `Showing the ${shown.length} best connected of ${all} pages. Choose a team or type a title to see others.` : !shown.length ? (published.length ? 'No page has this title.' : 'No page is published yet.') : !links.length ? 'No page links to another one yet. Type [[ while you write to link a page.' : `${shown.length === 1 ? '1 page' : `${shown.length} pages`}. Choose one to open it.`)}</p>
      {value && !!shown.length && <div className="graph-box"><GraphView pages={shown} links={links} teams={teams} label="Pages and the links between them" /></div>}
    </div>
  );
}
