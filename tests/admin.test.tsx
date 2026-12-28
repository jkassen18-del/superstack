// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { known, sentence } from '../src/web/activity';
import type { Entry } from '../src/shared/answers';
import { browser, screen, type Screen } from './support/screen';
import type { Who } from './support/site';

/** The screens for people, teams and the log, on the real API. */
let at: Screen;
const start = async (who: Who, path: string) => { at = await screen(who); await at.open(path); };
const dialog = () => at.box.querySelector('dialog');
const toast = () => at.box.querySelector('.toast')!.textContent;
const pick = async (selector: string, value: string) => { await act(async () => { const el = (dialog() ?? at.box).querySelector<HTMLSelectElement>(selector)!; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }); await at.settle(); };
const account = async (id: string) => (await at.db.query('SELECT kind, admin, disabled FROM accounts WHERE id = ?', [id]))[0];
const role = async (id: string) => (await at.db.query<{ role: string }>('SELECT role FROM roles WHERE account = ?', [id]))[0]?.role;
const old = () => at.db.batch([{ sql: 'UPDATE sessions SET created = ?', params: [new Date(Date.now() - 11 * 60_000).toISOString()] }]);

beforeAll(() => browser());
afterEach(async () => { await at?.close(); vi.unstubAllGlobals(); browser(); });

it('has words for every entry that the server writes', () => {
  const written = new Set(['content', 'proposals', 'apis', 'members', 'connections', 'mcp'].flatMap((f) => [...readFileSync(`${import.meta.dirname}/../src/shared/${f}.ts`, 'utf8').matchAll(/'((?:account|page|team|invitation|passkey|assistant|comment|proposal|api)\.[a-z]+)'|\blog: '([a-z-]+)'/g)].map((m) => m[1] ?? `assistant.${m[2]}`)));
  expect([...written].sort()).toEqual([...known].sort());
  const entry = (action: string, detail: string | null): Entry => ({ id: '1', at: '', actor: 'a', action, team: 't', page: null, subject: 'b', detail, actorName: 'Ana', subjectName: 'Bo', teamName: 'Sales' });
  for (const [action, detail] of [...known.map((x) => [x, null] as const), ['team.role', 'none to viewer'], ['page.level', 'team to public'], ['page.protect', 'on 2'], ['page.protect', 'off 0'], ['proposal.publish', 'team'], ['api.add', 'public'], ['api.level', 'team to public'], ['account.kind', 'member to guest'], ['invitation.create', 'admin']] as const) if (detail) expect([action, sentence(entry(action, detail), 'z')]).not.toContain('undefined');
  expect(sentence(entry('team.role', 'none to viewer'), 'b')).toBe('Ana made you a viewer of Sales');
  expect(sentence(entry('team.role', 'editor to none'), 'a')).toBe('You removed Bo from Sales');
});

