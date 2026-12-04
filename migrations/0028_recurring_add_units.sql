-- A buy rule can book each run's units straight into the holding, at the holding's latest
-- price, instead of leaving the run awaiting units. Additive: the old Worker ignores it.
ALTER TABLE recurring_rules ADD COLUMN add_units INTEGER NOT NULL DEFAULT 0;
