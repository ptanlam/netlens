// Self-check for credit-card cycles in lib/cards.ts and card charges in debtOwed.
// Run: node scripts/check-cards.mjs
import assert from "node:assert/strict";
import { byCategory, cycleBefore, cycleOf, spendByCycle, utilization } from "../lib/cards.ts";
import { debtOwed } from "../lib/savings.ts";

// Calendar months when there's no statement day.
assert.deepEqual(cycleOf("2026-02-14", null), { start: "2026-02-01", end: "2026-02-28" });
assert.deepEqual(cycleOf("2028-02-29", null), { start: "2028-02-01", end: "2028-02-29" });

// Statement on the 15th: the 15th closes a cycle and the 16th opens the next.
assert.deepEqual(cycleOf("2026-11-15", 15), { start: "2026-10-16", end: "2026-11-15" });
assert.deepEqual(cycleOf("2026-11-16", 15), { start: "2026-11-16", end: "2026-12-15" });

// Across the year end, both ways.
assert.deepEqual(cycleOf("2026-12-20", 15), { start: "2026-12-16", end: "2027-01-15" });
assert.deepEqual(cycleOf("2027-01-03", 15), { start: "2026-12-16", end: "2027-01-15" });

// Day 31 clamps to the month's end, so short months don't skip a statement.
assert.deepEqual(cycleOf("2026-02-10", 31), { start: "2026-02-01", end: "2026-02-28" });
assert.deepEqual(cycleOf("2026-03-01", 31), { start: "2026-03-01", end: "2026-03-31" });
assert.deepEqual(cycleOf("2026-04-30", 31), { start: "2026-04-01", end: "2026-04-30" });

// Stepping back is contiguous: each cycle ends the day before the next starts.
for (const day of [null, 1, 15, 28, 31]) {
  let later = cycleOf("2026-11-30", day);
  for (let i = 1; i < 14; i++) {
    const c = cycleBefore("2026-11-30", day, i);
    const next = new Date(c.end + "T00:00:00Z");
    next.setUTCDate(next.getUTCDate() + 1);
    assert.equal(next.toISOString().slice(0, 10), later.start, `day ${day}, step ${i}`);
    later = c;
  }
}

// Spending per cycle: oldest first, empty cycles kept at 0.
const charges = [
  { date: "2026-09-20", amount: 100, category: "dining" },
  { date: "2026-11-15", amount: 200, category: "groceries" },
  { date: "2026-11-16", amount: 50, category: "dining" },
];
const s = spendByCycle(charges, 15, "2026-11-30", 3);
assert.deepEqual(s.map((c) => [c.end, c.total, c.count]), [
  ["2026-10-15", 100, 1],
  ["2026-11-15", 200, 1],
  ["2026-12-15", 50, 1],
]);
assert.deepEqual(byCategory(charges), [
  { category: "groceries", total: 200 },
  { category: "dining", total: 150 },
]);

assert.equal(utilization(3_000, 10_000), 0.3);
assert.equal(utilization(3_000, null), null);
assert.equal(utilization(3_000, 0), null);

// The balance: what you typed, plus charges from that day on, less payments.
const card = { principal: 1_000, rate: 24, start_date: "2026-11-01", term_months: 0, interest_type: "simple", kind: "credit" };
const at = new Date("2026-11-30T12:00:00Z");
const spent = [
  { date: "2026-10-28", amount: 400 }, // before the balance date: already in the 1,000
  { date: "2026-11-01", amount: 300 }, // on it: counts
  { date: "2026-11-20", amount: 200 },
  { date: "2026-12-05", amount: 999 }, // future-dated: not yet
];
assert.equal(debtOwed(card, [], at), 1_000);
assert.equal(debtOwed(card, [], at, spent), 1_500);
assert.equal(debtOwed(card, [{ date: "2026-11-25", amount: 600 }], at, spent), 900);
assert.equal(debtOwed(card, [{ date: "2026-11-25", amount: 9_000 }], at, spent), 0);
// A payment from before the balance date is already in the 1,000, as a charge is; one on it counts.
assert.equal(debtOwed(card, [{ date: "2026-10-30", amount: 600 }], at), 1_000);
assert.equal(debtOwed(card, [{ date: "2026-11-01", amount: 600 }], at), 400);
// A row dated today counts from midnight in Vietnam, not from 07:00 (midnight UTC).
const justAfterMidnight = new Date("2026-11-19T17:30:00Z"); // 20 Nov, 00:30 there
assert.equal(debtOwed(card, [{ date: "2026-11-20", amount: 100 }], justAfterMidnight, spent), 1_400);
assert.equal(debtOwed(card, [{ date: "2026-11-21", amount: 100 }], justAfterMidnight, spent), 1_500);
// A loan ignores charges.
const loan = { ...card, kind: "flexible", term_months: 12, rate: 0 };
assert.equal(debtOwed(loan, [], at, spent), 1_000);

// ---- installments: everything still to pay, whatever was charged to the card since ----
const plan = { principal: 12_000, rate: 0, start_date: "2026-11-01", term_months: 12, interest_type: "simple", kind: "credit", monthly_payment: 1_100 };
const day = new Date("2026-12-15T12:00:00Z");
assert.equal(debtOwed(plan, [], day), 13_200);
assert.equal(debtOwed(plan, [{ date: "2026-12-01", amount: 1_100 }, { date: "2027-01-01", amount: 1_100 }], day, [{ date: "2026-12-02", amount: 500 }]), 12_100);
assert.equal(debtOwed({ ...plan, monthly_payment: 999 }, [], day), 12_000, "a rounded payment never owes less than was borrowed");

console.log("cards: ok");
