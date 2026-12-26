# Architecture

## Now

    src/web/          React single-page app, built by Vite into dist/
    src/worker.ts     Worker that answers `/api/*` and serves dist/
    src/shared/       Hono app, storage ports, access policy and content repository
    src/cloudflare/   Adapters for Cloudflare
    migrations/       Database schema, in the order of the file names
    tests/            Vitest

The API answers `/api/health` and, once a database and secrets are set, sign-in,
accounts, pages and teams. The website does not use the pages of the API yet: it
still shows sample data, and changes made in it are lost when it is reloaded.

### Addresses

`src/web/address.ts` turns places in the app into paths, such as `/d/<team>`,
`/p/<page>` and `/e/<page>`. The build writes one HTML file for each address
(`src/web/files.ts`), so an unknown address is a real 404. Set `SITE_URL` when
building to add canonical links and a sitemap. `public/_headers` holds the
content policy and other security headers for these files.

### Website

The public website is the team site `superstack` in `src/web/website.ts`, shown
beside invented sample teams. Both are replaced when pages come from the API.

### Content and access

- `src/shared/policy.ts` holds every access rule: `can` for one page and
  `readableBy` for lists. The tests run both on the same cases.
- `src/shared/content.ts` is the only code that touches the content tables. Every
  function takes the viewer first, and refuses with 404, 403, 409 or 422.
  `tests/boundary.test.ts` fails when other server code reads those tables or
  runs a query.
- `src/shared/pages-api.ts` gives these functions an address each. It only checks
  the kind of each value. `tests/pages-api.test.ts` lists every address of the
  API, so a new one fails until it is checked for leaks and refusals too.
- A change reads the facts, decides, and then writes in one transaction. The
  first statement checks that the facts are still true. The others, including
  the audit entry, take effect only if the first one did.
- `version` on a page rises with every change to the page, its draft or its
  shares. A save must name the version it started from.
- Audit entries and notices hold IDs, not titles or text.
- Publishing a draft at a wider level is one step: the author chooses the
  audience for that text. Changing the level of a private page while a draft
  waits is refused.

### Sign-in

- `src/shared/app.ts` makes the API from what a deployment provides. Every change
  must carry this site's own `Origin`, and no answer may be stored.
- `src/shared/auth.ts` sets up Better Auth and lists the addresses that can be
  reached. `src/shared/members.ts` holds invitations, recovery, passkeys and
  limits. Decision: `docs/decisions/0001-better-auth.md`.
- `src/web/SignIn.tsx` is the screen at `/sign-in`. An invitation link is
  `/sign-in#<token>`: a browser does not send the part after `#` to the server.
- To turn it on, a deployment needs a D1 database bound as `DB` with the
  migrations applied, the variable `ORIGIN` (such as `https://docs.example.com`),
  the secret `AUTH_SECRET` (32 random characters or more) and, for the first
  admin only, the secret `SETUP_SECRET`. Open `/sign-in#setup`, then delete
  `SETUP_SECRET`. Passkeys belong to the host name, so choose it first.

Tests run on SQLite in memory, and the main paths also on a local D1 database.
Not covered yet: page links, search, files, moving pages between teams, removing
a team, and deleting pages in the trash or old audit entries by age.

## Planned

FTS5 search, R2 for files, remote MCP. Cloudflare bindings are
added with the issue that first needs them. Adapters for other hosts implement
`src/shared/ports.ts`.

Access rules: `docs/decisions/0003-central-authorisation.md`. Risks and required
security tests: `docs/threat-model.md`.
