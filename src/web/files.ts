import { at } from './address';
import { lead } from './graph';
import { pages, teams } from './sample';
import { canEdit, canRead, startApis } from './state';
import { SITE, TAGLINE } from './website';

export interface File { path: string; title: string; about: string; /** Offered to search engines. */ index: boolean }

/** Every address that opens something, for the build to write as files. Hidden pages are left out, so they answer like missing ones. */
export function files(): File[] {
  const plain = (path: string, title: string): File => ({ path: at(path), title: `${title} | Super Stack`, about: 'A demonstration with invented sample content.', index: false });
  const team = (id: string) => teams.find((t) => t.id === id)!, readable = pages.filter((x) => canRead(x, team(x.team).role)), apis = startApis.filter((x) => canRead(x, team(x.team).role));
  return [
    { path: '/', title: TAGLINE, about: 'Give every team its own site, link their pages together and see who can read each one. A documentation and knowledge platform.', index: true },
    plain('/home', 'Home'), plain('/graph', 'Graph'), plain('/drafts', 'Drafts'), plain('/sign-in', 'Sign in'),
    ...teams.map((t) => plain(`/d/${t.id}`, t.name)),
    ...readable.map((x) => ({ ...plain(`/p/${x.id}`, x.title), ...(x.team === SITE && { about: lead(x), index: true }) })),
    ...readable.filter((x) => canEdit(x, team(x.team))).map((x) => plain(`/e/${x.id}`, `Edit ${x.title}`)),
    ...[...new Set(apis.map((x) => x.team))].map((id) => plain(`/apis/${id}`, `${team(id).name} APIs`)),
    ...apis.flatMap((x) => [plain(`/reference/${x.id}`, x.title), ...x.operations.map((op) => plain(`/a/${op.id}`, op.summary))]),
  ];
}
