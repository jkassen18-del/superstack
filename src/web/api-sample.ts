/** A proposed API, used as sample content. Only GET /health exists today. */
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object, example?: unknown) => ({ content: { 'application/json': { schema, ...(example !== undefined && { example }) } } });
const hidden = { $ref: '#/components/responses/NotFound' };
const id = { name: 'id', in: 'path', required: true, description: 'Page ID, taken from its address', schema: { type: 'string', example: 'incident-response' } };

export const sampleSpec = {
  openapi: '3.1.0',
  info: { title: 'Super Stack API', version: 'proposed', description: 'Read pages, search and prepare drafts from your own tools. Every call has the same access as the person who signed in, and nothing is published without them.' },
  servers: [{ url: 'https://docs.example.com/api' }, { url: 'http://localhost:8788/api' }],
  security: [{ signIn: [] }],
  paths: {
    '/sites': { get: { operationId: 'listSites', tags: ['Sites'], summary: 'List team sites', description: 'Returns the sites you can open.', responses: { 200: { description: 'Sites you can open', ...json({ type: 'array', items: ref('Site') }) } } } },
    '/sites/{site}/pages': { get: { operationId: 'listPages', tags: ['Sites'], summary: 'List pages in a site', parameters: [
      { name: 'site', in: 'path', required: true, description: 'Site ID', schema: { type: 'string', example: 'engineering' } },
      { name: 'limit', in: 'query', description: 'Pages to return, up to 100', schema: { type: 'integer', default: 20 } },
      { name: 'after', in: 'query', description: 'Cursor from the previous call', schema: { type: 'string' } },
    ], responses: { 200: { description: 'One set of pages', ...json({ type: 'object', properties: { pages: { type: 'array', items: ref('PageSummary') }, next: { type: ['string', 'null'], description: 'Cursor for the next call', example: null } } }) }, 404: hidden } } },
    '/pages/{id}': { get: { operationId: 'getPage', tags: ['Pages'], summary: 'Get a page', description: 'Returns the published version in Markdown.', parameters: [id], responses: { 200: { description: 'The page', ...json(ref('Page')) }, 404: hidden } } },
    '/pages/{id}/links': { get: { operationId: 'getPageLinks', tags: ['Pages'], summary: 'List linked pages', description: 'Pages this one links to, and pages that link here. Pages you cannot open are left out.', parameters: [id], responses: { 200: { description: 'Links in both directions', ...json({ type: 'object', properties: { to: { type: 'array', items: ref('PageSummary') }, from: { type: 'array', items: ref('PageSummary') } } }) }, 404: hidden } } },
    '/search': { get: { operationId: 'search', tags: ['Pages'], summary: 'Search pages', parameters: [
      { name: 'q', in: 'query', required: true, description: 'Words to look for', schema: { type: 'string', example: 'roll back' } },
      { name: 'site', in: 'query', description: 'Search one site only', schema: { type: 'string' } },
    ], responses: { 200: { description: 'Best matches first', ...json({ type: 'array', items: ref('PageSummary') }) }, 429: { description: 'Too many requests. Wait a minute and try again.', ...json(ref('Problem'), { error: 'too_many_requests', message: 'Wait a minute and try again.' }) } } } },
    '/drafts': { post: { operationId: 'createDraft', tags: ['Drafts'], summary: 'Create a draft', description: 'The draft is private to you. A person publishes it from the site.', requestBody: { required: true, ...json(ref('NewDraft')) }, responses: { 201: { description: 'Draft created', ...json(ref('Draft')) }, 400: { description: 'Something in the request is missing or not allowed', ...json(ref('Problem'), { error: 'invalid_request', message: 'Enter a title.' }) } } } },
    '/drafts/{id}': { patch: { operationId: 'updateDraft', tags: ['Drafts'], summary: 'Update a draft', description: 'Send the version you last read. If someone saved after you, the call is refused and nothing is lost.', parameters: [{ ...id, description: 'Draft ID', schema: { type: 'string', example: 'draft-rollback' } }], requestBody: { required: true, ...json({ type: 'object', required: ['version'], properties: { version: { type: 'integer', example: 3, description: 'Version you last read' }, body: { type: 'string', example: '## Decide\n\nRoll back first.', description: 'New text in Markdown' } } }) }, responses: { 200: { description: 'Draft saved', ...json(ref('Draft')) }, 404: hidden, 409: { description: 'Someone saved a newer version', ...json(ref('Problem'), { error: 'version_conflict', message: 'Read the draft again, then apply your change.' }) } } } },
    '/health': { get: { operationId: 'getHealth', tags: ['System'], summary: 'Check the service', security: [], responses: { 200: { description: 'The service is running', ...json({ type: 'object', properties: { status: { type: 'string', example: 'ok' } } }) } } } },
  },
  components: {
    responses: { NotFound: { description: 'It does not exist, or you cannot open it. The reply is the same for both.', ...json(ref('Problem'), { error: 'not_found', message: 'Page not found.' }) } },
    schemas: {
      Site: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'string', example: 'engineering' }, name: { type: 'string', example: 'Engineering' }, role: { enum: ['owner', 'editor', 'viewer'], description: 'Your role in this team' } } },
      PageSummary: { type: 'object', required: ['id', 'title'], properties: { id: { type: 'string', example: 'incident-response' }, title: { type: 'string', example: 'Incident response' }, site: { type: 'string', example: 'engineering' }, visibility: ref('Visibility') } },
      Page: { allOf: [ref('PageSummary'), { type: 'object', properties: { version: { type: 'integer', example: 7 }, body: { type: 'string', description: 'Markdown', example: 'When something breaks, one person leads.' }, updated: { type: 'string', format: 'date-time', example: '2026-12-18T09:30:00Z' } } }] },
      Visibility: { enum: ['company', 'public', 'team', 'private'], description: 'Who can read it' },
      NewDraft: { type: 'object', required: ['site', 'title', 'body'], properties: { site: { type: 'string', example: 'engineering', description: 'A site where you are an editor or owner' }, title: { type: 'string', example: 'Rolling back a release' }, body: { type: 'string', example: '## Decide\n\nRoll back first.', description: 'Text in Markdown' } } },
      Draft: { type: 'object', properties: { id: { type: 'string', example: 'draft-rollback' }, title: { type: 'string', example: 'Rolling back a release' }, version: { type: 'integer', example: 1 }, visibility: { type: 'string', example: 'private' } } },
      Problem: { type: 'object', properties: { error: { type: 'string', example: 'not_found' }, message: { type: 'string', example: 'Page not found.' } } },
    },
  },
};

