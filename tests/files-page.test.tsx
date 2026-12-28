// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { toExcel } from '../src/web/office';
import { pack } from '../src/web/zip';
import { SAMPLES } from './support/files';
import { browser, screen, type Screen } from './support/screen';

let at: Screen, box: HTMLElement, id: string;
const file = (name: string, type: string, bytes: Uint8Array<ArrayBuffer>) => new File([bytes], name, { type });
const png = () => file('IMG_1.png', 'image/png', SAMPLES.png), pdf = () => file('Plan.pdf', 'application/pdf', SAMPLES.pdf);
const surface = () => box.querySelector<HTMLElement>('.surface .doc')!;
const ready = () => at.until(() => expect(surface()).not.toBeNull());
const kept = async (check: (text: string) => void) => { await at.leave(); await at.until(async () => expect(box.querySelector('.editor header .hint')!.textContent).toBe('Saved')); check((await at.db.query<{ body: string }>('SELECT body FROM drafts WHERE page = ?', [id]))[0].body); };
/** Chooses files in the window of the system. */
const pick = (files: File[]) => act(async () => { const input = document.querySelector<HTMLInputElement>('body > input[type=file]')!; Object.defineProperty(input, 'files', { value: files }); input.dispatchEvent(new Event(files.length ? 'change' : 'cancel')); });
const bring = (el: HTMLElement, kind: 'paste' | 'drop', files: File[], text = '') => act(async () => { const e = new Event(kind, { bubbles: true, cancelable: true }), data = { getData: (t: string) => (t === 'text/plain' ? text : ''), files }; Object.assign(e, { clientX: 1, clientY: 1 }); Object.defineProperty(e, kind === 'paste' ? 'clipboardData' : 'dataTransfer', { value: data }); el.dispatchEvent(e); });
const drawn: string[] = [];

beforeAll(() => {
  browser();
  document.elementFromPoint = () => null;
  document.execCommand = () => false;
  // A photo is drawn again before it is sent.
  vi.stubGlobal('createImageBitmap', async (x: File) => { if (x.name.includes('broken')) throw new Error('no'); return { width: 4000, height: 3000, close() {} }; });
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage() {} })) as never;
  HTMLCanvasElement.prototype.toBlob = function (done, type) { drawn.push(`${this.width}x${this.height} ${type}`); done(new Blob([type === 'image/png' ? SAMPLES.png : SAMPLES.jpg])); };
});
beforeEach(async () => { localStorage.clear(); drawn.length = 0; at = await screen(); ({ box } = at); id = await at.page('Page', 'team', 'First\n\nLast'); });
afterEach(() => at.close());

it('adds an image from the toolbar, asks what it shows, and shows it to readers', async () => {
  await at.open(`/e/${id}`);
  await ready();
  await at.press('Image');
  await pick([png()]);
  await at.until(() => expect(box.querySelector('.part[data-part=embed]')).not.toBeNull());
  expect(drawn).toEqual(['2400x1800 image/png']);
  expect(box.querySelector('.arriving')).toBeNull();
  await at.type('.part[data-part=embed] input', 'A cat asleep ');
  await kept((text) => expect(text).toMatch(/^First\n\n@\[image\]\([0-9a-f]{32} A cat asleep\s?\)\n\nLast$|^@\[image\]\([0-9a-f]{32} A cat asleep\s?\)\n\nFirst|Last/));
  await at.press('Publish');
  await at.press('Publish');
  await at.until(() => expect(box.querySelector('.doc img.picture')).not.toBeNull());
  const image = box.querySelector<HTMLImageElement>('.doc img.picture')!;
  expect(image.alt).toBe('A cat asleep');
  expect((await at.send('vic', 'GET', image.getAttribute('src')!.replace('/api', ''))).status).toBe(200);
  expect((await at.send('mia', 'GET', image.getAttribute('src')!.replace('/api', ''))).status).toBe(404);
  // A picture that cannot be loaded says so.
  await act(async () => { image.dispatchEvent(new Event('error')); });
  expect(at.text()).toContain('This image is not available.');
}, 15000);

