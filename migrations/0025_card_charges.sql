-- A credit card had a balance and nothing else.
--
-- A `credit` debt stored one figure, the balance you copied off a statement, and
-- repayments came off it. What you spent on the card never went in, so the balance only
-- went down between edits, and "what am I spending on this card" had no answer at all.
--
-- `card_charges` is that spending: one dated row per purchase, `amount` always positive
-- (a refund is a payment, which already has a table). A charge on or after the card's
-- "balance as of" date (`debts.start_date`) adds to what you owe. An earlier one is
-- already part of the balance you typed, so it counts as spending history only. Only
-- `credit` debts take charges. A loan's balance comes from its schedule.
--
-- `category` is free text checked against `CARD_CATEGORIES` in lib/types.ts. A TEXT
-- column means a new category never needs a migration.
CREATE TABLE IF NOT EXISTS card_charges (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  debt_id    INTEGER NOT NULL,
  date       TEXT    NOT NULL,
  amount     INTEGER NOT NULL,
  category   TEXT    NOT NULL DEFAULT 'other',
  note       TEXT,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_card_charges_debt ON card_charges(debt_id, date);

-- The card's limit, for utilisation. NULL means you didn't say, and utilisation isn't shown.
ALTER TABLE debts ADD COLUMN credit_limit INTEGER;

-- The day of the month the statement closes (1–31, clamped to the month's last day).
-- NULL means spending is grouped by calendar month.
ALTER TABLE debts ADD COLUMN statement_day INTEGER;
