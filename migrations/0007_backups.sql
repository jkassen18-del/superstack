-- Backups (OFF-152). What they hold and how to restore one: docs/backup.md

CREATE TABLE backups (
  -- Also the name of its folder in the store.
  id TEXT PRIMARY KEY,
  started TEXT NOT NULL,
  -- Where to go on: the table, and the key of the last row that was copied.
  place TEXT NOT NULL,
  -- What each part holds.
  parts TEXT NOT NULL DEFAULT '[]',
  size INTEGER NOT NULL DEFAULT 0,
  finished TEXT,
  -- Tells which key it needs, without giving the key away.
  mark TEXT NOT NULL
);

-- Files in the store of backups. A file never changes, so it is copied once.
CREATE TABLE copies (
  file TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  -- How many pieces have arrived.
  done INTEGER NOT NULL DEFAULT 0,
  mark TEXT NOT NULL,
  -- Since when the site no longer has the file.
  gone TEXT
);
ALTER TABLE files ADD COLUMN copied INTEGER NOT NULL DEFAULT 0 CHECK (copied IN (0, 1));
CREATE INDEX files_uncopied ON files (made) WHERE copied = 0;

-- Only one job works at a time. It has one row.
CREATE TABLE turns (until TEXT NOT NULL);
INSERT INTO turns (until) VALUES ('');
