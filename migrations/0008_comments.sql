-- Comments, labels and watching (OFF-156). Rules: docs/decisions/0003-central-authorisation.md

-- Plain text. Only members who can read the page see comments.
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  -- The comment that this one answers. Empty for the first of a thread.
  thread TEXT REFERENCES comments (id) ON DELETE CASCADE,
  account TEXT NOT NULL REFERENCES accounts (id),
  body TEXT NOT NULL,
  -- The words of the page that it is about.
  quote TEXT,
  -- Who could read the page when it was written, or less for an answer in an older thread. It never changes.
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'company', 'team', 'private')),
  at TEXT NOT NULL,
  resolved TEXT
);
CREATE INDEX comments_page ON comments (page, at);
CREATE INDEX comments_thread ON comments (thread);
CREATE INDEX comments_at ON comments (at, id);

CREATE TABLE labels (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  PRIMARY KEY (page, label)
);
CREATE INDEX labels_label ON labels (label);

-- Who hears about new versions and comments. It gives no access: what a person hears is looked up when they ask.
CREATE TABLE watching (
  account TEXT NOT NULL REFERENCES accounts (id),
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  since TEXT NOT NULL,
  PRIMARY KEY (account, page)
);
CREATE INDEX watching_page ON watching (page);
-- An author watches their own pages.
INSERT INTO watching (account, page, since) SELECT author, id, updated FROM pages;

-- Until when this person has seen what is new.
ALTER TABLE accounts ADD COLUMN told TEXT;
