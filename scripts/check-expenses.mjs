// Self-check for lib/expenses.ts: what counts as an expense, and how full a budget is.
// Run: node scripts/check-expenses.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve: (spec, ctx, next) => {
    try { return next(spec, ctx); } catch (e) { if (/^\./.test(spec)) return next(`${spec}.ts`, ctx); throw e; }
  },
});
const {
  budgetFills, debtsDue, cleanBudget, daysLeft, expenseRows, fillStatus, monthsTo, newlyFilled, shiftMonth, spendByCategory, spentIn, stillToBill,
} = await import("../lib/expenses.ts");

const today = "2026-11-20";
const input = {
  expenses: [
    { id: 2, date: "2026-11-02", amount: 5_000_000, category: "housing", note: "Rent" },
    { id: 3, date: "2026-11-10", amount: 300_000, category: "dining", note: null },
    { id: 4, date: "2026-10-10", amount: 100_000, category: "dining", note: null },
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
  debts: [{ id: 1, kind: "credit", lender: "Visa", is_expense: 1 }, { id: 2, kind: "fixed", lender: "Bank", is_expense: 0 }],
  payments: [],
};
const rows = expenseRows(input, today);

assert.equal(spentIn(rows, "2026-11"), 5_000_000 + 300_000 + 200_000 + 60_000);
// A charge with no note is named after its card.
assert.equal(rows.find((r) => r.key === "card:1").label, "Visa");
// October: dining, Music, Gym, and the plan cancelled on the 20th after it billed on the 15th.
assert.equal(spentIn(rows, "2026-10"), 100_000 + 60_000 + 500_000 + 70_000);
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
  cleanBudget({ total: 0, categories: { dining: 1.4, housing: -5, nonsense: 9, bills: "7", loan: 5 } }),
  { total: null, categories: { dining: 1 } },
);
assert.deepEqual(cleanBudget(null), { total: null, categories: {} });

const budget = { total: 10_000_000, categories: { dining: 600_000, housing: 5_000_000 } };
assert.deepEqual(budgetFills(budget, rows, "2026-11").map((f) => [f.category, f.status]),
  [[null, "ok"], ["housing", "full"], ["dining", "near"]]);

// A change is announced once: dining crosses to full, housing already was.
const spend = (amount) => expenseRows({ ...input, expenses: [...input.expenses, { id: 9, date: today, amount, category: "dining", note: null }] }, today);
assert.deepEqual(newlyFilled(budget, rows, spend(100_000), "2026-11").map((f) => f.category), ["dining"]);
assert.deepEqual(newlyFilled(budget, rows, spend(50_000), "2026-11"), []);
assert.deepEqual(newlyFilled(budget, rows, spend(6_000_000), "2026-11").map((f) => [f.category, f.status]), [[null, "full"], ["dining", "full"]]);

// ---- card payments ----
const pay = (id, debt_id, date, amount) => ({ id, debt_id, date, amount, note: null });
const counts = (over) => Object.fromEntries(
  expenseRows({ ...input, ...over }, today).filter((r) => r.source === "payment").map((r) => [r.key, r.amount]));

// No purchases recorded: the whole payment counts. A loan's never does, nor a future one.
assert.deepEqual(counts({ charges: [], payments: [pay(1, 1, "2026-11-12", 900_000), pay(2, 2, "2026-11-12", 5), pay(3, 1, "2026-11-28", 5)] }),
  { "payment:1": 900_000 });
// The 200k charge of the 11th is settled first, once, then the rest counts.
assert.deepEqual(counts({ payments: [pay(1, 1, "2026-11-12", 150_000), pay(2, 1, "2026-11-13", 150_000)] }),
  { "payment:1": 0, "payment:2": 100_000 });