it('takes pasted and dropped files in both editors, and leaves pasted text alone', async () => {
  await at.open(`/e/${id}`);
  await ready();
  await bring(surface(), 'paste', [png()]);
  await at.until(() => expect(box.querySelectorAll('.part[data-part=embed]')).toHaveLength(1));
  await bring(surface(), 'drop', [pdf(), png()]);
  await at.until(() => expect(box.querySelectorAll('.part[data-part=embed]')).toHaveLength(3));
  await bring(surface(), 'paste', [png()], 'only words');
  await at.settle();
  expect(at.as.sent.filter((x) => x.startsWith('POST') && x.includes('/files'))).toHaveLength(3);
  await at.press('Markdown');
  const area = box.querySelector<HTMLTextAreaElement>('#body')!;
  area.setSelectionRange(area.value.length, area.value.length);
  await bring(area, 'paste', [pdf()]);
  await at.until(() => expect(area.value.match(/@\[file\]\([0-9a-f]{32} Plan\.pdf\)/g)).toHaveLength(2));
  await kept((text) => expect(text.match(/^@\[(image|file)\]/gm)).toHaveLength(4));
}, 15000);

it('says why a file is refused, and keeps the text', async () => {
  await at.open(`/e/${id}`);
  await ready();
  await bring(surface(), 'paste', [file('x.svg', 'image/svg+xml', SAMPLES.svg)]);
  await at.until(() => expect(box.textContent).toContain('This kind of file cannot be added'));
  await bring(surface(), 'paste', [file('broken.heic', 'image/heic', SAMPLES.heic)]);
  await at.until(() => expect(box.textContent).toContain('broken.heic cannot be read as an image'));
  expect(box.querySelector('.arriving')).toBeNull();
  await at.press('Image');
  await pick([]);
  expect(document.querySelector('body > input[type=file]')).toBeNull();
  expect(surface().textContent).toBe('FirstLast');
}, 15000);

it('shows a video with controls, a file to download, and a note for one that is missing', async () => {
  const film = (await at.upload('eli', id, 'Tour.mp4', SAMPLES.mp4)).body.id, plan = (await at.upload('eli', id, 'Plan.pdf', SAMPLES.pdf)).body.id;
  const made = await at.page('Files', 'company', 'x'), old = (await at.call('eli', 'GET', `/pages/${made}`)).body.version;
  expect((await at.call('eli', 'PUT', `/pages/${made}/draft`, { version: old, title: 'Files', body: `@[video](${film} A tour)\n\n@[file](${plan} The plan.pdf)\n\n@[video](Old title)` })).status).toBe(200);
  await at.open(`/e/${made}`);
  await ready();
  const video = box.querySelector('video')!;
  expect([video.getAttribute('src'), video.controls, video.getAttribute('aria-label')]).toEqual([`/api/files/${film}`, true, 'A tour']);
  const link = box.querySelector<HTMLAnchorElement>('a.file')!;
  expect([link.getAttribute('href'), link.hasAttribute('download'), link.textContent]).toEqual([`/api/files/${plan}`, true, 'The plan.pdfDownload']);
  expect(box.textContent).toContain('Old title This video is not available.');
}, 15000);

/** Chooses files in the import window. */
const choose = (files: File[]) => act(async () => { const input = box.querySelector<HTMLInputElement>('dialog input[type=file]')!; Object.defineProperty(input, 'files', { value: files, configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); });
const bytesOf = (blob: Blob) => new Promise<Uint8Array<ArrayBuffer>>((done) => { const r = new FileReader(); r.onload = () => done(new Uint8Array(r.result as ArrayBuffer)); r.readAsArrayBuffer(blob); });
/** jsdom has files that nothing can read. */
const readable = (name: string, bytes: Uint8Array<ArrayBuffer>) => Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes.buffer });

