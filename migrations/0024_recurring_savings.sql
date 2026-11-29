-- A recurring rule can feed Savings instead of buying a holding. `kind` says which:
--   'buy'     — books a transaction into `instrument` (every rule that existed before this).
--   'topup'   — adds `amount` to the deposit `saving_id` as a dated top-up (saving_movements),
--               up to the day before it matures; the rule pauses itself after that.
--   'deposit' — opens a new term deposit of `amount` on each run, on the terms below.
-- A savings rule has no holding: it stores '' in `instrument` and 'Savings' in `asset_type`,
-- both NOT NULL in 0001. Each run is a real row in `savings` / `saving_movements`, so the
-- streak, goal paces and net worth count it exactly like a deposit typed in by hand.
-- Additive: the old Worker ignores the columns, and no savings rule can exist before the new
-- one is serving the form that makes them.
ALTER TABLE recurring_rules ADD COLUMN kind TEXT NOT NULL DEFAULT 'buy';
ALTER TABLE recurring_rules ADD COLUMN saving_id INTEGER;
ALTER TABLE recurring_rules ADD COLUMN bank TEXT;
ALTER TABLE recurring_rules ADD COLUMN rate REAL;
ALTER TABLE recurring_rules ADD COLUMN term INTEGER;
ALTER TABLE recurring_rules ADD COLUMN term_unit TEXT;
ALTER TABLE recurring_rules ADD COLUMN interest_type TEXT;
