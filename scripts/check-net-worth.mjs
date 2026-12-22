// Self-check for lib/net-worth.ts. Run: node scripts/check-net-worth.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve: (spec, ctx, next) => {
    try { return next(spec, ctx); } catch (e) { if (spec.startsWith(".")) return next(`${spec}.ts`, ctx); throw e; }
  },
});
const { netWorthSeries } = await import("../lib/net-worth.ts");

const deposit = { principal: 100, rate: 0, start_date: "2026-01-01", term_months: 1, interest_type: "simple", movements: [] };
const card = { id: 1, kind: "credit", principal: 10, rate: 0, start_date: "2026-01-05", term_months: 0, interest_type: "simple" };
const world = {
  today: "2026-03-01", savings: [], debts: [], paymentsByDebt: {}, chargesByDebt: {}, funds: [], contributions: {},
};
const none = { savings: [], debts: [] };
const now = { investments: 0, savings: 0, funds: 0, debts: 0 };
const run = (over) => {
  const s = netWorthSeries({ portfolio: [], world, closed: none, now, ...over });
  return { s, on: (d) => s.find((p) => p.date === d) };
};

// Nothing recorded: just today.
assert.equal(run({}).s.length, 1);

// A rollover never counts the same money twice, on its own day or either side of it.
const rolled = run({
  world: { ...world, savings: [{ ...deposit, start_date: "2026-02-01" }] },
  closed: { savings: [{ ...deposit, archived_date: "2026-02-01" }], debts: [] },
  now: { ...now, savings: 100 },
});
assert.equal(rolled.s[0].date, "2026-01-01");
for (const p of rolled.s) assert.equal(p.net, 100, p.date);

// Card charges and repayments land on their day; a settled debt stops the day it's settled.
const paid = { paymentsByDebt: { 1: [{ date: "2026-01-20", amount: 30 }] }, chargesByDebt: { 1: [{ date: "2026-01-10", amount: 40 }] } };
const owing = run({ world: { ...world, ...paid, debts: [card] }, now: { ...now, debts: 20 } });
assert.deepEqual(["2026-01-05", "2026-01-10", "2026-01-20"].map((d) => owing.on(d).net), [-10, -50, -20]);
const settled = run({
  portfolio: [{ date: "2026-01-01", value: 5 }],
  world: { ...world, ...paid },
  closed: { savings: [], debts: [{ ...card, settled_date: "2026-02-01" }] },
});
assert.equal(settled.on("2026-01-31").debts, 20);
assert.equal(settled.on("2026-02-01").debts, 0);

// Fund cash counts from its own date, investments from the series, undated holdings throughout.
const mixed = run({
  portfolio: [{ date: "2026-01-01", value: 5 }, { date: "2026-01-02", value: 7 }],
  undated: 1000,
  world: { ...world, funds: [{ id: 9 }], contributions: { 9: [{ date: "2026-01-02", amount: 50 }], 8: [{ date: "2026-01-01", amount: 999 }] } },
  now: { investments: 1008, savings: 0, funds: 50, debts: 0 },
});
assert.deepEqual([mixed.on("2026-01-01").net, mixed.on("2026-01-02").net], [1005, 1057]);
// The last point is the panel's figure exactly.
assert.equal(mixed.s.at(-1).net, 1058);
assert.equal(mixed.s.at(-1).date, "2026-03-01");

// Long histories are sampled, and still end today.
const long = run({ world: { ...world, savings: [{ ...deposit, start_date: "2015-01-01" }] } });
assert.ok(long.s.length <= 801 && long.s.at(-1).date === "2026-03-01");

console.log("net worth: ok");
