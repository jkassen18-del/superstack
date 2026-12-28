import { COPIED, partName, PIECE, pieceName, type End, type Part, type Step, type Table } from './backup';
import { outline, wordsOf } from './openapi';
import { digest, nameOf } from './plain';
import type { Value } from './ports';
import type { Seal } from './seal';

/**
 * Turns a backup into SQL for an empty database, and the files into files (OFF-152).
 * It runs on the computer of the operator (`scripts/restore.ts`), never in the site itself.
 */

export interface Target {
  /** One complete statement. */
  sql(statement: string): void;
  /** The next piece of a file. */
  file(id: string, bytes: Uint8Array, first: boolean): void;
  /** A published page as plain Markdown. */
  page(team: string, title: string, id: string, text: string): void;
}
export interface Report { id: string; started: string; finished: string; rows: Partial<Record<Table, number>>; missingFiles: string[]; lessAccess: string[]; leftOut: string[]; admins: string[] }

/** One statement may take 100 kB, and each byte takes two characters. */
const MOST = 30_000;
const utf8 = new TextEncoder();
const hex = (bytes: Uint8Array) => { let out = ''; for (const b of bytes) out += b.toString(16).padStart(2, '0'); return out; };

/** Text goes in as numbers, so nothing that someone wrote on a page can end a statement or be read as one. */
function literals(value: Value): string[] {
  if (value === null) return ['NULL'];
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new Error('This backup holds an unknown value.'); return [String(value)]; }
  if (/^[\w:.@-]*$/.test(value) && value.length < 200) return [`'${value}'`];
  const bytes = utf8.encode(value), out: string[] = [];
  for (let from = 0; from < bytes.length;) {
    let to = Math.min(from + MOST, bytes.length);
    // Never cut a character in two.
    while (to < bytes.length && (bytes[to] & 0xc0) === 0x80) to--;
    out.push(`CAST(X'${hex(bytes.subarray(from, to))}' AS TEXT)`);
    from = to;
  }
  return out;
}

/** An INSERT, and an UPDATE for each further piece of a long text. */
function* insert(table: string, key: readonly string[], row: Record<string, Value>): Generator<string> {
  const names = Object.keys(row), cells = names.map((name) => literals(row[name]));
  if (![table, ...names].every((name) => /^[a-z_]+$/.test(name))) throw new Error('This backup holds an unknown column.');
  yield `INSERT INTO ${table} (${names.join(', ')}) VALUES (${cells.map((x) => x[0]).join(', ')});`;
  const where = key.map((k) => `${k} = ${literals(row[k])[0]}`).join(' AND ');
  for (const [i, pieces] of cells.entries()) for (const piece of pieces.slice(1)) yield `UPDATE ${table} SET ${names[i]} = ${names[i]} || ${piece} WHERE ${where};`;
}

type Row = Record<string, Value>;
const LEVEL = ['viewer', 'editor', 'owner'];

