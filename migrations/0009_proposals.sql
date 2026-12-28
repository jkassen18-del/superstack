-- Proposed changes, edit protection, and who is editing (OFF-163). Rules: docs/decisions/0003-central-authorisation.md

-- A protected page is published only from a proposal that someone else approved.
ALTER TABLE pages ADD COLUMN guarded INTEGER NOT NULL DEFAULT 0 CHECK (guarded IN (0, 1));
-- The revision that an assistant read before it wrote a change to the page in `proposes`.
ALTER TABLE pages ADD COLUMN proposes_revision INTEGER;

-- People who may approve changes to a page, besides the owners of its team. Only an owner names them.
CREATE TABLE reviewers (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  account TEXT NOT NULL REFERENCES accounts (id),
  PRIMARY KEY (page, account)
);

-- One person's own copy of a page. It is deleted when it is published or withdrawn.
CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  account TEXT NOT NULL REFERENCES accounts (id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  -- The published revision that the text started from.
  base INTEGER NOT NULL,
  -- `writing` is for its author only. `returned` came back with a reply.
  state TEXT NOT NULL CHECK (state IN ('writing', 'open', 'returned')),
  reply TEXT,
  -- Who could read the page when the proposal was started. It never changes.
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'company', 'team', 'private')),
  -- Rises with every change to the text or the state.
  version INTEGER NOT NULL DEFAULT 1,
  stamp TEXT NOT NULL,
  -- An approval counts for one version of the proposal and one revision of the page.
  approver TEXT REFERENCES accounts (id),
  approved INTEGER,
  approved_page INTEGER,
  saved TEXT NOT NULL,
  UNIQUE (page, account)
);
CREATE INDEX proposals_account ON proposals (account);
CREATE INDEX proposals_state ON proposals (state, saved);

-- The files that the text of a proposal shows.
CREATE TABLE shown (
  proposal TEXT NOT NULL REFERENCES proposals (id) ON DELETE CASCADE,
  file TEXT NOT NULL REFERENCES files (id),
  PRIMARY KEY (proposal, file)
);
CREATE INDEX shown_file ON shown (file);

-- Who is writing now. An entry means nothing after 5 minutes.
CREATE TABLE editing (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  account TEXT NOT NULL REFERENCES accounts (id),
  at TEXT NOT NULL,
  PRIMARY KEY (page, account)
);
CREATE INDEX editing_at ON editing (at);
