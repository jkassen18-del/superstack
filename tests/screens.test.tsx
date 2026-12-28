// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser, screen, type Screen } from './support/screen';
import type { Who } from './support/site';

/** The app and the real API together. eli writes most pages: an editor of Engineering. */
let at: Screen;
const start = async (who: Who, path?: string, first?: () => Promise<string | void>) => { at = await screen(who); const place = await first?.(); await at.open(place || path); };
const row = async (id: string) => (await at.db.query<{ visibility: string; revision: number | null; trashed: string | null; author: string }>('SELECT visibility, revision, trashed, author FROM pages WHERE id = ?', [id]))[0];
const get = async (who: Who, path: string) => (await at.call(who, 'GET', path)).body;
const toast = () => at.box.querySelector('.toast')!.textContent;
const dialog = () => at.box.querySelector('dialog')!;
const status = () => at.box.querySelector('.editor header .hint')!.textContent;
const leave = () => at.leave();

beforeAll(() => browser());
beforeEach(() => { localStorage.clear(); localStorage.setItem('editor-mode', 'markdown'); });
afterEach(async () => { await at.close(); vi.unstubAllGlobals(); browser(); });

describe('what each person sees', () => {
  it('starts empty, and leads the first admin to a team and a page', async () => {
    at = await screen('ana');
    await at.db.batch([{ sql: 'DELETE FROM roles' }, { sql: 'DELETE FROM teams' }]);
    await at.open('/');
    expect(at.text()).toContain('Make your first team');
    await at.press('New team');
    await at.type('dialog input[data-first]', 'Équipe Été');
    expect(dialog().textContent).toContain('/d/equipe-ete');
    await at.press('Create team');
    expect(location.pathname).toBe('/d/equipe-ete');
    expect(await at.db.query('SELECT account, role FROM roles')).toEqual([{ account: 'ana', role: 'owner' }]);
    await at.press('New page');
    await at.press('Blank page');
    expect(location.pathname).toMatch(/^\/e\/[0-9a-f]{32}$/);
    expect(at.box.querySelector<HTMLInputElement>('#title')!.value).toBe('');
  });

  it('gives a visitor a way in, and only public pages', async () => {
    await start(null, '/');
    expect(at.text()).toContain('Nothing is public here');
    expect(at.box.textContent).not.toContain('Engineering');
    await at.close();
    await start(null, '/', async () => { await at.page('Open page', 'public'); await at.page('Closed page', 'company'); });
    expect(at.text()).toContain('Open page');
    expect(at.box.innerHTML).not.toMatch(/Closed page|eli|Drafts|New team/);
  });

  it.each(['mia', 'gus', null] as const)('shows %s the same screen for a hidden page, site or draft as for one that does not exist', async (who) => {
    let id = '', draft = '';
    await start(who, '/p/nothing', async () => { id = await at.page('Secret', 'team'); draft = (await at.call('eli', 'POST', '/pages', { team: 'eng', title: 'Secret draft' })).body.id; });
    const shown = () => at.main().innerHTML.replaceAll(' tabindex="-1"', ''), missing = shown();
    expect(missing).toContain('Page not found');
    for (const path of [`/p/${id}`, `/e/${id}`, `/p/${draft}`, `/e/${draft}`, `/p/${'f'.repeat(32)}`, '/d/none', '/zzz']) { await at.visit(path); expect([path, shown()]).toEqual([path, missing]); }
    expect(at.box.innerHTML).not.toContain('Secret');
  });

  it('shows the buttons that the server allows', async () => {
    let id = '';
    await start('vic', '/', async () => { id = await at.page('Guide', 'company'); return `/p/${id}`; });
    const actions = () => [...at.box.querySelectorAll('.actions button')].map((b) => b.getAttribute('aria-label'));
    expect(actions()).toEqual(['Suggest a change', 'Watch', 'Copy link', 'Export']);
    await at.visit(`/e/${id}`);
    expect(at.text()).toContain('You can read this page, not edit it');
    await at.close();
    await start('eli', '/', async () => { id = await at.page('Guide', 'company'); return `/p/${id}`; });
    expect(actions()).toEqual(['Edit', 'Suggest a change', 'Share', 'History', 'Stop watching', 'Copy link', 'Export', 'Move', 'Move to trash']);
  });

  it('says so when there is no database, and when the site cannot be reached', async () => {
    at = await screen(null);
    at.as.fail = () => new Response('<html>', { status: 200 });
    await at.open('/');
    expect(at.text()).toContain('This site is not set up yet');
    await at.close();
    at = await screen('eli');
    at.as.fail = () => { throw new TypeError('offline'); };
    await at.open('/');
    expect(at.text()).toContain('There is no connection');
    at.as.fail = () => Response.json({ error: 'This site is closed while an admin checks it. Try again later.', code: 'closed' }, { status: 503 });
    await at.press('Try again');
    expect(at.text()).toContain('Closed for now');
    expect(at.box.querySelector('.blank a')?.getAttribute('href')).toBe('/sign-in');
    await at.close();
    at = await screen('eli');
    await at.open('/');
    expect(at.text()).toContain('Engineering');
  });

  it('reads every page of a long list', async () => {
    await start('mia', '/', async () => {
      const now = new Date().toISOString();
      const rows = Array.from({ length: 230 }, (_, i) => `p${String(i).padStart(3, '0')}`);
      await at.db.batch(rows.flatMap((id) => [
        { sql: "INSERT INTO pages (id, team, author, visibility, version, updated, stamp) VALUES (?, 'eng', 'eli', 'company', 1, ?, 's')", params: [id, now] },
        { sql: "INSERT INTO revisions (page, n, title, body, visibility, account, saved) VALUES (?, 1, ?, 'x', 'company', 'eli', ?)", params: [id, `Page ${id}`, now] },
        { sql: 'UPDATE pages SET revision = 1 WHERE id = ?', params: [id] },
      ]));
    });
    expect(at.box.querySelector('.site-cards small')!.textContent).toBe('230 pages');
  });
});

