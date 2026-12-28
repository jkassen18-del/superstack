# Architecture

## Now

    src/web/          React single-page app, built by Vite into dist/
    src/shared/       Hono app, storage ports, access policy and content repository
    src/node/         The server for any computer: HTTP, database file and folder of files
    src/sqlite/       The SQL that only SQLite understands
    src/worker.ts     The same app on Cloudflare, which is optional
    src/cloudflare/   Adapters for Cloudflare
    migrations/       Database schema, in the order of the file names
    tests/            Vitest

The API answers `/api/health` and, once a database and secrets are set, sign-in,
accounts, pages and teams. The screens load everything from it, so a new
installation is empty: the first admin signs in, makes a team and writes.

### Hosts

`src/shared/` and `src/web/` know nothing about the host. A host gives `createApp` a database
and a store for files (`src/shared/ports.ts`), its settings and the address of the caller. It
serves `dist/`, applies `migrations/` and runs one step of the backup job every minute.

| | Any computer (`src/node/`) | Cloudflare (`src/worker.ts`) |
|---|---|---|
| Database | A file, with the SQLite of Node.js | D1 |
| Files and backups | Folders | R2 buckets |
| Limits on requests | In memory, exact for the one process | `PACE`, roughly |
| Static files | `pages.ts`, with the headers in `public/_headers` | Workers assets, with the same file |

`tests/hosts.test.ts` does the main work of a site on both. `tests/node.test.ts` tests the server
over real HTTP. How to run it: [Run your own site](host.md). Why: decision 0004.

### Screens

- `src/web/api.ts` is the only code that calls the API. `src/web/state.tsx` holds
  who is signed in, their teams and the lists of pages: at most 1000 published
  pages and 1000 drafts, newest first. The text of a page is loaded when it is
  opened.
- The server says which actions are allowed on a page, and the screens show only
  those. The server checks them again. A page that is hidden and one that does not
  exist give the same screen.
- `src/web/page.ts` saves a draft 1.5 seconds after typing stops, when the tab is
  hidden and when the editor closes. A save names the version it started from.
  When someone else has saved other words, the writer sees both and chooses.
- `src/web/Admin.tsx` is the area at `/admin`: people, invitations and the activity log.
  For anyone else the address does not exist. `src/web/People.tsx` holds the people of
  a team, and gives private pages whose author has left to someone else. Invitation
  and recovery links are shown once, because the server keeps only a hash.
- `src/web/activity.ts` has the words for each audit entry. A test fails when the
  server writes an entry that has none.
- Text that is not saved yet stays in memory, never on the device. It is dropped
  on signing out and when another person signs in.

### Addresses

`src/web/address.ts` turns places in the app into paths, such as `/d/<team>`,
`/d/<team>/apis`, `/p/<page>`, `/e/<page>`, `/s/<change>`, `/s/<change>/edit`,
`/a/<api>` and `/a/<api>/<endpoint>`. Every address outside `/api/` gets the same HTML file,
and the app shows the right screen. An unknown address therefore answers 200 with
a "Page not found" screen, so the server never tells whether a page exists.
`public/_headers` holds the content policy and other security headers.

### The project's own website

The website is not part of the app. It is an ordinary team site with public pages,
made in the app like any other. Its first text is in `content/website/` as Markdown
files: make a team, choose **New page**, then **Import Markdown files**. The build
does not read that folder. After the import, change the pages in the app.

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
- Audit entries and notices hold IDs, not titles or text. Names of people and teams
  are added when a member reads them, never for a guest.
- A page can have subpages, up to 20 deep, all in one team. `pages.place` keeps the
  order as text, so moving a page changes one row (`src/shared/order.ts`). A page
  above that the reader cannot open is never mentioned, so its subpages look like
  pages at the top. Being a subpage gives no access.
- Publishing a draft at a wider level is one step: the author chooses the
  audience for that text. Changing the level of a private page while a draft
  waits is refused.

### Search and links

