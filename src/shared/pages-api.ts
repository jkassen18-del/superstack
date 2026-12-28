import type { Context, Hono } from 'hono';
import type { content } from './content';
import { sweep } from './files';
import type { Role, ViewerId, Visibility } from './policy';
import type { FileStore } from './ports';
import { Refusal } from './refusal';

type Input = Record<string, unknown>;
export type Store = ReturnType<typeof content>;
interface Request { /** Who asks: `null` for a visitor. */ viewer: (c: Context) => Promise<ViewerId>; /** The same, but refuses a visitor. Every write uses its `store`, which stops when the session ends. */ member: (c: Context, fresh?: boolean) => Promise<{ who: string; store: Store }>; body: (c: Context, most?: number) => Promise<Input> }

/** Visitors read too, so reading needs no session. Writing with this one is a type error. */
export type Reads = Pick<Store, 'pages' | 'page' | 'draft' | 'history' | 'revision' | 'shares' | 'teams' | 'members' | 'people' | 'tree' | 'search' | 'links' | 'graph' | 'file' | 'comments' | 'proposals' | 'pageProposals' | 'proposal' | 'protection' | 'apis' | 'api' | 'findApis' | 'linkedEndpoints' | 'apiShares'>;

/** A page of 400,000 characters, written as JSON with room for escapes. */
const MAX_PAGE = 2_500_000;
const wrong = () => new Refusal(422, 'Something is missing or not valid.');
const word = (value: unknown): string => { if (typeof value !== 'string') throw wrong(); return value; };
const maybe = <T>(value: unknown, read: (value: unknown) => T): T | undefined => (value === undefined ? undefined : read(value));
const whole = (value: unknown): number => { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw wrong(); return value; };
const flag = (value: unknown): boolean => { if (typeof value !== 'boolean') throw wrong(); return value; };
/** A number in an address. */
const digits = (value: string | undefined): number | undefined => maybe(value, (x) => { if (!/^\d{1,9}$/.test(x as string)) throw wrong(); return Number(x); });

/**
 * Addresses for pages, teams and people's roles. They only read the request and call the repository, which decides who may
 * do what. No rule belongs here (decision 0003).
 */
