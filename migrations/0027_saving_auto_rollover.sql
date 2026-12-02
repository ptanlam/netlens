-- A deposit can renew itself at maturity, as banks offer: principal + interest roll into a new
-- deposit on the same terms, and the old one is archived that day (`rolled_from` links them).
-- Additive: the old Worker ignores the column and never rolls anything.
ALTER TABLE savings ADD COLUMN auto_rollover INTEGER NOT NULL DEFAULT 0;
