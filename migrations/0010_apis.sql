-- API references: OpenAPI files that a team keeps beside its pages (OFF-172). Rules: docs/decisions/0003-central-authorisation.md

CREATE TABLE apis (
  id TEXT PRIMARY KEY,
  team TEXT NOT NULL REFERENCES teams (id),
  author TEXT NOT NULL REFERENCES accounts (id),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'company', 'team', 'private')),
  title TEXT NOT NULL,
  -- The version that the file gives itself.
  release TEXT NOT NULL,
  -- How many endpoints it has.
  size INTEGER NOT NULL,
  -- The file as it was imported.
  source TEXT NOT NULL,
  updated TEXT NOT NULL,
  trashed TEXT,
  -- Rises with every change.
  version INTEGER NOT NULL DEFAULT 1,
  stamp TEXT NOT NULL
);
CREATE INDEX apis_team ON apis (team);

-- People who can read an API that they could not read otherwise. There is nothing to edit together, so there is one level.
CREATE TABLE api_shares (
  api TEXT NOT NULL REFERENCES apis (id) ON DELETE CASCADE,
  account TEXT NOT NULL REFERENCES accounts (id),
  PRIMARY KEY (api, account)
);
CREATE INDEX api_shares_account ON api_shares (account);

-- What a file describes, for search and for links in pages. It is made from `source` and can be made again.
CREATE TABLE endpoints (
  api TEXT NOT NULL REFERENCES apis (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  summary TEXT NOT NULL,
  -- All of it in small letters, for search.
  words TEXT NOT NULL,
  PRIMARY KEY (api, id)
);
CREATE INDEX endpoints_path ON endpoints (path, method);
