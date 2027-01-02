-- The app knew what you own and what you owe, but not what comes in or what you spend.
--
-- `cash_entries` is that: one dated row per salary, meal or rent payment. `amount` is
-- signed like every other amount here (+ money in, − money out), so the direction needs no
-- column of its own. Card charges, subscriptions and loan repayments are NOT copied in:
-- they're already recorded elsewhere, and the Cash flow page reads them from there.
--
-- `category` is free text checked against `INCOME_CATEGORIES` / `EXPENSE_CATEGORIES` in
-- lib/types.ts. A TEXT column means a new category never needs a migration.
CREATE TABLE IF NOT EXISTS cash_entries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT    NOT NULL,
  amount     INTEGER NOT NULL,
  category   TEXT    NOT NULL DEFAULT 'other',
  note       TEXT,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cash_entries_date ON cash_entries(date);