export function pagesApi(app: Hono, reads: Reads, { viewer, member, body }: Request, files?: FileStore) {
  const id = (c: Context) => c.req.param('id')!;

  app.get('/pages', async (c) => {
    const { list = 'published', team, limit, updated, after } = c.req.query();
    if (list !== 'published' && list !== 'drafts' && list !== 'trash') throw wrong();
    if ((updated === undefined) !== (after === undefined)) throw wrong();
    return c.json({ pages: await reads.pages(await viewer(c), list, { team, limit: digits(limit), ...(updated !== undefined && after !== undefined && { after: { updated, id: after } }) }) });
  });
  app.post('/pages', async (c) => {
    const { who, store } = await member(c), { team, title, body: text, parent } = await body(c, MAX_PAGE);
    return c.json(await store.create(who, word(team), word(title), maybe(text, word), maybe(parent, word)), 201);
  });
  app.get('/pages/:id', async (c) => c.json(await reads.page(await viewer(c), id(c))));
  app.get('/pages/:id/links', async (c) => c.json(await reads.links(await viewer(c), id(c))));
  app.get('/links', async (c) => c.json({ links: await reads.graph(await viewer(c)) }));
  app.get('/search', async (c) => c.json({ pages: await reads.search(await viewer(c), c.req.query('q') ?? '', c.req.query('team')) }));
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
  app.put('/pages/:id/place', async (c) => {
    const { who, store } = await member(c), { parent, after } = await body(c), place = (value: unknown) => (value === null ? null : word(value));
    return c.json({ version: await store.move(who, id(c), place(parent), place(after)) });
  });
  app.get('/pages/:id/history', async (c) => c.json({ versions: await reads.history(await viewer(c), id(c), digits(c.req.query('before'))) }));
  app.get('/pages/:id/history/:n', async (c) => c.json(await reads.revision(await viewer(c), id(c), digits(c.req.param('n'))!)));
  app.get('/pages/:id/shares', async (c) => c.json({ shares: await reads.shares(await viewer(c), id(c)) }));
  app.put('/pages/:id/shares/:person', async (c) => {
    const { who, store } = await member(c), { level } = await body(c);
    return c.json({ version: await store.share(who, id(c), c.req.param('person'), word(level) as 'view' | 'edit') });
  });
  app.delete('/pages/:id/shares/:person', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.unshare(who, id(c), c.req.param('person')) }); });
  app.get('/pages/:id/comments', async (c) => c.json({ comments: await reads.comments(await viewer(c), id(c)) }));
  app.post('/pages/:id/comments', async (c) => {
    const { who, store } = await member(c), { text, quote, thread, visibility } = await body(c);
    return c.json({ id: await store.addComment(who, id(c), word(text), { quote: maybe(quote, word), thread: maybe(thread, word), seen: maybe(visibility, word) as Visibility | undefined }) }, 201);
  });
  app.put('/pages/:id/comments/:comment', async (c) => { const { who, store } = await member(c); await store.resolveComment(who, id(c), c.req.param('comment'), flag((await body(c)).resolved)); return c.json({ ok: true }); });
  app.delete('/pages/:id/comments/:comment', async (c) => { const { who, store } = await member(c); await store.removeComment(who, id(c), c.req.param('comment')); return c.json({ ok: true }); });
  app.put('/pages/:id/labels', async (c) => {
    const { who, store } = await member(c), { version, labels } = await body(c);
    if (!Array.isArray(labels) || labels.length > 50) throw wrong();
    return c.json({ version: await store.setLabels(who, id(c), whole(version), labels.map(word)) });
  });
  app.put('/pages/:id/watching', async (c) => { const { who, store } = await member(c); await store.setWatching(who, id(c), flag((await body(c)).on)); return c.json({ ok: true }); });
  app.put('/pages/:id/editing', async (c) => { const { who, store } = await member(c); return c.json({ others: await store.setEditing(who, id(c), flag((await body(c)).on)) }); });
  app.get('/pages/:id/protection', async (c) => c.json(await reads.protection(await viewer(c), id(c))));
  app.put('/pages/:id/protection', async (c) => {
    const { who, store } = await member(c), { version, on, reviewers } = await body(c);
    if (!Array.isArray(reviewers) || reviewers.length > 100) throw wrong();
    return c.json({ version: await store.setProtection(who, id(c), whole(version), flag(on), reviewers.map(word)) });
  });

  app.get('/pages/:id/proposals', async (c) => c.json({ proposals: await reads.pageProposals(await viewer(c), id(c)) }));
  app.post('/pages/:id/proposals', async (c) => { const { who, store } = await member(c); return c.json(await store.propose(who, id(c), maybe((await body(c)).from, word)), 201); });
  app.get('/proposals', async (c) => { const { who } = await member(c); return c.json({ proposals: await reads.proposals(who) }); });
  app.get('/proposals/:id', async (c) => c.json(await reads.proposal(await viewer(c), id(c))));
  app.put('/proposals/:id', async (c) => {
    const { who, store } = await member(c), { version, title, body: text, base } = await body(c, MAX_PAGE);
    return c.json({ version: await store.saveProposal(who, id(c), whole(version), word(title), word(text), maybe(base, whole)) });
  });
  app.delete('/proposals/:id', async (c) => { const { who, store } = await member(c); await store.withdrawProposal(who, id(c)); return c.json({ ok: true }); });
  app.post('/proposals/:id/send', async (c) => { const { who, store } = await member(c), { version, note } = await body(c); return c.json({ version: await store.sendProposal(who, id(c), whole(version), word(note)) }); });
  app.post('/proposals/:id/return', async (c) => { const { who, store } = await member(c), { version, reply } = await body(c); return c.json({ version: await store.returnProposal(who, id(c), whole(version), word(reply)) }); });
  app.post('/proposals/:id/approve', async (c) => { const { who, store } = await member(c), { version, revision } = await body(c); await store.approveProposal(who, id(c), whole(version), whole(revision)); return c.json({ ok: true }); });
  app.post('/proposals/:id/publish', async (c) => { const { who, store } = await member(c), { version, revision } = await body(c); return c.json({ version: await store.publishProposal(who, id(c), whole(version), whole(revision)) }); });

  app.get('/apis', async (c) => {
    const { list = 'published', team } = c.req.query();
    if (list !== 'published' && list !== 'trash') throw wrong();
    return c.json({ apis: await reads.apis(await viewer(c), list, team) });
  });
  app.post('/apis', async (c) => { const { who, store } = await member(c), { team, visibility, source } = await body(c, MAX_PAGE); return c.json(await store.addApi(who, word(team), word(visibility) as Visibility, word(source)), 201); });
  app.get('/apis/:id', async (c) => c.json(await reads.api(await viewer(c), id(c))));
  app.put('/apis/:id', async (c) => { const { who, store } = await member(c), { version, source } = await body(c, MAX_PAGE); return c.json({ version: await store.replaceApi(who, id(c), whole(version), word(source)) }); });
  app.put('/apis/:id/visibility', async (c) => { const { who, store } = await member(c), { version, visibility } = await body(c); return c.json({ version: await store.setApiLevel(who, id(c), whole(version), word(visibility) as Visibility) }); });
  app.get('/apis/:id/shares', async (c) => c.json({ shares: await reads.apiShares(await viewer(c), id(c)) }));
  app.put('/apis/:id/shares/:person', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.shareApi(who, id(c), c.req.param('person')) }); });
  app.delete('/apis/:id/shares/:person', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.unshareApi(who, id(c), c.req.param('person')) }); });
  app.post('/apis/:id/trash', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.trashApi(who, id(c)) }); });
  app.post('/apis/:id/restore', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.restoreApi(who, id(c)) }); });
  app.delete('/apis/:id', async (c) => { const { who, store } = await member(c); await store.purgeApi(who, id(c)); return c.json({ ok: true }); });
  app.get('/endpoints', async (c) => c.json(await reads.findApis(await viewer(c), c.req.query('q') ?? '')));
  // Each `link` is a method and a path, and the ID of an API when the page names one.
  app.get('/endpoints/linked', async (c) => {
    const links = (c.req.queries('link') ?? []).map((x) => { const [method = '', path = '', api] = x.split(' '); return { method, path, api }; });
    return c.json({ endpoints: await reads.linkedEndpoints(await viewer(c), c.req.query('team') ?? '', links) });
  });

  app.post('/pages/:id/trash', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.trash(who, id(c)) }); });
  app.post('/pages/:id/restore', async (c) => { const { who, store } = await member(c); return c.json({ version: await store.restore(who, id(c)) }); });
  app.delete('/pages/:id', async (c) => { const { who, store } = await member(c); await store.purge(who, id(c)); await sweep(who, store, files); return c.json({ ok: true }); });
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
  app.get('/teams/:id/tree', async (c) => c.json({ pages: await reads.tree(await viewer(c), id(c)) }));
  app.get('/teams/:id/members', async (c) => c.json({ members: await reads.members(await viewer(c), id(c)) }));
  app.put('/teams/:id/members/:person', async (c) => {
    const { who, store } = await member(c), { role } = await body(c);
    if (role === 'owner') await member(c, true);
    await store.setRole(who, id(c), c.req.param('person'), word(role) as Role);
    return c.json({ ok: true });
  });
  app.delete('/teams/:id/members/:person', async (c) => { const { who, store } = await member(c); await store.setRole(who, id(c), c.req.param('person'), null); return c.json({ ok: true }); });

  app.get('/people', async (c) => c.json({ people: await reads.people(await viewer(c), c.req.query('q') ?? '') }));
  app.get('/notices', async (c) => { const { who, store } = await member(c); return c.json({ notices: await store.notices(who) }); });
  app.get('/news', async (c) => { const { who, store } = await member(c); return c.json({ news: await store.news(who) }); });
  app.post('/news/seen', async (c) => { const { who, store } = await member(c); await store.sawNews(who, word((await body(c)).at)); return c.json({ ok: true }); });
  app.get('/audit', async (c) => {
    const { who, store } = await member(c), { limit, at, after } = c.req.query();
    if ((at === undefined) !== (after === undefined)) throw wrong();
    return c.json({ entries: await store.audit(who, digits(limit), at !== undefined && after !== undefined ? { at, id: after } : undefined) });
  });
  app.get('/left-pages', async (c) => { const { who, store } = await member(c); return c.json({ pages: await store.leftPages(who) }); });
  app.put('/accounts/:id/kind', async (c) => { const { who, store } = await member(c, true); await store.setKind(who, id(c), word((await body(c)).kind) as 'member' | 'guest'); return c.json({ ok: true }); });
}
