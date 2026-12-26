# Threat model

Version 1, 24 December 2026, for OFF-142. Status: awaiting independent review.
Access rules are in [decision 0003](decisions/0003-central-authorisation.md).

This is a model of the planned design. Only `GET /api/health` exists today, so
almost every control below is still to be built. This repository is public:
exploitable weaknesses in running code or settings are tracked privately, not
here. See `SECURITY.md`.

## Scope

**In:** sign-in, team isolation, page visibility, content rendering, videos,
search, graph, export and import, files, MCP, backups, staging, and the build
and release path.

**Out:** the internals of the hosting provider, the security of readers' devices,
and how an AI provider handles data after a user sends it there.

**Assumed, to be confirmed by the issue named:**

- A1: Cloudflare free-tier limits match `PROJECT.md`, and its free rate limiting
  and daily database allowances are enough for the expected use (OFF-144).
- A2: Cloudflare Access can cover every preview hostname at no cost (OFF-144).
- A3: Better Auth supports the passkey, TOTP and invite flows needed within the
  CPU limit (OFF-145).
- A4: Both target AI clients support OAuth with PKCE and audience-bound tokens
  (OFF-151).

## Security objectives

1. A page is never disclosed to someone the policy does not admit, on any path.
2. Content cannot run code in a reader's browser.
3. An AI client never has more access than its user, and never publishes.
4. Changes to access can be attributed to a person.
5. Content can be restored after loss or damage.

## Data classes

| Class | Examples |
|---|---|
| Secret | Session tokens, OAuth tokens, TOTP seeds, recovery codes, signing keys |
| Restricted | Private and team pages, drafts, history, files, backups |
| Internal | Company pages, team names, audit log. A team with a public page has a public name |
| Personal | Names, email addresses, IP addresses, activity records |
| Public | Published public pages |

## Data flows

```mermaid
flowchart LR
  subgraph internet[Internet, untrusted]
    E1[E1 Reader or editor browser]
    E2[E2 AI client]
    E3[E3 Video host]
  end
  subgraph app[Application, Cloudflare]
    P1[P1 Static web app]
    P2[P2 API]
    P3[P3 Sign-in]
    P4[P4 Policy and content repository]
    P5[P5 MCP server]
    P6[P6 Backup job]
  end
  subgraph data[Storage]
    S1[(S1 Database and search index)]
    S2[(S2 File store)]
    S3[(S3 Backups)]
    S4[(S4 Audit log)]
  end
  subgraph supply[Build and release]
    B1[B1 Repository and CI]
  end
  E4[E4 Identity provider, later]
  P1 -->|F1 app code| E1
  E1 -->|F2 pages, search, files| P2
  E1 -->|F3 sign-in| P3
  E2 -->|F4 OAuth and tool calls| P5
  E1 -.->|F5 embedded video| E3
  P3 <-->|F6 SSO| E4
  P2 -->|F7| P4
  P5 -->|F8| P4
  P3 -->|F9 accounts, sessions| S1
  P4 -->|F10| S1
  P4 -->|F11| S2
  P4 -->|F12| S4
  S1 -->|F13| P6
  S2 -->|F14| P6
  P6 -->|F15| S3
  B1 -->|F16 deploy| app
```

**Trust boundaries**

- TB1: internet to application (F1 to F4).
- TB2: AI client to MCP. Page text returned here can steer the client.
- TB3: team to team, and guest to company, inside S1 and S2. P4 enforces it.
- TB4: stored content to a reader's browser. All content is untrusted.
- TB5: application to third parties (F5, F6).
- TB6: build system to production (F16).
- TB7: staging to production data.

## Read paths

Every path below goes through P4. Adding a path means adding a row and its leak
test.

