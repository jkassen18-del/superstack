import { useEffect, useRef, useState } from 'react';
import type { EndpointLine } from '../shared/answers';
import { ask } from './api';
import { Icon } from './icons';

/** Endpoints asked for in one request, and how long its address may get. */
const MOST = 20, LONGEST = 6000;
/** How long an author stops typing before the server is asked. */
const CALM = 300;
interface Wait { team: string; link: string; done: (found: EndpointLine | null) => void; fail: (e: unknown) => void }
let waiting: Wait[] = [];

/** Asks for all endpoint blocks of a page together. */
function find(team: string, link: string): Promise<EndpointLine | null> {
  return new Promise((done, fail) => {
    if (!waiting.length) window.setTimeout(() => { const all = waiting; waiting = []; void send(all); });
    waiting.push({ team, link, done, fail });
  });
}
async function send(all: Wait[]) {
  while (all.length) {
    const { team } = all[0], some: Wait[] = [], links = new Set<string>();
    let size = 0;
    for (const x of all.filter((y) => y.team === team)) {
      const link = `&link=${encodeURIComponent(x.link)}`;
      if (!links.has(link)) { if (links.size === MOST || (links.size && size + link.length > LONGEST)) break; links.add(link); size += link.length; }
      some.push(x);
    }
    all = all.filter((x) => !some.includes(x));
    try {
      const { endpoints } = await ask<{ endpoints: (EndpointLine | null)[] }>('GET', `/endpoints/linked?team=${encodeURIComponent(team)}${[...links].join('')}`);
      const order = [...links];
      for (const x of some) x.done(endpoints[order.indexOf(`&link=${encodeURIComponent(x.link)}`)] ?? null);
    } catch (e) { for (const x of some) x.fail(e); }
  }
}

export const Method = ({ name }: { name: string }) => <span className="method" data-method={name}>{name}</span>;

/** `GET /claims`, or `GET /claims in <api>` for one API that the author names. Otherwise nothing is asked. */
export function linkIn(value: string) {
  const [method, path, word, api, more] = value.trim().split(/\s+/);
  return /^[a-z]+$/i.test(method) && path?.startsWith('/') && (word === undefined || (word === 'in' && api && more === undefined)) ? [method.toUpperCase(), path, ...(api ? [api] : [])].join(' ') : undefined;
}

/**
 * An endpoint shown inside a page, linked to its reference. The server finds it, for the person who reads. A hidden endpoint
 * and a missing one look the same.
 */
export function Endpoint({ value, home }: { value: string; home: string }) {
  const link = linkIn(value), [state, setState] = useState<{ link?: string; found?: EndpointLine | null; failed?: boolean }>({}), first = useRef(true);
  useEffect(() => {
    let open = true;
    const start = () => { if (link) void find(home, link).then((found) => { if (open) setState({ link, found }); }, () => { if (open) setState({ link, failed: true }); }); };
    const timer = window.setTimeout(start, first.current ? 0 : CALM);
    first.current = false;
    return () => { open = false; window.clearTimeout(timer); };
  }, [home, link]);
  const now = state.link === link ? state : {};
  if (now.found) return <a className="endpoint" href={`/a/${now.found.api}/${now.found.id}`}><Method name={now.found.method} /><code>{now.found.path}</code><small>{now.found.summary}</small><Icon name="chevron" /></a>;
  return <p className="endpoint missing"><code>{value}</code><small>{link && now.failed ? 'This endpoint cannot be looked up now.' : link && now.found === undefined ? 'Loading' : 'This endpoint does not exist, or you cannot open it.'}</small></p>;
}
