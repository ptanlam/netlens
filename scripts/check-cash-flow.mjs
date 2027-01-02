// Self-check for lib/cash-flow.ts: what counts as money in and out, and how full a budget is.
// Run: node scripts/check-cash-flow.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve: (spec, ctx, next) => {
    try { return next(spec, ctx); } catch (e) { if (/^\./.test(spec)) return next(`${spec}.ts`, ctx); throw e; }
  },
});
const {
  budgetFills, cleanBudget, daysLeft, fillStatus, flowRows, monthFlow, monthsTo, newlyFilled, shiftMonth, spendByCategory, stillToBill,
} = await import("../lib/cash-flow.ts");

const today = "2026-11-20";
const input = {
  entries: [
    { id: 1, date: "2026-11-01", amount: 20_000_000, category: "salary", note: null },
    { id: 2, date: "2026-11-02", amount: -5_000_000, category: "housing", note: "Rent" },
    { id: 3, date: "2026-11-10", amount: -300_000, category: "dining", note: null },
    { id: 4, date: "2026-10-10", amount: -100_000, category: "dining", note: null },
  ],
  charges: [
    { id: 1, debt_id: 1, date: "2026-11-11", amount: 200_000, category: "dining", note: null },
    { id: 2, debt_id: 1, date: "2026-11-25", amount: 999, category: "dining", note: null }, // not yet
  ],
  subscriptions: [
    { id: 1, name: "Music", amount: 60_000, cycle: "monthly", start_date: "2026-09-05", cancelled_date: null },
    { id: 2, name: "Gym", amount: 500_000, cycle: "monthly", start_date: "2026-09-28", cancelled_date: null },
    { id: 3, name: "Old", amount: 70_000, cycle: "monthly", start_date: "2026-09-15", cancelled_date: "2026-10-20" },
    { id: 4, name: "Soon", amount: 1, cycle: "monthly", start_date: "2026-12-01", cancelled_date: null },
  ],
  debts: [{ id: 1, kind: "credit", lender: "Visa" }, { id: 2, kind: "loan", lender: "Bank" }],
  payments: [
    { id: 1, debt_id: 1, date: "2026-11-12", amount: 1_000_000, note: null }, // pays the card: already counted as charges
    { id: 2, debt_id: 2, date: "2026-11-13", amount: 2_000_000, note: null },
  ],
};
const rows = flowRows(input, today);

const nov = monthFlow(rows, "2026-11");
assert.equal(nov.in, 20_000_000);
assert.equal(nov.out, 5_000_000 + 300_000 + 200_000 + 60_000 + 2_000_000);
assert.equal(nov.left, nov.in - nov.out);
// October: dining, Music, Gym, and the plan cancelled on the 20th after it billed on the 15th.
assert.equal(monthFlow(rows, "2026-10").out, 100_000 + 60_000 + 500_000 + 70_000);
assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "keys are unique");
assert.ok(rows.every((r, i) => !i || rows[i - 1].date >= r.date), "newest first");

// Cash and card spending share a category.
assert.equal(spendByCategory(rows, "2026-11").find((c) => c.category === "dining").total, 500_000);
// Only Gym (28th) is still ahead in November.
assert.equal(stillToBill(input.subscriptions, today), 500_000);

assert.equal(shiftMonth("2026-01", -1), "2025-12");
assert.deepEqual(monthsTo(rows, "2026-11", 3).map((m) => m.month), ["2026-09", "2026-10", "2026-11"]);
assert.equal(daysLeft("2026-11-30"), 1);
assert.equal(daysLeft("2028-02-01"), 29);

// Budget: amber from 80%, full at exactly the limit.
assert.deepEqual([79, 80, 99, 100, 140].map((s) => fillStatus(s, 100)), ["ok", "near", "near", "full", "full"]);
assert.deepEqual(
  cleanBudget({ total: 0, categories: { dining: 1.4, housing: -5, nonsense: 9, bills: "7" } }),
  { total: null, categories: { dining: 1 } },
);
assert.deepEqual(cleanBudget(null), { total: null, categories: {} });

const budget = { total: 10_000_000, categories: { dining: 600_000, housing: 5_000_000 } };
assert.deepEqual(budgetFills(budget, rows, "2026-11").map((f) => [f.category, f.status]),
  [[null, "ok"], ["housing", "full"], ["dining", "near"]]);

// A change is announced once: dining crosses to full, housing already was.
const spend = (amount) => flowRows({ ...input, entries: [...input.entries, { id: 9, date: today, amount, category: "dining", note: null }] }, today);
assert.deepEqual(newlyFilled(budget, rows, spend(-100_000), "2026-11").map((f) => f.category), ["dining"]);
assert.deepEqual(newlyFilled(budget, rows, spend(-50_000), "2026-11"), []);
assert.deepEqual(newlyFilled(budget, rows, spend(-3_000_000), "2026-11").map((f) => [f.category, f.status]), [[null, "full"], ["dining", "full"]]);

console.log("cash flow: ok");
