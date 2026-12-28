import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const root = new URL('../src/', import.meta.url);
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.startsWith('web/'));
const read = (f: string) => readFileSync(new URL(f, root), 'utf8');
const MARKDOWN = ['shared/inline.ts', 'shared/parse.ts'];
const CONTENT = ['shared/content.ts', 'shared/proposals.ts', 'shared/apis.ts', 'shared/policy.ts'];
/** Sign-in has its own tables, and reads accounts to know who someone is. */
const SIGN_IN = ['shared/auth.ts', 'shared/members.ts'], SIGN_IN_TABLES = ['accounts', 'audit', 'notices'];
/** So do the tokens of assistants (OFF-151). */
/** Backups are the one bulk read outside the policy (T27). The job copies, and the tool writes SQL for an empty database. */
const BACKUP = ['shared/backup.ts', 'shared/restore.ts'];
/** What starts the app on each kind of host, and with it the backup job. */
const STARTS = ['worker.ts', 'node/host.ts'], DATABASES = ['cloudflare/d1.ts', 'node/sqlite.ts'];
const TOKENS = 'shared/connections.ts', TOKEN_TABLES = [...SIGN_IN_TABLES, 'connections', 'spent'];

/** Decision 0003, rule 3 (T2). A new route or adapter that reads content by itself fails here. */
it('reaches content only through the repository, which asks for a viewer', () => {
  expect(files).toEqual(expect.arrayContaining([...CONTENT, 'shared/app.ts', 'cloudflare/d1.ts', 'node/sqlite.ts', 'node/host.ts']));
  const folder = new URL('../migrations/', import.meta.url);
  const tables = readdirSync(folder).filter((f) => f !== '0002_sign_in.sql').flatMap((f) => [...readFileSync(new URL(f, folder), 'utf8').matchAll(/CREATE (?:VIRTUAL )?TABLE (\w+)/g)].map((m) => m[1]));
  expect(tables).toEqual(expect.arrayContaining(['pages', 'texts', 'links', 'found']));
  const reads = (names: string[]) => new RegExp(`\\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\\s+["'\`\\[]?(?:${names.join('|')})\\b`, 'i');
  // `c.req.query` reads the address of a request.
  const runs = /(?<!\bc\.req)\.\s*(?:query|batch|prepare|exec)\b|\[\s*['"`](?:query|batch|prepare|exec)['"`]\s*\]/;
  for (const file of files.filter((f) => !CONTENT.includes(f) && !BACKUP.includes(f))) {
    // No route can start one, or read what it holds.
    if (!STARTS.includes(file)) expect([file, /from '[^']*\/(?:backup|restore)'/.test(read(file))]).toEqual([file, false]);
    const signsIn = SIGN_IN.includes(file) || file === TOKENS, may = file === 'shared/auth.ts' ? SIGN_IN_TABLES : TOKEN_TABLES;
    expect([file, reads(signsIn ? tables.filter((t) => !may.includes(t)) : tables).exec(read(file))?.[0]]).toEqual([file, undefined]);
    // These read Markdown with patterns, and import nothing that could reach a database.
    if (MARKDOWN.includes(file)) expect([file, /^import/m.test(read(file))]).toEqual([file, false]);
    else if (!DATABASES.includes(file) && !signsIn) expect([file, runs.exec(read(file))?.[0]]).toEqual([file, undefined]);
  }
  // The rules themselves only describe conditions.
  for (const file of ['shared/policy.ts', 'sqlite/dialect.ts']) expect([file, runs.test(read(file))]).toEqual([file, false]);
});

it('keeps the server side out of the browser, and takes the viewer first in every function', () => {
  for (const file of readdirSync(new URL('web/', root), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))) {
    expect([file, /from '[^']*\/(?:content|proposals|apis|ports|d1|sqlite|auth|members|app|clients|connections|connect-api|mcp|backup|restore|seal)'/.test(read(`web/${file}`))]).toEqual([file, false]);
  }
  const methods = ['shared/content.ts', 'shared/proposals.ts', 'shared/apis.ts'].flatMap((f) => [...read(f).matchAll(/^ {4}async (\w+)\((\w+): ?(\w+)/gm)]);
  expect(methods.map((m) => m[1])).toEqual(expect.arrayContaining(['page', 'proposal', 'publishProposal', 'replaceApi']));
  expect(methods.length).toBeGreaterThan(25);
  for (const [, name, first, type] of methods) expect([name, first, type]).toEqual([name, 'viewer', 'ViewerId']);
});
