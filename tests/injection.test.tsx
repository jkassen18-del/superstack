// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assistant, question } from './support/assistant';
import { API_READS, fill, LISTS, READS, WRITES } from './support/addresses';
import { SAMPLES } from './support/files';
import { browser, screen, type Screen } from './support/screen';
import { BACK, site, type Who } from './support/site';

/** Text that would do harm if any part of the app took it for SQL, HTML, a header, a path or a pattern. */
const HOSTILE = [
  "'; DROP TABLE pages; --", "' OR '1'='1", "') OR 1=1 --", '" OR ""="', "x' UNION SELECT id, email, name FROM accounts --", '?1 ?2 :a @b $c', '\\\'; --',
  '%', '_', '*', '"', '"unclosed', 'title:secret', 'NEAR(a b)', 'a AND OR NOT', '{title body}: x', '^x', '-x', '(((',
  '<script>window.hit=1</script>', '"><img src=x onerror="window.hit=1">', "<svg/onload='window.hit=1'>", '</textarea><iframe src="javascript:window.hit=1">', '{{7*7}}${7*7}', 'javascript:window.hit=1',
  'a\r\nSet-Cookie: x=1', 'a\nb', '\u0000', '\u0002x\u0003', '../../etc/passwd', '..%2f..%2f', '/\\evil.example', '=HYPERLINK("https://evil.example")', '__proto__', 'constructor', '\ud800', '\u202egnp.exe', '日本語 ñ', 'é'.repeat(3000), '9'.repeat(400),
];

