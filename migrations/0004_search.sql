-- Search and links between pages (OFF-148). Rules: docs/decisions/0003-central-authorisation.md

-- The published version of each page, without its Markdown. Drafts and earlier versions are never here.
CREATE TABLE texts (
  n INTEGER PRIMARY KEY,
  page TEXT NOT NULL UNIQUE REFERENCES pages (id) ON DELETE CASCADE,
  -- The title in small letters, as page links use it.
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX texts_name ON texts (name);

-- `[[page links]]` in the published version of a page.
CREATE TABLE links (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- The page that had this name when the link was last published, so the link survives a new title.
  target TEXT REFERENCES pages (id) ON DELETE SET NULL,
  PRIMARY KEY (page, name)
);
CREATE INDEX links_name ON links (name);
CREATE INDEX links_target ON links (target);

-- Only for SQLite and D1. On Postgres, use a `tsvector` column on `texts` instead.
CREATE VIRTUAL TABLE found USING fts5(title, body, content='texts', content_rowid='n', tokenize='unicode61 remove_diacritics 2', prefix='2 3');
CREATE TRIGGER texts_added AFTER INSERT ON texts BEGIN
  INSERT INTO found (rowid, title, body) VALUES (new.n, new.title, new.body);
END;
CREATE TRIGGER texts_removed AFTER DELETE ON texts BEGIN
  INSERT INTO found (found, rowid, title, body) VALUES ('delete', old.n, old.title, old.body);
END;
CREATE TRIGGER texts_changed AFTER UPDATE ON texts BEGIN
  INSERT INTO found (found, rowid, title, body) VALUES ('delete', old.n, old.title, old.body);
  INSERT INTO found (rowid, title, body) VALUES (new.n, new.title, new.body);
END;
