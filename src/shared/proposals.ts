import type { ProposalAction, ProposalLine, ProposalText } from './answers';
import type { Log, Row } from './content';
import { merge, type Words } from './merge';
import { filesIn } from './parse';
import { all, APPROVED, can, isMember, narrower, proposalFor, readableBy, type Action, type Facts, type Standing, type ViewerId } from './policy';
import type { Db, Statement, Value } from './ports';
import { changed, denied, invalid, missing } from './refusal';

/** The part of the content repository about proposed changes (OFF-163). The rules of `content.ts` hold here too. */
interface Kit {
  db: Db; now: () => string; newId: () => string;
  place: (viewer: ViewerId, id: string, action: Action | ((who: Standing, page: Facts) => boolean)) => Promise<{ row: Row; who: Standing; page: Facts; allowed: Action[] }>;
  change: (viewer: ViewerId, row: Row, set: Record<string, Value>, then: (mark: Statement) => Statement[], log?: Log, extra?: Statement) => Promise<number>;
  record: (actor: ViewerId, at: string, entry: Log & { team?: string; page?: string }, when: Statement) => Statement[];
  mayShow: (viewer: ViewerId, files: string[]) => Promise<Required<Statement> | undefined>;
  index: (viewer: ViewerId, row: Row, title: string, body: string, mark: Statement) => Statement[];
  text: (title: string, body: string) => Words;
}
interface Found { id: string; page: string; account: string; name: string; title: string; body: string; note: string; base: number; state: ProposalLine['state']; reply: string | null; version: number; saved: string; approver: string | null; ok: number }

export const MAX_NOTE = 2000;
const MOST = 100;
const LINE = `q.id, q.page, p.team, live.title, q.account AS "by", (SELECT a.name FROM accounts a WHERE a.id = q.account) AS name, q.note, q.state, q.saved FROM proposals q JOIN pages p ON p.id = q.page JOIN revisions live ON live.page = p.id AND live.n = p.revision`;

