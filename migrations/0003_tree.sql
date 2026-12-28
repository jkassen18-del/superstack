-- Subpages and their order (OFF-147). Rules: docs/decisions/0003-central-authorisation.md

-- The page above this one, in the same team. When that page is deleted for good, its subpages move to the top.
ALTER TABLE pages ADD COLUMN parent TEXT REFERENCES pages (id) ON DELETE SET NULL;
-- The order among pages with the same parent: text of 0-9 and a-z that sorts by its bytes (src/shared/order.ts).
-- On Postgres, give this column COLLATE "C".
ALTER TABLE pages ADD COLUMN place TEXT NOT NULL DEFAULT '';
UPDATE pages SET place = 'a' || id || 'i';
CREATE INDEX pages_parent ON pages (parent, place);
