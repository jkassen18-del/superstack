# Project contract

- Project: Super Stack
- Approved Notion contract: https://app.notion.com/p/44063b19bdaf81f1b5c6fb8f984af79c
- Contract revision: v0.2, approved by Jay on 24 December 2026.
- Linear project: https://linear.app/off-the-ground-running/project/super-stack-7e3db16da38a
- Repository: https://github.com/jkassen18-del/superstack

## Scope

A self-hosted documentation and knowledge platform: a main hub and one site per
team (`/d/<team>`), Markdown pages with versions, wiki links, videos, charts and
diagrams, page
visibility and roles, sign-in with MFA and later SSO, permission-aware search
and graph, PDF/DOCX/XLSX export, a remote MCP server whose writes are drafts, an
API section on team sites with OpenAPI import and a request console, and page
comments, labels, watching and templates.

## Access

Access follows the department (team). Decision 0003 holds the full rules.

- A new page is private to its author. A published page is for its team, unless
  someone allowed to do so opens it wider. Only a team owner can make it public.
- Members of the company outside the team see only its public and company pages,
  and pages shared with them by name. Guests see only public pages and pages
  shared with them by name.
- Private pages are for their author and the people the author shares them with.
  Being a team owner or an admin does not give access to them.
- An author's rights apply only while they are an active editor or owner of the
  page's team. After that, an owner or admin can transfer a private page to
  another editor or owner. The transfer is recorded and announced.
- APIs live only on their team's site and follow the same rules as its pages. The
  API section appears when the reader can open at least one. Only that team's
  owners and editors can add an API.
- Only signed-in people who can read a page may comment on it. Public visitors
  never see comments.
- The API console sends requests from the user's browser only, never through our
  server.

This is the public version. Internal deployments are built from it elsewhere.

Out of scope for now: real-time co-editing, native mobile apps, billing.

## Acceptance criteria

- Restricted pages never leak through UI, search, graph, export, file URL or MCP
- Passkey or MFA sign-in works
- A team owner can theme a site and publish a page without a developer
- AI clients create drafts with only the signed-in user's permissions
- Restore from backup is tested

## Architecture and commands

See `docs/architecture.md`.

## Constraints

- Runs on the organisation's own servers and on any cloud, with Node.js or a container.
  No company's service is required.
- R0 running cost for software: only open-source parts.
- Cloudflare is optional. Its free tier stays usable: 10 ms CPU and 50 D1 queries per
  request are design limits.