describe('the admin area', () => {
  it.each(['olu', 'mia', 'gus', null] as const)('does not exist for %s', async (who) => {
    await start(who, '/zzz');
    const missing = at.main().innerHTML.replaceAll(' tabindex="-1"', '');
    await at.visit('/admin');
    expect(at.main().innerHTML.replaceAll(' tabindex="-1"', '')).toBe(missing);
    expect(at.box.querySelector('nav a[href="/admin"]')).toBeNull();
    expect(at.as.sent.filter((x) => /accounts|audit|invitations|left/.test(x))).toEqual([]);
    expect(document.title).not.toContain('Admin');
  });

  it('invites someone with a link that is shown once, and withdraws it', async () => {
    await start('ana', '/admin');
    await at.press('Invite someone');
    await at.type('dialog input[type=email]', 'new@example.com');
    await act(async () => [...dialog()!.querySelectorAll('label')].find((x) => x.textContent!.startsWith('Guest'))!.querySelector('input')!.click());
    await at.press('Make the link');
    const link = dialog()!.querySelector<HTMLInputElement>('input')!.value;
    expect(link).toMatch(/^http.*\/sign-in#[0-9a-f]{64}$/);
    expect(await at.db.query('SELECT email, kind, admin FROM invitations')).toEqual([{ email: 'new@example.com', kind: 'guest', admin: 0 }]);
    await at.press('Close');
    await at.press('Invitations');
    expect(at.text()).toContain('new@example.com');
    expect(at.box.innerHTML).not.toContain(link.split('#')[1]);
    await at.press('Withdraw new@example.com');
    await at.press('Withdraw');
    expect(await at.db.query('SELECT 1 FROM invitations')).toEqual([]);
    expect(at.text()).toContain('Nobody has a link');
  });

  it('explains a refused invitation, and keeps the form', async () => {
    await start('ana', '/admin');
    await at.press('Invite someone');
    await at.type('dialog input[type=email]', 'eli@example.com');
    await at.press('Make the link');
    expect(dialog()!.textContent).toContain('This address already has an account.');
    expect(dialog()!.querySelector<HTMLInputElement>('input')!.value).toBe('eli@example.com');
  });

  it('changes an account only after it says what will happen', async () => {
    await start('ana', '/admin');
    for (const [who, button, after] of [
      ['mia', 'Make an admin', { kind: 'member', admin: 1, disabled: 0 }], ['mia', 'Remove as admin', { kind: 'member', admin: 0, disabled: 0 }],
      ['mia', 'Change to a guest', { kind: 'guest', admin: 0, disabled: 0 }], ['mia', 'Change to a member', { kind: 'member', admin: 0, disabled: 0 }],
      ['mia', 'Disable the account', { kind: 'member', admin: 0, disabled: 1 }], ['mia', 'Enable the account', { kind: 'member', admin: 0, disabled: 0 }],
    ] as const) {
      const before = await account(who);
      await at.press(`Manage ${who}`);
      await at.press(button);
      expect([button, await account(who)]).toEqual([button, before]);
      expect(dialog()!.textContent).toContain('mia');
      await at.press(button);
      expect([button, await account(who)]).toEqual([button, after]);
      expect(dialog()).toBeNull();
      expect(toast()).toContain('mia');
    }
  });

  it('keeps the last admin, and says why', async () => {
    await start('ana', '/admin');
    await at.press('Manage ana');
    await at.press('Disable the account');
    await at.press('Disable the account');
    expect(dialog()!.textContent).toContain('The last admin cannot be removed.');
    expect(await account('ana')).toMatchObject({ disabled: 0, admin: 1 });
  });

  it('makes a recovery link, and none for a disabled account', async () => {
    await start('ana', '/admin');
    await at.press('Manage dan');
    expect(at.button('Make a recovery link')).toBeUndefined();
    await at.press('Close');
    await at.press('Manage eli');
    await at.press('Make a recovery link');
    await at.press('Make a recovery link');
    expect(dialog()!.textContent).toContain('eli@example.com');
    expect(dialog()!.querySelector('input')!.value).toMatch(/#[0-9a-f]{64}$/);
    await at.press('Close');
    await at.press('Invitations');
    expect(at.text()).toContain('Recovery link');
  });

  it('asks for the passkey again when the session is older', async () => {
    await start('ana', '/admin');
    await old();
    await at.press('Manage mia');
    await at.press('Make an admin');
    await at.press('Make an admin');
    expect(at.as.sent).toContain('GET /auth/passkey/generate-authenticate-options');
    expect(at.as.sent.filter((x) => x.startsWith('PATCH'))).toEqual([]);
    expect(await account('mia')).toMatchObject({ admin: 0 });
  });

  it('shows the whole log in parts, without titles', async () => {
    at = await screen('ana');
    const id = await at.page('Top secret', 'company');
    await at.db.batch(Array.from({ length: 60 }, (_, i) => ({ sql: "INSERT INTO audit (id, at, actor, action, subject) VALUES (?, ?, 'ana', 'account.enable', 'mia')", params: [`e${i}`, `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`] })));
    await at.open('/admin');
    await at.press('Activity');
    const count = () => at.box.querySelectorAll('.entries li').length;
    expect(count()).toBe(50);
    expect(at.text()).toContain('eli published a page of Engineering for the whole company');
    expect(at.text()).not.toContain('Top secret');
    expect(at.box.querySelector(`.entries a[href="/p/${id}"]`)).not.toBeNull();
    await at.press('Show older');
    expect(count()).toBe((await at.db.query('SELECT 1 FROM audit')).length);
    expect(new Set([...at.box.querySelectorAll('.entries time')].map((x) => x.getAttribute('datetime'))).size).toBe(count());
    expect(at.button('Show older')).toBeUndefined();
  });

  it('gives the pages of someone who left to a new author, without showing them to the admin', async () => {
    at = await screen('ana');
    const id = await at.page('Hidden plan', 'private');
    await at.call('ana', 'PATCH', '/accounts/eli', { disabled: true });
    await at.open('/admin');
    expect(at.text()).toContain('1 private page by eli has no author any more');
    await at.press('Choose a new author');
    expect([...dialog()!.querySelectorAll('option')].map((x) => x.textContent)).toEqual(['Choose an editor or owner', 'olu']);
    await pick('select', 'olu');
    await at.press('Give the page');
    expect(at.box.innerHTML).not.toContain('Hidden plan');
    expect(at.text()).not.toContain('no author');
    expect((await at.call('olu', 'GET', `/pages/${id}`)).body.title).toBe('Hidden plan');
    expect((await at.call('ana', 'GET', `/pages/${id}`)).status).toBe(404);
  });
});

describe('the people of a team', () => {
  it('lets an owner add, change and remove people, and never appoint an owner', async () => {
    await start('olu', '/d/eng');
    await at.press('Manage people');
    const owner = () => [...dialog()!.querySelectorAll<HTMLOptionElement>('option[value=owner]')].filter((x) => !x.disabled && !x.selected);
    expect(owner()).toEqual([]);
    await pick('.field select', 'editor');
    await at.type('#person', 'mia');
    await at.until(() => expect(at.button('Add mia')).toBeDefined());
    await at.press('Add mia');
    expect(await role('mia')).toBe('editor');
    await pick('[aria-label="Role of mia"]', 'viewer');
    expect(await role('mia')).toBe('viewer');
    await at.press('Remove mia');
    expect(await role('mia')).toBeUndefined();
    await at.press('Remove olu');
    expect(dialog()!.textContent).toContain('A team needs an owner.');
    expect(await role('olu')).toBe('owner');
  });

  it('lets an admin outside the team appoint an owner, and nothing else', async () => {
    await start('ana', '/d/eng');
    await at.press('Manage people');
    expect(at.button('Remove')).toBeUndefined();
    await pick('[aria-label="Role of vic"]', 'owner');
    expect(await role('vic')).toBe('owner');
    const open = [...dialog()!.querySelectorAll<HTMLOptionElement>('option:not([disabled])')].filter((x) => !x.selected);
    expect(open.every((x) => x.value === 'owner')).toBe(true);
  });

  it.each(['eli', 'vic', 'mia'] as const)('shows %s who is there, without a way to change it', async (who) => {
    await start(who, '/d/eng');
    expect(at.text()).toContain('olu');
    expect(at.button('Manage people')).toBeUndefined();
    expect(at.as.sent).not.toContain('GET /left-pages');
  });
});

describe('notices', () => {
  it('tells someone what happened to their account, and a guest no names', async () => {
    await start('eli', '/sign-in');
    expect(at.text()).not.toContain('Notices');
    for (const who of ['eli', 'gus']) await at.call('ana', 'POST', `/accounts/${who}/reset`);
    await at.open('/sign-in');
    await at.visit('/'); await at.visit('/sign-in');
    expect(at.text()).toContain('ana made a recovery link for you');
    const { text } = await at.call('gus', 'GET', '/notices');
    expect(text).toContain('account.reset');
    expect(text).not.toMatch(/Name/);
  });
});