| Path | Policy form | Must not reveal | Issue |
|---|---|---|---|
| Page, preview card, page metadata | `can` | Content, title or existence | OFF-146 |
| Hub, page tree, navigation, counts | `readableBy` | Titles, number of hidden pages | OFF-146 |
| Drafts, history, diffs and trash | `can` on page and revision; `readableBy` for lists | Unpublished or formerly private text | OFF-147 |
| Team API sections, reference pages and endpoint links | `can` on the API; `readableBy` for lists | Title, endpoints or existence of an API | OFF-146 |
| Search, snippets, link suggestions | `readableBy` | Hits, snippets, totals | OFF-148 |
| Wiki links and backlinks | `readableBy` | Target or source titles | OFF-148 |
| Graph nodes and edges | `readableBy` on both ends | Hidden nodes, edges to them | OFF-148 |
| Files, thumbnails and uploaded video | `can` on a revision that uses the file | File, name or existence | OFF-149 |
| PDF, DOCX and XLSX export | `can`, or `readableBy` for several pages | Anything not visible on screen | OFF-149 |
| MCP search, read and export | Same functions, limited by token scope | As above | OFF-151 |
| Audit log, transfer and role notifications | Admin or the named recipient; page IDs only | Titles or text of private pages | OFF-146 |
| Member and team lists | Members only; a guest sees only the names of teams with a page they can read, public pages included; an anonymous visitor to a team without public pages gets a 404 | Names, email addresses, team names | OFF-146 |
| Feeds, sitemap, email and notifications, if added | As an anonymous viewer or the recipient | Titles of restricted pages | The issue adding it |

Backups are the one bulk read outside the policy. See T27.

## Rating

Likelihood (L) and impact (I) run from 1 to 4. L x I: 1 to 3 Low, 4 to 6 Medium,
8 to 9 High, 12 to 16 Critical. Ratings assume no control exists. "After" is the
expected rating once the mitigation is built and its test passes.

## Threats

S spoofing, T tampering, R repudiation, I information disclosure, D denial of
service, E elevation of privilege, P privacy. All are to be mitigated unless
listed under residual risks.

### Access to content

