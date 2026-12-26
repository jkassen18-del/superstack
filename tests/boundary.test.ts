import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const root = new URL('../src/', import.meta.url);
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.startsWith('web/'));
const read = (f: string) => readFileSync(new URL(f, root), 'utf8');
const CONTENT = ['shared/content.ts', 'shared/policy.ts'];
/** Sign-in has its own tables, and reads accounts to know who someone is. */
const SIGN_IN = ['shared/auth.ts', 'shared/members.ts'], SIGN_IN_TABLES = ['accounts', 'audit', 'notices'];

/** Decision 0003, rule 3 (T2). A new route or adapter that reads content by itself fails here. */
it('reaches content only through the repository, which asks for a viewer', () => {
  expect(files).toEqual(expect.arrayContaining([...CONTENT, 'shared/app.ts', 'cloudflare/d1.ts']));
  const tables = [...readFileSync(new URL('../migrations/0001_content.sql', import.meta.url), 'utf8').matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
  expect(tables).toContain('pages');
  const reads = (names: string[]) => new RegExp(`\\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\\s+["'\`\\[]?(?:${names.join('|')})\\b`, 'i');
  // `c.req.query` reads the address of a request.
  const runs = /(?<!\bc\.req)\.\s*(?:query|batch|prepare|exec)\b|\[\s*['"`](?:query|batch|prepare|exec)['"`]\s*\]/;
  for (const file of files.filter((f) => !CONTENT.includes(f))) {
    const signsIn = SIGN_IN.includes(file);
    expect([file, reads(signsIn ? tables.filter((t) => !SIGN_IN_TABLES.includes(t)) : tables).exec(read(file))?.[0]]).toEqual([file, undefined]);
    if (file !== 'cloudflare/d1.ts' && !signsIn) expect([file, runs.exec(read(file))?.[0]]).toEqual([file, undefined]);
  }
  // The rules themselves only describe conditions.
  expect(runs.test(read('shared/policy.ts'))).toBe(false);
});

it('keeps the server side out of the browser, and takes the viewer first in every function', () => {
  for (const file of readdirSync(new URL('web/', root), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))) {
    expect([file, /from '[^']*\/(?:content|ports|d1|auth|members|app)'/.test(read(`web/${file}`))]).toEqual([file, false]);
  }
  const source = read('shared/content.ts'), methods = [...source.matchAll(/^ {4}async (\w+)\((\w+): ?(\w+)/gm)];
  expect(methods.length).toBeGreaterThan(25);
  for (const [, name, first, type] of methods) expect([name, first, type]).toEqual([name, 'viewer', 'ViewerId']);
});