describe('writing', () => {
  it('saves by itself, publishes, and shows the page to others', async () => {
    await start('eli', '/', async () => `/e/${(await at.call('eli', 'POST', '/pages', { team: 'eng', title: 'Untitled' })).body.id}`);
    const id = location.pathname.slice(3);
    await at.type('#title', 'On call');
    await at.type('#body', 'Two weeks each.');
    expect(status()).toBe('Not saved yet');
    await at.until(() => expect(status()).toBe('Saved'));
    expect(await get('eli', `/pages/${id}/draft`)).toMatchObject({ title: 'On call', body: 'Two weeks each.' });
    expect((await at.call('olu', 'GET', `/pages/${id}`)).status).toBe(404);
    await at.press('Publish');
    await at.choose('Company');
    await at.press('Publish');
    expect(location.pathname).toBe(`/p/${id}`);
    expect(toast()).toBe('Published');
    expect(await get('mia', `/pages/${id}`)).toMatchObject({ title: 'On call', visibility: 'company' });
    expect(at.box.querySelector('.sites li')!.textContent).toBe('On call');
    // Only an owner of the team opens a page to the internet.
    expect(at.as.sent.filter((x) => x.endsWith('/publish'))).toHaveLength(1);
  });

  it('keeps typing that follows while a save is on its way, and publishes the last words', async () => {
    let id = '', free: () => void = () => {};
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/e/${id}`; });
    const send = globalThis.fetch;
    let held = true;
    vi.stubGlobal('fetch', async (path: string, more?: RequestInit) => { if (held && more?.method === 'PUT') { held = false; await new Promise<void>((r) => { free = r; }); } return send(path, more); });
    await at.type('#body', 'one');
    await leave();
    expect(status()).toBe('Saving');
    await at.type('#body', 'one two');
    await act(async () => free());
    await at.until(() => expect(status()).toBe('Saved'));
    expect((await get('eli', `/pages/${id}/draft`)).body).toBe('one two');
    await at.type('#body', 'one two three');
    await at.press('Publish');
    await at.press('Publish');
    expect((await get('vic', `/pages/${id}`)).body).toBe('one two three');
  });

  it('saves on the way out, so the page shows the new draft at once', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/e/${id}`; });
    await at.type('#body', 'Better words');
    // The save takes a while, and the page waits for it.
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', async (path: string, more?: RequestInit) => { if (more?.method === 'PUT') await new Promise((r) => setTimeout(r, 40)); return send(path, more); });
    await at.visit(`/p/${id}`);
    await at.until(() => expect(at.text()).toContain('Words of Guide'));
    expect(at.text()).toContain('There are unpublished changes');
    expect(at.text()).toContain('Words of Guide');
    expect((await get('eli', `/pages/${id}/draft`)).body).toBe('Better words');
    await at.press('Discard changes');
    expect(at.text()).not.toContain('unpublished changes');
    expect((await at.call('eli', 'GET', `/pages/${id}/draft`)).status).toBe(403);
    expect((await get('eli', `/pages/${id}`)).body).toBe('Words of Guide');
  });

  it('never saves over what someone else wrote, and lets the writer choose', async () => {
    let id = '';
    const other = async (body: string) => { const { version } = await get('olu', `/pages/${id}`); expect((await at.call('olu', 'PUT', `/pages/${id}/draft`, { version, title: 'Guide', body })).status).toBe(200); };
    const saved = async () => (await get('olu', `/pages/${id}/draft`)).body;
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/e/${id}`; });
    await other('Words of olu');
    await at.type('#body', 'Words of eli');
    await leave();
    expect(at.text()).toContain('Someone else changed this page while you were writing');
    expect(at.text()).toContain('Words of olu');
    expect(at.box.querySelector<HTMLTextAreaElement>('#body')!.value).toBe('Words of eli');
    expect(await saved()).toBe('Words of olu');
    // Typing goes on, and still nothing is saved without a choice.
    await at.type('#body', 'More words of eli');
    await leave();
    expect(await saved()).toBe('Words of olu');
    await at.press('Keep my text');
    expect(await saved()).toBe('More words of eli');
    await other('Again olu');
    await at.type('#body', 'Again eli');
    await leave();
    await at.press('Use their text');
    expect(at.box.querySelector<HTMLTextAreaElement>('#body')!.value).toBe('Again olu');
    await leave();
    expect(await saved()).toBe('Again olu');
  });

  it('goes on saving when only the version moved, such as after sharing', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/e/${id}`; });
    await at.call('eli', 'PUT', `/pages/${id}/shares/mia`, { level: 'view' });
    await at.type('#body', 'New words');
    await leave();
    expect(status()).toBe('Saved');
    expect((await get('eli', `/pages/${id}/draft`)).body).toBe('New words');
  });

  it('keeps the text when the session ends, and saves it after signing in as the same person only', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/e/${id}`; });
    at.as.who = null;
    await at.type('#body', 'Typed while signed out');
    await leave();
    expect(at.text()).toContain('You are signed out');
    expect(at.button('Sign in')).toBeDefined();
    // The app learns that nobody is signed in, and still keeps the text.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await leave();
    vi.restoreAllMocks();
    await at.until(() => expect(at.box.querySelector('.me')!.textContent).toBe('Sign in'));
    await at.visit('/sign-in');
    at.as.who = 'eli';
    await at.visit(`/e/${id}`);
    await at.until(() => expect(at.box.querySelector<HTMLTextAreaElement>('#body')?.value).toBe('Typed while signed out'));
    await at.until(() => expect(status()).toBe('Saved'));
    expect((await get('eli', `/pages/${id}/draft`)).body).toBe('Typed while signed out');
  });

  it('does not show one person the unsaved text of another', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/e/${id}`; });
    at.as.fail = (method) => (method === 'PUT' ? new Response('{"error":"Something went wrong. Try again."}', { status: 500 }) : undefined);
    await at.type('#body', 'Private thoughts of eli');
    await leave();
    expect(at.text()).toContain('Not saved');
    await at.visit('/');
    at.as.fail = undefined;
    at.as.who = 'olu';
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await leave();
    vi.restoreAllMocks();
    await at.visit(`/e/${id}`);
    expect(at.box.querySelector<HTMLTextAreaElement>('#body')!.value).toBe('Words of Guide');
    expect((await at.call('olu', 'GET', `/pages/${id}/draft`)).status).toBe(403);
  });

  it('says why when the page is gone, and keeps the text on the screen', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/e/${id}`; });
    await at.call('olu', 'POST', `/pages/${id}/trash`);
    await at.type('#body', 'Late words');
    await leave();
    expect(at.text()).toContain('Copy your text to keep it');
    expect(at.box.querySelector<HTMLTextAreaElement>('#body')!.value).toBe('Late words');
  });
});

describe('access', () => {
  it('shares with a person by name, changes what they can do, and stops', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); return `/p/${id}`; });
    await at.press('Share');
    await at.type('#person', 'mi');
    await at.until(() => expect(at.button('Add mia')).toBeDefined());
    await at.press('Add mia');
    expect((await get('mia', `/pages/${id}`)).body).toBe('Words of Guide');
    const level = dialog().querySelector<HTMLSelectElement>('.people select')!;
    await act(async () => { level.value = 'edit'; level.dispatchEvent(new Event('change', { bubbles: true })); });
    await at.settle();
    expect((await get('mia', `/pages/${id}`)).allowed).toContain('editDraft');
    await at.press('Remove mia');
    expect((await at.call('mia', 'GET', `/pages/${id}`)).status).toBe(404);
  });

  it('warns before a private page loses the people it was shared with', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); await at.call('eli', 'PUT', `/pages/${id}/shares/mia`, { level: 'view' }); return `/p/${id}`; });
    await at.press('Share');
    expect(dialog().textContent).not.toContain('removes everyone');
    await at.choose('Private');
    expect(dialog().textContent).toContain('removes everyone it was shared with');
    await at.press('Change who can read it');
    expect(await row(id)).toMatchObject({ visibility: 'private' });
    expect(await at.db.query('SELECT * FROM shares')).toEqual([]);
  });

  it('does not offer to open a private page wider while a draft waits', async () => {
    await start('eli', '/', async () => { const id = await at.page('Guide', 'private'), { version } = await get('eli', `/pages/${id}`); await at.call('eli', 'PUT', `/pages/${id}/draft`, { version, title: 'Guide', body: 'New' }); return `/p/${id}`; });
    await at.press('Share');
    const blocked = [...dialog().querySelectorAll('.levels label')].filter((x) => x.getAttribute('data-blocked') === 'true');
    expect(blocked).toHaveLength(3);
    for (const x of blocked) expect(x.textContent).toContain('Publish or discard your changes first');
  });
});

describe('history and trash', () => {
  it('restores an older version as a new one, and warns when a draft would be lost', async () => {
    let id = '';
    const change = async (body: string, publish: boolean) => { const { version } = await get('eli', `/pages/${id}`); const next = (await at.call('eli', 'PUT', `/pages/${id}/draft`, { version, title: 'Guide', body })).body.version; if (publish) await at.call('eli', 'POST', `/pages/${id}/publish`, { version: next }); };
    await start('eli', '/', async () => { id = await at.page('Guide'); await change('Second', true); await change('Waiting', false); return `/p/${id}`; });
    await at.press('History');
    expect(at.button('Restore this version')).toBeUndefined();
    await act(async () => dialog().querySelectorAll<HTMLElement>('.history li button')[1].click());
    await at.settle();
    expect(dialog().textContent).toContain('Words of Guide');
    expect(dialog().textContent).toContain('Restoring deletes them');
    await at.press('Delete the changes and restore');
    expect((await get('vic', `/pages/${id}`)).body).toBe('Words of Guide');
    expect((await get('eli', `/pages/${id}/history`)).versions).toHaveLength(3);
    expect(at.text()).toContain('Words of Guide');
  });

  it('moves a page to the trash and back, and lets an owner delete it for good', async () => {
    let id = '';
    await start('olu', '/', async () => { id = await at.page('Guide'); return `/p/${id}`; });
    await at.press('Move to trash');
    expect(dialog().textContent).toContain('Nobody can read it there');
    await at.press('Move to trash');
    expect(location.pathname).toBe('/d/eng');
    expect((await row(id)).trashed).not.toBeNull();
    await at.press('Trash');
    await at.press('Restore Guide');
    expect((await get('vic', `/pages/${id}`)).title).toBe('Guide');
    await at.call('olu', 'POST', `/pages/${id}/trash`);
    await at.press('Pages');
    await at.press('Trash');
    await at.press('Delete Guide for good');
    await at.press('Delete for good');
    expect(await row(id)).toBeUndefined();
  });
});

describe('importing files', () => {
  const files = async (list: Record<string, string>) => {
    const input = dialog().querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: Object.entries(list).map(([name, text]) => ({ name, size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer })), configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await at.until(() => expect(dialog().querySelectorAll('.files li')).toHaveLength(Object.keys(list).length));
  };
  const level = async (value: string) => act(async () => { const el = dialog().querySelector('select')!; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });

  it('makes pages at the chosen level, and leaves out titles that are already there', async () => {
    await start('olu', '/d/eng', async () => { await at.page('Leave'); });
    await at.press('New page');
    await at.press('Import files');
    await files({ 'leave.md': '# Leave\n\nMine', 'on-call.md': '---\ntitle: On call\n---\n\n<script>x</script>', 'again.md': '# On call' });
    expect(dialog().textContent).toContain('Engineering has a page with this title');
    await level('public');
    await at.press('Import 1 page');
    const { pages } = await get(null, '/pages');
    expect(pages.map((x: { title: string }) => x.title)).toEqual(['On call']);
    await at.visit(`/p/${pages[0].id}`);
    expect(at.box.querySelector('.doc script')).toBeNull();
    expect(at.box.querySelector('.doc')!.textContent).toBe('<script>x</script>');
  });

  it('says which file failed, and keeps the others', async () => {
    await start('eli', '/d/eng');
    await at.press('New page');
    await at.press('Import files');
    await files({ 'a.md': 'A', 'b.md': 'B' });
    let n = 0;
    at.as.fail = (method, path) => (method === 'POST' && path === '/pages' && ++n === 1 ? new Response('{"error":"Too many changes. Wait a minute."}', { status: 429 }) : undefined);
    await at.press('Import 2 pages');
    expect(dialog().textContent).toContain('Too many changes. Wait a minute.');
    expect((await get('eli', '/pages?list=drafts')).pages.map((x: { title: string }) => x.title)).toEqual(['B']);
    await at.press('Import 1 page');
    expect((await get('eli', '/pages?list=drafts')).pages).toHaveLength(2);
  });
});

describe('moving around', () => {
  it('changes the address, the title and the screen when a link is chosen', async () => {
    let id = '';
    await start('eli', '/', async () => { id = await at.page('Guide'); });
    await act(async () => { at.main().querySelector<HTMLElement>(`a[href="/p/${id}"]`)!.click(); });
    await at.settle();
    expect(location.pathname).toBe(`/p/${id}`);
    expect(document.title).toBe('Guide | Super Stack');
    await at.visit(`/e/${id}`);
    expect(document.title).toBe('Edit Guide | Super Stack');
  });

  it('leaves links to other sites to the browser', async () => {
    await start('eli', '/');
    const click = (href: string) => { const a = document.createElement('a'); a.setAttribute('href', href); at.box.append(a); const e = new MouseEvent('click', { bubbles: true, cancelable: true }); let used = false; const stop = (x: Event) => { used = x.defaultPrevented; x.preventDefault(); }; window.addEventListener('click', stop, { once: true }); a.dispatchEvent(e); return used; };
    for (const href of ['//evil.example', '/\\evil.example', '/\t/evil.example', 'https://evil.example', '//[']) expect(click(href), href).toBe(false);
    await act(async () => { expect(click('/drafts')).toBe(true); });
    expect(location.pathname).toBe('/drafts');
  });

  it('finds pages by title, 50 at most, and leaves Ctrl+K to an editor that used it', async () => {
    await start('eli', '/', async () => { for (let i = 0; i < 52; i++) await at.page(`Guide ${i}`); });
    const press = (used: boolean) => act(async () => { const e = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }); if (used) e.preventDefault(); document.body.dispatchEvent(e); });
    await press(true);
    expect(at.box.querySelector('.palette')).toBeNull();
    await press(false);
    await at.type('.palette input', 'guide');
    expect(at.box.querySelectorAll('#results li')).toHaveLength(50);
    expect(at.box.querySelector('.palette .more')!.textContent).toContain('first 50 of 52');
  });

  it('moves focus to the page after choosing a link in the phone menu', async () => {
    await start('eli', '/');
    await act(async () => at.box.querySelector<HTMLElement>('.topbar button')!.click());
    const link = at.box.querySelector<HTMLElement>('.sidebar a[href="/drafts"]')!;
    link.focus();
    await act(async () => link.click());
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
    expect(document.activeElement).toBe(at.main().querySelector('h1'));
  });
});
