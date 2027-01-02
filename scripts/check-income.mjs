// Self-check for lib/income.ts: node scripts/check-income.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve: (spec, ctx, next) => {
    try { return next(spec, ctx); } catch (e) { if (/^\./.test(spec)) return next(`${spec}.ts`, ctx); throw e; }
  },
});
const { incomePlan } = await import("../lib/income.ts");

const today = "2026-11-20";
const row = (date, amount) => ({ key: date, date, amount, category: "other", label: null, source: "typed" });
const rule = (kind, amount, active = 1) => ({ kind, amount, freq: "monthly", cron: null, active });
const card = { id: 1, kind: "credit", principal: 1_200, rate: 0, start_date: "2026-10-01", term_months: 12, interest_type: "simple", monthly_payment: 100, is_expense: 0, archived: 0 };
const base = {
  income: 10_000, budget: { total: 4_000, categories: {} }, rows: [], debts: [card], payments: [], charges: [],
  rules: [rule("buy", 3_000), rule("topup", 500), rule("deposit", 700), rule("buy", 9_999, 0)],
};
const plan = (over) => incomePlan({ ...base, ...over }, today);

assert.deepEqual(plan({}), { income: 10_000, spending: 4_000, spendingFrom: "budget", debts: 100, investing: 3_000, saving: 1_200, left: 1_700 });
assert.equal(plan({ income: 5_000 }).left, -3_300);
assert.equal(plan({ income: null }).left, null);
// A debt marked as an expense is in the spending already; one settled or paid off takes nothing.
assert.equal(plan({ debts: [{ ...card, is_expense: 1 }, { ...card, archived: 1 }] }).debts, 0);
assert.equal(plan({ payments: [{ debt_id: 1, date: "2026-11-01", amount: 1_200 }] }).debts, 0);

// No budget: the full months there are, up to three, and never the one still running.
const none = { total: null, categories: { dining: 5 } };
const rows = [row("2026-11-02", 9_000), row("2026-10-05", 300), row("2026-09-05", 100)];
assert.deepEqual([plan({ budget: none, rows }).spending, plan({ budget: none, rows }).spendingFrom], [200, 2]);
assert.equal(plan({ budget: none, rows: [...rows, row("2026-08-01", 200), row("2026-07-01", 99_999)] }).spending, 200);
assert.deepEqual([plan({ budget: none, rows: rows.slice(0, 1) }).spending, plan({ budget: none, rows: rows.slice(0, 1) }).spendingFrom], [9_000, 0]);
assert.equal(plan({ budget: none }).spending, 0);

console.log("income: ok");
