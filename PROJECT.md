# Project contract

- Project: Super Stack
- Approved Notion contract: https://app.notion.com/p/44063b19bdaf81f1b5c6fb8f984af79c
- Contract revision: draft v0.1, 24 December 2026. Jay asked for repository
  setup on this basis; formal approval of the whole brief is not recorded.
- Linear project: https://linear.app/off-the-ground-running/project/super-stack-7e3db16da38a
- Repository: https://github.com/jkassen18-del/superstack

## Scope

A self-hosted documentation and knowledge platform: a main hub and one site per
team (`/d/<team>`), Markdown pages with versions and wiki links, page
visibility and roles, sign-in with MFA and later SSO, permission-aware search
and graph, PDF/DOCX/XLSX export, and a remote MCP server whose writes are drafts.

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

- R0 running cost. Cloudflare free tier first: 10 ms CPU and 50 D1 queries per
  request are design limits.
- Portable later to a container, Azure and AWS.
