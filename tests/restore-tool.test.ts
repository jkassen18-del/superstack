import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { backup } from '../src/shared/backup';
import { seal } from '../src/shared/seal';
import { drawer } from './support/files';
import { site } from './support/site';
import { sqlite } from './support/sqlite';

/** `npm run restore`, as an operator runs it in an emergency. */
const KEY = Buffer.alloc(32, 7).toString('base64');
let folder: string;
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'restore-'));
  await build({ root: `${import.meta.dirname}/..`, logLevel: 'silent', build: { ssr: 'scripts/restore.ts', outDir: join(folder, 'tool') } });
}, 60_000);
afterAll(() => { vi.useRealTimers(); rmSync(folder, { recursive: true }); });
const tool = (...args: string[]) => new Promise<{ code: number; text: string }>((done) => {
  execFile(process.execPath, [join(folder, 'tool/restore.js'), join(folder, 'copies'), ...args], { env: { ...process.env, BACKUP_KEY: KEY } }, (e, out, err) => done({ code: e ? Number(e.code) : 0, text: out + err }));
});

it('takes the newest backup, says which others there are, and never leaves half of one to fill a site with', async () => {
  const store = drawer();
  vi.useFakeTimers({ toFake: ['Date'] });
  const names: string[] = [];
  // Three sites wrote into the same folder on one day. The last one is the newest, whatever the random end of its name.
  for (const time of ['08:00:01', '08:00:02', '17:30:00']) {
    vi.setSystemTime(new Date(`2026-03-01T${time}Z`));
    const one = await site(), turn = backup(one.db, one.files, store, await seal(KEY));
    while (await turn());
    names.push((await one.db.query<{ id: string }>('SELECT id FROM backups'))[0].id);
  }
  // A new site that nobody has set up yet adds nothing.
  vi.setSystemTime(new Date('2026-03-01T18:00:00Z'));
  const empty = backup(sqlite(), drawer(), store, await seal(KEY)), before = store.all.size;
  expect([await empty(), store.all.size]).toEqual([undefined, before]);
  vi.useRealTimers();
  for (const [name, { bytes }] of store.all) { mkdirSync(dirname(join(folder, 'copies', name)), { recursive: true }); writeFileSync(join(folder, 'copies', name), bytes); }

  expect(names.map((x) => x.slice(0, 20))).toEqual(['2026-03-01-08-00-01-', '2026-03-01-08-00-02-', '2026-03-01-17-30-00-']);
  const out = join(folder, 'out'), { code, text } = await tool(out);
  expect([code, text]).toEqual([0, expect.stringContaining(`Backup ${names[2]}`)]);
  expect(text).toContain(`Other finished backups: ${names[1]}, ${names[0]}`);
  expect(readFileSync(join(out, 'restore.sql'), 'utf8')).toContain('accounts');
  expect(statSync(join(out, 'restore.sql')).mode & 0o077).toBe(0);

  const half = join(folder, 'half'), failed = await tool(half, '--admin', 'nobody@example.com');
  expect(failed.code).toBe(1);
  expect(existsSync(join(half, 'restore.sql'))).toBe(false);
  expect((await tool(join(folder, 'earlier'), '--backup', names[0])).text).toContain(`Backup ${names[0]}`);
}, 60_000);