it('exports the published text only, in each form, and prints with everything open', async () => {
  const saved: { name: string; blob: Blob }[] = [], blobs = new Map<string, Blob>(), click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = (b) => { const at = `blob:${blobs.size}`; blobs.set(at, b as Blob); return at; };
  HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, blob: blobs.get(this.href)! }); else click.call(this); };
  const made = await at.page('Costs: 2026', 'company', '| a |\n|---|\n| 1 |\n\n:::details More\nInside\n:::'), { version } = (await at.call('eli', 'GET', `/pages/${made}`)).body;
  await at.call('eli', 'PUT', `/pages/${made}/draft`, { version, title: 'Costs: 2026', body: 'Secret draft' });
  await at.open(`/p/${made}`);
  for (const kind of ['Word', 'Excel', 'Markdown']) { await at.press('Export'); await at.press(kind); await at.until(() => expect(box.querySelector('dialog')).toBeNull()); }
  expect(saved.map((x) => x.name)).toEqual(['Costs 2026.docx', 'Costs 2026.xlsx', 'Costs 2026.md']);
  for (const { blob } of saved) expect(new TextDecoder().decode(await bytesOf(blob))).not.toContain('Secret draft');
  let open: boolean | undefined;
  window.print = () => { open = box.querySelector<HTMLDetailsElement>('.doc details')!.open; };
  await at.press('Export');
  await at.press('PDF');
  await at.until(() => expect(open).toBe(true));
  await at.until(() => expect(box.querySelector<HTMLDetailsElement>('.doc details')!.open).toBe(false));
  HTMLAnchorElement.prototype.click = click;
}, 20000);

it('imports Word with its images, and Excel, and says what it cannot read', async () => {
  const docx = await bytesOf(pack({ 'word/document.xml': '<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r"><w:body><w:p><w:r><w:t>Before</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="i"/></w:drawing></w:r></w:p></w:body></w:document>', 'word/_rels/document.xml.rels': '<Relationships><Relationship Id="i" Type="x/image" Target="media/a.png"/></Relationships>', 'word/media/a.png': SAMPLES.png }, 'x'));
  await at.open('/d/eng');
  await at.press('New page');
  await at.press('Import');
  await choose([readable('My plan.docx', docx), readable('Costs.xlsx', await bytesOf(toExcel('| a |\n|---|\n| =1 |'))), readable('bad.docx', SAMPLES.pdf)]);
  await at.until(() => expect(box.querySelectorAll('dialog .files li')).toHaveLength(3));
  expect(box.querySelector('dialog .files')!.textContent).toContain('BadThis file is damaged, or protected with a password.');
  await at.press('Import 2 pages');
  await at.until(() => expect(box.querySelector('dialog')).toBeNull());
  const drafts = await at.db.query<{ title: string; body: string; page: string }>("SELECT title, body, page FROM drafts WHERE title IN ('My plan', 'Costs') ORDER BY title");
  expect(drafts.map((d) => d.body.replace(/[0-9a-f]{32}/, 'ID').trim())).toEqual(['## Table 1\n\n| a |\n|---|\n| =1 |', 'Before\n\n@[image](ID)']);
  expect(await at.db.query('SELECT 1 FROM uses WHERE page = ?', [drafts[1].page])).toHaveLength(1);
}, 20000);

it('says which files are over the limit of one import', async () => {
  await at.open('/d/eng');
  await at.press('New page');
  await at.press('Import');
  await choose(Array.from({ length: 102 }, (_, i) => readable(`Note ${i}.md`, new TextEncoder().encode('Words'))));
  await at.until(() => expect(box.querySelectorAll('dialog .files li')).toHaveLength(102));
  expect([at.button('Import 100 pages') !== undefined, box.querySelector('dialog .files li:last-child')!.textContent]).toEqual([true, expect.stringContaining('Only 100 files at a time')]);
}, 20000);
