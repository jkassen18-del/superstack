import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_DAY, MAX_STORED } from '../src/shared/content';
import { kindOf, MOST, nameFor } from '../src/shared/files';
import { SAMPLES } from './support/files';
import { PEOPLE, site, type Site, type Who } from './support/site';

let s: Site;
const EVERYONE: Who[] = [null, ...PEOPLE];
beforeEach(async () => {
  s = await site();
  await s.call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  for (const [who, role] of [['olu', 'owner'], ['eli', 'editor'], ['vic', 'viewer']]) await s.db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['eng', who, role] }]);
});
const image = (id: string) => `@[image](${id} A cat)`;
const draft = async (who: Who = 'eli', title = 'Page', body = 'x') => (await s.call(who, 'POST', '/pages', { team: 'eng', title, body })).body.id as string;
const version = async (id: string) => (await s.db.query<{ version: number }>('SELECT version FROM pages WHERE id = ?', [id]))[0].version;
const save = async (who: Who, id: string, body: string) => s.call(who, 'PUT', `/pages/${id}/draft`, { version: await version(id), title: 'Page', body });
const publish = async (who: Who, id: string, visibility?: string) => { const done = await s.call(who, 'POST', `/pages/${id}/publish`, { version: await version(id), visibility }); expect(done.status).toBe(200); };
const add = async (page: string, who: Who = 'eli') => { const up = await s.upload(who, page, 'cat.png', SAMPLES.png); expect(up.status).toBe(201); return up.body.id; };
/** Everyone who can open a file. */
const readers = async (file: string) => { const out: Who[] = []; for (const who of EVERYONE) { const { status } = await s.send(who, 'GET', `/files/${file}`); expect([200, 404]).toContain(status); if (status === 200) out.push(who); } return out; };
/** A page of eli at a level, with a file in it. */
async function shown(level: string) {
  const page = await draft(), file = await add(page);
  expect((await save('eli', page, image(file))).status).toBe(200);
  await publish('eli', page, level === 'public' ? 'team' : level);
  if (level === 'public') expect((await s.call('olu', 'PUT', `/pages/${page}/visibility`, { version: await version(page), visibility: 'public' })).status).toBe(200);
  return { page, file };
}

describe('who can open a file', () => {
  it('is whoever can read the page that shows it, at each level', async () => {
    for (const [level, who] of Object.entries({ public: [null, 'ana', 'olu', 'eli', 'vic', 'mia', 'gus', 'dan'], company: ['ana', 'olu', 'eli', 'vic', 'mia'], team: ['olu', 'eli', 'vic'], private: ['eli'] } as Record<string, Who[]>)) {
      const { page, file } = await shown(level);
      expect([level, await readers(file)]).toEqual([level, who]);
      for (const x of EVERYONE) expect([level, x, (await s.call(x, 'GET', `/pages/${page}`)).status === 200]).toEqual([level, x, who.includes(x)]);
    }
  });

  it('looks the same when the file is hidden and when it does not exist', async () => {
    const { file } = await shown('private');
    for (const who of [null, 'ana', 'olu', 'mia', 'gus', 'dan'] as Who[]) {
      const [real, fake] = [await s.send(who, 'GET', `/files/${file}`), await s.send(who, 'GET', `/files/${'f'.repeat(32)}`)];
      expect([real.status, await real.text(), [...real.headers]]).toEqual([fake.status, await fake.text(), [...fake.headers]]);
    }
  });

  it('follows the draft, the published text and the history, and ends with a share', async () => {
    const { page, file } = await shown('company'), next = await add(page);
    // Only the uploader sees it until it is in the draft. Then those who can open the draft do.
    expect(await readers(next)).toEqual(['eli']);
    await save('eli', page, image(next));
    expect(await readers(next)).toEqual(['olu', 'eli']);
    await publish('eli', page);
    expect(await readers(next)).toEqual(['ana', 'olu', 'eli', 'vic', 'mia']);
    // The first image is now only in an earlier version.
    expect(await readers(file)).toEqual(['olu', 'eli']);
    const { page: own, file: mine } = await shown('private');
    await s.call('eli', 'PUT', `/pages/${own}/shares/mia`, { level: 'view' });
    expect(await readers(mine)).toEqual(['eli', 'mia']);
    await s.call('eli', 'DELETE', `/pages/${own}/shares/mia`);
    expect(await readers(mine)).toEqual(['eli']);
  });

  it('keeps a file of a private version with its author after the page is opened', async () => {
    const { page, file } = await shown('private');
    await save('eli', page, 'No image now');
    await publish('eli', page, 'team');
    expect(await readers(file)).toEqual(['eli']);
  });

  it('is nobody while the page is in the trash, and the same people after it comes back', async () => {
    const { page, file } = await shown('team');
    await s.call('eli', 'POST', `/pages/${page}/trash`);
    expect(await readers(file)).toEqual([]);
    await s.call('eli', 'POST', `/pages/${page}/restore`);
    expect(await readers(file)).toEqual(['olu', 'eli', 'vic']);
    const open = await shown('public');
    await s.call('eli', 'POST', `/pages/${open.page}/trash`);
    await s.call('eli', 'POST', `/pages/${open.page}/restore`);
    expect(await readers(open.file)).toEqual(['olu', 'eli', 'vic']);
  });
});

