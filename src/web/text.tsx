import type { SyntheticEvent } from 'react';
import type { PageLinks } from '../shared/answers';
import { nameOf } from '../shared/plain';
import { Embedded } from './Embedded';
import { Endpoint } from './endpoints';
import { Markdown, type LinkRenderer } from './markdown';
import { tone, useApp } from './state';

/** Moves a link preview left so it never leaves the text column. */
function keepInside(e: SyntheticEvent<HTMLElement>) {
  const el = e.currentTarget, column = el.closest('.doc');
  if (!column) return;
  const room = column.getBoundingClientRect().right - el.getClientRects()[0].left - 270;
  el.style.setProperty('--shift', `${Math.min(0, room)}px`);
}

/** Shows page text. `from` is the team of the page, and `known` is where its published links lead. */
export function useDoc(from: string, known?: PageLinks['to']) {
  const { byTitle, team } = useApp();
  const link: LinkRenderer = (title, label, key) => {
    const to = known?.find((x) => x.name === nameOf(title)) ?? byTitle(title, from);
    if (!to) return <span key={key} className="unlinked" title="This page does not exist, or you cannot open it">{label}</span>;
    return (
      <span key={key} className="wiki" style={tone(team(to.team).color)} onPointerEnter={keepInside} onFocus={keepInside}>
        <a href={`/p/${to.id}`}>{label}</a>
        <span className="peek" aria-hidden="true"><strong>{to.title}</strong><small>{team(to.team).name}</small></span>
      </span>
    );
  };
  return (body: string) => <Markdown body={body} link={link} embed={(kind, value) => (kind === 'api' ? <Endpoint value={value} home={from} /> : <Embedded kind={kind} value={value} />)} />;
}
