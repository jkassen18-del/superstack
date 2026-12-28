import type { Merge, Words } from './merge';
import type { Action, ApiAction, Role, Visibility } from './policy';

/** What the API answers. The browser and the server share these types, so they cannot drift apart. */

export interface PageLine { id: string; team: string; title: string; visibility: Visibility; updated: string; /** Only for members. */ author?: string; authorName?: string }
export interface PageText extends PageLine {
  body: string;
  allowed: Action[];
  labels: string[];
  /** Whether this person hears about changes. Only for members. */
  watching?: boolean;
  /** Every change needs approval. Only for members. */
  guarded?: boolean;
  /** Others who are writing this page now. Only for people who can edit it. */
  editing?: string[];
  /** A draft waits. Only for people who can open it. */
  draft?: boolean;
  /** Only for people who can change the page: it also rises when a draft is saved. */
  version?: number;
}
export interface DraftText { page: string; team: string; title: string; body: string; saved: string; visibility: Visibility; version: number; allowed: Action[];
  /** The assistant that saved it last. Missing when a person did. */
  assistant?: string;
  /** The page that this is a proposed change to, when the reader can open it. */
  proposes?: { id: string; title: string } }
/** A comment, which is plain text. `thread` is the comment that it answers. */
export interface Comment { id: string; thread: string | null; by: string; name: string; text: string; quote: string | null; at: string; resolved: string | null;
  /** Who could read the page when it was written. */
  visibility: Visibility;
  /** This person may delete it. */
  removable: boolean }
export interface Protection { on: boolean; reviewers: { id: string; name: string }[] }
/** A change that someone proposes to a page. `title` is the title of the page. */
export interface ProposalLine { id: string; page: string; team: string; title: string; by: string; name: string; note: string; saved: string;
  /** `writing`: only its author sees it. `returned`: it came back with a reply. */
  state: 'writing' | 'open' | 'returned' }
export interface ProposalText extends ProposalLine {
  text: Words; reply: string | null; version: number;
  /** The published page, and the revision it is. */
  now: Words; revision: number; visibility: Visibility;
  /** The change together with what others published meanwhile. `clean` is what would be published. */
  merged: Merge;
  guarded: boolean;
  /** The person whose approval counts for exactly this text. */
  approved: string | null;
  /** The page has unpublished changes, which must be published or discarded first. */
  draft: boolean;
  allowed: ProposalAction[] }
export type ProposalAction = 'edit' | 'approve' | 'return' | 'publish';
/** Something new on a page that this person watches: a comment, or a new version. */
export interface News { kind: 'comment' | 'reply' | 'page'; page: string; title: string; name: string; at: string; fresh: boolean }
export interface RevisionLine { n: number; title: string; visibility: Visibility; by: string; name: string; saved: string }
export interface TeamLine { id: string; name: string; about: string; color: string; banner: 'graph' | 'plain'; role: Role | null }
export interface Account { id: string; name: string; email: string | null; kind: 'member' | 'guest'; admin: number; disabled: number }
/** The last finished backup, and how many files have no copy yet. */
export interface Backups { on: boolean; last: { finished: string; size: number } | null; waiting: number }
export interface Entry { id: string; at: string; actor: string; action: string; team: string | null; page: string | null; subject: string | null; detail: string | null;
  /** Names as they are now, for members only. */ actorName?: string | null; subjectName?: string | null; teamName?: string | null }
/** Where a page is in its team. `parent` is missing at the top, and when the reader cannot open the page above. */
export interface Branch { id: string; parent?: string }
/** A page that holds the words someone looked for. In `part`, U+0002 and U+0003 stand around each of them. */
export interface Found extends PageLine { part: string }
/** What a page links to, by the name used in its text, and the pages that link to it. */
export interface PageLinks { to: { name: string; id: string; title: string; team: string }[]; from: PageLine[] }
/** A link from one page to another. */
export interface Edge { from: string; to: string }
/** An API reference of a team. `release` is the version that its file gives itself. */
export interface ApiLine { id: string; team: string; title: string; release: string; /** Endpoints. */ size: number; visibility: Visibility; updated: string; /** Only for members. */ author?: string; authorName?: string }
export interface ApiText extends ApiLine {
  /** The OpenAPI file. */
  source: string;
  allowed: ApiAction[];
  /** Only for people who can change it. */
  version?: number }
/** One endpoint of an API. `id` is its part of the address `/a/<api>/<id>`. */
export interface EndpointLine { api: string; id: string; team: string; title: string; method: string; path: string; summary: string }
/** A private page whose author has left the team. Nothing here tells what the page says. */
export interface LeftPage { id: string; team: string; authorName: string; updated: string }
/** A colleague to share with. The teams tell two people with one name apart. */
export interface Colleague { id: string; name: string; teams: string | null }
/** An assistant that acts for this person. */
export interface Connection { id: string; name: string; host: string; drafts: boolean; created: string; used: string | null }
/** An assistant that asks to act for this person. `to` is there instead when its request is not acceptable, and leads back to it. */
export interface Asking { name: string; host: string; /** Where the answer goes. */ back: string; /** A program on this computer, which cannot prove who it is. */ local: boolean; drafts: boolean }
