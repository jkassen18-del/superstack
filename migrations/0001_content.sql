-- Accounts, teams, pages and access (OFF-146). Rules: docs/decisions/0003-central-authorisation.md
-- Written for SQLite and Postgres. Times are ISO 8601 text in UTC. Yes and no are 1 and 0.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('member', 'guest')),
  admin INTEGER NOT NULL DEFAULT 0 CHECK (admin IN (0, 1)),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  CHECK (admin = 0 OR kind = 'member')
);

CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL,
  banner TEXT NOT NULL CHECK (banner IN ('graph', 'plain'))
);

CREATE TABLE roles (
  team TEXT NOT NULL REFERENCES teams (id),
  account TEXT NOT NULL REFERENCES accounts (id),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'owner')),
  PRIMARY KEY (team, account)
);
CREATE INDEX roles_account ON roles (account);

CREATE TABLE pages (
  id TEXT PRIMARY KEY,
  team TEXT NOT NULL REFERENCES teams (id),
  author TEXT NOT NULL REFERENCES accounts (id),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'company', 'team', 'private')),
  -- Number of the published revision. Empty until the page is first published.
  revision INTEGER,
  updated TEXT NOT NULL,
  trashed TEXT,
  -- Rises with every change to the page, its draft or its shares.
  version INTEGER NOT NULL DEFAULT 1,
  -- The change that raised it. Later statements of that change look for it.
  stamp TEXT NOT NULL
);
CREATE INDEX pages_team ON pages (team, updated);
CREATE INDEX pages_updated ON pages (updated);
CREATE INDEX pages_author ON pages (author);

CREATE TABLE revisions (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  -- The visibility it was saved under. It never changes.
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'company', 'team', 'private')),
  account TEXT NOT NULL REFERENCES accounts (id),
  saved TEXT NOT NULL,
  PRIMARY KEY (page, n)
);

CREATE TABLE drafts (
  page TEXT PRIMARY KEY REFERENCES pages (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  account TEXT NOT NULL REFERENCES accounts (id),
  saved TEXT NOT NULL
);

CREATE TABLE shares (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  account TEXT NOT NULL REFERENCES accounts (id),
  level TEXT NOT NULL CHECK (level IN ('view', 'edit')),
  PRIMARY KEY (page, account)
);
CREATE INDEX shares_account ON shares (account);

-- IDs only: no titles or text. The application has no way to change or delete an entry.
CREATE TABLE audit (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  team TEXT,
  page TEXT,
  subject TEXT,
  detail TEXT
);
CREATE INDEX audit_at ON audit (at);

CREATE TABLE notices (
  account TEXT NOT NULL REFERENCES accounts (id),
  entry TEXT NOT NULL REFERENCES audit (id),
  PRIMARY KEY (account, entry)
);