it('takes hostile text in every place of every address as text, and nothing else', { timeout: 60_000 }, async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  const at = await site(), { db, call, send, upload } = at, bot = assistant(at), log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  for (const [who, role] of [['olu', 'owner'], ['eli', 'editor']]) await db.batch([{ sql: 'INSERT INTO roles (team, account, role) VALUES (?, ?, ?)', params: ['eng', who, role] }]);
  const hidden = (await call('olu', 'POST', '/pages', { team: 'eng', title: 'hidden-title', body: 'hidden-text' })).body.id, page = (await call('eli', 'POST', '/pages', { team: 'eng', title: 'Mine' })).body.id;
  /** What none of these requests may change or show. */
  const facts = async () => JSON.stringify([await db.query("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE '%attempt%' ORDER BY name"), await db.query('SELECT id, name, email, kind, admin, disabled FROM accounts ORDER BY id'), await db.query('SELECT * FROM roles ORDER BY team, account'), await db.query('SELECT id, title, body FROM drafts JOIN pages ON id = page WHERE page = ?', [hidden])]);
  const before = await facts();
  const check = async (who: Who, method: string, path: string, body?: unknown) => {
    const res = await send(who, method, path, body === undefined ? undefined : JSON.stringify(body)), text = await res.text(), what = `${who} ${method} ${path} ${JSON.stringify(body)}`.slice(0, 200);
    expect([what, res.status < 500 && res.status !== 429]).toEqual([what, true]);
    expect([what, /hidden-t|@example\.com/.test(text), res.headers.get('set-cookie')]).toEqual([what, false, null]);
  };
  for (const text of HOSTILE) {
    const part = encodeURIComponent(text.replace(/[\ud800-\udfff]/g, '\ufffd'));
    // Every limit starts again. A request that is refused for its number would prove nothing.
    vi.setSystemTime(Date.now() + 11 * 60_000);
    for (const path of [...READS, ...API_READS, ...LISTS]) {
      if (path.includes(':id')) await check('eli', 'GET', path.replace(':id', part).replace(':n', '1'));
      if (path.includes(':n')) await check('eli', 'GET', path.replace(':id', page).replace(':n', part));
    }
    for (const query of ['q', 'team', 'list', 'limit', 'updated', 'after', 'before', 'at']) for (const path of ['/pages', '/search', '/people', '/audit', `/pages/${page}/history`]) await check('eli', 'GET', `${path}?q=ab&${query}=${part}${query === 'updated' || query === 'at' ? `&after=${part}` : ''}`);
    await check(null, 'GET', `/search?q=${part}`);
    for (const path of [`/endpoints?q=${part}`, `/endpoints/linked?team=${part}&link=${part}`, `/endpoints/linked?team=eng&link=GET%20/a%20${part}`, `/apis?team=${part}`, `/apis?list=${part}`]) await check('eli', 'GET', path);
    for (const [method, path, body] of WRITES) {
      if (path.includes('/files')) continue;
      for (const name of path.match(/:\w+/g) ?? []) await check('eli', method, fill(path.replace(name, part), page), body ?? {});
      // The changes that a member may not make are refused, whatever the text is.
      for (const field of Object.keys((body ?? {}) as object)) await check('eli', method, fill(path, page), { ...(body as object), [field]: text });
    }
    for (const path of ['/join', '/recover', '/setup']) await check(null, 'POST', path, { token: text, email: text, name: text, code: text, secret: text });
    // The same through an assistant, and in every field of its sign-in.
    await db.batch([{ sql: 'UPDATE sessions SET created = ?', params: [new Date().toISOString()] }]);
    const { access } = await bot.connect('eli'), hurt = (res: { status: number; text: string }) => res.status >= 500 || res.status === 429 || /hidden-t|@example\.com/.test(res.text);
    for (const [tool, args] of Object.entries({ search: { query: text, team: text }, fetch: { id: text }, export_page: { id: text }, read_draft: { id: text }, create_draft: { team: text, title: 'T', text: 'x', page: text }, update_draft: { id: text, version: 1, title: 'T', text: 'x' } })) expect([text, tool, hurt(await bot.use(access, tool, args))]).toEqual([text, tool, false]);
    for (const field of ['code', 'client_id', 'redirect_uri', 'code_verifier', 'resource', 'grant_type']) expect([text, field, hurt(await bot.exchange('none', { [field]: text }))]).toEqual([text, field, false]);
    for (const res of [await bot.renew(text), await bot.form('/revoke', { token: text })]) expect([text, hurt(res)]).toEqual([text, false]);
    for (const field of ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'resource', 'scope', 'state']) {
      const res = await bot.allow('eli', { ask: question({ [field]: text }) });
      expect([text, field, hurt(res), res.body.to === undefined || res.body.to.startsWith(`${BACK}?`)]).toEqual([text, field, false, true]);
    }
    await db.batch([{ sql: 'DELETE FROM connections' }]);
    const { status, body } = await upload('eli', page, text.replace(/[\ud800-\udfff]/g, ''), SAMPLES.pdf);
    expect([text, status]).toEqual([text, text ? 201 : 422]);
    if (status === 201) {
      const file = await send('eli', 'GET', `/files/${body.id}`), name = file.headers.get('content-disposition')!;
      expect(name).toMatch(/^attachment; filename="[^"\\\r\n]{1,120}\.pdf"; filename\*=UTF-8''[\w.!#$&+^`|~%-]+\.pdf$/);
      expect([file.headers.get('content-type'), file.headers.get('x-content-type-options'), file.headers.get('set-cookie')]).toEqual(['application/pdf', 'nosniff', null]);
      await file.body?.cancel();
    }
  }
  vi.useRealTimers();
  expect(await facts()).toBe(before);
  // The log would hold an SQL error if a text had reached the SQL.
  expect(log.mock.calls).toEqual([]);
  log.mockRestore();
});

let at: Screen;
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => browser());
afterEach(async () => { await at?.close(); vi.unstubAllGlobals(); });

