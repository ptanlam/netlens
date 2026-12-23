// Self-check for lib/score.ts: `node scripts/check-streak.mjs` (Node 24 strips the types).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// lib/score.ts imports "./format" without an extension, as the bundler allows; let Node find it.
registerHooks({
  resolve: (spec, ctx, next) => {
    try { return next(spec, ctx); } catch (e) { if (spec.startsWith(".")) return next(`${spec}.ts`, ctx); throw e; }
  },
});
const { commitment, streak } = await import("../lib/score.ts");

const world = (over) => ({
  today: "2026-10-15", investedByMonth: {}, bar: 10_000_000, barSource: "recurring", ...over,
});
const month = (s, key) => s.months.find((m) => m.month === key);

// A column is exactly what was bought; deposits aren't a lever any more.
const s = streak(world({ investedByMonth: { "2026-09": 13_000_000 } }));
assert.deepEqual(month(s, "2026-09").levers, { invest: 13_000_000 });
assert.equal(month(s, "2026-09").status, "met");
assert.equal(month(s, "2026-10").status, "open");
console.log("streak ok");

// The commitment: automatic falls back from rules to goal plans; a pinned source never falls back.
const plans = [
  { metric: "net_worth", monthly_plan: 4_000_000, archived: 0 },
  { metric: "net_worth", monthly_plan: 9_000_000, archived: 1 },
  { metric: "debts", monthly_plan: 7_000_000, archived: 0 }, // repayments don't count, so nor does this
];
assert.deepEqual(commitment(6_000_000, plans), { bar: 6_000_000, barSource: "recurring" });
assert.deepEqual(commitment(0, plans), { bar: 4_000_000, barSource: "goals" });
assert.deepEqual(commitment(6_000_000, plans, { mode: "goals", amount: null }), { bar: 4_000_000, barSource: "goals" });
assert.deepEqual(commitment(0, plans, { mode: "recurring", amount: null }), { bar: 0, barSource: "none" });
assert.deepEqual(commitment(6_000_000, plans, { mode: "custom", amount: 15_000_000 }), { bar: 15_000_000, barSource: "custom" });
assert.deepEqual(commitment(6_000_000, plans, { mode: "custom", amount: null }), { bar: 0, barSource: "none" });