export function proposals({ db, now, newId, place, change, record, mayShow, index, text }: Kit) {
  /** One proposal, or 404 when it is hidden from this person or gone. */
  async function find(viewer: ViewerId, id: string) {
    const seen = proposalFor(viewer);
    const [found] = await db.query<Found>(
      `SELECT q.id, q.page, q.account, (SELECT a.name FROM accounts a WHERE a.id = q.account) AS name, q.title, q.body, q.note, q.base, q.state, q.reply, q.version, q.saved, (SELECT a.name FROM accounts a WHERE a.id = q.approver) AS approver, CASE WHEN ${APPROVED} THEN 1 ELSE 0 END AS ok
       FROM proposals q JOIN pages p ON p.id = q.page WHERE q.id = ? AND ${seen.sql}`, [id, ...seen.params]);
    if (!found) throw missing();
    return found;
  }
  /** The same, but only for its author. */
  async function own(viewer: ViewerId, id: string, seen?: number) {
    const found = await find(viewer, id);
    if (found.account !== viewer) throw denied();
    if (seen !== undefined && found.version !== seen) throw changed();
    return found;
  }
  const note = (words: string, least = 0) => { const kept = words.trim(); if (kept.length < least || kept.length > MAX_NOTE) throw invalid(`Write ${least} to ${MAX_NOTE.toLocaleString('en-GB')} characters.`); return kept; };
  /** That a proposal is still what this person saw, and still open to them. */
  function still(viewer: ViewerId, id: string, version: number, more?: Statement): Required<Statement> {
    const seen = proposalFor(viewer);
    return { sql: `EXISTS (SELECT 1 FROM proposals q JOIN pages p ON p.id = q.page WHERE q.id = ? AND q.version = ? AND ${seen.sql}${more ? ` AND ${more.sql}` : ''})`, params: [id, version, ...seen.params, ...(more?.params ?? [])] };
  }
  /** Changes a proposal, and does the rest only when that worked. */
  async function set(id: string, fits: Required<Statement>, values: Record<string, Value>, then: (mark: Required<Statement>) => Statement[] = () => []) {
    const stamp = newId(), names = Object.keys(values);
    const [done] = await db.batch([
      { sql: `UPDATE proposals SET stamp = ?${names.map((n) => `, ${n} = ?`).join('')} WHERE id = ? AND ${fits.sql}`, params: [stamp, ...names.map((n) => values[n]), id, ...fits.params] },
      ...then({ sql: 'EXISTS (SELECT 1 FROM proposals m WHERE m.id = ? AND m.stamp = ?)', params: [id, stamp] }),
    ]);
    if (!done) throw changed();
  }
  /**
   * The proposal together with the page as it is now. The revision that both started from stays here: the reader may not be
   * allowed to see it (T54).
   */
  async function together(found: Found, row: Row): Promise<{ live: Words; merged: ReturnType<typeof merge> }> {
    const texts = await db.query<Words & { n: number }>('SELECT rev.n, rev.title, rev.body FROM revisions rev JOIN pages p ON p.id = rev.page WHERE rev.page = ? AND rev.n IN (?, ?) AND p.version = ?', [row.id, row.revision, found.base, row.version]);
    const live = texts.find((x) => x.n === row.revision), base = texts.find((x) => x.n === found.base);
    if (!live || !base) throw changed();
    return { live: { title: live.title, body: live.body }, merged: merge(base, found, live) };
  }
  const same = (a: Words, b: Words) => a.title === b.title && a.body === b.body;
  /** What this person may do with a proposal that they can see. */
  function may(viewer: ViewerId, who: Standing, page: Facts, found: Found): ProposalAction[] {
    const mine = found.account === viewer, review = can(who, 'review', page);
    return [
      ...(mine ? ['edit' as const] : []),
      ...(!mine && found.state === 'open' && review ? ['approve' as const] : []),
      ...(!mine && found.state === 'open' && (review || can(who, 'write', page)) ? ['return' as const] : []),
      ...(can(who, `to:${page.visibility}`, page) && (found.state === 'open' || (mine && !page.guarded)) ? ['publish' as const] : []),
    ];
  }

  return {
    // Proposed changes

    /** Every proposal that this person can see: their own, and those that others sent for pages they look after. */
    async proposals(viewer: ViewerId): Promise<ProposalLine[]> {
      const seen = proposalFor(viewer);
      return db.query(`SELECT ${LINE} WHERE (q.account = ? OR q.state = 'open') AND ${seen.sql} ORDER BY q.saved DESC, q.id LIMIT ?`, [viewer, ...seen.params, MOST]);
    },
    async pageProposals(viewer: ViewerId, id: string): Promise<ProposalLine[]> {
      await place(viewer, id, 'propose');
      const seen = proposalFor(viewer);
      return db.query(`SELECT ${LINE} WHERE q.page = ? AND ${seen.sql} ORDER BY q.saved DESC, q.id LIMIT ?`, [id, ...seen.params, MOST]);
    },

    async proposal(viewer: ViewerId, id: string): Promise<ProposalText> {
      const found = await find(viewer, id), { row, who, page } = await place(viewer, found.page, 'propose');
      const { live, merged } = await together(found, row);
      return {
        id, page: found.page, team: row.team, title: live.title, by: found.account, name: found.name, note: found.note, state: found.state, saved: found.saved, text: { title: found.title, body: found.body }, reply: found.reply, version: found.version,
        now: live, revision: row.revision!, visibility: row.visibility, merged, guarded: !!row.guarded, approved: found.ok ? found.approver : null, draft: page.draft, allowed: may(viewer, who, page, found),
      };
    },

    /**
     * Starts a proposal, which nobody else can see yet. It is a copy of the page as it is now, or of a draft that an assistant
     * wrote for this page, so that it always starts from a text that this person could read. A draft from an earlier version
     * keeps the access level of that version, when fewer people could read it (T54).
     */
    async propose(viewer: ViewerId, page: string, from?: string): Promise<{ id: string; version: number }> {
      const { row } = await place(viewer, page, 'propose'), id = newId(), at = now(), open = readableBy(viewer, 'published'), member = isMember(viewer);
      let source: Required<Statement> = { sql: 'SELECT live.title, live.body, live.n AS base, p.id AS origin, live.n AS part FROM pages p JOIN revisions live ON live.page = p.id AND live.n = p.revision WHERE p.id = ?', params: [page] };
      if (from !== undefined) {
        const draft = await place(viewer, from, 'readDraft');
        if (draft.row.author !== viewer) throw denied();
        source = { sql: 'SELECT d.title, d.body, COALESCE(o.proposes_revision, o.revision) AS base, o.id AS origin, 0 AS part FROM pages o JOIN drafts d ON d.page = o.id WHERE o.id = ? AND o.version = ? AND o.proposes = ? AND o.proposes_revision IS NOT NULL', params: [from, draft.row.version, page] };
      }
      const mark = { sql: 'EXISTS (SELECT 1 FROM proposals m WHERE m.id = ?)', params: [id] };
      const [done] = await db.batch([
        {
          sql: `INSERT INTO proposals (id, page, account, title, body, base, state, visibility, stamp, saved) SELECT ?, p.id, ?, s.title, s.body, s.base, 'writing', ${narrower('p.visibility', 'old.visibility')}, ?, ? FROM pages p JOIN (${source.sql}) s ON 1 = 1
            JOIN revisions old ON old.page = p.id AND old.n = s.base
            WHERE p.id = ? AND p.version = ? AND ${open.sql} AND ${member.sql} AND NOT EXISTS (SELECT 1 FROM proposals x WHERE x.page = p.id AND x.account = ?)`,
          params: [id, viewer, id, at, ...source.params, page, row.version, ...open.params, ...member.params, viewer],
        },
        { sql: `INSERT INTO shown (proposal, file) SELECT ?, u.file FROM (${source.sql}) s JOIN uses u ON u.page = s.origin AND u.n = s.part WHERE ${mark.sql}`, params: [id, ...source.params, ...mark.params] },
      ]);
      if (done) return { id, version: 1 };
      if ((await db.query('SELECT 1 FROM proposals x WHERE x.page = ? AND x.account = ?', [page, viewer])).length) throw invalid('You already have a suggested change for this page. Publish or withdraw it first.');
      if (from !== undefined) throw missing();
      throw changed();
    },

    /** Saves the text. `base` says that it now takes in the published revision with that number. An approval ends. */
    async saveProposal(viewer: ViewerId, id: string, seen: number, title: string, body: string, base?: number): Promise<number> {
      const words = text(title, body), found = await own(viewer, id, seen), files = filesIn(words.body), shows = await mayShow(viewer, files), list = db.dialect.list(files);
      const fits = all(still(viewer, id, seen, all({ sql: 'q.account = ?', params: [viewer] }, ...(base === undefined ? [] : [{ sql: 'p.revision = ?', params: [base] }]))), ...(shows ? [shows] : []));
      await set(id, fits, { title: words.title, body: words.body, version: seen + 1, saved: now(), base: base ?? found.base, approver: null, approved: null, approved_page: null }, (mark) => [
        { sql: `DELETE FROM shown WHERE proposal = ? AND ${mark.sql}`, params: [id, ...mark.params] },
        ...(files.length ? [{ sql: `INSERT INTO shown (proposal, file) SELECT ?, w.value FROM (${list.sql}) w WHERE ${mark.sql}`, params: [id, ...list.params, ...mark.params] }] : []),
      ]);
      return seen + 1;
    },

    /** Shows it to the people who can edit or review the page. */
    async sendProposal(viewer: ViewerId, id: string, seen: number, words: string): Promise<number> {
      const about = note(words), found = await own(viewer, id, seen), { row } = await place(viewer, found.page, 'propose');
      if (same((await together(found, row)).live, found)) throw invalid('Nothing is different from the page yet.');
      await set(id, still(viewer, id, seen, { sql: 'q.account = ?', params: [viewer] }), { state: 'open', note: about, reply: null, version: seen + 1, saved: now(), approver: null, approved: null, approved_page: null });
      return seen + 1;
    },

    /** Gives it back to its author, with a reason. */
    async returnProposal(viewer: ViewerId, id: string, seen: number, words: string): Promise<number> {
      const reply = note(words, 1), found = await find(viewer, id), { who, page } = await place(viewer, found.page, 'propose');
      if (!may(viewer, who, page, found).includes('return')) throw denied();
      if (found.version !== seen) throw changed();
      await set(id, still(viewer, id, seen, { sql: `q.state = 'open' AND q.account <> ?`, params: [viewer] }), { state: 'returned', reply, version: seen + 1, approver: null, approved: null, approved_page: null });
      return seen + 1;
    },

    /** Approves exactly the text that this person saw: one version of the proposal on one revision of the page (T52, T53). */
    async approveProposal(viewer: ViewerId, id: string, seen: number, revision: number): Promise<void> {
      const found = await find(viewer, id), { row, who, page } = await place(viewer, found.page, 'propose');
      if (!may(viewer, who, page, found).includes('approve')) throw denied();
      if (found.version !== seen || row.revision !== revision) throw changed();
      if (!(await together(found, row)).merged.clean) throw invalid('Someone changed the same part of the page. The author must choose first.');
      const reviews = readableBy(viewer, 'reviews');
      await set(id, still(viewer, id, seen, all({ sql: `q.state = 'open' AND q.account <> ? AND p.revision = ?`, params: [viewer, revision] }, reviews)), { approver: viewer, approved: seen, approved_page: revision },
        (mark) => record(viewer, now(), { action: 'proposal.approve', team: row.team, page: row.id, subject: found.account }, mark));
    },

    /** Publishes it at the level that the page has. On a protected page it needs an approval that still counts. */
    async publishProposal(viewer: ViewerId, id: string, seen: number, revision: number): Promise<number> {
      const found = await find(viewer, id), { row, who, page } = await place(viewer, found.page, 'propose');
      if (!may(viewer, who, page, found).includes('publish')) throw denied();
      if (found.version !== seen || row.revision !== revision) throw changed();
      if (page.guarded && !found.ok) throw invalid('This page is protected. Someone else must approve this change first.');
      if (page.draft) throw invalid('The page has unpublished changes. Publish or discard them first.');
      const { live, merged: { clean } } = await together(found, row);
      if (!clean) throw invalid('Someone changed the same part of the page. The author must choose first.');
      if (same(clean, live)) throw invalid('Nothing is different from the page.');
      const words = text(clean.title, clean.body), files = db.dialect.list(filesIn(words.body)), next = row.revision! + 1, at = now();
      return change(viewer, row, { revision: next, updated: at }, (mark) => {
        const when = mark.params ?? [];
        return [
          { sql: `INSERT INTO revisions (page, n, title, body, visibility, account, saved) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${mark.sql}`, params: [row.id, next, words.title, words.body, row.visibility, viewer, at, ...when] },
          // Only files that one of the two texts shows already.
          { sql: `INSERT INTO uses (page, n, file) SELECT ?, ?, w.value FROM (${files.sql}) w WHERE (EXISTS (SELECT 1 FROM uses u WHERE u.page = ? AND u.n = ? AND u.file = w.value) OR EXISTS (SELECT 1 FROM shown h WHERE h.proposal = ? AND h.file = w.value)) AND ${mark.sql}`, params: [row.id, next, ...files.params, row.id, row.revision, id, ...when] },
          ...index(viewer, row, words.title, words.body, mark),
          { sql: `DELETE FROM proposals WHERE id = ? AND ${mark.sql}`, params: [id, ...when] },
        ];
      }, { action: 'proposal.publish', subject: found.account, detail: row.visibility }, still(viewer, id, seen, { sql: `(q.state = 'open' OR (q.account = ? AND p.guarded = 0)) AND (p.guarded = 0 OR ${APPROVED})`, params: [viewer] }));
    },

    /** Deletes one's own proposal. */
    async withdrawProposal(viewer: ViewerId, id: string): Promise<void> {
      await own(viewer, id);
      const seen = proposalFor(viewer);
      const [done] = await db.batch([{ sql: `DELETE FROM proposals WHERE id = ? AND account = ? AND EXISTS (SELECT 1 FROM proposals q JOIN pages p ON p.id = q.page WHERE q.id = ? AND ${seen.sql})`, params: [id, viewer, id, ...seen.params] }]);
      if (!done) throw changed();
    },
  };
}