| ID | Where | Type | Threat | L x I | Severity | Mitigation | Proof | Issue | After |
|---|---|---|---|---|---|---|---|---|---|
| T1 | F2, TB3 | I, E | A user changes a page or team ID in a request and reads or edits another team's page | 4x4 | Critical | Decision 0003: one policy, denied by default, viewer taken from the session | Matrix test of every viewer, level and action, including denials: an owner cannot publish another author's private page, and an author who is only an editor cannot make one public | OFF-146 | Low |
| T2 | P4 | I | A new route or query skips the policy | 3x4 | Critical | Content tables reachable only through the repository module, which requires a viewer | Build-failing test on imports and table access; every route tested as anonymous | OFF-146 | Low |
| T3 | F2, F10 | I | Search, graph, backlinks, trees or counts reveal hidden titles or snippets | 4x3 | Critical | `readableBy` inside the query; graph checks both ends of an edge | Leak test with a unique marker in a hidden page, asserted absent from every read path | OFF-148 | Low |
| T4 | F2 | I | Different errors, a "name already taken" message or a visible broken link confirm that a hidden page exists | 3x2 | Medium | Same 404 for hidden and missing; URLs use random IDs, with the name decorative; links to hidden and missing pages look the same | Compare status, headers and body for both cases | OFF-146, OFF-148 | Low |
| T5 | F2, S1 | I | History or a draft exposes text from when a page was private | 3x3 | High | Revisions keep the visibility they were saved under; private revisions stay with the author; widening waits for any draft to be published or discarded | Widen a private page, share it with another editor, then read its history as them; widening with a pending draft is refused | OFF-147 | Low |
| T6 | F2 | I | A page, or a version of a public page, is made public by mistake | 3x4 | Critical | Only a team owner can publish publicly; pages restored from trash return at team level or private; confirmation names the audience; public pages carry a label | Editor attempts to publish, and to restore a public page as public, are refused; UI test of the confirmation | OFF-146, OFF-147 | Medium |
| T7 | F2 | I | A removed or disabled user keeps access through a session, token or cached response | 3x4 | Critical | Roles and status read per request; disabling revokes sessions and tokens; restricted responses send `Cache-Control: private, no-store` | Revoke, then repeat each read path at once | OFF-145, OFF-146 | Low |
| T8 | P4 | E, R | A team owner demotes or removes a private page's author, or an admin disables them, then transfers the page to themselves to read it | 2x3 | Medium | Transfer only when the author is no longer an active editor or owner, and only to one; audited; notifies the author, other owners and admins | Transfer tests for demotion, removal and disabling, with audit entry and notifications | OFF-146 | Low |
| T9 | F2 | E | A request sets fields it should not, such as author, role or visibility | 3x4 | Critical | Validate against an explicit list of fields; separate operations for visibility, sharing and roles | Extra fields are rejected or ignored, per operation | OFF-146 | Low |
| T10 | P4 | T, I | Crafted input alters SQL or search syntax | 3x4 | Critical | Bound parameters only; search text converted to quoted terms | Injection and malformed search tests | OFF-146, OFF-148 | Low |
| T41 | P4 | I | Old shares still admit people after a page is made private, restored or transferred, or after a member becomes a guest | 3x3 | High | Each of these changes removes the shares concerned | Make each change, then read the page as the former recipient | OFF-146 | Low |
| T46 | TB3 | S, I | Another team imports an API with the same path, and an endpoint link in a page opens that one instead, to imitate it or collect tokens | 3x3 | High | A link opens only an API of the page's own team, unless the author names another; an API the reader cannot open looks like a missing one | Colliding import test; hidden and missing endpoints compared | OFF-159 | Low |
| T47 | F2 | E | Someone without the role imports, shares, removes or restores an API through an old screen or the undo button | 3x3 | High | The function that makes the change checks the role itself, at that moment; the server does the same with the policy | Refusal test for each role and action, also after the role ends | OFF-159, OFF-146 | Low |
| T48 | TB4 | D, T | An OpenAPI file freezes the browser, fills the search results, or is added after the person cancels | 3x2 | Medium | Limits on file size, depth, endpoints and fields; at most 50 search results; cancelling stops the import; references to other files are ignored; text is shown as text | Oversized, deep and cyclic file tests; cancelled import test | OFF-157, OFF-159 | Low |

### Sign-in

| ID | Where | Type | Threat | L x I | Severity | Mitigation | Proof | Issue | After |
|---|---|---|---|---|---|---|---|---|---|
| T11 | F3 | S | An attacker takes over an account through recovery, which is weaker than sign-in | 3x4 | Critical | Encourage two passkeys; single-use hashed recovery codes; an admin reset is audited, notifies the user and ends all sessions; each recovery ends every other code, link and open recovery | Reuse, expiry and session-ending tests | OFF-145 | Medium |
| T12 | F3 | S, E | An invitation is guessed, forwarded or replayed, or the first visitor claims the admin account | 3x4 | Critical | Random, single-use, expiring invitations bound to an email address; first admin created with a one-time setup secret | Reuse, expiry, wrong address and repeated setup are refused | OFF-145 | Low |
| T13 | F3 | S | Someone with the first factor avoids the second through another route | 3x4 | Critical | A session gains access only after a passkey or second factor; the check is in the shared session code | Every sign-in route tested with the second factor missing | OFF-145 | Low |
| T14 | F2, F3 | S | A session is stolen, or another site makes requests using it | 3x4 | Critical | `HttpOnly`, `Secure`, `SameSite=Strict` cookie with the `__Host-` prefix; origin check on changes; new session at sign-in; none in browser storage | Cookie attributes, cross-origin request and session renewal tests | OFF-145 | Low |
| T15 | F3 | I, D | Attackers list accounts, guess codes or lock users out | 4x2 | High | Same response for known and unknown addresses; limits per network address that count failures only, with no lockout of the account; passkey options refused to other sites | Response comparison and limit tests | OFF-145 | Low |
| T16 | F6 | S | An SSO account is linked to an existing user through an unverified email address | 2x4 | High | Link by issuer and subject; require a signed-in user to confirm; allow named issuers only | Tests with unverified and duplicate addresses | OFF-145, OFF-154 | Low |