- When a page is published, `src/shared/plain.ts` reads its text without the Markdown
  and the names in its `[[page links]]`. They go into the tables `texts` and `links`
  in the same transaction. Drafts and earlier versions are never there.
- Search, backlinks and the graph read these tables together with `readableBy`. So a
  hidden page does not appear, and a link to it looks like a link to nothing.
- A link leads to a page with that title, first in the same team. A link in the same team
  also remembers the page, so it still works when the page gets a new title. For a link from
  another team this is so only if the page was there when the text with the link was published.
- `texts` and `links` are filled when a page is published. The migration that adds them does
  not fill them for pages that are already there. No site had pages before it. For one that
  does, publish each page again.
- `src/sqlite/dialect.ts` holds the SQL that only SQLite, and so D1, understands. Search
  uses FTS5. Triggers keep its index the same as `texts`. Another database needs its
  own version of this file.
- Search matches the start of words. In languages written without spaces, it finds
  only the start of a phrase.

### Files

- Uploads go to `POST /api/pages/<id>/files` and are read at `/api/files/<id>`. The bytes
  are in the store behind `FileStore` in `ports.ts`: a folder, or a bucket. They are passed on
  as they arrive, never held whole. The store has no public address.
- `src/shared/files.ts` finds the type from the first bytes, not from the name. SVG and
  HTML are refused. Images and videos show in the page; everything else is a download.
- The table `uses` says which versions show a file. A person can open a file when they can
  read one of those versions (`fileFor` in `policy.ts`), or uploaded it and can still edit
  the page. A save that names any other file is refused.
- A file that no version shows is deleted a day after its upload, and one of a page that is
  deleted for good at once. This runs with the next upload or deletion. `room` in
  `createApp` limits all files together: `FILES_GB` on your own computer, 4 GB on Cloudflare.
- The browser draws photos again before upload (`src/web/upload.ts`), so the place where
  they were taken is not kept. Another client of the API must do this itself.
- A host that gives no store for files runs without uploads. Everything else works.

### Export and import

- Both run in the browser. An export uses only the published text that the reader already
  has, so it cannot show more than the screen.
- `src/web/office.ts` writes Word and Excel files, and `src/web/intake.ts` reads them, on top
  of the small ZIP reader and writer in `src/web/zip.ts`. They need no library. The parts
  of the formats that we write were checked with the published schemas.
- In Excel, text is always text. Text that looks like a formula also has the mark that
  keeps it text when someone edits the cell. A value such as `007` is not made a number.
- An import takes text, tables, links and images. It stops at 40 MB packed, 60 MB
  unpacked and 4,000 cells a table, and refuses XML that defines its own entities.
- PDF is the print window of the browser, with its own styles.

### Sign-in

- `src/shared/app.ts` makes the API from what a deployment provides. Every change
  must carry this site's own `Origin`, and no answer may be stored.
- `src/shared/auth.ts` sets up Better Auth and lists the addresses that can be
  reached. `src/shared/members.ts` holds invitations, recovery, passkeys and
  limits. Decision: `docs/decisions/0001-better-auth.md`.
- `src/web/SignIn.tsx` is the screen at `/sign-in`. An invitation link is
  `/sign-in#<token>`: a browser does not send the part after `#` to the server.
- `local.env` sets all of this to values that are not secret, for your own computer. Never
  use that file for a real site.
