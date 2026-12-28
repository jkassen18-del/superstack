export const SPEC = JSON.stringify({ openapi: '3.1.0', info: { title: 'Small API', version: '1' }, paths: { '/a': { get: { summary: 'Get a' } } } });
/** Every address of the API. A new one fails `tests/pages-api.test.ts` until it is added here, and so gets the checks for leaks, refusals and injection. */
export const READS = ['/pages/:id', '/pages/:id/draft', '/pages/:id/links', '/pages/:id/history', '/pages/:id/history/:n', '/pages/:id/shares', '/pages/:id/comments', '/pages/:id/proposals', '/pages/:id/protection'];
/** The same for API references. */
export const API_READS = ['/apis/:id', '/apis/:id/shares'];
export const LISTS = ['/files/:id', '/pages', '/teams', '/teams/:id/members', '/teams/:id/tree', '/people', '/search', '/links', '/notices', '/audit', '/accounts', '/backups', '/invitations', '/account', '/left-pages', '/connections', '/connect', '/news', '/proposals', '/proposals/:id', '/apis', '/endpoints', '/endpoints/linked'];
export const WRITES: [string, string, unknown?][] = [
  ['POST', '/pages', { team: 'eng', title: 'T' }], ['PUT', '/pages/:id/draft', { version: 1, title: 'T', body: 'x' }], ['DELETE', '/pages/:id/draft', { version: 1 }],
  ['POST', '/pages/:id/publish', { version: 1 }], ['PUT', '/pages/:id/visibility', { version: 1, visibility: 'company' }], ['PUT', '/pages/:id/shares/:person', { level: 'view' }],
  ['DELETE', '/pages/:id/shares/:person'], ['PUT', '/pages/:id/place', { parent: null, after: null }], ['POST', '/pages/:id/comments', { text: 'x' }], ['PUT', '/pages/:id/comments/:comment', { resolved: true }], ['DELETE', '/pages/:id/comments/:comment'], ['PUT', '/pages/:id/labels', { version: 1, labels: ['x'] }], ['PUT', '/pages/:id/watching', { on: true }], ['POST', '/news/seen', { at: '2026-01-01T00:00:00.000Z' }], ['POST', '/pages/:id/trash'], ['POST', '/pages/:id/restore'], ['POST', '/pages/:id/files', 'x'], ['DELETE', '/pages/:id'], ['POST', '/pages/:id/transfer', { to: 'olu' }],
  ['PUT', '/pages/:id/editing', { on: true }], ['PUT', '/pages/:id/protection', { version: 1, on: true, reviewers: ['vic'] }], ['POST', '/pages/:id/proposals', {}],
  ['PUT', '/proposals/:id', { version: 1, title: 'T', body: 'x' }], ['DELETE', '/proposals/:id'], ['POST', '/proposals/:id/send', { version: 1, note: 'x' }], ['POST', '/proposals/:id/return', { version: 1, reply: 'x' }],
  ['POST', '/proposals/:id/approve', { version: 1, revision: 1 }], ['POST', '/proposals/:id/publish', { version: 1, revision: 1 }],
  ['POST', '/apis', { team: 'eng', visibility: 'team', source: SPEC }], ['PUT', '/apis/:id', { version: 1, source: SPEC }], ['PUT', '/apis/:id/visibility', { version: 1, visibility: 'company' }], ['PUT', '/apis/:id/shares/:person', {}], ['DELETE', '/apis/:id/shares/:person'],
  ['POST', '/apis/:id/trash'], ['POST', '/apis/:id/restore'], ['DELETE', '/apis/:id'],
  ['POST', '/teams', { id: 'x', name: 'X', color: '#1f5eff' }], ['PATCH', '/teams/:id', { name: 'X' }], ['PUT', '/teams/:id/members/:person', { role: 'owner' }], ['DELETE', '/teams/:id/members/:person'],
  ['PUT', '/accounts/:id/kind', { kind: 'guest' }], ['PATCH', '/accounts/:id', { admin: true }], ['POST', '/accounts/:id/reset'],
  ['POST', '/invitations', { email: 'x@example.com', kind: 'member' }], ['DELETE', '/invitations/:id'], ['DELETE', '/account/passkeys/:id'], ['POST', '/account/codes'], ['POST', '/account/sessions/end-others'],
  ['POST', '/connect', { allow: true, drafts: true }], ['DELETE', '/connections/:id'],
];
export const OPEN = ['GET /health', 'GET /session', 'POST /join', 'POST /recover', 'POST /setup', 'GET /auth/*', 'POST /auth/*', 'GET /.well-known/oauth-authorization-server', 'GET /.well-known/oauth-protected-resource', 'GET /.well-known/oauth-protected-resource/api/mcp',
  // Assistants show a token instead of a cookie. `tests/mcp.test.ts` checks these.
  'GET /mcp', 'DELETE /mcp', 'POST /mcp', 'POST /token', 'POST /revoke'];
export const fill = (path: string, id: string) => path.replace(/^\/teams\/:id/, '/teams/eng').replace(':id', id).replace(':n', '1').replace(':person', 'mia').replace(':comment', 'c'.repeat(32));
