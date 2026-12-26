-- Sign-in (OFF-145). Rules: docs/decisions/0001-better-auth.md
-- Better Auth reads and writes accounts, sessions, passkeys and challenges. src/shared/auth.ts holds the names.

ALTER TABLE accounts ADD COLUMN email TEXT;
ALTER TABLE accounts ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN image TEXT;
ALTER TABLE accounts ADD COLUMN created TEXT;
ALTER TABLE accounts ADD COLUMN updated TEXT;
CREATE UNIQUE INDEX accounts_email ON accounts (email);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  address TEXT,
  agent TEXT
);
CREATE INDEX sessions_account ON sessions (account);

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  name TEXT,
  public_key TEXT NOT NULL,
  credential TEXT NOT NULL UNIQUE,
  counter INTEGER NOT NULL,
  device_type TEXT NOT NULL,
  backed_up INTEGER NOT NULL,
  transports TEXT,
  aaguid TEXT,
  created TEXT
);
CREATE INDEX passkeys_account ON passkeys (account);

CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX challenges_identifier ON challenges (identifier);

-- A right to register one passkey, for a new account or an existing one. Only hashes of the secrets are kept.
CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  -- Empty for the first admin and for recovery codes, which start with a claim.
  hash TEXT UNIQUE,
  email TEXT NOT NULL,
  name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('member', 'guest')),
  admin INTEGER NOT NULL DEFAULT 0 CHECK (admin IN (0, 1)),
  -- Set when it replaces the passkeys of an existing account.
  account TEXT REFERENCES accounts (id) ON DELETE CASCADE,
  -- The admin who made it, `setup` for the first admin, or the account itself for a recovery code.
  actor TEXT NOT NULL,
  created TEXT NOT NULL,
  expires TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  claim TEXT UNIQUE,
  claim_expires TEXT,
  used TEXT,
  stamp TEXT,
  CHECK (admin = 0 OR kind = 'member')
);

CREATE TABLE codes (
  hash TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE
);
CREATE INDEX codes_account ON codes (account);

-- Attempts for each key in a period. A key is a hash, so no network address is kept.
CREATE TABLE attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  resets TEXT NOT NULL
);
