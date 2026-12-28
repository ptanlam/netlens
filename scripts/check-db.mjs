// Self-check for writes in lib/db.ts that must not double-count or lose units, run against
// the real migrations on an in-memory SQLite. Run: node scripts/check-db.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";

registerHooks({
  resolve: (spec, ctx, next) => {
    const path = spec.startsWith("@/") ? new URL(`../${spec.slice(2)}`, import.meta.url).href : spec;
    try { return next(path, ctx); } catch (e) { if (/^(\.|file:)/.test(path)) return next(`${path}.ts`, ctx); throw e; }
  },
});

/** The slice of D1 that lib/db.ts uses. Every call yields first, as a network round trip
 *  does, so two callers interleave; a batch runs whole, as D1 runs it. */
function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) sql.exec(readFileSync(new URL(f, dir), "utf8"));
  const exec = (text, args) => {
    const st = sql.prepare(text);
    if (st.columns().length) return { results: st.all(...args), meta: { changes: 0 } };
    const r = st.run(...args);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const prepare = (text, args = []) => ({
    text, args,
    bind: (...a) => prepare(text, a),
    all: async () => (await tick(), exec(text, args)),
    run: async () => (await tick(), exec(text, args)),
    first: async () => (await tick(), exec(text, args).results[0] ?? null),
  });
  const batch = async (list) => {
    await tick();
    sql.exec("BEGIN");
    try {
      const out = list.map((s) => exec(s.text, s.args));
      sql.exec("COMMIT");
      return out;
    } catch (e) { sql.exec("ROLLBACK"); throw e; }
  };
  return { sql, d1: { prepare, batch } };
}

const db = await import("../lib/db.ts");
const { sql, d1 } = fakeD1();
db.bindD1(d1);
const one = (text, ...a) => sql.prepare(text).get(...a);
const today = db.todayIso();
const failures = [];
const check = async (name, fn) => {
  try { await fn(); } catch (e) { failures.push(`${name}: ${e.message.split("\n").slice(0, 4).join(" ")}`); }
};
const daysAgo = (n) => new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);

await check("two page loads at once book a buy rule's run once", async () => {
  await db.addRecurring({
    kind: "buy", instrument: "Fund A", asset_type: "Funds", amount: 1_000_000, quantity: null, freq: "yearly", cron: null,
    start_date: today, note: null, saving_id: null, bank: null, rate: null, term: null, term_unit: null, interest_type: null, goal_id: null,
  });
  const booked = await Promise.all([db.materializeRecurring(), db.materializeRecurring(), db.materializeRecurring()]);
  assert.equal(one("SELECT COUNT(*) n FROM transactions WHERE instrument='Fund A'").n, 1);
  assert.equal(booked.reduce((a, b) => a + b, 0), 1);
  assert.equal(await db.materializeRecurring(), 0);
});

await check("resuming a paused rule skips the runs it missed", async () => {
  const rule = (instrument, start_date) => db.addRecurring({
    kind: "buy", instrument, asset_type: "Funds", amount: 1_000_000, quantity: null, freq: "daily", cron: null, start_date,
    note: null, saving_id: null, bank: null, rate: null, term: null, term_unit: null, interest_type: null, goal_id: null,
  });
  const dates = (name) => sql.prepare("SELECT date FROM transactions WHERE instrument=? ORDER BY date").all(name).map((r) => r.date);
  const id = (name) => one("SELECT id FROM recurring_rules WHERE instrument=?", name).id;
  await rule("One", daysAgo(10));
  await rule("Bulk", daysAgo(10));
  await rule("Later", daysAgo(-5));
  await rule("Running", daysAgo(2));
  // Paused since the run ten days ago; "Later" was paused before it ever started.
  sql.prepare("UPDATE recurring_rules SET active=0, last_run=? WHERE instrument IN ('One', 'Bulk')").run(daysAgo(10));
  sql.exec("UPDATE recurring_rules SET active=0 WHERE instrument='Later'");
  await db.toggleRecurring(id("One"));
  // A rule that was already running loses nothing to a bulk resume.
  await db.setRecurringActive([id("Bulk"), id("Later"), id("Running")], true);
  await db.materializeRecurring();
  assert.deepEqual(dates("One"), [today]);
  assert.deepEqual(dates("Bulk"), [today]);
  assert.deepEqual(dates("Later"), []);
  assert.deepEqual(dates("Running"), [daysAgo(2), daysAgo(1), today]);
  // Pausing and resuming again the same day doesn't book today twice.
  await db.toggleRecurring(id("One"));
  await db.toggleRecurring(id("One"));
  await db.materializeRecurring();
  assert.deepEqual(dates("One"), [today]);
});

