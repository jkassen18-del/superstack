import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { hash, secret } from '../src/shared/members';
import { restore } from '../src/shared/restore';
import { seal } from '../src/shared/seal';

/** `npm run restore -- <folder with the backups> <new folder>`. How to use it: docs/backup.md */
const args = process.argv.slice(2), given = (name: string) => { const at = args.indexOf(name); return at < 0 ? undefined : args.splice(at, 2)[1]; };
const stop = (message: string): never => { console.error(message); process.exit(1); };
const wanted = given('--backup'), admin = given('--admin'), readable = args.includes('--pages');
const [from, out] = args.filter((x) => x !== '--pages');
if (!from || !out) stop('Usage: npm run restore -- <folder with the backups> <new folder> [--backup name] [--admin email] [--pages]');
if (existsSync(out) && readdirSync(out).length) stop(`"${out}" is not empty. Give the name of a new folder.`);

async function key() {
  if (process.env.BACKUP_KEY) return process.env.BACKUP_KEY;
  if (!stdin.isTTY) return readFileSync(0, 'utf8').trim();
  // Read without showing it, and without leaving it in the history of the shell.
  stdout.write('Key for the backups: ');
  stdin.setRawMode(true); stdin.setEncoding('utf8');
  let typed = '';
  for await (const chunk of stdin) for (const c of chunk as string) {
    if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdout.write('\n'); return typed; }
    if (c === '\u0003') process.exit(130);
    typed = c === '\u007f' ? typed.slice(0, -1) : typed + c;
  }
  return typed;
}

const finished = readdirSync(from).filter((name) => /^\d{4}-\d\d-\d\d-[\w-]+$/.test(name) && existsSync(join(from, name, 'end'))).sort();
const id = wanted ?? finished.at(-1);
if (!id || !finished.includes(id)) stop(wanted ? `There is no finished backup "${wanted}" in "${from}".` : `There is no finished backup in "${from}".`);

try {
  const closed = await seal(await key());
  // Only the person who runs this can read the result.
  for (const folder of ['', 'files', ...(readable ? ['pages'] : [])]) mkdirSync(join(out, folder), { recursive: true, mode: 0o700 });
  const sql = openSync(join(out, 'restore.part'), 'wx', 0o600), token = admin && secret();
  const safe = (name: string) => name.normalize('NFC').replace(/[^\p{L}\p{N}\p{M} _-]+/gu, ' ').trim().slice(0, 80) || 'Page';
  const report = await restore(id!, async (name) => (existsSync(join(from, name)) ? readFileSync(join(from, name)) : undefined), closed, {
    sql: (line) => { writeSync(sql, `${line}\n`); },
    file: (file, bytes, first) => { if (!/^\w+$/.test(file)) throw new Error('This backup holds an unknown file.'); (first ? writeFileSync : appendFileSync)(join(out, 'files', file), bytes, { mode: 0o600 }); },
    page: (team, title, page, text) => {
      if (!readable) return;
      const folder = join(out, 'pages', safe(team));
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writeFileSync(join(folder, `${safe(title)} ${page.slice(0, 8)}.md`), `# ${title}\n\n${text.trimEnd()}\n`, { mode: 0o600 });
    },
  }, { invitation: admin && token ? { email: admin, hash: await hash(token) } : undefined });
  closeSync(sql);
  // It has its name only when it is whole, so nobody fills a site with half of it.
  renameSync(join(out, 'restore.part'), join(out, 'restore.sql'));
  const list = (title: string, lines: string[]) => (lines.length ? [`${title}:`, ...lines.map((x) => `  ${x}`)] : []);
  // A name may hold characters that a terminal obeys.
  const plain = (line: string) => line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  const lines = [
    `Backup ${report.id}, made from ${report.started} to ${report.finished}`,
    ...list('Rows', Object.entries(report.rows).map(([table, n]) => `${table}: ${n}`)),
    ...list('Admins. Check that each of them should still be one', report.admins),
    ...list('Has less access than before. Check these first', report.lessAccess),
    ...list('Left out', report.leftOut),
    ...list('Files that the backup does not hold yet', report.missingFiles),
  ].map(plain);
  writeFileSync(join(out, 'report.txt'), `${lines.join('\n')}\n`, { mode: 0o600 });
  console.log(lines.join('\n'));
  if (finished.length > 1) console.log(`\nOther finished backups: ${finished.filter((name) => name !== id).slice(-10).reverse().join(', ')}`);
  console.log(`\nWritten to ${resolve(out)}. It is not encrypted: delete it when you are done.`);
  if (token) console.log(`\nThis link works once, for one day, after the restore. Open it on the restored site:\n  /sign-in#${token}`);
} catch (e) { stop((e as Error).message); }
