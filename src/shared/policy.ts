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
  /** Its changes need the approval of someone else. */
  guarded?: boolean;
  role?: Role;
  share?: 'view' | 'edit';
  /** An owner named the viewer as a reviewer of this page. */
  reviewer?: boolean;
  /** The author is no longer an active editor or owner of the team. */
  orphan: boolean;
}

export type Action =
  | 'read' | 'comment' | 'write' | 'readDraft' | 'editDraft' | 'propose' | 'review' | 'protect' | 'history' | 'privateHistory'
  | 'readTrash' | 'trash' | 'move' | 'restore' | 'purge' | 'shareMember' | 'shareGuest' | 'transfer'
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
    /** Comments, and hearing about changes. Both name colleagues, so they are for members only. */
    case 'comment':
      return member && can(who, 'read', page);
    case 'readDraft':
      return page.draft && can(who, 'editDraft', page);
    /** Edit access. It also opens the changes that others propose. */
    case 'write':
      return keeper || (member && page.share === 'edit');
    /** A protected page takes only proposals, so that nothing gets round the approval (T55). */
    case 'editDraft':
      return !page.guarded && can(who, 'write', page);
    /** Start a proposal, which is one's own copy of the page. */
    case 'propose':
      return member && can(who, 'read', page);
    /** Approve what someone else proposes. That it is someone else is checked with the proposal (T52). */
    case 'review':
      return member && page.published && !hidden && (owner || (!!page.role && !!page.reviewer));
    /** Turn edit protection on or off, and name reviewers. */
    case 'protect':
      return page.published && !hidden && owner;
    case 'history': case 'trash': case 'move': case 'shareMember':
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
      return author && !page.guarded;
    default:
      return action satisfies never;
  }
}

export type ApiAction = 'read' | 'change' | 'trash' | 'restore' | 'purge' | 'shareMember' | 'shareGuest' | `to:${Visibility}`;
/**
 * The same rules for an API reference, which is always published. Only those who could publish it at its present level may
 * do anything but read it (T47).
 */
export function canApi(who: Standing, action: ApiAction, api: Facts): boolean {
  if (action === 'read') return can(who, 'read', api);
  const keeps = can(who, `to:${api.visibility}`, { ...api, trashed: false });
  if (action === 'restore' || action === 'purge') return keeps && can(who, action, api);
  return keeps && !api.trashed && (action === 'change' || can(who, action, api));
}

const WRITES = `('editor', 'owner')`;
const role = (which: string) => `EXISTS (SELECT 1 FROM roles r WHERE r.team = p.team AND r.account = v.id${which})`;
const share = (which: string) => `EXISTS (SELECT 1 FROM shares s WHERE s.page = p.id AND s.account = v.id${which})`;
const EDITOR = role(` AND r.role IN ${WRITES}`);
const KEEPER = `(v.kind = 'member' AND ${EDITOR} AND (p.visibility <> 'private' OR p.author = v.id))`;

/** The author is no longer an active editor or owner of the team. */
export const ORPHAN = `NOT EXISTS (SELECT 1 FROM roles ar JOIN accounts a ON a.id = ar.account WHERE ar.team = p.team AND ar.account = p.author AND ar.role IN ${WRITES} AND a.disabled = 0 AND a.kind = 'member')`;

const EDITS = `p.trashed IS NULL AND (${KEEPER} OR (v.kind = 'member' AND ${share(` AND s.level = 'edit'`)}))`;
const REVIEWS = `p.trashed IS NULL AND p.revision IS NOT NULL AND p.visibility <> 'private' AND v.kind = 'member' AND (${role(" AND r.role = 'owner'")} OR (${role('')} AND EXISTS (SELECT 1 FROM reviewers w WHERE w.page = p.id AND w.account = v.id)))`;

/** That the viewer can read `p` once it is published. `shared`: it is shared with them. */
const reads = (shared: string) => `(p.visibility = 'public' OR ${shared}
    OR (v.kind = 'member' AND (p.visibility = 'company' OR (p.visibility = 'team' AND ${role('')}) OR (p.visibility = 'private' AND p.author = v.id AND ${EDITOR}))))`;

const LISTS = {
  published: `p.trashed IS NULL AND p.revision IS NOT NULL AND ${reads(share(''))}`,
  drafts: `${EDITS} AND p.guarded = 0 AND EXISTS (SELECT 1 FROM drafts d WHERE d.page = p.id)`,
  /** Pages that this person can edit, also when that takes a proposal. */
  edits: EDITS,
  reviews: REVIEWS,
  history: `p.trashed IS NULL AND ${KEEPER}`,
  trash: `p.trashed IS NOT NULL AND ${KEEPER}`,
  /** Private pages that an owner or admin may give to someone else. They may know that the page exists, not what it says. */
  left: `p.trashed IS NULL AND p.visibility = 'private' AND v.kind = 'member' AND (v.admin = 1 OR ${role(" AND r.role = 'owner'")}) AND ${ORPHAN}`,
};
export type Listing = keyof typeof LISTS;

/** Limits a query on `pages p` to what the viewer may list. Place it in the query itself, before any count, limit or snippet. */
export function readableBy(viewer: ViewerId, listing: Listing): Required<Statement> {
  if (viewer === null) {
    return { sql: listing === 'published' ? `(p.trashed IS NULL AND p.revision IS NOT NULL AND p.visibility = 'public')` : '(1 = 0)', params: [] };
  }
  return { sql: `EXISTS (SELECT 1 FROM accounts v WHERE v.id = ? AND v.disabled = 0 AND ${LISTS[listing]})`, params: [viewer] };
}

