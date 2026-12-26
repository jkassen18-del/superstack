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
- `readableBy(viewer, action)`, a parameterised SQL condition for lists, search,
  graph, backlinks and counts. The action states what is being listed: published
  pages, drafts, history or trash. It applies inside the query, before limits,
  counts, ranking output and snippets.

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
   transaction as their audit entry. The write repeats the permission condition,
   and the entry is added only if the write changed something.

## Viewers

| Viewer | Meaning |
|---|---|
| Anonymous | Not signed in |
| Guest | Invited outsider. Reads public pages and pages shared with them. Holds no team role |
| Member | Active company account |
| Team viewer, editor, owner | A member with that role in the page's team |
| Author | The one member responsible for a page. Author rights apply only while they are an active editor or owner of that team |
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
| Read or edit a draft | Team editor or owner, or someone with an edit share; for a private page, the author or someone with an edit share |
| Read history | Team editor or owner, except revisions saved while the page was private; those, and all history of a private page, are for the author only |
| Publish up to company level | Team editor or owner; for a private page, the author |
| Make a page public, or publish a new version of a public page | **[owner]** Team owner only; for a private page, an author who is also a team owner |
| Narrow visibility to company or team | Team editor or owner |
| Make a page private | Its author only. All shares are removed, and the author may add new ones |
| Widen a private page to team or company | Its author, once any unpublished draft is published or discarded |
| Share with a member (view or edit) | Team editor or owner; for a private page, the author |
| Share with a guest (view only) | Team owner; for a private page, an author who is also a team owner |
| Delete to trash; read or restore from trash | Team editor or owner; for a private page, the author |
| Delete permanently | Team owner; for a private page, the author; or automatically when the retention period ends |
| Transfer a private page whose author is no longer an active editor or owner of the team | Team owner or admin, to an active editor or owner of that team. Audited; the previous author, other team owners and admins are notified. Existing shares are removed |
| Change team roles, theme and navigation | Team owner |
| Create teams, invite or disable accounts, change an account between member and guest | Admin |
| Appoint a team owner, including the first | Admin. Audited; existing owners of that team are notified |
| Grant or remove the admin role | Admin. Audited; other admins are notified |

An edit share allows reading and editing the current draft. It does not allow
reading history, publishing, sharing or changing visibility.

**[owner]** There are no secret links. Every share names an account.

Further rules:

- **Revisions.** Each revision records the visibility it was saved under. A
  private revision stays with the author after the page is widened, whatever
  shares are added later. An unpublished draft cannot be carried into a wider
  audience, because widening, including to public, waits until it is published or
  discarded. Widening saves the published text as a new revision at the new
  visibility, so readers see that text and nothing earlier.
- **Files.** A file belongs to the revisions that use it. A viewer can read it
  only through a revision they can read: the published version for readers, the
  draft or history for those allowed to see them. Every save, including through
  MCP, is refused if it adds a file that the person saving cannot already read
  and did not upload themselves for that page. Knowing a file's address is
  therefore never enough to gain access to it.
- **APIs.** An API reference belongs to one team and has the same levels, shares
  and rules as a published page. Importing one needs the role that could publish
  it at that level. Only the people who could publish it at its present level may
  share, change or remove it, or undo a removal. An endpoint link in a page opens
  an API of that page's team, or one that the author names. If the reader cannot
  open that API, the link looks the same as one to an endpoint that does not
  exist.
- **Trash.** A trashed page and its files are hidden from everyone else. A
  restored page has no shares and returns at team level, or as private if it was
  private. Making it wider again follows the rules above.
- **Last owner and admin.** A role change cannot remove a team's last owner.
  Disabling an account or changing it to a guest can, so that access can always
  be cut off; an admin then appoints another. The last active admin cannot be
  removed, disabled or changed to a guest.
- **Member and guest.** Changing a member to a guest removes their admin role,
  team roles and all their shares. An owner can then share with them as a guest.

Not supported until OFF-146 defines them: moving a page between teams, deleting
or renaming a team, and changing the author of a page that is not private.

Search, graph, backlinks and export use the published version only.

## MCP

An MCP call is allowed only when all three agree: the user's own permissions,
the token's scope, and a fixed limit on what MCP can do.

- MCP can search, read, export, create a draft and update a draft.
- MCP cannot publish, share, change visibility, manage roles or delete.
- An MCP draft is private to the user. A proposed change to an existing page is
  a private draft linked to that page. A person moves the content anywhere wider.
- MCP can update a draft only while it is private, belongs to the user and has no
  shares. Sharing it ends MCP access to change it for good, even if it is
  unshared later.

## Consequences

- The SQL condition must stay portable to Postgres and be indexed. Its cost is
  measured against the free-tier limits in OFF-146.
- The `Db` port has only `query`. Rule 5 needs an atomic batch or transaction,
  so OFF-146 extends the port.
- Search syntax differs between D1 and Postgres, so search needs its own adapter
  even though the access condition is shared. `FileStore` holds whole files in
  memory, which does not suit video; OFF-149 decides on streaming.
- Private pages can be recovered only through an audited transfer. This is
  slower when someone leaves.
- An admin can still appoint themselves team owner or transfer an orphaned page.
  The policy makes this visible, not impossible.
- Anyone operating the database or its backups is outside this policy.

## Alternatives rejected

- **A check in each route:** easy to omit, and hard to prove complete.
- **Filtering after the query:** leaks through counts, pagination and snippets,
  and wastes CPU.
- **Database row-level security:** not available in D1. It can be added as a
  second layer on Postgres.
