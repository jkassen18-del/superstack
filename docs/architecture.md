# Architecture

## Now

    src/web/          React single-page app, built by Vite into dist/
    src/worker.ts     Worker that answers `/api/*` and serves dist/
    src/shared/       Hono app and the storage ports
    tests/            Vitest

Only `GET /api/health` exists. No database, auth or storage is wired yet.

### Addresses

`src/web/address.ts` turns places in the app into paths, such as `/d/<team>`,
`/p/<page>` and `/e/<page>`. The build writes one HTML file for each address
(`src/web/files.ts`), so an unknown address is a real 404. Set `SITE_URL` when
building to add canonical links and a sitemap. `public/_headers` holds the
content policy and other security headers for these files.

### Website

The public website is the team site `superstack` in `src/web/website.ts`, shown
beside invented sample teams. Both are replaced when pages come from the API.

## Planned

D1 (FTS5 search), R2 for files, Better Auth, remote MCP. Cloudflare bindings are
added with the issue that first needs them. Adapters for other hosts implement
`src/shared/ports.ts`.

Access rules: `docs/decisions/0003-central-authorisation.md`. Risks and required
security tests: `docs/threat-model.md`.
