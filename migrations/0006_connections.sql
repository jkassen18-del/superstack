-- Assistants that act for a person through MCP (OFF-151). Rules: docs/decisions/0003-central-authorisation.md

-- One assistant that one person allowed. Only hashes of the code and the tokens are kept.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  -- The address that the assistant is known by, and the name it had when the person allowed it.
  client TEXT NOT NULL,
  name TEXT NOT NULL,
  -- Whether it may also write private drafts.
  drafts INTEGER NOT NULL CHECK (drafts IN (0, 1)),
  -- The first step: a code that the assistant changes for tokens, once.
  code TEXT UNIQUE,
  challenge TEXT,
  redirect TEXT,
  access TEXT UNIQUE,
  access_expires TEXT,
  refresh TEXT UNIQUE,
  created TEXT NOT NULL,
  used TEXT,
  expires TEXT NOT NULL
);
CREATE INDEX connections_account ON connections (account);

-- Codes and refresh tokens that were used. One that comes back was copied, so its connection ends.
CREATE TABLE spent (
  hash TEXT PRIMARY KEY,
  connection TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  at TEXT NOT NULL
);
CREATE INDEX spent_connection ON spent (connection);

-- 1 once anyone but its author could read the page. An assistant can then never change its draft again.
ALTER TABLE pages ADD COLUMN opened INTEGER NOT NULL DEFAULT 0 CHECK (opened IN (0, 1));
UPDATE pages SET opened = 1 WHERE visibility <> 'private'
  OR EXISTS (SELECT 1 FROM shares s WHERE s.page = pages.id)
  OR EXISTS (SELECT 1 FROM revisions r WHERE r.page = pages.id AND r.visibility <> 'private')
  OR EXISTS (SELECT 1 FROM audit a WHERE a.page = pages.id AND a.action IN ('page.share', 'page.transfer'));
-- The page that this draft proposes a change to.
ALTER TABLE pages ADD COLUMN proposes TEXT REFERENCES pages (id) ON DELETE SET NULL;
CREATE INDEX pages_proposes ON pages (proposes);
-- The assistant that saved the draft last. Empty when a person did.
ALTER TABLE drafts ADD COLUMN assistant TEXT;
