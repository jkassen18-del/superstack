-- Images, videos and other files in pages (OFF-149). The files themselves are in the file store, under the same ID.

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  -- The page it was uploaded for. Empty when that page is deleted for good.
  page TEXT REFERENCES pages (id) ON DELETE SET NULL,
  account TEXT NOT NULL REFERENCES accounts (id),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  made TEXT NOT NULL,
  -- Waiting until all of it has arrived. Gone when no page uses it, until the file store has deleted it.
  state TEXT NOT NULL CHECK (state IN ('waiting', 'ready', 'gone'))
);
CREATE INDEX files_page ON files (page);
CREATE INDEX files_state ON files (state, made);

-- Which texts of a page show a file. A reader can open a file only through a text that they can read.
CREATE TABLE uses (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  -- Number of the revision, or 0 for the draft.
  n INTEGER NOT NULL,
  file TEXT NOT NULL REFERENCES files (id),
  PRIMARY KEY (page, n, file)
);
CREATE INDEX uses_file ON uses (file);