describe('a text that names a file', () => {
  it('cannot open a file that its writer cannot see', async () => {
    const { file } = await shown('private'), own = await draft('olu'), missing = 'f'.repeat(32);
    for (const id of [file, missing]) for (const body of [image(id), `x\n\n@[file](${id} a)`, `:::details a\n@[video](${id})\n:::`, `\`\`\`\n${image(id)}\n\`\`\``, `@[image]( ${id} a)`, `x\r${image(id)}`]) {
      const saved = await save('olu', own, body), made = await s.call('olu', 'POST', '/pages', { team: 'eng', title: 'New', body });
      expect([body, saved.status, made.status]).toEqual([body, 422, 422]);
      expect(saved.text).toBe(made.text);
    }
    expect(await readers(file)).toEqual(['eli']);
    expect(await s.db.query('SELECT 1 FROM uses WHERE page = ?', [own])).toEqual([]);
  });

  it('can show a file of another page that the writer can read, and it then stays when that page goes', async () => {
    const { page, file } = await shown('team'), other = await draft('olu', 'Other');
    expect((await save('olu', other, image(file))).status).toBe(200);
    await publish('olu', other, 'company');
    expect(await readers(file)).toEqual(['ana', 'olu', 'eli', 'vic', 'mia']);
    await s.call('eli', 'POST', `/pages/${page}/trash`);
    await s.call('olu', 'DELETE', `/pages/${page}`);
    expect(await readers(file)).toEqual(['ana', 'olu', 'eli', 'vic', 'mia']);
    expect(s.files.all.has(file)).toBe(true);
  });

  it('is refused when the file is hidden between the check and the save', async () => {
    const { page, file } = await shown('team'), other = await draft('vic'), batch = s.db.batch;
    expect(other).toBeUndefined();
    const own = await draft('olu');
    // The page with the file becomes private just before the save.
    s.db.batch = async (list) => { s.db.batch = batch; await batch([{ sql: "UPDATE pages SET visibility = 'private' WHERE id = ?", params: [page] }, { sql: "UPDATE revisions SET visibility = 'private' WHERE page = ?", params: [page] }]); return batch(list); };
    expect((await save('olu', own, image(file))).status).toBe(409);
    expect(await s.db.query('SELECT 1 FROM uses WHERE page = ?', [own])).toEqual([]);
  });

  it('cannot name too many files', async () => {
    const id = await draft(), many = Array.from({ length: 201 }, (_, i) => image(i.toString(16).padStart(32, '0'))).join('\n');
    expect((await save('eli', id, many)).body.error).toContain('200 files');
  });
});