// A payment can't settle a purchase made after it.
assert.deepEqual(counts({ payments: [pay(1, 1, "2026-11-10", 150_000)] }), { "payment:1": 150_000 });
// Whatever the split, the month's total is the larger of what was charged and what was paid.
assert.equal(spentIn(expenseRows({ ...input, payments: [pay(1, 1, "2026-11-12", 700_000)] }, today), "2026-11"), spentIn(rows, "2026-11") + 500_000);
// A subscription billed to the card is settled too: Music, 60k on the 5th of Sep, Oct and Nov.
const onCard = input.subscriptions.map((s) => (s.id === 1 ? { ...s, payment_method: "My VISA card" } : s));
assert.deepEqual(counts({ charges: [], subscriptions: onCard, payments: [pay(1, 1, "2026-11-12", 200_000)] }), { "payment:1": 20_000 });
// A payment that adds nothing isn't a category.
assert.ok(!spendByCategory(expenseRows({ ...input, payments: [pay(1, 1, "2026-11-12", 200_000)] }, today), "2026-11").some((c) => c.category === "card"));

// Still due: the monthly payment, less what's paid, capped at what's owed.
const visa = { id: 1, kind: "credit", lender: "Visa", principal: 5_000_000, start_date: "2026-10-01", term_months: 0, rate: 0, archived: 0, is_expense: 1, monthly_payment: 1_000_000 };
const due = (card, over = {}) => debtsDue({ ...input, charges: [], debts: [{ ...visa, ...card }], ...over }, today).map((c) => [c.due, c.adds]);
assert.deepEqual(due({}), [[1_000_000, 1_000_000]]);
assert.deepEqual(due({}, { payments: [pay(1, 1, "2026-11-12", 400_000)] }), [[600_000, 600_000]]);
assert.deepEqual(due({}, { payments: [pay(1, 1, "2026-10-12", 400_000)] }), [[1_000_000, 1_000_000]], "last month's doesn't count");
assert.deepEqual(due({}, { payments: [pay(1, 1, "2026-11-12", 2_000_000)] }), []);
assert.deepEqual(due({ principal: 300_000 }), [[300_000, 300_000]]);
// Purchases already counted are still to be paid, but add nothing more.
assert.deepEqual(due({}, { charges: input.charges }), [[1_000_000, 800_000]]);
assert.deepEqual(due({ principal: 0 }, { charges: input.charges }), [[200_000, 0]]);
// No monthly payment: the whole balance, until something is paid this month.
assert.deepEqual(due({ monthly_payment: null }), [[5_000_000, 5_000_000]]);
assert.deepEqual(due({ monthly_payment: null }, { payments: [pay(1, 1, "2026-11-12", 1)] }), []);
assert.deepEqual([...due({ archived: 1 }), ...due({ is_expense: 0 }), ...due({ start_date: "2026-12-01" })], []);
// Installments: every month until they're paid off, the last one only for what's left.
const plan = { principal: 1_900_000, monthly_payment: 500_000, term_months: 4 };
assert.deepEqual(due(plan), [[500_000, 500_000]]);
assert.deepEqual(due(plan, { payments: [pay(1, 1, "2026-10-12", 1_800_000)] }), [[200_000, 200_000]]);
assert.deepEqual(due(plan, { payments: [pay(1, 1, "2026-10-12", 2_000_000)] }), []);
// A loan marked as an expense: due only in the month it ends, and its payments count in full.
const loan = { id: 2, kind: "fixed", lender: "Bank", principal: 1_000_000, rate: 12, interest_type: "simple", start_date: "2025-11-20", monthly_payment: null };
assert.deepEqual(due({ ...loan, term_months: 24 }), []);
assert.deepEqual(due({ ...loan, term_months: 12 }, { payments: [pay(1, 2, "2026-10-12", 100_000)] }), [[1_020_000, 1_020_000]]);
const marked = { payments: [pay(1, 2, "2026-11-12", 700)], debts: [{ ...visa, ...loan }] };
assert.deepEqual(counts(marked), { "payment:1": 700 });
assert.deepEqual(counts({ ...marked, debts: [{ ...visa, ...loan, is_expense: 0 }] }), {});

console.log("expenses: ok");
