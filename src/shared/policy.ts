import type { Statement, Value } from './ports';

/**
 * Every access decision (docs/decisions/0003-central-authorisation.md).
 * `can` decides for one page. `readableBy` is the same rule as an SQL condition, for lists.
 * tests/policy.test.ts runs both against the same cases.
 */
export type Visibility = 'public' | 'company' | 'team' | 'private';
export type Role = 'viewer' | 'editor' | 'owner';
export const LEVELS: readonly Visibility[] = ['public', 'company', 'team', 'private'];
export const ROLES: readonly Role[] = ['viewer', 'editor', 'owner'];

/** The account from the session, or `null` for a visitor. Never taken from a request field. */
export type ViewerId = string | null;

/** What the database says about the viewer now. `none` is a disabled or deleted account, which has no access at all. */
export interface Standing { id: ViewerId; kind: 'anonymous' | 'guest' | 'member' | 'none'; admin: boolean }

/** What the database says about a page, and about the viewer's place in it. */
export interface Facts {
  visibility: Visibility;
  author: string;
  published: boolean;
  draft: boolean;
  trashed: boolean;
  role?: Role;
  share?: 'view' | 'edit';
  /** The author is no longer an active editor or owner of the team. */
  orphan: boolean;
}

export type Action =
  | 'read' | 'readDraft' | 'editDraft' | 'history' | 'privateHistory'
  | 'readTrash' | 'trash' | 'restore' | 'purge' | 'shareMember' | 'shareGuest' | 'transfer'
  /** Publish at a level, or move the published page to it. */
  | `to:${Visibility}`;

export function can(who: Standing, action: Action, page: Facts): boolean {
  if (who.kind === 'none') return false;
  const member = who.kind === 'member', hidden = page.visibility === 'private';
  const owner = member && page.role === 'owner', editor = owner || (member && page.role === 'editor');
  const author = editor && page.author === who.id;
  /** The people who look after the page. A private page has only its author. */
  const keeper = hidden ? author : editor;
  const boss = owner && (!hidden || author);

  if (action === 'readTrash' || action === 'restore') return page.trashed && keeper;
  if (action === 'purge') return page.trashed && (hidden ? author : owner);
  if (page.trashed) return false;
  switch (action) {
    case 'read':
      return page.published && (page.visibility === 'public' || !!page.share
        || (member && (page.visibility === 'company' || (page.visibility === 'team' && !!page.role) || (hidden && author))));
    case 'readDraft':
      return page.draft && can(who, 'editDraft', page);
    case 'editDraft':
      return keeper || (member && page.share === 'edit');
    case 'history': case 'trash': case 'shareMember':
      return keeper;
    case 'privateHistory':
      return author;
    case 'shareGuest':
      return boss;
    case 'transfer':
      return hidden && page.orphan && (owner || (member && who.admin));
    case 'to:public':
      return boss;
    case 'to:company': case 'to:team':
      return keeper;
    case 'to:private':
      return author;
    default:
      return action satisfies never;
  }
}

const WRITES = `('editor', 'owner')`;
const role = (which: string) => `EXISTS (SELECT 1 FROM roles r WHERE r.team = p.team AND r.account = v.id${which})`;
const share = (which: string) => `EXISTS (SELECT 1 FROM shares s WHERE s.page = p.id AND s.account = v.id${which})`;
const EDITOR = role(` AND r.role IN ${WRITES}`);
const KEEPER = `(v.kind = 'member' AND ${EDITOR} AND (p.visibility <> 'private' OR p.author = v.id))`;

const LISTS = {
  published: `p.trashed IS NULL AND p.revision IS NOT NULL AND (p.visibility = 'public' OR ${share('')}
    OR (v.kind = 'member' AND (p.visibility = 'company' OR (p.visibility = 'team' AND ${role('')}) OR (p.visibility = 'private' AND p.author = v.id AND ${EDITOR}))))`,
  drafts: `p.trashed IS NULL AND EXISTS (SELECT 1 FROM drafts d WHERE d.page = p.id) AND (${KEEPER} OR (v.kind = 'member' AND ${share(` AND s.level = 'edit'`)}))`,
  history: `p.trashed IS NULL AND ${KEEPER}`,
  trash: `p.trashed IS NOT NULL AND ${KEEPER}`,
};
export type Listing = keyof typeof LISTS;

/** Limits a query on `pages p` to what the viewer may list. Place it in the query itself, before any count, limit or snippet. */
export function readableBy(viewer: ViewerId, listing: Listing): Required<Statement> {
  if (viewer === null) {
    return { sql: listing === 'published' ? `(p.trashed IS NULL AND p.revision IS NOT NULL AND p.visibility = 'public')` : '(1 = 0)', params: [] };
  }
  return { sql: `EXISTS (SELECT 1 FROM accounts v WHERE v.id = ? AND v.disabled = 0 AND ${LISTS[listing]})`, params: [viewer] };
}

/** Of the history of a page, revisions saved while it was private stay with its author. */
export const revisionFor = (viewer: ViewerId): Required<Statement> => ({ sql: `(rev.visibility <> 'private' OR p.author = ?)`, params: [viewer] });

/** Teams a viewer may know about: all for a member; for others, those with a page they can read. */
export function teamsFor(viewer: ViewerId): Required<Statement> {
  const page = readableBy(viewer, 'published');
  const open = `EXISTS (SELECT 1 FROM pages p WHERE p.team = t.id AND ${page.sql})`;
  if (viewer === null) return { sql: open, params: page.params };
  return { sql: `(EXISTS (SELECT 1 FROM accounts m WHERE m.id = ? AND m.disabled = 0 AND m.kind = 'member') OR ${open})`, params: [viewer, ...page.params] };
}

/** Conditions repeated inside a change to accounts or teams, so that access removed a moment earlier stops it. */
export const isAdmin = (id: ViewerId): Required<Statement> => ({ sql: `EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.admin = 1 AND x.disabled = 0 AND x.kind = 'member')`, params: [id] });
export const isMember = (id: ViewerId): Required<Statement> => ({ sql: `EXISTS (SELECT 1 FROM accounts x WHERE x.id = ? AND x.disabled = 0 AND x.kind = 'member')`, params: [id] });
export const hasRole = (id: ViewerId, team: string, roles: readonly Role[]): Required<Statement> => ({
  sql: `EXISTS (SELECT 1 FROM roles y JOIN accounts x ON x.id = y.account WHERE y.account = ? AND y.team = ? AND y.role IN (${roles.map(() => '?').join(', ')}) AND x.disabled = 0 AND x.kind = 'member')`,
  params: [id, team, ...roles],
});
export const otherAdmin = (id: string): Required<Statement> => ({ sql: `EXISTS (SELECT 1 FROM accounts x WHERE x.id <> ? AND x.admin = 1 AND x.disabled = 0)`, params: [id] });
export const otherOwner = (id: string, team: string): Required<Statement> => ({
  sql: `EXISTS (SELECT 1 FROM roles y JOIN accounts x ON x.id = y.account WHERE y.account <> ? AND y.team = ? AND y.role = 'owner' AND x.disabled = 0)`, params: [id, team],
});
export const all = (...parts: Statement[]): Required<Statement> => ({ sql: parts.map((x) => x.sql).join(' AND '), params: parts.flatMap((x): readonly Value[] => x.params ?? []) });