describe('an upload', () => {
  it('needs the right to write the page', async () => {
    const { page } = await shown('company');
    for (const [who, status] of [[null, 401], ['dan', 401], ['gus', 404], ['mia', 403], ['vic', 403], ['ana', 403], ['olu', 201], ['eli', 201]] as [Who, number][]) expect([who, (await s.upload(who, page, 'a.png', SAMPLES.png)).status]).toEqual([who, status]);
    expect((await s.upload('olu', await draft(), 'a.png', SAMPLES.png)).status).toBe(404);
    expect((await s.upload('eli', page, 'a.png', SAMPLES.png, { origin: 'https://evil.example' })).status).toBe(403);
    await s.call('eli', 'PUT', `/pages/${page}/shares/mia`, { level: 'edit' });
    expect((await s.upload('mia', page, 'a.png', SAMPLES.png)).status).toBe(201);
  });

  it('is refused when the right to write ends while the request runs', async () => {
    const { page } = await shown('company'), batch = s.db.batch;
    s.db.batch = async (list) => { s.db.batch = batch; await batch([{ sql: "UPDATE roles SET role = 'viewer' WHERE account = 'eli'", params: [] }]); return batch(list); };
    expect((await s.upload('eli', page, 'a.png', SAMPLES.png)).status).toBe(403);
    expect(s.files.all.size).toBe(1);
  });

  it('is known by what is in it, not by its name', () => {
    const kind = (sample: keyof typeof SAMPLES, name: string) => kindOf(SAMPLES[sample], name)?.type;
    expect((['png', 'jpg', 'gif', 'webp', 'avif', 'mp4', 'webm', 'pdf'] as const).map((x) => kind(x, 'page.html'))).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/webm', 'application/pdf']);
    for (const x of ['svg', 'html', 'exe', 'heic', 'zip'] as const) for (const name of ['a.png', 'a.svg', 'a.html', 'a.pdf', 'a', 'a.zip', 'a.docm', 'a.constructor']) expect([x, name, kind(x, name)]).toEqual([x, name, undefined]);
    expect(kind('zip', 'Plan.DOCX')).toContain('wordprocessingml');
    expect(kind('text', 'a.csv')).toBe('text/csv; charset=utf-8');
    expect(kindOf(new Uint8Array([97, 0, 98]), 'a.txt')).toBeUndefined();
    expect(kindOf(new Uint8Array([97, 0xff, 98]), 'a.txt')).toBeUndefined();
    // A letter that is cut in half at the end of the first part is still text.
    expect(kindOf(new Uint8Array([97, 0xc3]), 'a.txt')?.kind).toBe('file');
  });

  it('gets a safe name with an ending that tells the truth', () => {
    expect(nameFor('../../etc/pass"wd\r\nX: 1.pdf', 'pdf')).toBe('etc pass wd X 1.pdf');
    expect(nameFor('invoice\u202Efdp.exe', 'pdf')).toBe('invoice fdp.exe.pdf');
    expect(nameFor('', 'png')).toBe('file.png');
    expect(nameFor('Ünïcode 猫.JPG', 'jpg')).toBe('Ünïcode 猫.jpg');
    expect([...nameFor('猫'.repeat(500), 'png')].length).toBe(104);
  });

  it('is refused when it is empty, too large, cut off, or of a kind that is not allowed', async () => {
    const id = await draft(), size = (n: number) => ({ 'content-length': `${n}` });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await s.upload('eli', id, 'a.png', SAMPLES.png, size(0))).body.error).toContain('empty');
    expect((await s.upload('eli', id, 'a.png', SAMPLES.png, size(MOST.image + 1))).body.error).toContain('an image of 10 MB');
    expect((await s.upload('eli', id, 'a.pdf', SAMPLES.pdf, size(MOST.file + 1))).body.error).toContain('a file of 25 MB');
    expect((await s.upload('eli', id, 'a.mp4', SAMPLES.mp4, size(MOST.video + 1))).body.error).toContain('90 MB');
    expect((await s.upload('eli', id, 'a.svg', SAMPLES.svg)).body.error).toContain('cannot be added');
    for (const n of [899, 901]) expect((await s.upload('eli', id, 'a.png', SAMPLES.png, size(n))).body.error).toContain('Not all');
    expect(s.files.all.size).toBe(0);
    // One that did not arrive can be used by nobody.
    const [{ id: lost }] = await s.db.query<{ id: string }>("SELECT id FROM files WHERE state = 'waiting'");
    expect((await save('eli', id, image(lost))).status).toBe(422);
    vi.restoreAllMocks();
  });

  it('is refused when all files together would take too much room', async () => {
    const id = await draft();
    await add(id);
    await s.db.batch([{ sql: "UPDATE files SET made = '2020-01-01', size = ?", params: [MAX_STORED - 899] }]);
    expect((await s.upload('eli', id, 'a.png', SAMPLES.png)).body.error).toContain('no room');
    await s.db.batch([{ sql: 'UPDATE files SET size = ?', params: [MAX_STORED - 900] }]);
    expect((await s.upload('eli', id, 'a.png', SAMPLES.png)).status).toBe(201);
  });

  it('is refused when one person adds too much in a day, but not for others', async () => {
    const id = await draft(), old = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    await add(id);
    const had = (size: number, hours: number) => s.db.batch([{ sql: 'UPDATE files SET size = ?, made = ?', params: [size, old(hours)] }]);
    await had(MAX_DAY - 899, 23);
    expect((await s.upload('eli', id, 'a.png', SAMPLES.png)).body.error).toContain('in one day');
    const theirs = (await s.call('olu', 'POST', '/pages', { team: 'eng', title: 'Olu' })).body.id;
    expect((await s.upload('olu', theirs, 'a.png', SAMPLES.png)).status).toBe(201);
    await s.db.batch([{ sql: "DELETE FROM files WHERE account = 'olu'" }]);
    await had(MAX_DAY - 899, 25);
    expect((await s.upload('eli', id, 'a.png', SAMPLES.png)).status).toBe(201);
  });

  it('answers clearly when the site has no place for files', async () => {
    const { createApp } = await import('../src/shared/app');
    expect(createApp({ db: s.db }).routes.some((r) => r.path.includes('files'))).toBe(false);
  });
});