### Content, videos and files

| ID | Where | Type | Threat | L x I | Severity | Mitigation | Proof | Issue | After |
|---|---|---|---|---|---|---|---|---|---|
| T17 | TB4 | E, I | A page contains script that runs as the reader and uses their access | 4x4 | Critical | Markdown with allow-listed blocks and no raw HTML (decision 0002); diagrams shown only as images; safe link schemes only; strict Content-Security-Policy on every response, including static pages | Script injection test set, including diagram text; header test on pages and API | OFF-147, OFF-158 | Low |
| T18 | TB4 | T, I | A team theme injects CSS to imitate the interface or leak data | 2x3 | Medium | Themes are validated values for set tokens, not free CSS | Invalid values are refused | OFF-146, OFF-150 | Low |
| T19 | F5 | E, I, P | A video embed loads a hostile frame, or tells the video host what someone is reading | 3x3 | High | Store host and video ID, not markup; exact allow-list of hosts, matched by `frame-src`; sandboxed frame; load on click; no page address in the referrer | Look-alike host tests; no request to the host before a click | OFF-147 | Low |
| T20 | TB4 | I | An external image tracks readers, or carries data out in its address | 3x3 | High | Images only from this site, or drawn in the page (`img-src 'self' data:`); external images are shown as links | Render test and header test | OFF-147 | Low |
| T21 | F11 | E, I | An uploaded HTML or SVG file runs script on the site's address | 3x4 | Critical | Type allow-list checked by content; `nosniff`; download by default; only safe image and video types shown inline | Upload and response tests with disguised files | OFF-149 | Low |
| T22 | F2, F11 | I | A file address is guessed or forwarded, or a removed or unpublished file is requested, and skips permissions | 3x4 | Critical | Private bucket; files served through P4 only when the viewer can read a revision that uses them; a save cannot add a file that the person cannot already read and did not upload; no pre-signed links | Request the file as every viewer type and after revocation; also a file used only in a private revision, and one used only in a draft of a public page; saving a revision that adds an unreadable file, on the same page or another, is refused | OFF-149 | Low |
| T23 | E1 | E | An exported cell runs as a formula in a spreadsheet | 3x3 | High | Write user text as text cells, never formulas | Cells starting with `=`, `+`, `-`, `@`, tab and carriage return | OFF-149 | Low |
| T24 | E1 | T, D | An imported DOCX or XLSX carries script or expands until the browser fails | 3x2 | Medium | Import in the browser with size limits; output passes the same Markdown rules on the server | Hostile and oversized file tests | OFF-149 | Low |
| T25 | F2 | T | Two people save at once and one overwrites the other | 3x2 | Medium | Version check on save; the refused text is kept for the user | Concurrent save test | OFF-147 | Low |
| T43 | TB4 | D | A page holds content that freezes the browser of everyone who opens it, including the person trying to repair it | 3x3 | High | Diagrams drawn in a worker with a time limit, one at a time, only near the visible area and only for listed kinds; size limits on charts, diagrams and nesting, also for pasted content; tables over 4,000 cells (20,000 a page) are shown as text by the reader and both editors; pages over 200,000 characters open only in Markdown; `worker-src 'self'`; page size limit on the server | Slow diagram is stopped while the page still responds; drawings are cancelled on leaving; uneven tables, long runs of blank lines and many marks within a time limit; size limit test on the API | OFF-158, OFF-161, OFF-147 | Low |
| T44 | TB4 | E, T | Content pasted into the visual editor carries script, unsafe links, tracking images or forged editor data | 3x4 | Critical | Paste is read in a document that runs nothing, then rebuilt from the fixed set of blocks; content marked as copied from the editor is rebuilt too, with every value and its depth checked and its notes on the original Markdown dropped; link schemes checked again when read; a failed save is shown to the person; the server checks the saved Markdown (T17) | Hostile paste and forged clipboard tests; injection tests on the saved page | OFF-161, OFF-147 | Low |
| T45 | TB4 | T | Switching between visual and Markdown silently loses or changes text | 3x3 | High | Untouched blocks are written back exactly; the text in each line, item and cell is read again and compared; unknown Markdown is kept and shown as text, except refused link targets and chart text that cannot be drawn, which show only in Markdown | Round trip of all sample content, random pages and random tables | OFF-161 | Low |

