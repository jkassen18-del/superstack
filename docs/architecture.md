# Architecture

## Now

    src/web/          React single-page app, built by Vite into dist/
    functions/api/    Cloudflare Pages Function mounting the Hono app
    src/shared/       Hono app and the storage ports
    tests/            Vitest

Only `GET /api/health` exists. No database, auth or storage is wired yet.

## Planned

D1 (FTS5 search), R2 for files, Better Auth, remote MCP. Cloudflare bindings are
added with the issue that first needs them. Adapters for other hosts implement
`src/shared/ports.ts`.

Open: Pages against Workers static assets (OFF-144).

Access rules: `docs/decisions/0003-central-authorisation.md`. Risks and required
security tests: `docs/threat-model.md`.
