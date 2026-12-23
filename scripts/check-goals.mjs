// Self-check for lib/goals.ts: `node scripts/check-goals.mjs` (Node 24 strips the types).
// Covers holdings earmarked for a sinking fund (`Instrument.goal_id`).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// lib/goals.ts imports "./savings" without an extension, as the bundler allows; let Node find it.
registerHooks({
  resolve: (spec, ctx, next) => {
    try { return next(spec, ctx); } catch (e) { if (spec.startsWith(".")) return next(`${spec}.ts`, ctx); throw e; }
  },
});
const { fundValue, project, valueAt, withLivePrices } = await import("../lib/goals.ts");

const world = (over) => ({
  today: "2026-11-05", nowMs: Date.parse("2026-11-05T12:00:00Z"),
  investments: 500_000_000, savings: [], debts: [], paymentsByDebt: {},
  funds: [{ id: 1 }], contributions: { 1: [{ goal_id: 1, date: "2026-10-01", amount: 20_000_000 }] },
  savingsByGoal: {}, holdingsByGoal: { 1: ["VNM"] }, holdingValues: { VNM: 80_000_000 },
  holdingBuys: { VNM: 30_000_000 }, plannedMonthly: 0, savingsMonthly: 0, fundDepositsMonthly: {},
  rulePace: { investments: 0, net_worth: 0, savings: 0, byFund: {} }, actualMonthly: 10_000_000, netWorthMonthly: 0,
  rates: {}, ratesAsOf: null, ratesSource: null, apartments: {}, ...over,
});
const fund = {
  id: 1, name: "Car", metric: "fund", target: 200_000_000, baseline: 0, target_date: null,
  monthly_plan: null, target_ccy: "VND", target_amount: null, down_payment_pct: null, archived: 0,
};

const w = world();
// A fund holds its cash plus its holdings at today's value…
assert.equal(fundValue(w, fund), 100_000_000);
// …held flat: no market growth is assumed a year out.
assert.equal(valueAt(w, fund, 12, 0), 100_000_000);
// A net-worth goal leaves the earmarked holding out, as it does the cash.
assert.equal(valueAt(w, { metric: "net_worth" }, 0, 0), 500_000_000 - 20_000_000 - 80_000_000);
// An investments goal still sees it — the holding never left Investments.
assert.equal(valueAt(w, { metric: "investments" }, 0, 0), 500_000_000);
// The fund's own pace counts what you bought of its holding: (20M cash + 30M buys) / 6 months.
const p = project(fund, w);
assert.equal(p.paceSource, "actual");
assert.equal(Math.round(p.pace), Math.round(50_000_000 / 6));

// A price tick re-prices the holding along with the total; one missing from the tick is worth 0.
const ticked = withLivePrices(w, { portfolioTotal: 520_000_000, portfolio: [{ name: "VNM", value: 100_000_000 }] });
assert.equal(ticked.investments, 520_000_000);
assert.equal(fundValue(ticked, fund), 120_000_000);
assert.equal(fundValue(withLivePrices(w, { portfolioTotal: 0, portfolio: [] }), fund), 20_000_000);

// Nothing earmarked: the fund is its cash alone.
assert.equal(fundValue(world({ holdingsByGoal: {}, holdingValues: {} }), fund), 20_000_000);

// A net-worth goal paces on your history, never on your recurring rules.
const nw = { ...fund, id: 2, name: "1B", metric: "net_worth", target: 1_000_000_000 };
const rulesOnly = project(nw, world({ plannedMonthly: 50_000_000, actualMonthly: 0, netWorthMonthly: 0 }));
assert.equal(rulesOnly.paceSource, "none");
const lived = project(nw, world({ plannedMonthly: 50_000_000, actualMonthly: 5_000_000, netWorthMonthly: 12_000_000 }));
assert.equal(lived.paceSource, "actual");
assert.equal(lived.pace, 12_000_000);
// A monthly plan still wins over both.
assert.equal(project({ ...nw, monthly_plan: 3_000_000 }, world({ netWorthMonthly: 12_000_000 })).pace, 3_000_000);
// An investments goal paces on its buys alone, too.
const inv = { ...nw, metric: "investments" };
assert.equal(project(inv, world({ plannedMonthly: 50_000_000, actualMonthly: 0 })).paceSource, "none");
assert.equal(project(inv, world({ plannedMonthly: 50_000_000 })).pace, 10_000_000);

// A savings goal (an emergency fund) paces on your un-earmarked deposit rules, and a monthly
// plan still wins over them.
const ef = { ...nw, id: 3, name: "Emergency", metric: "savings", target: 100_000_000 };
assert.equal(project(ef, world()).paceSource, "none");
assert.equal(project(ef, world({ savingsMonthly: 2_000_000 })).paceSource, "actual");
const rp = (o) => ({ rulePace: { investments: 0, net_worth: 0, savings: 0, byFund: {}, ...o } });
const ruled = project(ef, world(rp({ savings: 4_000_000 })));
assert.equal(ruled.paceSource, "rules");
assert.equal(ruled.pace, 4_000_000);
assert.equal(project({ ...ef, monthly_plan: 1_000_000 }, world(rp({ savings: 4_000_000 }))).pace, 1_000_000);

// Both forecasts ride along, each with its own arrival: 100M to go at 4M/mo of rules is 25
// months; with no deposits in the last 6 months the history side never arrives.
const both = project(ef, world({ savingsMonthly: 0, ...rp({ savings: 4_000_000 }) })).scenarios;
assert.equal(both.rules.pace, 4_000_000);
assert.equal(both.rules.projectedDate, "2028-12-05");
assert.deepEqual(both.history, { pace: 0, projectedDate: null });
// A fund's rules side is its own rules; a net-worth goal's history is its own pace.
assert.equal(project(fund, world(rp({ byFund: { 1: 2_000_000 } }))).scenarios.rules.pace, 2_000_000);
assert.equal(project(nw, world({ netWorthMonthly: 12_000_000 })).scenarios.history.pace, 12_000_000);
// A debt goal has none: its schedule is the forecast.
assert.equal(project({ ...nw, metric: "debts", target: 0, baseline: 100 }, world()).scenarios, null);

// Forecast: buying goes to investments, deposit rules to savings, and both reach net worth.
const { forecast, forecastPace } = await import("../lib/forecast.ts");
const fw = world({ funds: [], contributions: {} });
const pt = forecast(fw, 10_000_000, 12, 4_000_000)[12];
assert.equal(pt.contributed, 120_000_000);
assert.equal(pt.deposited, 48_000_000);
assert.equal(pt.net, pt.floor + 168_000_000);
// With no buying history the pace falls back to buy rules only; deposit rules are the savings pace.
const fb = forecastPace(world({ actualMonthly: 0, plannedMonthly: 9_000_000, rulePace: rp({ investments: 5_000_000 }).rulePace }), []);
assert.deepEqual(fb, { pace: 5_000_000, source: "recurring" });

console.log("goals: ok");