const APIS = {
  published: `p.trashed IS NULL AND ${reads('EXISTS (SELECT 1 FROM api_shares s WHERE s.api = p.id AND s.account = v.id)')}`,
  trash: `p.trashed IS NOT NULL AND ${KEEPER} AND (p.visibility <> 'public' OR ${role(" AND r.role = 'owner'")})`,
};
export type ApiListing = keyof typeof APIS;
/** Limits a query on `apis p` to what the viewer may list. */
export const apiFor = (viewer: ViewerId, listing: ApiListing): Required<Statement> => (viewer === null
  ? { sql: listing === 'published' ? `(p.trashed IS NULL AND p.visibility = 'public')` : '(1 = 0)', params: [] }
  : { sql: `EXISTS (SELECT 1 FROM accounts v WHERE v.id = ? AND v.disabled = 0 AND ${APIS[listing]})`, params: [viewer] });

/** Of the history of a page, revisions saved while it was private stay with its author. */
export const revisionFor = (viewer: ViewerId): Required<Statement> => ({ sql: `(rev.visibility <> 'private' OR p.author = ?)`, params: [viewer] });

/**
 * Limits a query on comments of `pages p` that the viewer can read. A comment keeps the access level that the page had when it was
 * written, so a page that opens to more people never shows them what was said before (T49).
 */
export const commentFor = (viewer: ViewerId, c = 'c'): Required<Statement> => ({
  sql: `EXISTS (SELECT 1 FROM accounts v WHERE v.id = ? AND v.disabled = 0 AND v.kind = 'member' AND (${c}.visibility IN ('public', 'company') OR ${c}.account = v.id OR (p.author = v.id AND ${EDITOR})
    OR (${c}.visibility = 'team' AND (${role('')} OR ${share('')})) OR (${c}.visibility = 'private' AND p.visibility = 'private' AND ${share('')})))`,
  params: [viewer],
});

/**
 * Limits a query on `proposals q` of `pages p`. Before it is sent, a proposal is for its author only. Then it is also for those who
 * can edit or review the page. One that was started while the page was private stays with the two authors (T54).
 */
export const proposalFor = (viewer: ViewerId): Required<Statement> => ({
  sql: `EXISTS (SELECT 1 FROM accounts v WHERE v.id = ? AND v.disabled = 0 AND v.kind = 'member' AND ${LISTS.published} AND (q.account = v.id
    OR (q.state <> 'writing' AND (q.visibility <> 'private' OR p.visibility = 'private' OR p.author = v.id) AND ((${EDITS}) OR (${REVIEWS})))))`,
  params: [viewer],
});
/** That the approval of `proposals q` counts: for this text and this version of the page, by someone else who still may (T52, T53). */
export const APPROVED = `(q.approver <> q.account AND q.approved = q.version AND q.approved_page = p.revision AND EXISTS (SELECT 1 FROM accounts v WHERE v.id = q.approver AND v.disabled = 0 AND ${REVIEWS}))`;

/**
 * Limits a query on `files f`. A file is open to those who can read a text that shows it: the published one, the draft, or an
 * earlier one, or a proposal. Someone who uploads a file can also see it before it is in a text, while they may write that page.
 */
export function fileFor(viewer: ViewerId): Required<Statement> {
  const live = readableBy(viewer, 'published'), draft = readableBy(viewer, 'drafts'), old = readableBy(viewer, 'history'), mine = revisionFor(viewer), edits = readableBy(viewer, 'edits'), asked = proposalFor(viewer);
  return {
    // One list instead of nested conditions, because some databases limit how deep a condition may be: D1 stops at 100.
    sql: `EXISTS (SELECT 1 FROM uses u JOIN pages p ON p.id = u.page WHERE u.file = f.id AND u.n = p.revision AND ${live.sql}
      UNION ALL SELECT 1 FROM uses u JOIN pages p ON p.id = u.page WHERE u.file = f.id AND u.n = 0 AND ${draft.sql}
      UNION ALL SELECT 1 FROM uses u JOIN pages p ON p.id = u.page JOIN revisions rev ON rev.page = u.page AND rev.n = u.n WHERE u.file = f.id AND ${old.sql} AND ${mine.sql}
      UNION ALL SELECT 1 FROM shown h JOIN proposals q ON q.id = h.proposal JOIN pages p ON p.id = q.page WHERE h.file = f.id AND ${asked.sql}
      UNION ALL SELECT 1 FROM pages p WHERE p.id = f.page AND f.account = ? AND ${edits.sql})`,
    params: [...live.params, ...draft.params, ...old.params, ...mine.params, ...asked.params, viewer, ...edits.params],
  };
}

/** Teams a viewer may know about: all for a member; for others, those with a page or an API they can read. */
export function teamsFor(viewer: ViewerId): Required<Statement> {
  const page = readableBy(viewer, 'published'), api = apiFor(viewer, 'published'), params = [...page.params, ...api.params];
  const open = `(EXISTS (SELECT 1 FROM pages p WHERE p.team = t.id AND ${page.sql}) OR EXISTS (SELECT 1 FROM apis p WHERE p.team = t.id AND ${api.sql}))`;
  if (viewer === null) return { sql: open, params };
  return { sql: `(EXISTS (SELECT 1 FROM accounts m WHERE m.id = ? AND m.disabled = 0 AND m.kind = 'member') OR ${open})`, params: [viewer, ...params] };
}

/** The level of two that fewer people can read, in SQL. Each one appears twice. */
export const narrower = (a: string, b: string) => `(CASE WHEN instr('public company team private', ${a}) > instr('public company team private', ${b}) THEN ${a} ELSE ${b} END)`;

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