### Storage, operations and release

| ID | Where | Type | Threat | L x I | Severity | Mitigation | Proof | Issue | After |
|---|---|---|---|---|---|---|---|---|---|
| T26 | F2, P2 | D | Anonymous traffic or costly searches use up the daily free allowance and take the site down | 4x3 | Critical | Rate limits in the API, with the free edge rule as a coarse first layer; page size, search length and upload limits; static files served without the API | Limit tests; allowance alert | OFF-144, OFF-148 | Medium |
| T27 | F15, S3 | I | A backup, which holds every private page, is read by someone who could not read the pages | 2x4 | High | Encrypt before storage, with the key held separately; separate private bucket; access limited to named operators; secrets left out | Check access settings; decrypt fails without the key | OFF-152 | Medium |
| T28 | S1, S3 | D, T | Content is lost, or a restore brings back revoked access | 2x4 | High | Scheduled backups and tested restore; the search index is rebuilt, not copied; a restore ends all sessions and tokens and requires a review of roles before opening | Restore into an empty environment and compare; the backup job completes within the scheduled job CPU limit | OFF-152 | Low |
| T29 | F12, S4 | R | A person denies changing access, or someone edits the record | 2x3 | Medium | Audit entry in the same transaction, added only when the change took effect; the app has no update or delete operation for entries | Failed audit write cancels the change; permission revoked before the write leaves no change and no entry | OFF-146 | Low |
| T30 | TB7 | I | A preview address is public, or staging holds real data | 3x3 | High | Access control on all preview hostnames; separate database, bucket and secrets; invented data only | Signed-out request to each hostname is refused | OFF-144 | Low |
| T31 | TB6 | T, E | A malicious dependency, action or change reaches production | 2x4 | High | Lockfile installs; reviewed changes; pinned actions; least-privilege tokens; production needs approval and deploys the tested build | Repository and workflow settings check | OFF-144 | Medium |
| T32 | P2, B1 | I | Secrets or page text appear in logs, errors or the public repository | 3x3 | High | Secrets in the host's secret store; logs hold IDs, not content, tokens or query text; generic errors to users | Log capture test; secret scan of changes | OFF-144, OFF-145 | Low |

### MCP and AI clients

| ID | Where | Type | Threat | L x I | Severity | Mitigation | Proof | Issue | After |
|---|---|---|---|---|---|---|---|---|---|
| T33 | F4, F8 | E | An MCP call acts with service rights instead of the user's | 3x4 | Critical | P5 calls P4 as the user; it has no other route to storage | The T1 matrix repeated through MCP | OFF-151 | Low |
| T34 | TB2 | I, E | Text in a page instructs the AI client to copy restricted content somewhere others can read | 4x3 | Critical | MCP drafts are private to the user, and MCP cannot change one once it is shared; MCP cannot publish, share or widen; results are marked as untrusted content; external images are blocked (T20) | Hostile page test: no call can widen access; an update to a draft that is or was shared is refused | OFF-151 | Medium |
| T35 | F4 | S | A token is stolen, or one issued for another service is accepted | 2x4 | High | OAuth with PKCE; exact redirect addresses; short-lived tokens bound to this server; rotating refresh tokens; the user can revoke a client | Wrong audience, expired, reused and revoked token tests | OFF-151 | Low |
| T36 | F4 | S, E | A user is tricked into connecting a hostile client | 3x3 | High | Consent page shows the client, redirect host and scopes; read and draft scopes are separate; consent is never automatic | Consent and scope tests | OFF-151 | Medium |
| T37 | F4 | D, R | A client loops, floods drafts, or acts without a trace | 3x2 | Medium | Limits per user and client; every call logged with user, client, tool, page ID and result, without content | Limit and log tests | OFF-151 | Low |
| T42 | P5 | I, E | Client registration makes the server fetch an address chosen by an attacker | 2x3 | Medium | Fetch client details over HTTPS from public addresses only, with size, time and redirect limits | Private address, redirect and oversized response tests | OFF-151 | Low |

