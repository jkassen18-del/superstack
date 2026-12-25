import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const root = new URL('../src/', import.meta.url);
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.startsWith('web/'));
const read = (f: string) => readFileSync(new URL(f, root), 'utf8');
const CONTENT = ['shared/content.ts', 'shared/policy.ts'];

/** Decision 0003, rule 3 (T2). A new route or adapter that reads content by itself fails here. */
it('reaches content only through the repository, which asks for a viewer', () => {
  expect(files).toEqual(expect.arrayContaining([...CONTENT, 'shared/app.ts', 'cloudflare/d1.ts']));
  const tables = [...readFileSync(new URL('../migrations/0001_content.sql', import.meta.url), 'utf8').matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
  expect(tables).toContain('pages');
  const touches = new RegExp(`\\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\\s+["'\`\\[]?(?:${tables.join('|')})\\b`, 'i');
  const runs = /\.\s*(?:query|batch|prepare|exec)\b|\[\s*['"`](?:query|batch|prepare|exec)['"`]\s*\]/;
  for (const file of files.filter((f) => !CONTENT.includes(f))) {
    expect([file, touches.exec(read(file))?.[0]]).toEqual([file, undefined]);
    if (file !== 'cloudflare/d1.ts') expect([file, runs.exec(read(file))?.[0]]).toEqual([file, undefined]);
  }
  // The rules themselves only describe conditions.
  expect(runs.test(read('shared/policy.ts'))).toBe(false);
});

it('keeps the server side out of the browser, and takes the viewer first in every function', () => {
  for (const file of readdirSync(new URL('web/', root), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))) {
    expect([file, /from '[^']*\/(?:content|ports|d1)'/.test(read(`web/${file}`))]).toEqual([file, false]);
  }
  const source = read('shared/content.ts'), methods = [...source.matchAll(/^ {4}async (\w+)\((\w+): ?(\w+)/gm)];
  expect(methods.length).toBeGreaterThan(25);
  for (const [, name, first, type] of methods) expect([name, first, type]).toEqual([name, 'viewer', 'ViewerId']);
});