it('keeps hostile text exactly, and every screen shows it as plain text', { timeout: 60_000 }, async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  at = await screen('ana');
  const bad = HOSTILE.filter((x) => /[<{:]|javascript/.test(x)), html = '"><img src=x onerror="window.hit=1"><script>window.hit=1</script>', { db, call, upload } = at;
  await db.batch([
    { sql: 'UPDATE accounts SET name = ?', params: [html] }, { sql: "UPDATE teams SET name = ?, about = ? WHERE id = 'eng'", params: [html, html] },
    { sql: "UPDATE roles SET role = 'owner' WHERE account = 'eli'" }, { sql: "INSERT INTO roles (team, account, role) VALUES ('eng', 'ana', 'owner')" },
  ]);
  const body = [
    ...bad, ...bad.map((x) => `[words](${x.replace(/[()\s]/g, '')})`), ...bad.map((x) => `[[${x.replace(/[[\]\n]/g, '')}]]`), ...bad.map((x) => `{${x.replace(/[{}]/g, '')}}(red)`),
    `# ${html}`, `- [ ] ${html}`, `> ${html}`, `| a | b |\n| - | - |\n| ${html.replace(/\|/g, '')} | javascript:1 |`, `:::note ${html}\n${html}\n:::`, `:::details ${html}\n${html}\n:::`, `\`\`\`html" onload="1\n${html}\n\`\`\``, `![x](https://evil.example/pixel.png)`, `@[video](javascript:1)`, `@[image](x" onerror="window.hit=1)`,
  ].join('\n\n');
  const { id } = (await call('eli', 'POST', '/pages', { team: 'eng', title: html, body })).body;
  const file = (await upload('eli', id, `${html}.pdf`, SAMPLES.pdf)).body, all = `${body}\n\n@[file](${file.id} ${html.replace(/[()]/g, '')})`;
  expect((await call('eli', 'PUT', `/pages/${id}/draft`, { version: 1, title: html, body: all })).status).toBe(200);
  expect((await call('eli', 'POST', `/pages/${id}/publish`, { version: 2, visibility: 'team' })).status).toBe(200);
  expect((await call('eli', 'GET', `/pages/${id}`)).body).toMatchObject({ title: html, body: all });
  const safe = (place: string) => {
    expect([place, [...document.querySelectorAll('script, iframe, object, embed, base, meta[http-equiv], form[action], [srcdoc]')].map((x) => x.outerHTML)]).toEqual([place, []]);
    const attributes = [...document.body.querySelectorAll('*')].flatMap((x) => [...x.attributes].map((a) => [a.name, a.value] as const));
    expect([place, attributes.filter(([name]) => /^on/i.test(name))]).toEqual([place, []]);
    expect([place, attributes.filter(([name, value]) => /^(href|src|xlink:href|action|poster)$/.test(name) && !/^(\/(?![/\\])|#|https:\/\/|mailto:|data:image\/|blob:)/.test(value))]).toEqual([place, []]);
    expect([place, attributes.filter(([name, value]) => /^(src|poster)$/.test(name) && /^https?:/.test(value))]).toEqual([place, []]);
    expect([place, (window as { hit?: number }).hit]).toEqual([place, undefined]);
  };
  await at.open('/');
  for (const path of ['/', '/d/eng', `/p/${id}`, `/e/${id}`, '/drafts', '/graph', '/admin', '/sign-in']) {
    await at.visit(path);
    safe(path);
  }
  await at.visit('/admin');
  for (const button of ['Activity', 'Invitations']) { await at.press(button); safe(button); }
  // The text was there, so the checks looked at something.
  await at.visit(`/p/${id}`);
  expect(at.text()).toContain('<script>window.hit=1</script>');
  for (const button of ['Share', 'History', 'Export', 'Move']) { await at.press(button); safe(button); await at.press('Close'); }
  errors.mockRestore();
});

it('writes no text, name or address of a person to the log when something fails', async () => {
  // A part of the screen before may still arrive. React would warn about it in the same log.
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  const { db, call } = await site(), log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await call('ana', 'POST', '/teams', { id: 'eng', name: 'Engineering', color: '#1f5eff' });
  await db.batch([{ sql: "INSERT INTO roles (team, account, role) VALUES ('eng', 'eli', 'editor')" }]);
  const { id } = (await call('eli', 'POST', '/pages', { team: 'eng', title: 'private-words' })).body;
  for (const table of ['uses', 'texts', 'links', 'audit', 'drafts']) await db.batch([{ sql: `ALTER TABLE ${table} RENAME TO gone_${table}` }]);
  const answers = [
    await call('eli', 'PUT', `/pages/${id}/draft`, { version: 1, title: 'private-words', body: 'private-words' }), await call('eli', 'GET', '/search?q=private-words'), await call('eli', 'POST', '/pages', { team: 'eng', title: 'private-words' }),
    await call('ana', 'POST', '/invitations', { email: 'private-words@example.com', kind: 'member' }),
  ];
  for (const { status, body } of answers) expect([status, body]).toEqual([500, { error: 'Something went wrong. Try again.' }]);
  // One line for each answer. When there are more, this shows which.
  expect(log.mock.calls.map(([e]) => String(e))).toEqual(answers.map(() => expect.stringContaining('no such table')));
  const words = log.mock.calls.flat().map((e) => (e instanceof Error ? `${e.message} ${e.stack} ${JSON.stringify(e)}` : String(e))).join('\n');
  expect(words).not.toMatch(/private-words|@example\.com|session-token/);
  log.mockRestore();
});