### Privacy

| ID | Where | Type | Threat | L x I | Severity | Mitigation | Proof | Issue | After |
|---|---|---|---|---|---|---|---|---|---|
| T38 | S4 | P | Activity records become a way to monitor what people read | 2x3 | Medium | Log access changes and MCP calls, not ordinary page views; admin-only access; set retention period | Reading a page creates no entry; expiry test | OFF-146 | Low |
| T39 | F2 | P | Public pages reveal staff names or email addresses | 3x2 | Medium | Public pages show the team, not the author; no email addresses in anonymous responses | Anonymous response test | OFF-146 | Low |
| T40 | S1, S3 | P | Personal data remains after an account is deleted | 2x2 | Medium | Documented deletion that removes the profile and credentials and replaces the name in history; backups expire on a set schedule | Delete an account, then search every store | OFF-152, OFF-154 | Low |

## Abuse cases

- **Curious colleague:** tries page IDs, searches for sensitive words, follows
  graph edges and requests old file addresses. T1, T3, T4, T22.
- **Departing editor:** keeps a tab, a token and an AI client open after removal.
  T7, T35.
- **Hostile author:** writes a page to attack an admin who opens it. T17 to T20.
- **Poisoned page:** waits for a user with wider access to ask an AI client to
  summarise it. T34.
- **Overreaching owner or admin:** uses their role to reach a private page. T8,
  R1.
- **Outsider with an invitation:** a guest looks for company pages. T1, T12.

## Residual risks

The project owner accepted these on 24 December 2026. Review all of them before
real content goes in, and by 24 June 2027 at the latest.

| ID | Risk | Rating | Why it remains |
|---|---|---|---|
| R1 | An admin, or anyone operating the database, can reach any content | Medium | Someone must run the system. Admin actions are audited; direct database access is not visible to the app. End-to-end encryption would break search and export |
| R2 | A traffic flood can exhaust the free allowance (T26) | Medium | Limits reduce it. Removing it may need a paid plan |
| R3 | An AI client can be misled, and its provider receives what the user reads through it (T34, T36) | Medium | The server controls access, not the client. The user can still approve a bad draft |
| R4 | An authorised reader copies or exports a page | Medium | Cannot be prevented once content is shown |
| R5 | A team owner publishes the wrong page (T6) | Medium | A person decides. Search engines may keep a copy after withdrawal |
| R6 | Account recovery relies on codes or an admin (T11) | Medium | Some recovery route is necessary |
| R7 | A trusted dependency or maintainer account is compromised (T31) | Medium | Reduced by review and pinning, not removed |
| R8 | A backup and its key are both obtained (T27) | Medium | Operators need both to restore |
| R9 | Search ranking or response time gives a faint hint that hidden pages exist | Low | Exploiting it needs effort and reveals little |

## Order of work

1. OFF-144: T26, T30 to T32.
2. OFF-145: T7, T11 to T16, T32.
3. OFF-146: the policy and its matrix, T1, T2, T4, T6 to T10, T18, T29, T38,
   T39, T41.
4. Later issues add their threats' tests before merging.

An issue is not ready for sign-off until the proof named for its threats passes.

## Review this model when

- a read path, identity provider, AI tool or embed host is added
- roles or visibility levels change
- hosting changes, including an internal deployment
- a security incident or finding affects an area above