await check("a new holding's first confirmed units become its quantity", async () => {
  await db.addInstrument("Fund B", "Funds", "manual", null, null, null);
  await db.addTransaction(today, "Funds", "Fund B", 2_000_000, null);
  const { id } = one("SELECT id FROM transactions WHERE instrument='Fund B'");
  assert.equal(await db.setTransactionQuantity(id, 80.5), true);
  assert.equal((await db.getInstrument("Fund B")).quantity, 80.5);
  assert.equal(await db.setTransactionQuantity(id, 80.5), false); // a second Save adds nothing
  assert.equal((await db.getInstrument("Fund B")).quantity, 80.5);
});

await check("restoring a deposit that already renewed doesn't renew it again", async () => {
  await db.addSaving("VCB", 100_000_000, 5, daysAgo(40), 30, "day", "simple", null, null, null, true);
  const { id } = one("SELECT id FROM savings WHERE bank='VCB'");
  await db.materializeRollovers();
  assert.equal(one("SELECT COUNT(*) n FROM savings WHERE rolled_from=?", id).n, 1);
  await db.setSavingArchived(id, false);
  await db.materializeRollovers();
  assert.equal(one("SELECT COUNT(*) n FROM savings WHERE rolled_from=?", id).n, 1);
  sql.exec("DELETE FROM savings");
});

await check("a holding can take the name of one that was deleted", async () => {
  await db.addInstrument("Old", "Stocks", "manual", null, null, null);
  await db.upsertPriceHistory("Old", { "2026-01-02": 10 });
  await db.deleteInstrument("Old");
  assert.equal(one("SELECT COUNT(*) n FROM price_history WHERE instrument='Old'").n, 0);
  // Rows left by a holding deleted before that was cleaned up.
  sql.exec("INSERT INTO price_history(instrument, date, price) VALUES ('Old', '2026-01-02', 10)");
  await db.addInstrument("New", "Stocks", "manual", null, null, null);
  await db.upsertPriceHistory("New", { "2026-01-02": 20 });
  await db.renameInstrument("New", "Old");
  assert.equal(one("SELECT price FROM price_history WHERE instrument='Old'").price, 20);
});

await check("a fund's pace counts a renewed deposit's money once", async () => {
  const fund = await db.addGoal("Car", "fund", 500_000_000, 0, null, null);
  const other = await db.addGoal("Trip", "fund", 500_000_000, 0, null, null);
  // Opened long before the window, renewed inside it: no new money.
  await db.addSaving("Long", 100_000_000, 0, daysAgo(400), 390, "day", "simple", fund, null, null, true);
  // Opened inside the window and renewed twice since: its money counts once.
  await db.addSaving("Short", 60_000_000, 0, daysAgo(70), 30, "day", "simple", other, null, null, true);
  await db.materializeRollovers();
  const world = await db.buildGoalWorld(0);
  const { project } = await import("../lib/goals.ts");
  assert.equal(project(await db.getGoal(fund), world).pace, 0);
  assert.equal(project(await db.getGoal(other), world).pace, 10_000_000);
});

await check("one market summary is written at a time", async () => {
  const claims = await Promise.all([db.claimSummary(), db.claimSummary(), db.claimSummary()]);
  const mine = claims.filter(Boolean);
  assert.equal(mine.length, 1);
  assert.equal((await db.priceStatus()).summaryWriting, true);
  await db.releaseSummary(mine[0]);
  assert.equal((await db.priceStatus()).summaryWriting, false);
  // A run that was cut off never releases: its claim lapses, and it can't release the next one's.
  const old = new Date(Date.now() - 4 * 60_000).toISOString();
  await db.metaSet("market_summary_writing_at", old);
  assert.equal((await db.priceStatus()).summaryWriting, false);
  assert.ok(await db.claimSummary());
  await db.releaseSummary(old);
  assert.equal(await db.claimSummary(), null);
});

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("db: ok");
