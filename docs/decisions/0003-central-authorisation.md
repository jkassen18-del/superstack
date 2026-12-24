# 0003 One server-side authorisation policy

Status: 24 December 2026. The project owner accepted the choices marked
**[owner]**. The remaining rules are proposed and are confirmed by merging this
file.

## Context

Pages are read through many paths: the page itself, navigation, search, graph,
backlinks, history, export, files and MCP. A check written separately for each
path will eventually be missed in one of them. The free tier also limits a
request to 10 ms of CPU and 50 D1 queries, so checking results one by one in
application code is not workable.

## Decision

One policy module in `src/shared/` decides all access. It has two forms, tested
against the same cases:

- `can(viewer, action, resource)` for a single page, revision, file, export or
  MCP call.
- `readableBy(viewer)`, a parameterised SQL condition for lists, search, graph,
  backlinks and counts. It applies inside the query, before limits, counts,
  ranking output and snippets.

Rules for using it:

1. Access is denied unless a rule allows it.
2. The viewer comes from the server-side session or access token, never from a
   request field. Account status, roles and shares are read on every request.
   They are not stored in tokens, so revoking access takes effect on the next
   request.
3. Only the content repository module may query page, revision, link, search and
   file tables. Its functions require a viewer. A test fails the build if other
   code reaches those tables or uses `Db` directly for content.
4. A page the viewer cannot read gives the same 404 as a page that does not
   exist. A 403 is used only when the viewer can read the page but not perform
   the action.
5. Sharing, visibility, role and ownership changes are written in the same
   transaction as their audit entry.

## Viewers

| Viewer | Meaning |
|---|---|
| Anonymous | Not signed in |
| Guest | Invited outsider. Reads public pages and pages shared with them. Holds no team role |
| Member | Active company account |
| Team viewer, editor, owner | A member with that role in the page's team |
| Author | The one member responsible for a page. Matters only for private pages, and only while they are an editor or owner of that team |
| Admin | Manages accounts, teams and settings. Reads content only as a member, or through a role or share |

The guest type exists because an invited outsider must not receive company
pages. Disabled accounts have no access, including to pages they wrote.

## Reading a published page

| Viewer | Public | Company | Team | Private |
|---|---|---|---|---|
| Anonymous | Yes | No | No | No |
| Guest | Yes | Share | Share | Share |
| Member without a role in the team | Yes | Yes | Share | Share |
| Team viewer, editor or owner | Yes | Yes | Yes | Author or share |
| Admin without a role in the team | Yes | Yes | Share | Share |

"Share" means only when the page is explicitly shared with that person. A share
adds a reader; it never removes one. **[owner]** Team owners and admins do not
read private pages by virtue of their role.

## Other actions

| Action | Who |
|---|---|
| Create a page | Team editor or owner |
| Read or edit a draft; read history | Team editor or owner; for a private page, the author or someone with an edit share |
| Publish up to company level | Team editor or owner; for a private page, the author |
| Make a page public, or publish a new version of a public page | **[owner]** Team owner only |
| Narrow visibility to company or team | Team editor or owner |
| Make a page private | Its author only |
| Share with a member (view or edit) | Team editor or owner; for a private page, the author |
| Share with a guest (view only) | Team owner; for a private page, an author who is also a team owner |
| Delete to trash, restore | Team editor or owner; for a private page, the author |
| Transfer a private page whose author has left the team or been disabled | Team owner or admin. Audited; the previous author, other team owners and admins are notified |
| Change team roles, theme and navigation | Team owner |
| Create teams, invite or disable accounts | Admin |

An edit share allows editing and saving drafts. It does not allow publishing,
sharing or changing visibility.

**[owner]** There are no secret links. Every share names an account.

Each revision records the visibility it was saved under. Someone reading history
needs history access to the page and must also be admitted by that revision's
visibility. Text written while a page was private therefore stays with its
author after the page is widened.

Search, graph, backlinks and export use the published version only.

## MCP

An MCP call is allowed only when all three agree: the user's own permissions,
the token's scope, and a fixed limit on what MCP can do.

- MCP can search, read, export, create a draft and update a draft.
- MCP cannot publish, share, change visibility, manage roles or delete.
- An MCP draft is private to the user. A proposed change to an existing page is
  a private draft linked to that page. MCP can update only the user's own
  private drafts. A person moves the content anywhere wider.

## Consequences

- The SQL condition must stay portable to Postgres and be indexed. Its cost is
  measured against the free-tier limits in OFF-146.
- The `Db` port has only `query`. Rule 5 needs an atomic batch or transaction,
  so OFF-146 extends the port.
- Private pages can be recovered only through an audited transfer. This is
  slower when someone leaves.
- An admin can still give themselves a role or transfer an orphaned page. The
  policy makes this visible, not impossible.
- Anyone operating the database or its backups is outside this policy.

## Alternatives rejected

- **A check in each route:** easy to omit, and hard to prove complete.
- **Filtering after the query:** leaks through counts, pagination and snippets,
  and wastes CPU.
- **Database row-level security:** not available in D1. It can be added as a
  second layer on Postgres.
