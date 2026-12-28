# 0004 Run on any computer, and need no company's service

Status: proposed, 27 December 2026.

Organisations run this on their own servers, in the cloud they already use, or both. So the
app needs no service of one company. A host gives it a database and a store for files through
`src/shared/ports.ts`.

## Decision

- **The main way to run it is one Node.js process** (`src/node/`), also as a container. It
  keeps the database in one SQLite file and the files in a folder.
- **SQLite first.** It is built into Node.js, so there is nothing to install or to keep up to
  date. One organisation reads far more than it writes, and one file is easy to move and restore.
- **Cloudflare is optional.** It stays, because the same SQL runs on D1 and it can cost nothing.
  Its limits (10 ms of processor time and 50 queries for each request) still guide the design.
  They also keep the app fast on a small computer.
- **Postgres later**, for sites that need several computers at once. It needs its own dialect,
  search and migrations.

## What we accept

- One site is one process. The limits on requests are counted in its memory, and two processes
  would each count their own.
- The database adapter does not wait while it reads or writes. That gives each transaction the
  database for itself, and a very slow query would hold up everyone. The design limits above
  keep queries short.
- Two hosts need two sets of tests. `tests/hosts.test.ts` runs the same work on both. It exists
  because D1 refused a statement that Node.js took.
- `node:sqlite` is marked as experimental in some versions of Node.js. The container uses one
  fixed main version, and the adapter is one short file.

## Not chosen

- **Postgres now.** It gives every small site a second service to run, back up and update.
- **A package for SQLite.** It needs a compiled part for each kind of computer, and Node.js has
  one inside.
- **One edition for each cloud.** A container runs on all of them.