- A site needs `ORIGIN`, `AUTH_SECRET` and, for the first admin only, `SETUP_SECRET`
  ([Settings](host.md#settings)). Passkeys belong to the host name, so choose it first.

### Comments, labels and updates

- `commentFor` in `policy.ts` decides who sees a comment. The table `comments` keeps the
  access level that the page had when each one was written.
- A comment does not change the version of its page, so it never disturbs someone who is
  editing. One page takes 500 comments of 2,000 characters.
- `watching` says who hears about a page. Authors watch their own pages, and people the
  pages they comment on. No notice is stored: `news` in `content.ts` looks up what is new
  when someone asks, with the access they have at that moment.
- `label:name` in a search finds pages with that label.

### Suggested changes

- `src/shared/proposals.ts` is the part of the content repository for suggested changes.
  `proposalFor` in `policy.ts` decides who sees one, and `APPROVED` whether an approval
  counts. The state is `writing`, `open` or `returned`. Publishing or withdrawing one
  deletes it: the version history and the activity log keep what happened.
- `src/shared/merge.ts` merges two texts that started from a third, and lists the
  differences between two. It works with whole blocks. The server merges. The browser uses
  the same file to show the differences, so a reviewer sees what will be published.
- A merge matches at most 250,000 pairs of blocks, such as 500 changed blocks on each side,
  and texts of at most 10,000 lines. Above that, a person decides.
- When both sides move the same block, it can be in the result twice. The comparison shows
  this before anyone publishes it.
- The review shows each block as on the page. **Markdown** shows the text behind it, such
  as the address of a link.
- `pages.guarded` marks a protected page, and `reviewers` names who may approve besides
  the owners. Everything that saves a draft checks `editDraft`, which a protected page
  refuses to everyone.
- `editing` says who is writing now. The editor reports every 2 minutes. It is not part of
  a backup.

### AI assistants (MCP)

- `src/shared/mcp.ts` answers at `/api/mcp`, in the protocol version 2026-07-28 and for
  clients that still use one from 2025. It keeps nothing between requests. Every tool
  calls the content repository as the person who allowed the assistant.
- The tools are `search`, `fetch`, `export_page` and `list_teams`, and with the scope
  `draft` also `list_drafts`, `read_draft`, `create_draft` and `update_draft`. A test
  fails when one is added.
- `pages.opened` turns to 1 when anyone but the author could open a page, and never
  back. An assistant can only open and change drafts where it is 0.
- `pages.proposes` links a draft to the page that it suggests a change to, and
  `pages.proposes_revision` keeps the version that the assistant read. In the app, a person
  turns it into their own suggested change.
- `src/shared/connect-api.ts` is a small OAuth 2.1 server: authorization code with PKCE,
  for public clients. It publishes its addresses under `/.well-known/`. The person
  decides at `/connect` (`src/web/Connect.tsx`), with a recent passkey.
- `src/shared/clients.ts` reads who an assistant is from the public document that its
  `client_id` names. It reads only from the hosts in the variable `ASSISTANTS`, with
  spaces between them. Without the variable, these are `claude.ai` and `chatgpt.com`.
  An empty value turns assistants off. Nobody can register another one.
- `src/shared/connections.ts` keeps hashes of the tokens. An access token lasts an hour
  and works only for this address. A refresh token works once and lasts 30 days. When a
  used code or refresh token comes back, the connection ends.
- Disconnecting, disabling the account, recovery and a reset end a connection. A write
  that is under way then stops too, in the same transaction.
- Every call is in the activity log with the person, the host of the assistant, the tool,
  the page and the result, never with the words. Entries about reading are deleted after
  90 days, with the next sign-in.
- Tested with the official MCP library for JavaScript against a local site, with the
  public documents of Claude. A connection from Claude or ChatGPT themselves needs a
  public address, so it is not tested yet.

### API references

- `src/shared/apis.ts` is the part of the content repository for APIs. `canApi` and `apiFor`
  in `policy.ts` decide about one and about lists. They use the conditions for a published
  page, with `api_shares` in the place of `shares`.
- `src/shared/openapi.ts` checks a file and lists its endpoints. The server uses it before it
  keeps a file, and the browser uses it first, so both give the same reason. The browser reads
  the rest of the file in `src/web/openapi.ts`.
- `apis.source` is the file as it was imported. The table `endpoints` is made from it, for
  search and for links in pages, and is made again after a restore.
- A page asks for up to 20 of its endpoint blocks in one request (`/api/endpoints/linked`).
- The console shows only the examples in the file. The browser sends no request to the API,
  and the content policy would stop one. The server never opens an address from a file.
- A file with 1,000 endpoints and 900 kB took 8 ms of processor time to check on the computer
  of the developer, without reading the request. The free plan of Cloudflare allows 10 ms, so
  a file near the limit may be refused there. Nothing is saved then.
- Assistants cannot read APIs.

### Backups

- How to turn them on and restore one: [backup.md](backup.md).
- `src/shared/backup.ts` does one piece of work each time the host calls it. On your own computer
  it goes on until nothing is left, and looks again every minute. On Cloudflare it does one piece a
  minute (`scheduled` in `src/worker.ts`). A piece is a part with 400,000 characters of text, 4 MB of a file, or a deletion. So
  each piece stays below 10 ms of processor time and 50 queries. One long API file can take more. The table `turns` lets one
  run work at a time.
- `src/shared/seal.ts` encrypts each part with AES-256-GCM. The name of a part is protected
  too, so parts cannot trade places.
- A page or an API is read together with its version. When the version changed before its
  shares and its draft were read, the job reads it again.
- A new table or column fails a test until it is listed in `COPIED` or `LEFT_OUT`.
- `src/shared/restore.ts` writes SQL for an empty database. It runs only in
  `scripts/restore.ts` on the computer of the operator, so no address of the site can
  change the whole database. Text goes into the SQL as hexadecimal numbers.
- No route can import the job or the tool. A test checks this.
- `CLOSED` lets only admins in, turns assistants off and stops new backups.
- A site without accounts makes no backup, so a new site beside the backups of a lost one adds none.

### Limits

`src/shared/pace.ts` has the numbers. Each one is for one minute.

| Who | What | Requests |
|---|---|---|
| A network without a session | Everything | 300 |
| A network with a session or a token | Everything | 3000 |
| A person | Reading | 600 |
| A person | Changes and uploads | 300 |
| A person, or the network of a visitor | Search, people, endpoints and the graph | 120 |
| One connected assistant | Everything | 120 |

- The first two are checked before the database is read. A session or token that turns out
  not to be valid also counts as a visitor. Over a limit, the answer is 429
  with `Retry-After: 60` and the code `slow`. An import waits and goes on by itself.
- These counts are kept in the memory of the process, so one site is one process. On Cloudflare, bind a rate limit as
  `PACE`, with a limit of 6000 in 60 seconds, as `wrangler.local.jsonc` does. Cloudflare
  counts for each of its locations, and not exactly.
- Attempts to sign in, join, recover and set up have stricter limits. They are counted in
  the database, for ten minutes.
- One person can add 2 GB of files a day. A page has at most 400,000 characters, and a
  request with JSON 2.5 MB for a page or an API and 64 kB for anything else.
- A team can have 30 APIs, with the removed ones. A file has at most 1 MB, 1,000 endpoints and
  100 levels.
- The assistants of one person can make 2,000 calls and start 50 drafts a day. One person
  can connect 20.
- These limits do not stop a flood from many networks. That needs a rule in the proxy or
  the service in front of the site (OFF-144).

### Logs

The app writes only errors to the log: the kind of fault and where it happened, never the
text of a page, a name or an address. Cloudflare itself logs the address of every request,
and that holds the words of a search and the names of uploaded files. A deployment that
turns on Workers Logs should set `observability.logs.invocation_logs` to `false`.

### Tests against attacks

`tests/injection.test.tsx` sends hostile text (SQL, HTML, headers, paths, formulas, search
operators) to every address in `tests/support/addresses.ts`, in every place that takes text.
Nothing may change, leak or fail inside. It then puts such text into pages, names and files
and opens every screen: no script, event handler or unsafe link may exist there.

Tests run on SQLite in memory. The tests of the screens use the real API on the
same database. The main paths were also run in a browser against the server in `src/node/`, in a
container behind a proxy, and on a local D1 database.
Not built yet: moving pages between teams, removing a team, and deleting pages in the trash or old audit entries by age.

## Planned

An adapter for Postgres, for sites that need several computers at once. It implements
`src/shared/ports.ts`.

Access rules: `docs/decisions/0003-central-authorisation.md`. Risks and required
security tests: `docs/threat-model.md`.
