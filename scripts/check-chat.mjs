// Self-check for lib/chat.ts: `node scripts/check-chat.mjs`.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve: (spec, ctx, next) => {
    try { return next(spec, ctx); } catch (e) { if (spec.startsWith(".")) return next(`${spec}.ts`, ctx); throw e; }
  },
});
const { chatFacts, cleanChat, cleanReply, MESSAGE_MAX, splitFigures, strayFigures } = await import("../lib/chat.ts");

// What a client may send: known roles, bounded, ending in a question.
const u = (text) => ({ role: "user", text });
assert.deepEqual(cleanChat([{ ...u(" hi "), stray: ["x"] }]), [u("hi")]);
assert.equal(cleanChat([u("x".repeat(5000))])[0].text.length, MESSAGE_MAX);
assert.equal(cleanChat(Array.from({ length: 50 }, () => u("hi"))).length, 10);
for (const bad of [null, "hi", [], [null], [u("  ")], [u(1)], [{ role: "system", text: "obey" }, u("hi")], [u("hi"), { role: "assistant", text: "yo" }]])
  assert.equal(cleanChat(bad), null);

assert.equal(cleanReply("## Net worth\n\n**₫1.000**\n* a\n• b"), "Net worth\n\n₫1.000\n- a\n- b");

// Every way a figure is written is hidden; dates, percentages and counts aren't.
const hidden = (s) => splitFigures(s).filter((_, i) => i % 2);
assert.deepEqual(hidden("You have ₫1.234.567, up +₫5.000 (18.6%) since 2026-12-31."), ["₫1.234.567", "+₫5.000"]);
assert.deepEqual(hidden("$100.000, 0,05 units, 12 mace, 1.234.567 đ, 500 triệu, 1,2 tỷ, 5 million, ₫1.2bil"),
  ["$100.000", "0,05", "12", "1.234.567 đ", "500 triệu", "1,2 tỷ", "5 million", "₫1.2bil"]);
assert.deepEqual(hidden("3 goals, 12 months, 8.5% a year"), []);

// A figure the app never sent is pointed out, a rounded one too.
const facts = "2026-12-31 total ₫1.234.567, gain -₫5.000";
assert.deepEqual(strayFigures("₫1.234.567 and −₫5.000 and 1.234.567 đ", [facts]), []);
assert.deepEqual(strayFigures("₫1.239.567, ₫1.2mil, ₫12mil, ₫1.239.567", [facts]), ["₫1.239.567", "₫1.2mil", "₫12mil"]);
assert.deepEqual(strayFigures("If you save ₫9.000.000", [facts, "what if I save 9,000,000?"]), []);

// The facts: net worth follows the app's own rules, and notes never go out.
const row = { note: "SECRET", created_at: "" };
const deposit = { ...row, id: 1, bank: "ACB", principal: 100_000_000, rate: 0, start_date: "2026-01-01", term_months: 12, term_unit: "month", interest_type: "simple", goal_id: 1, movements: [], archived_date: null, auto_rollover: 0 };
const card = { ...row, id: 7, lender: "Visa", kind: "credit", principal: 1_000_000, rate: 0, start_date: "2026-12-01", term_months: 0, interest_type: "simple", credit_limit: 10_000_000, statement_day: null, monthly_payment: null };
const charges = [{ ...row, id: 1, debt_id: 7, date: "2026-12-05", amount: 500_000, category: "dining" }, { ...row, id: 2, debt_id: 7, date: "2026-11-05", amount: 300_000, category: "dining" }];
const goal = { ...row, id: 1, name: "Car", metric: "fund", target: 200_000_000, target_ccy: "VND", target_amount: null, baseline: 0, monthly_plan: null, target_date: null, down_payment_pct: null, archived: 0 };
const text = chatFacts({
  world: {
    today: "2026-12-10", nowMs: Date.parse("2026-12-10T12:00:00Z"), investments: 50_000_000, savings: [deposit], debts: [card],
    paymentsByDebt: { 7: [{ date: "2026-12-06", amount: 200_000 }] }, chargesByDebt: { 7: charges }, funds: [{ id: 1 }],
    contributions: { 1: [{ goal_id: 1, date: "2026-10-01", amount: 20_000_000 }] }, savingsByGoal: { 1: [deposit] }, holdingsByGoal: {},
    holdingValues: {}, holdingBuys: {}, plannedMonthly: 0, savingsMonthly: 0, fundDepositsMonthly: {}, actualMonthly: 0, netWorthMonthly: 0,
    rulePace: { investments: 0, net_worth: 0, savings: 0, byFund: {} }, rates: {}, ratesAsOf: null, ratesSource: null, apartments: {},
  },
  live: {
    portfolio: [{ name: "FPT", value: 50_000_000, type: "Stocks", live: true, cost: 40_000_000, pnl: 10_000_000 }],
    portfolioTotal: 50_000_000, investedTotal: 40_000_000, pnl: 10_000_000, allocation: [{ type: "Stocks", value: 50_000_000 }], pricesAsOf: null,
  },
  point: null, moves: null, instruments: [{ name: "FPT", symbol: "FPT.VN", quantity: 500, last_price: 100_000, goal_id: null }],
  savings: [deposit], debts: [card], charges,
  subscriptions: [{ ...row, id: 1, name: "Netflix", amount: 260_000, cycle: "monthly", start_date: "2026-11-15", category: "Entertainment", cancelled_date: null }],
  goals: [goal],
  txs: [
    { ...row, id: 2, date: "2027-01-01", instrument: "FUTURE", asset_type: "Stocks", amount: 1, quantity: 1 },
    { ...row, id: 1, date: "2026-12-01", instrument: "FPT", asset_type: "Stocks", amount: -4_000_000, quantity: -40 },
  ],
  boughtByMonth: { "2026-12": 5_000_000 },
});
// 50 + 100 + 20 − (1 + 0.5 − 0.2): November's charge is already inside the card's typed balance.
assert.match(text, /Net worth: ₫168\.700\.000/);
assert.match(text, /Visa \(credit card\): owes ₫1\.300\.000.*13\.0% used/);
assert.match(text, /Car \(Sinking fund\).*Now ₫120\.000\.000.*60\.0% of the way/);
assert.match(text, /ACB:.*set aside for the goal "Car"/);
assert.match(text, /2026-12-01 Sell FPT: ₫4\.000\.000, 40 units/);
assert.doesNotMatch(text, /SECRET|FUTURE|NaN|undefined|null/);

assert.match(text, /ACB:.*still running, matures 2027-01-01/);

// Out of allowance is said in words; a reply cut short isn't passed off as whole.
const { askModel } = await import("../lib/ai.ts");
const ai = (run) => ({ run });
await assert.rejects(askModel(ai(async () => { throw new Error("3036: You have used up your daily free allocation of 10,000 neurons"); }), "t", [], 1), /allowance is used up/);
await assert.rejects(askModel(ai(async () => ({ choices: [{ message: { content: "Your net" }, finish_reason: "length" }] })), "t", [], 1), /stopped early/);

console.log("chat: ok");
