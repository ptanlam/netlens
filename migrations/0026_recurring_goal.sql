-- A recurring "open a deposit" rule can earmark each deposit it opens for a sinking fund,
-- like the deposit form's "Earmark for". NULL = not earmarked. Additive: the old Worker
-- ignores the column and opens deposits un-earmarked, as it always did.
ALTER TABLE recurring_rules ADD COLUMN goal_id INTEGER;
