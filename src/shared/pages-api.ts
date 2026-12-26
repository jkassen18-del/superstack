import type { Context, Hono } from 'hono';
import type { content } from './content';
import type { Role, ViewerId, Visibility } from './policy';
import { Refusal } from './refusal';

type Input = Record<string, unknown>;
type Store = ReturnType<typeof content>;
interface Request { /** Who asks: `null` for a visitor. */ viewer: (c: Context) => Promise<ViewerId>; /** The same, but refuses a visitor. Every write uses its `store`, which stops when the session ends. */ member: (c: Context, fresh?: boolean) => Promise<{ who: string; store: Store }>; body: (c: Context, most?: number) => Promise<Input> }

/** Visitors read too, so reading needs no session. Writing with this one is a type error. */
export type Reads = Pick<Store, 'pages' | 'page' | 'draft' | 'history' | 'revision' | 'shares' | 'teams' | 'members'>;

/** A page of 400,000 characters, written as JSON with room for escapes. */
const MAX_PAGE = 2_500_000;
const wrong = () => new Refusal(422, 'Something is missing or not valid.');
const word = (value: unknown): string => { if (typeof value !== 'string') throw wrong(); return value; };
const maybe = <T>(value: unknown, read: (value: unknown) => T): T | undefined => (value === undefined ? undefined : read(value));
const whole = (value: unknown): number => { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw wrong(); return value; };
/** A number in an address. */
const digits = (value: string | undefined): number | undefined => maybe(value, (x) => { if (!/^\d{1,9}$/.test(x as string)) throw wrong(); return Number(x); });

/**
 * Addresses for pages, teams and people's roles. They only read the request and call the repository, which decides who may
 * do what. No rule belongs here (decision 0003).
 */
export function pagesApi(app: Hono, reads: Reads, { viewer, member, body }: Request) {
  const id = (c: Context) => c.req.param('id')!;

  app.get('/pages', async (c) => {
    const { list = 'published', team, limit, updated, after } = c.req.query();
    if (list !== 'published' && list !== 'drafts' && list !== 'trash') throw wrong();
    if ((updated === undefined) !== (after === undefined)) throw wrong();
    return c.json({ pages: await reads.pages(await viewer(c), list, { team, limit: digits(limit), ...(updated !== undefined && after !== undefined && { after: { updated, id: after } }) }) });
  });
  app.post('/pages', async (c) => {
    const { who, store } = await member(c), { team, title, body: text } = await body(c, MAX_PAGE);
    return c.json(await store.create(who, word(team), word(title), maybe(text, word)), 201);
  });
  app.get('/pages/:id', async (c) => c.json(await reads.page(await viewer(c), id(c))));
  app.get('/pages/:id/draft', async (c) => c.json(await reads.draft(await viewer(c), id(c))));
  app.put('/pages/:id/draft', async (c) => {
    const { who, store } = await member(c), { version, title, body: text } = await body(c, MAX_PAGE);
    return c.json({ version: await store.saveDraft(who, id(c), whole(version), word(title), word(text)) });
  });
  app.delete('/pages/:id/draft', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.discardDraft(who, id(c), whole((await body(c)).version)) }); });
  app.post('/pages/:id/publish', async (c) => {
    const { who, store } = await member(c), { version, visibility } = await body(c);
    return c.json({ version: await store.publish(who, id(c), whole(version), maybe(visibility, word) as Visibility | undefined) });
  });
  app.put('/pages/:id/visibility', async (c) => {
    const { who, store } = await member(c), { version, visibility } = await body(c);
    return c.json({ version: await store.setLevel(who, id(c), whole(version), word(visibility) as Visibility) });
  });
  app.get('/pages/:id/history', async (c) => c.json({ versions: await reads.history(await viewer(c), id(c), digits(c.req.query('before'))) }));
  app.get('/pages/:id/history/:n', async (c) => c.json(await reads.revision(await viewer(c), id(c), digits(c.req.param('n'))!)));
  app.get('/pages/:id/shares', async (c) => c.json({ shares: await reads.shares(await viewer(c), id(c)) }));
  app.put('/pages/:id/shares/:person', async (c) => {
    const { who, store } = await member(c), { level } = await body(c);
    return c.json({ version: await store.share(who, id(c), c.req.param('person'), word(level) as 'view' | 'edit') });
  });
  app.delete('/pages/:id/shares/:person', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.unshare(who, id(c), c.req.param('person')) }); });
  app.post('/pages/:id/trash', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.trash(who, id(c)) }); });
  app.post('/pages/:id/restore', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.restore(who, id(c)) }); });
  app.delete('/pages/:id', async (c) => { const { who, store } = await member(c); await store.purge(who, id(c)); return c.json({ ok: true }); });
  // A new owner is hard to undo, so an old session is not enough for it (T14).
  app.post('/pages/:id/transfer', async (c) => { const { who, store } = await member(c, true); return c.json({ version: await store.transfer(who, id(c), word((await body(c)).to)) }); });

  app.get('/teams', async (c) => c.json({ teams: await reads.teams(await viewer(c)) }));
  app.post('/teams', async (c) => {
    const { who, store } = await member(c), { id: name, name: title, color } = await body(c);
    await store.createTeam(who, word(name), word(title), word(color));
    return c.json({ ok: true }, 201);
  });
  app.patch('/teams/:id', async (c) => {
    const { who, store } = await member(c), { name, about, color, banner } = await body(c);
    await store.setTheme(who, id(c), { name: maybe(name, word), about: maybe(about, word), color: maybe(color, word), banner: maybe(banner, word) as 'graph' | 'plain' | undefined });
    return c.json({ ok: true });
  });
  app.get('/teams/:id/members', async (c) => c.json({ members: await reads.members(await viewer(c), id(c)) }));
  app.put('/teams/:id/members/:person', async (c) => {
    const { who, store } = await member(c), { role } = await body(c);
    if (role === 'owner') await member(c, true);
    await store.setRole(who, id(c), c.req.param('person'), word(role) as Role);
    return c.json({ ok: true });
  });
  app.delete('/teams/:id/members/:person', async (c) => { const { who, store } = await member(c); await store.setRole(who, id(c), c.req.param('person'), null); return c.json({ ok: true }); });

  app.get('/notices', async (c) => { const { who, store } = await member(c); return c.json({ notices: await store.notices(who) }); });
  app.get('/audit', async (c) => { const { who, store } = await member(c); return c.json({ entries: await store.audit(who, digits(c.req.query('limit'))) }); });
  app.put('/accounts/:id/kind', async (c) => { const { who, store } = await member(c, true); await store.setKind(who, id(c), word((await body(c)).kind) as 'member' | 'guest'); return c.json({ ok: true }); });
}
