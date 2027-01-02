-- Whether what you pay on a debt counts as spending on the Expenses page. You choose it per
-- debt. Credit cards start on, which is how every card payment counted before this column.
ALTER TABLE debts ADD COLUMN is_expense INTEGER NOT NULL DEFAULT 0;
UPDATE debts SET is_expense = 1 WHERE kind = 'credit';