export async function restore(id: string, read: (name: string) => Promise<Uint8Array | undefined>, seal: Seal, to: Target, { invitation }: { /** Lets one admin make a new passkey. */ invitation?: { email: string; hash: string } } = {}): Promise<Report> {
  const open = async (name: string) => {
    const bytes = await read(name);
    if (!bytes) throw new Error(`"${name}" is missing.`);
    return JSON.parse(new TextDecoder().decode(await seal.open(name, bytes)));
  };
  const end = await open(`${id}/end`) as End;
  if (end.format !== 1) throw new Error('This backup was made by a newer version.');
  const report: Report = { id, started: end.started, finished: end.finished, rows: {}, missingFiles: [], lessAccess: [], leftOut: [], admins: [] };
  // A large part is read once for each table that it holds, so it need not stay in memory.
  let kept: { n: number; part: Part } | undefined;
  async function* rows(step: Step): AsyncGenerator<Row> {
    for (const [n, steps] of end.parts.entries()) {
      if (!steps.includes(step)) continue;
      if (kept?.n !== n) kept = { n, part: await open(partName(id, n)) as Part };
      const { columns, rows: found } = kept.part[step]!;
      for (const row of found) yield Object.fromEntries(columns.map((c, i) => [c, row[i]]));
    }
  }
  const all = async (step: Step) => { const out: Row[] = []; for await (const row of rows(step)) out.push(row); return out; };
  const add = (table: Table | 'texts' | 'endpoints' | 'invitations', key: readonly string[], row: Row) => {
    for (const statement of insert(table, key, row)) to.sql(statement);
    if (table in COPIED) report.rows[table as Table] = (report.rows[table as Table] ?? 0) + 1;
  };

  // Fails when the database already has people, because a name cannot be empty. So a restore never mixes with a site that is in use.
  to.sql("INSERT INTO accounts (id, name, kind) SELECT 'the-database-is-not-empty', NULL, 'member' FROM accounts LIMIT 1;");

  // Access is what it was both before and after the pages were copied, whichever is less (T28).
  const before = new Map((await all('accounts')).map((x) => [x.id, x])), names = new Map<Value, string>();
  const later = await all('accounts after'), people = later.map((x) => {
    const old = before.get(x.id), now = {
      ...x,
      disabled: old ? Math.max(Number(old.disabled), Number(x.disabled)) : 1,
      kind: old?.kind === 'guest' || x.kind === 'guest' ? 'guest' : 'member',
      admin: old?.kind === 'guest' || !old?.admin || !x.admin ? 0 : 1,
    };
    names.set(x.id, String(x.name));
    if (now.disabled !== x.disabled || now.kind !== x.kind || now.admin !== x.admin) report.lessAccess.push(`${x.name}: ${!old ? 'joined while the backup was made, so the account is disabled' : 'changed while the backup was made, so the lower access counts'}`);
    if (now.admin && !now.disabled) report.admins.push(`${x.name}${x.email ? ` (${x.email})` : ''}`);
    return now as Row;
  });
  for (const row of people) add('accounts', ['id'], row);
  const teams = new Map<Value, string>();
  for await (const row of rows('teams')) { teams.set(row.id, String(row.name)); add('teams', ['id'], row); }
  // Becoming a guest ends every share, but a page may have been copied before that. A share is no longer safe to keep then.
  const moved = new Map(later.filter((x) => before.has(x.id) && before.get(x.id)!.kind !== x.kind).map((x) => [x.id, x.kind])), told = new Set<Value>();
  const keeps = (person: Value) => {
    if (names.has(person) && !moved.has(person)) return true;
    if (names.has(person) && !told.has(person)) report.lessAccess.push(`${names.get(person)}: became a ${moved.get(person)} while the backup was made, so pages and APIs shared with this person are left out`);
    told.add(person);
    return false;
  };
  const roles = new Map((await all('roles')).map((x) => [`${x.team} ${x.account}`, x])), guests = new Set(people.filter((x) => x.kind === 'guest').map((x) => x.id));
  for await (const row of rows('roles after')) {
    const old = roles.get(`${row.team} ${row.account}`), level = old ? Math.min(LEVEL.indexOf(String(old.role)), LEVEL.indexOf(String(row.role))) : -1;
    if (level < 0 || guests.has(row.account)) { report.lessAccess.push(`${names.get(row.account)}: joined ${teams.get(row.team)} while the backup was made, so the role is left out`); continue; }
    if (LEVEL[level] !== row.role) report.lessAccess.push(`${names.get(row.account)}: has the lower role in ${teams.get(row.team)}, ${LEVEL[level]}`);
    add('roles', ['team', 'account'], { ...row, role: LEVEL[level] });
  }
  for await (const row of rows('passkeys')) add('passkeys', ['id'], row);

  // Pages point at each other, so those columns follow when all pages are there.
  const pages = new Map<Value, { team: string; revision: number | null }>(), links: string[] = [];
  for await (const { parent, proposes, ...row } of rows('pages')) {
    if (!teams.has(row.team) || !names.has(row.author)) { report.leftOut.push(`A page that was made while the backup was made: ${row.id}`); continue; }
    pages.set(row.id, { team: teams.get(row.team)!, revision: row.revision as number | null });
    add('pages', ['id'], row);
    for (const [column, target] of Object.entries({ parent, proposes })) if (target) links.push(`UPDATE pages SET ${column} = (SELECT p.id FROM pages p WHERE p.id = ${literals(target)[0]}) WHERE id = ${literals(row.id)[0]};`);
  }
  links.forEach(to.sql);
  const found = new Set<Value>();
  for await (const row of rows('revisions')) {
    const page = pages.get(row.page);
    // A version that was published after its page was copied may be under another access level.
    if (!page || Number(row.n) > (page.revision ?? 0)) continue;
    add('revisions', ['page', 'n'], row);
    if (row.n !== page.revision) continue;
    // Search is built again from the text itself, with the same code as when a page is published.
    found.add(row.page);
    const { text } = digest(String(row.body));
    add('texts', ['page'], { page: row.page, name: nameOf(String(row.title)), title: row.title, body: text });
    to.page(page.team, String(row.title), String(row.page), String(row.body));
  }
  for await (const row of rows('drafts')) if (pages.has(row.page)) add('drafts', ['page'], row);
  for await (const row of rows('shares')) if (pages.has(row.page) && keeps(row.account)) add('shares', ['page', 'account'], row);
  for await (const row of rows('labels')) if (pages.has(row.page)) add('labels', ['page', 'label'], row);
  for await (const row of rows('watching')) if (pages.has(row.page) && names.has(row.account)) add('watching', ['account', 'page'], row);
  for await (const row of rows('reviewers')) if (pages.has(row.page) && names.has(row.account)) add('reviewers', ['page', 'account'], row);
  for await (const row of rows('links')) if (pages.has(row.page)) add('links', ['page', 'name'], { ...row, target: pages.has(row.target) ? row.target : null });
  for (const [page, { revision }] of pages) if (revision !== null && !found.has(page)) {
    report.leftOut.push(`A page that was deleted while the backup was made: ${page}`);
    to.sql(`DELETE FROM pages WHERE id = ${literals(page)[0]};`);
    pages.delete(page);
  }

  // Each one keeps the access level that it had, whatever happened to its page since.
  const comments = new Set<Value>();
  for await (const row of rows('comments')) {
    if (!pages.has(row.page) || !names.has(row.account) || (row.thread !== null && !comments.has(row.thread))) continue;
    comments.add(row.id);
    add('comments', ['id'], row);
  }

  const proposals = new Set<Value>(), asked = new Map<string, { id: Value; saved: string }>();
  for await (const row of rows('proposals')) {
    // One that started from a version which was published after its page was copied has nothing to compare with.
    if (!names.has(row.account) || Number(row.base) > (pages.get(row.page)?.revision ?? 0)) continue;
    // Someone who withdrew a change and started another one meanwhile may have both in the copy. The one that was saved last stays.
    const both = `${row.page} ${row.account}`, old = asked.get(both);
    if (old && old.saved >= String(row.saved)) continue;
    if (old) { to.sql(`DELETE FROM proposals WHERE id = ${literals(old.id)[0]};`); proposals.delete(old.id); }
    asked.set(both, { id: row.id, saved: String(row.saved) });
    proposals.add(row.id);
    add('proposals', ['id'], names.has(row.approver) ? row : { ...row, approver: null, approved: null, approved_page: null });
  }

  const apis = new Set<Value>();
  for await (const row of rows('apis')) {
    if (!teams.has(row.team) || !names.has(row.author)) { report.leftOut.push(`An API that was imported while the backup was made: ${row.id}`); continue; }
    apis.add(row.id);
    add('apis', ['id'], row);
    // Its endpoints are made again from the file, like search.
    try { for (const x of outline(String(row.source)).endpoints) add('endpoints', ['api', 'id'], { api: row.id, ...x, words: wordsOf(x) }); } catch { report.leftOut.push(`The endpoints of an API that this version cannot read: ${row.id}`); }
  }
  for await (const row of rows('api_shares')) if (apis.has(row.api) && keeps(row.account)) add('api_shares', ['api', 'account'], row);

  const files = new Set<Value>();
  for await (const row of rows('files')) {
    if (row.state !== 'ready') continue;
    files.add(row.id);
    add('files', ['id'], { ...row, page: pages.has(row.page) ? row.page : null });
    for (let n = 0; n < Math.ceil(Number(row.size) / PIECE); n++) {
      const name = pieceName(String(row.id), n), bytes = await read(name);
      if (!bytes) { report.missingFiles.push(`${row.name} (${row.id})`); break; }
      to.file(String(row.id), await seal.open(name, bytes), n === 0);
    }
  }
  for await (const row of rows('uses')) if (pages.has(row.page) && files.has(row.file)) add('uses', ['page', 'n', 'file'], row);
  for await (const row of rows('shown')) if (proposals.has(row.proposal) && files.has(row.file)) add('shown', ['proposal', 'file'], row);
  for await (const row of rows('audit')) add('audit', ['id'], row);

  if (invitation) {
    const who = people.find((x) => x.email === invitation.email.trim().toLowerCase() && x.admin && !x.disabled);
    if (!who) throw new Error('No admin has this address.');
    const now = new Date(), expires = new Date(now.getTime() + 86_400_000);
    // The account is its own actor, as with a recovery code: the old passkeys end when the link is used.
    add('invitations', ['id'], { id: crypto.randomUUID().replaceAll('-', ''), hash: invitation.hash, email: who.email, name: who.name, kind: who.kind, account: who.id, actor: who.id, created: now.toISOString(), expires: expires.toISOString() });
  }
  return report;
}
