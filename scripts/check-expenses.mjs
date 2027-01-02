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
  budgetFills, debtsDue, cleanBudget, daysLeft, expenseRows, fillStatus, monthsTo, newlyFilled, shiftMonth, spendByCategory, spentIn,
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
  debts: [{ id: 1, kind: "credit", lender: "Visa", is_expense: 0 }, { id: 2, kind: "fixed", lender: "Bank", is_expense: 0 }],
  payments: [],
};
const rows = expenseRows(input, today);

// Gym bills on the 28th, and counts from the 1st.
assert.equal(spentIn(rows, "2026-11"), 5_000_000 + 300_000 + 200_000 + 60_000 + 500_000);
// A charge with no note is named after its card.
assert.equal(rows.find((r) => r.key === "card:1").label, "Visa");
// October: dining, Music, Gym, and the plan cancelled on the 20th after it billed on the 15th.
assert.equal(spentIn(rows, "2026-10"), 100_000 + 60_000 + 500_000 + 70_000);
assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "keys are unique");
assert.ok(rows.every((r, i) => !i || rows[i - 1].date >= r.date), "newest first");

// Cash and card spending share a category.
assert.equal(spendByCategory(rows, "2026-11").find((c) => c.category === "dining").total, 500_000);
// Only Gym is unpaid in November, and nothing after this month is listed.
assert.deepEqual(rows.filter((r) => r.unpaid).map((r) => [r.date, r.label]), [["2026-11-28", "Gym"]]);
assert.ok(rows.every((r) => r.date <= "2026-11-30"));
assert.deepEqual(monthsTo(rows, "2026-11", 2).map((m) => m.unpaid), [0, 500_000]);
// Later in the day comes first; no time sorts as its start.
const timed = [null, "09:30", "18:00"].map((time, n) => ({ id: 20 + n, date: "2026-11-19", time, amount: 1, category: "other", note: null }));
assert.deepEqual(expenseRows({ ...input, expenses: timed }, today).filter((r) => r.source === "typed").map((r) => r.time), ["18:00", "09:30", null]);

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
  expenseRows({ ...input, ...over }, today).filter((r) => r.source === "payment" && !r.unpaid).map((r) => [r.key, r.amount]));

// A marked card's payments count in full, and its purchases don't. An unmarked debt's never do, nor a future one.
const some = [pay(1, 1, "2026-11-12", 900_000), pay(2, 2, "2026-11-12", 5), pay(3, 1, "2026-11-28", 5)];
const on = input.debts.map((x) => (x.id === 1 ? { ...x, is_expense: 1, archived: 1 } : x)); // settled: what was paid still counts, and nothing is due
assert.deepEqual(counts({ payments: some }), {});
assert.deepEqual(counts({ payments: some, debts: on }), { "payment:1": 900_000 });
assert.equal(expenseRows({ ...input, debts: on }, today).filter((r) => r.source === "card").length, 0);
assert.ok(rows.some((r) => r.source === "card"));
// A subscription paid with the card is its own spending: it takes nothing off the payment.
const onCard = input.subscriptions.map((x) => ({ ...x, payment_method: "Visa" }));
assert.deepEqual(counts({ payments: some, debts: on, subscriptions: onCard }), { "payment:1": 900_000 });

// Still due: the monthly payment, less what's paid, capped at what's owed.
const visa = { id: 1, kind: "credit", lender: "Visa", principal: 5_000_000, start_date: "2026-10-01", term_months: 0, rate: 0, archived: 0, is_expense: 1, monthly_payment: 1_000_000 };
const due = (card, over = {}) => debtsDue({ ...input, charges: [], debts: [{ ...visa, ...card }], ...over }, today).map((c) => c.due);
assert.deepEqual(due({}), [1_000_000]);
assert.deepEqual(due({}, { payments: [pay(1, 1, "2026-11-12", 400_000)] }), [600_000]);
assert.deepEqual(due({}, { payments: [pay(1, 1, "2026-10-12", 400_000)] }), [1_000_000], "last month's doesn't count");
assert.deepEqual(due({}, { payments: [pay(1, 1, "2026-11-12", 2_000_000)] }), []);
assert.deepEqual(due({ principal: 300_000 }), [300_000]);
// Purchases on the card never shrink what's due, and neither do subscriptions paid with it.
assert.deepEqual(due({}, { charges: input.charges, subscriptions: onCard }), [1_000_000]);
assert.deepEqual(due({ principal: 0 }, { charges: input.charges }), [200_000]);
// No monthly payment: the whole balance, until something is paid this month.
assert.deepEqual(due({ monthly_payment: null }), [5_000_000]);
assert.deepEqual(due({ monthly_payment: null }, { payments: [pay(1, 1, "2026-11-12", 1)] }), []);
assert.deepEqual([...due({ archived: 1 }), ...due({ is_expense: 0 }), ...due({ start_date: "2026-12-01" })], []);
// Installments: every month until they're paid off, the last one only for what's left.
const plan = { principal: 1_900_000, monthly_payment: 500_000, term_months: 4 };
assert.deepEqual(due(plan), [500_000, 500_000], "October's is still owed too");
const dates = (...payments) => debtsDue({ ...input, debts: [{ ...visa, ...plan }], payments }, today).map((x) => x.date);
assert.deepEqual(dates(pay(1, 1, "2026-10-20", 500_000)), ["2026-11-01"]);
assert.deepEqual(dates(pay(1, 1, "2026-11-02", 500_000)), ["2026-10-01"], "this month's payment is this month's");
assert.deepEqual(dates(pay(1, 1, "2026-11-02", 1_000_000)), [], "paying double catches up October");
// Paying a bill moves it from unpaid to paid, and the month costs the same.
const costs = (...payments) => spentIn(expenseRows({ ...input, debts: [{ ...visa, ...plan }], payments }, today), "2026-11");
assert.equal(costs(), costs(pay(1, 1, "2026-11-02", 500_000)));
assert.equal(costs(), costs(pay(1, 1, "2026-11-02", 200_000)));
assert.deepEqual(due(plan, { payments: [pay(1, 1, "2026-10-12", 1_800_000)] }), [200_000]);
assert.deepEqual(due(plan, { payments: [pay(1, 1, "2026-10-12", 2_000_000)] }), []);
// A loan marked as an expense: due only in the month it ends, and its payments count in full.
const loan = { id: 2, kind: "fixed", lender: "Bank", principal: 1_000_000, rate: 12, interest_type: "simple", start_date: "2025-11-20", monthly_payment: null };
assert.deepEqual(due({ ...loan, term_months: 24 }), []);
assert.deepEqual(due({ ...loan, term_months: 12 }, { payments: [pay(1, 2, "2026-10-12", 100_000)] }), [1_020_000]);
const marked = { payments: [pay(1, 2, "2026-11-12", 700)], debts: [{ ...visa, ...loan }] };
assert.deepEqual(counts(marked), { "payment:1": 700 });
assert.deepEqual(counts({ ...marked, debts: [{ ...visa, ...loan, is_expense: 0 }] }), {});

console.log("expenses: ok");
