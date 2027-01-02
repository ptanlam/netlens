-- The time of day you paid, and a photo (usually the receipt), both optional.
--
-- The photo has its own table for the same reason a holding's logo does (0012): the page reads
-- every expense, and shouldn't carry every image with them. `photo_at` says one exists and is the
-- `?v=` in its URL, so it can be cached for good.
--
-- `data` is a data: URL the browser shrank to under 90,000 characters. D1 refuses a statement over
-- 100 KB, and the nightly backup writes each row as one INSERT, so a bigger photo would leave a
-- backup that can't be restored.
ALTER TABLE cash_entries ADD COLUMN time TEXT;
ALTER TABLE cash_entries ADD COLUMN photo_at TEXT;

CREATE TABLE IF NOT EXISTS expense_photos (
  entry_id INTEGER PRIMARY KEY,
  data     TEXT NOT NULL
);