describe('a download', () => {
  it('is never run or kept by the browser', async () => {
    const id = await draft(), { body: pdf } = await s.upload('eli', id, 'Plan "é".pdf', SAMPLES.pdf), cat = await add(id);
    const file = await s.send('eli', 'GET', `/files/${pdf.id}`), picture = await s.send('eli', 'GET', `/files/${cat}`);
    expect(file.headers.get('content-disposition')).toBe(`attachment; filename="Plan _.pdf"; filename*=UTF-8''Plan%20%C3%A9.pdf`);
    expect(picture.headers.get('content-disposition')).toMatch(/^inline/);
    for (const x of [file, picture]) {
      expect(x.headers.get('x-content-type-options')).toBe('nosniff');
      expect(x.headers.get('cache-control')).toBe('no-store');
      expect(x.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(x.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    }
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(SAMPLES.png);
  });

  it('gives one part of a video', async () => {
    const id = await draft(), { body: { id: film } } = await s.upload('eli', id, 'a.mp4', SAMPLES.mp4);
    const part = async (range: string) => { const res = await s.send('eli', 'GET', `/files/${film}`, undefined, { range }); return [res.status, res.headers.get('content-range'), res.headers.get('content-length'), (await res.arrayBuffer()).byteLength]; };
    expect(await part('bytes=0-')).toEqual([206, 'bytes 0-4999/5000', '5000', 5000]);
    expect(await part('bytes=10-19')).toEqual([206, 'bytes 10-19/5000', '10', 10]);
    expect(await part('bytes=-100')).toEqual([206, 'bytes 4900-4999/5000', '100', 100]);
    expect(await part('bytes=4990-9999')).toEqual([206, 'bytes 4990-4999/5000', '10', 10]);
    expect((await part('bytes=5000-')).slice(0, 2)).toEqual([416, 'bytes */5000']);
    for (const range of ['bytes=-', 'bytes=0-1,3-4', 'lines=1-2', 'bytes=x-']) expect([range, (await part(range))[0]]).toEqual([range, 200]);
    expect((await s.send('mia', 'GET', `/files/${film}`, undefined, { range: 'bytes=0-1' })).status).toBe(404);
  });
});

describe('a file that no page shows', () => {
  const old = (id: string, hours: number) => s.db.batch([{ sql: 'UPDATE files SET made = ? WHERE id = ?', params: [new Date(Date.now() - hours * 3_600_000).toISOString(), id] }]);
  it('is deleted after a day, and one in any version stays', async () => {
    const { page, file } = await shown('team'), left = await add(page), fresh = await add(page);
    await save('eli', page, 'No image');
    await publish('eli', page);
    for (const x of [file, left]) await old(x, 25);
    await old(fresh, 23);
    await add(page);
    expect([file, left, fresh].map((x) => s.files.all.has(x))).toEqual([true, false, true]);
    expect((await save('eli', page, image(left))).status).toBe(422);
  });

  it('is deleted at once with a page that is deleted for good', async () => {
    const { page, file } = await shown('team');
    await s.call('eli', 'POST', `/pages/${page}/trash`);
    expect((await s.call('olu', 'DELETE', `/pages/${page}`)).status).toBe(200);
    expect(s.files.all.size).toBe(0);
    expect(await s.db.query('SELECT * FROM files')).toEqual([]);
    expect(await readers(file)).toEqual([]);
  });

  it('is tried again when the file store fails, without stopping anyone', async () => {
    const { page, file } = await shown('team'), log = vi.spyOn(console, 'error').mockImplementation(() => {}), remove = s.files.delete;
    s.files.delete = async () => { throw new Error('down'); };
    await s.call('eli', 'POST', `/pages/${page}/trash`);
    expect((await s.call('olu', 'DELETE', `/pages/${page}`)).status).toBe(200);
    expect(s.files.all.has(file)).toBe(true);
    s.files.delete = remove;
    await add(await draft());
    expect(s.files.all.has(file)).toBe(false);
    log.mockRestore();
  });
});
