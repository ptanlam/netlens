-- A transaction booked from a broker's receipt carries the broker's own id for it (Binance's
-- "Transaction ID", prefixed with the source: `binance:N0182…`), so the same receipt read
-- twice is recognised as the same buy rather than booked again. NULL for everything typed
-- by hand or booked by a rule. Additive: the old Worker ignores the column.
ALTER TABLE transactions ADD COLUMN source_ref TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_source_ref ON transactions(source_ref) WHERE source_ref IS NOT NULL;