const get = (operationId: string, tag: string, summary: string, properties: object) => ({ get: { operationId, tags: [tag], summary, responses: { 200: { description: 'Found', ...json({ type: 'object', properties }) } } } });
const invented = (title: string, description: string, host: string, paths: object) => ({
  openapi: '3.1.0', info: { title, version: '1', description }, servers: [{ url: `https://${host}.example.com/v1` }], security: [{ signIn: [] }], paths,
});
const deploys = invented('Deploys API', 'See what is running where, and start a rollback.', 'deploys', {
  '/deploys': get('listDeploys', 'Deploys', 'List recent deploys', { id: { type: 'string', example: 'd-1042' }, state: { enum: ['live', 'rolled_back', 'failed'], description: 'Where it ended up' } }),
  '/deploys/{id}/rollback': { post: { operationId: 'rollBack', tags: ['Deploys'], summary: 'Roll back a deploy', parameters: [{ name: 'id', in: 'path', required: true, description: 'Deploy ID', schema: { type: 'string', example: 'd-1042' } }], responses: { 202: { description: 'Rollback started', ...json({ type: 'object', properties: { state: { type: 'string', example: 'rolling_back' } } }) } } } },
});
const expenses = invented('Expenses API', 'Send expense claims and check whether they were paid.', 'expenses', {
  '/claims': {
    ...get('listClaims', 'Claims', 'List your claims', { id: { type: 'string', example: 'c-318' }, status: { enum: ['paid', 'waiting', 'returned'] } }),
    post: { operationId: 'createClaim', tags: ['Claims'], summary: 'Send a claim', requestBody: { required: true, ...json({ type: 'object', required: ['amount', 'reason'], properties: { amount: { type: 'number', example: 42.5 }, reason: { type: 'string', example: 'Train to a client visit' } } }) }, responses: { 201: { description: 'Claim sent', ...json({ type: 'object', properties: { id: { type: 'string', example: 'c-319' }, status: { type: 'string', example: 'waiting' } } }) } } },
  },
});
const leave = invented('Leave API', 'Read who is away, for calendars and rotas.', 'leave', { '/away': get('listAway', 'Leave', 'List who is away', { name: { type: 'string', example: 'Tomas Varga' }, until: { type: 'string', format: 'date', example: '2027-01-04' } }) });
/** Restricted samples: the preview must never show these. */
const payroll = invented('Payroll API', 'Salary runs.', 'payroll', { '/runs': get('listRuns', 'Payroll', 'List salary runs', { month: { type: 'string', example: '2026-12' } }) });
const suppliers = invented('Supplier contracts API', 'Contract terms.', 'suppliers', { '/contracts': get('listContracts', 'Contracts', 'List supplier contracts', { id: { type: 'string', example: 's-7' } }) });

export const sampleApis = [
  { spec: sampleSpec, id: 'superstack', team: 'engineering', visibility: 'public', author: 'Noor Ellis' },
  { spec: deploys, id: 'deploys', team: 'engineering', visibility: 'team', author: 'Jonas Lindqvist' },
  { spec: leave, id: 'leave', team: 'people', visibility: 'company', author: 'Amara Osei' },
  { spec: expenses, id: 'expenses', team: 'finance', visibility: 'company', author: 'Leila Haddad' },
  { spec: payroll, id: 'payroll', team: 'finance', visibility: 'team', author: 'Leila Haddad' },
  { spec: suppliers, id: 'suppliers', team: 'operations', visibility: 'private', author: 'Tomas Varga' },
] as const;
