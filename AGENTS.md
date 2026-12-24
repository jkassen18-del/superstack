# Repository instructions

Applies to every agent and contributor. This repository is the source of truth
for implementation. Based on Agent Bible v3 (17 December 2026).

## Project

- Project and repository: Super Stack, jkassen18-del/superstack
- Contract: see `PROJECT.md`
- Linear project: https://linear.app/off-the-ground-running/project/super-stack-7e3db16da38a
- Build and test: `npm ci && npm run build && npm test`
- Restricted: `.github/workflows/`, production deployment

## This repository is public

No company data, company branding, internal hostnames, secrets or personal
information in code, tests, fixtures, docs, issues or PRs.

## Every task

1. Read this file, `PROJECT.md`, the Linear issue, its last handover and the
   relevant skill in `SKILLS.md`.
2. Claim the issue: actual identity, role, plan, acceptance checks and the
   independent reviewer (or "pending"). Move it to In Progress.
3. Work on one issue branch: `<type>/off-<n>-short-description`. Never write
   to `main` directly.
4. Run the affected checks and record exact results in Linear.
5. Open a draft PR, post the handover, move the issue to In Review.
6. Only a different agent signs off. Never mark your own work Done.

## Commits and pull requests

- Do not commit until Jay approves the exact commit: branch, files, summary,
  message, issue, check results and risks. Push and merge need separate
  authority.
- Author and committer must be
  `Jamal <346810853+jkassen18-del@users.noreply.github.com>`. Check with
  `git var GIT_AUTHOR_IDENT`. If unsure, provide a patch.
- No AI co-author trailers or generated-by credits anywhere.
- Message: `type(scope): summary (OFF-123)`. PR body includes `Fixes OFF-123`.

## Engineering rules

- Authorise on the server, through one shared permission check, for every read
  path: UI, search, graph, export, files and MCP.
- User content is Markdown with an allow-list of blocks. Never MDX, never
  unsanitised HTML.
- Keep database and file access behind `src/shared/ports.ts`.
- Free tiers only. Ask Jay before anything paid.
- Ask before destructive actions, access changes or external messages.
