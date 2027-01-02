/**
 * D1 storage — the source of truth. Amounts are whole VND integers (signed: + buy, − sell).
 * Quantities/prices are floats.
 *
 * Ported from better-sqlite3, which could not run on Workers (a native addon reading a file
 * off disk). Three consequences worth knowing before you edit anything here:
 *
 * 1. **Every function is async.** D1 has no synchronous API. The pure maths in `goals.ts` /
 *    `savings.ts` is untouched — this module depends on those, never the reverse, so the
 *    async only ever spreads *outward* into pages and actions, where `await` is free.
 * 2. **Positional parameters only.** D1 does not support better-sqlite3's `@named` binding,
 *    so the two statements that used it (price-source upsert, and the old seed) are now
 *    plain `?` lists. Keep the column order and the value order in step.
 * 3. **No interactive transactions.** `db.transaction(() => …)` is gone; D1 offers
 *    `batch()`, which runs an array of statements atomically but can't branch mid-way. Both
 *    former transactions are expressed as batches below.
 *
 * The schema lives in `migrations/`, not in a string here — see `migrations/0001_init.sql`.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { CardCharge, CompInput, Debt, DebtPayment, Expense, Goal, GoalContribution, Instrument, LivePayload, Payload, PriceRefreshSchedule, PriceSource, PriceStatus, Property, PropertyComp, PropertyIndexPoint, PropertyValuation, RecurringRule, RuleKind, Saving, SavingMovement, StreakCommitment, Subscription, SymbolHit, Tx, ValuationSource } from "./types";
import { COMMITMENT_MODES, DEFAULT_PRICE_SCHEDULE, MANUAL_SOURCE, DEFAULT_STREAK_COMMITMENT, goalIdOfProperty, goalPropertyKey, normalizePriceRefreshMs } from "./types";
import { FUND_PACE_WINDOW_MONTHS, fundCashAt, type ApartmentEstimate, type GoalWorld } from "./goals";
import { currentValue, freshPrincipal, maturityDate, rolloverOf, type Payment } from "./savings";
import { estimate, hasPrediction, type PredictedHolding } from "./realestate";
import { instrumentLogo } from "./logos";
import { missedActions, type CorpEvents, type MissedAction } from "./corporate-actions";
import { occurrences, ruleMonthly, rulePaces } from "./recurring";
import { DEFAULT_SUMMARY_SCHEDULE, parseSummarySchedule, type MarketSummary, type SummarySchedule } from "./market-summary";
import { cleanPersona, type Persona } from "./persona";
import { cleanBudget, expenseRows, type Budget, type ExpenseInput } from "./expenses";
import { incomePlan, type IncomePlan } from "./income";

export { ASSET_TYPES, MANUAL_SOURCE } from "./types";
export { ruleMonthly } from "./recurring";
export type { AssetType, CardCharge, Debt, DebtPayment, Expense, Goal, GoalContribution, Instrument, LivePayload, Payload, PriceSource, Property, PropertyComp, PropertyIndexPoint, RecurringRule, Saving, Subscription, Tx } from "./types";

/** Set by `bindD1`, for callers that have no Cloudflare context to read. */
let boundDb: D1Database | null = null;

/**
 * Hand this module a D1 binding directly.
 *
 * `getCloudflareContext()` reads a global that the adapter publishes while handling a
 * *fetch* invocation. A Cron Trigger is not one: `scheduled` never passes through the
 * adapter, so the global is unset and every query below throws before the cron can do
 * anything at all. The scheduled handler has `env` in hand, so it just says so.
 *
 * (Not named `useD1`: the React Compiler lint reads a `use` prefix as a hook.)
 */
export function bindD1(binding: D1Database) {
  boundDb = binding;
}

/** The D1 binding declared in wrangler.jsonc. */
function db(): D1Database {
  return boundDb ?? getCloudflareContext().env.DB;
}

type Bind = string | number | boolean | null;

/**
 * A better-sqlite3-shaped wrapper over a D1 prepared statement, so the call sites below read
 * the way they always did apart from the `await`. `first()` returns `null` on a miss where
 * better-sqlite3 returned `undefined`; normalised here so callers can keep using `?.` and
 * `if (!row)` without caring which engine they're on.
 */
function q(sql: string) {
  const stmt = (args: Bind[]) => (args.length ? db().prepare(sql).bind(...args) : db().prepare(sql));
  return {
    async get<T>(...args: Bind[]): Promise<T | undefined> {
      return ((await stmt(args).first()) as T | null) ?? undefined;
    },
    async all<T>(...args: Bind[]): Promise<T[]> {
      return (await stmt(args).all<T>()).results;
    },
    /** Resolves to D1's `meta` — `changes` and `last_row_id` live there. */
    async run(...args: Bind[]) {
      return (await stmt(args).run()).meta;
    },
    /** The raw statement, for feeding `db().batch([...])`. */
    bound(...args: Bind[]) {
      return stmt(args);
    },
  };
}

/** Decimal places a holding's unit count is kept to. Eight covers a satoshi (1e-8) — the
 *  finest unit anything here is quoted in — while sitting far above the ~1e-13 noise that
 *  double addition introduces, so rounding here can only remove error, never real data. */
const UNIT_DP = 8;

/** Normalise a unit count on the way in, so every path that writes `quantity` — hand-typed
 *  or accumulated — lands on the same grid and the invariant holds for the whole column. */
function roundUnits(v: number | null): number | null {
  if (v == null) return null;
  const f = 10 ** UNIT_DP;
  return Math.round(v * f) / f;
}

/** The calendar this app keeps its books in. Stated outright rather than taken from the
 *  runtime, because the runtime has no useful answer: workerd has no local timezone (its
 *  `Date` is UTC, and wrangler's `vars.TZ` does not change that — it is a plain env var),
 *  while `pnpm dev` picks up whatever the developer's machine is set to. */
export const APP_TIMEZONE = "Asia/Ho_Chi_Minh";

/** en-CA formats as YYYY-MM-DD, so no reassembly is needed. Built once — constructing an
 *  Intl formatter is expensive relative to how often `todayIso` is called. */
const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today, in the user's timezone — the day boundary every stored date is keyed to.
 *
 *  This used to read local time, which in production meant UTC: for the first seven hours
 *  of every Vietnamese day the dashboard's "today" was actually yesterday, and the
 *  five-minute price cron stamped that morning's price into `price_history` over
 *  *yesterday's* settled close, moving a day's P&L onto the wrong day. */
export function todayIso(): string {
  return dayFormatter.format(new Date());
}

/**
 * The instant a request is being rendered at.
 *
 * Exists so a server page can fix one timestamp and hand it to the client components below
 * it, instead of each of them reading its own clock. Interest on deposits and debts accrues
 * by the second, so a client component that calls `new Date()` during render computes a
 * figure a rounding step away from the server's and React reports a hydration mismatch.
 * `buildGoalWorld` has always done this for `GoalWorld.nowMs`; Savings and Debts now do too.
 *
 * It lives here rather than being inlined in the page because the React Compiler's
 * `react-hooks/purity` rule — correctly — refuses a `Date.now()` call during a component's
 * render. Reading the clock is a data concern, and this module is where the other one
 * (`todayIso`) already lives.
 */
export function nowMs(): number {
  return Date.now();
}

function nowIso(): string {
  return new Date().toISOString().slice(0, 19);
}

// ---------- transactions ----------

/** Roll a signed unit delta into a holding's running total. `quantity` is already
 *  signed (a sale is negative), so a buy grows the holding and a sell shrinks it.
 *  COALESCE lets a brand-new holding start accumulating from a null quantity.
 *
 *  Rounded on every write, because this is a *running* total in IEEE-754 doubles and the
 *  error compounds: 1237.9 + 26.45 is 1264.3500000000001, and the next buy builds on that.
 *  Valuation never noticed (it rounds to whole VND), but the noise is stored, so it leaked
 *  into anything showing units — including the edit form, which would then save it back. */
async function adjustHoldingQuantity(instrument: string, delta: number) {
  if (delta === 0) return;
  await q(
    `UPDATE instruments SET quantity = ROUND(COALESCE(quantity, 0) + ?, ${UNIT_DP}), updated_at=? WHERE name=?`,
  ).run(delta, nowIso(), instrument.trim());
}

export async function addTransaction(
  date: string, assetType: string, instrument: string,
  amount: number, quantity: number | null = null, note: string | null = null,
) {
  await q(
    "INSERT INTO transactions(date, asset_type, instrument, amount, quantity, note) VALUES (?,?,?,?,?,?)",
  ).run(date, assetType, instrument.trim(), Math.round(amount), quantity, note);
  await ensureInstrument(instrument.trim(), assetType);
  if (quantity != null) await adjustHoldingQuantity(instrument, quantity);
  await bumpHistory(); // `invested` shifts on every past day from this date on
}

export async function updateTransaction(
  id: number, date: string, assetType: string, instrument: string,
  amount: number, quantity: number | null, note: string | null,
) {
  // Read the prior row first so we can move units between holdings and net the delta.
  const prev = await getTransaction(id);
  await q(
    "UPDATE transactions SET date=?, asset_type=?, instrument=?, amount=?, quantity=?, note=? WHERE id=?",
  ).run(date, assetType, instrument.trim(), Math.round(amount), quantity, note, id);
  await ensureInstrument(instrument.trim(), assetType);
  if (prev) {
    const sameHolding = prev.instrument.trim() === instrument.trim();
    if (sameHolding) {
      await adjustHoldingQuantity(instrument, (quantity ?? 0) - (prev.quantity ?? 0));
    } else {
      // Instrument changed: pull the old units out of the old holding, add to the new.
      if (prev.quantity != null) await adjustHoldingQuantity(prev.instrument, -prev.quantity);
      if (quantity != null) await adjustHoldingQuantity(instrument, quantity);
    }
  }
  await bumpHistory();
}

export async function deleteTransaction(id: number) {
  const tx = await getTransaction(id);
  await q("DELETE FROM transactions WHERE id=?").run(id);
  if (tx?.quantity != null) await adjustHoldingQuantity(tx.instrument, -tx.quantity);
  await bumpHistory();
}

/**
 * Bulk `deleteTransaction`, in one batch: the rows go and each holding gives back the units
 * they added (netted per holding), so a holding's quantity can never be left counting units
 * from a row that no longer exists. Returns how many rows were found and deleted.
 */
export async function deleteTransactions(ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  // D1 binds at most 100 parameters a statement, so read the rows in chunks.
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += 90) chunks.push(ids.slice(i, i + 90));
  const rows = (await Promise.all(
    chunks.map((c) => q(`SELECT * FROM transactions WHERE id IN (${c.map(() => "?").join(",")})`).all<Tx>(...c)),
  )).flat();
  if (!rows.length) return 0;
  const units = new Map<string, number>();
  for (const t of rows)
    if (t.quantity != null) units.set(t.instrument.trim(), (units.get(t.instrument.trim()) ?? 0) - t.quantity);
  const del = q("DELETE FROM transactions WHERE id=?");
  const adjust = q(
    `UPDATE instruments SET quantity = ROUND(COALESCE(quantity, 0) + ?, ${UNIT_DP}), updated_at=? WHERE name=?`,
  );
  const at = nowIso();
  await db().batch([
    ...rows.map((t) => del.bound(t.id)),
    ...[...units].filter(([, d]) => d !== 0).map(([name, d]) => adjust.bound(d, at, name)),
  ]);
  await bumpHistory();
  return rows.length;
}

export async function getTransaction(id: number): Promise<Tx | undefined> {
  return q("SELECT * FROM transactions WHERE id=?").get<Tx>(id);
}

export async function allTransactions(): Promise<Tx[]> {
  return q("SELECT * FROM transactions ORDER BY date DESC, id DESC").all<Tx>();
}

// ---------- savings (term deposits) ----------

/**
 * Deposits still at the bank. Withdrawn (archived) ones only when you ask, as `listDebts`
 * treats settled debts: net worth, goals and the forecast then can't count money you've
 * taken out. Callers that read history (the Savings page, the streak) pass `true`.
 */
export async function listSavings(includeArchived = false): Promise<Saving[]> {
  const where = includeArchived ? "" : "WHERE archived_date IS NULL";
  const [rows, moves] = await Promise.all([
    q(`SELECT * FROM savings ${where} ORDER BY start_date DESC, id DESC`).all<Omit<Saving, "movements">>(),
    q("SELECT * FROM saving_movements ORDER BY date, id").all<SavingMovement>(),
  ]);
  return withMovements(rows, moves);
}

function withMovements(rows: Omit<Saving, "movements">[], moves: SavingMovement[]): Saving[] {
  const by = new Map<number, SavingMovement[]>();
  for (const m of moves) by.set(m.saving_id, [...(by.get(m.saving_id) ?? []), m]);
  return rows.map((r) => ({ ...r, movements: by.get(r.id) ?? [] }));
}

export async function addSavingMovement(savingId: number, date: string, amount: number, note: string | null) {
  await q("INSERT INTO saving_movements(saving_id, date, amount, note) VALUES (?,?,?,?)")
    .run(savingId, date, Math.round(amount), note);
}

export async function deleteSavingMovement(id: number) {
  await q("DELETE FROM saving_movements WHERE id=?").run(id);
}

/** Archive a withdrawn deposit as of `date` (today by default), or restore it. */
export async function setSavingArchived(id: number, archived: boolean, date = todayIso()) {
  await q("UPDATE savings SET archived_date=? WHERE id=?").run(archived ? date : null, id);
}

export async function getSaving(id: number): Promise<Saving | undefined> {
  const [row, moves] = await Promise.all([
    q("SELECT * FROM savings WHERE id=?").get<Omit<Saving, "movements">>(id),
    q("SELECT * FROM saving_movements WHERE saving_id=? ORDER BY date, id").all<SavingMovement>(id),
  ]);
  return row && withMovements([row], moves)[0];
}

export async function addSaving(
  bank: string | null, principal: number, rate: number, startDate: string,
  term: number, termUnit: string, interestType: string, goalId: number | null = null,
  note: string | null = null, rolledFrom: number | null = null, autoRollover = false,
) {
  await q(
    "INSERT INTO savings(bank, principal, rate, start_date, term_months, term_unit, interest_type, goal_id, note, rolled_from, auto_rollover) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
  ).run(bank, Math.round(principal), rate, startDate, Math.round(term), termUnit, interestType, goalId, note, rolledFrom, autoRollover ? 1 : 0);
}

export async function updateSaving(
  id: number, bank: string | null, principal: number, rate: number, startDate: string,
  term: number, termUnit: string, interestType: string, goalId: number | null, note: string | null,
  rolledFrom: number | null, autoRollover: boolean,
) {
  await q(
    "UPDATE savings SET bank=?, principal=?, rate=?, start_date=?, term_months=?, term_unit=?, interest_type=?, goal_id=?, note=?, rolled_from=?, auto_rollover=? WHERE id=?",
  ).run(bank, Math.round(principal), rate, startDate, Math.round(term), termUnit, interestType, goalId, note, rolledFrom, autoRollover ? 1 : 0, id);
}

/**
 * Renew every matured deposit set to auto-rollover: a new deposit of its whole payout on the
 * same terms, dated the day it matured, and the old one archived that day — what the deposit
 * form does for a manual rollover, so the streak and net worth read it the same way.
 *
 * Each statement pair is guarded on the old deposit still being open, and a batch is atomic,
 * so two page loads racing here roll a deposit once. A deposit left matured for several terms
 * renews once per pass; the passes are capped, and the next load carries on from there.
 * A deposit that already has its renewal is left alone: restoring one from the archive would
 * otherwise open a second.
 */
export async function materializeRollovers(): Promise<number> {
  const today = todayIso();
  let rolled = 0;
  for (let pass = 0; pass < 24; pass++) {
    const due = (await q(
      `SELECT * FROM savings s WHERE auto_rollover=1 AND archived_date IS NULL
         AND NOT EXISTS (SELECT 1 FROM savings n WHERE n.rolled_from = s.id)`,
    ).all<Omit<Saving, "movements">>()).filter((s) => maturityDate(s) <= today);
    if (!due.length) break;
    const moves = await q(
      `SELECT * FROM saving_movements WHERE saving_id IN (${due.map(() => "?").join(",")}) ORDER BY date, id`,
    ).all<SavingMovement>(...due.map((s) => s.id));
    const open = q(
      `INSERT INTO savings(bank, principal, rate, start_date, term_months, term_unit, interest_type, goal_id, note, rolled_from, auto_rollover)
       SELECT ?,?,?,?,?,?,?,?,?,?,1 WHERE EXISTS (SELECT 1 FROM savings WHERE id=? AND archived_date IS NULL)`,
    );
    const close = q("UPDATE savings SET archived_date=? WHERE id=? AND archived_date IS NULL");
    await db().batch(withMovements(due, moves).flatMap((s) => {
      const next = rolloverOf(s);
      return [
        open.bound(s.bank, next.principal, s.rate, next.start_date, s.term_months, s.term_unit,
          s.interest_type, s.goal_id, s.note, s.id, s.id),
        close.bound(next.start_date, s.id),
      ];
    }));
    rolled += due.length;
  }
  return rolled;
}

export async function deleteSaving(id: number) {
  // Batched so a deposit never loses its movements without losing itself too.
  await db().batch([
    q("DELETE FROM saving_movements WHERE saving_id=?").bound(id),
    q("DELETE FROM savings WHERE id=?").bound(id),
  ]);
}

/** Bulk archive / restore. Only rows whose state changes are touched, so a deposit already
 *  archived (a rollover's, dated the day the new one started) keeps its date. */
export async function setSavingsArchived(ids: number[], archived: boolean, date = todayIso()) {
  if (!ids.length) return;
  const stmt = archived
    ? q("UPDATE savings SET archived_date=? WHERE id=? AND archived_date IS NULL")
    : q("UPDATE savings SET archived_date=NULL WHERE id=? AND archived_date IS NOT NULL");
  await db().batch(ids.map((id) => (archived ? stmt.bound(date, id) : stmt.bound(id))));
}

/** Earmark deposits for a sinking fund, or (null) release them. */
export async function setSavingsGoal(ids: number[], goalId: number | null) {
  if (!ids.length) return;
  const stmt = q("UPDATE savings SET goal_id=? WHERE id=?");
  await db().batch(ids.map((id) => stmt.bound(goalId, id)));
}

/** Bulk `deleteSaving`, in one batch: all of them go, movements included, or none do. */
export async function deleteSavings(ids: number[]) {
  if (!ids.length) return;
  const moves = q("DELETE FROM saving_movements WHERE saving_id=?");
  const rows = q("DELETE FROM savings WHERE id=?");
  await db().batch(ids.flatMap((id) => [moves.bound(id), rows.bound(id)]));
}

// ---------- debts (loans) ----------

/**
 * Debts you still owe. Settled ones are excluded unless you ask for them, exactly as
 * `listGoals` treats archived goals.
 *
 * The default is the important half. A settled debt owes nothing, so net worth, the goal
 * projections and the search index are all right without knowing the column exists — and
 * a `fixed` loan, whose balance keeps accruing toward maturity however much you've repaid,
 * can't quietly climb back out of zero once you've closed it. The Debts page is the one
 * caller that passes `true`, because it has a place to show them.
 */
export async function listDebts(includeArchived = false): Promise<Debt[]> {
  const where = includeArchived ? "" : "WHERE archived = 0";
  return q(`SELECT * FROM debts ${where} ORDER BY start_date DESC, id DESC`).all<Debt>();
}

/**
 * Settle a debt, or reopen it. The date is stamped alongside the flag because the chart
 * needs to know where a settled debt's line ends — see `migrations/0005_*`. Reopening
 * clears it: the debt is live again and has no end.
 */
export async function setDebtArchived(id: number, archived: boolean) {
  await q("UPDATE debts SET archived=?, settled_date=? WHERE id=?")
    .run(archived ? 1 : 0, archived ? todayIso() : null, id);
}

/** Bulk `setDebtArchived`. Only rows whose state changes are touched, so a debt settled
 *  earlier keeps its `settled_date` — the day its line on the chart ends. */
export async function setDebtsArchived(ids: number[], archived: boolean) {
  if (!ids.length) return;
  const stmt = archived
    ? q("UPDATE debts SET archived=1, settled_date=? WHERE id=? AND archived=0")
    : q("UPDATE debts SET archived=0, settled_date=NULL WHERE id=? AND archived=1");
  const today = todayIso();
  await db().batch(ids.map((id) => (archived ? stmt.bound(today, id) : stmt.bound(id))));
}

/** Bulk `deleteDebt`, in one batch: all of them go, payments and charges included, or none do. */
export async function deleteDebts(ids: number[]) {
  if (!ids.length) return;
  const pays = q("DELETE FROM debt_payments WHERE debt_id=?");
  const charges = q("DELETE FROM card_charges WHERE debt_id=?");
  const rows = q("DELETE FROM debts WHERE id=?");
  await db().batch(ids.flatMap((id) => [pays.bound(id), charges.bound(id), rows.bound(id)]));
}

export async function getDebt(id: number): Promise<Debt | undefined> {
  return q("SELECT * FROM debts WHERE id=?").get<Debt>(id);
}

const roundOrNull = (n: number | null) => (n == null ? null : Math.round(n));

export async function addDebt(
  lender: string | null, principal: number, rate: number, startDate: string,
  termMonths: number, interestType: string, kind: string,
  monthlyPayment: number | null, note: string | null, isExpense: boolean,
) {
  await q(
    "INSERT INTO debts(lender, principal, rate, start_date, term_months, interest_type, kind, monthly_payment, note, is_expense) VALUES (?,?,?,?,?,?,?,?,?,?)",
  ).run(lender, Math.round(principal), rate, startDate, Math.round(termMonths), interestType, kind,
    roundOrNull(monthlyPayment), note, isExpense ? 1 : 0);
}

/** `credit_limit` and `statement_day` aren't asked for any more, so what an older card holds is left alone. */
export async function updateDebt(
  id: number, lender: string | null, principal: number, rate: number, startDate: string,
  termMonths: number, interestType: string, kind: string,
  monthlyPayment: number | null, note: string | null, isExpense: boolean,
) {
  await q(
    "UPDATE debts SET lender=?, principal=?, rate=?, start_date=?, term_months=?, interest_type=?, kind=?, monthly_payment=?, note=?, is_expense=? WHERE id=?",
  ).run(lender, Math.round(principal), rate, startDate, Math.round(termMonths), interestType, kind,
    roundOrNull(monthlyPayment), note, isExpense ? 1 : 0, id);
}

export async function deleteDebt(id: number) {
  // Batched so a debt can never lose its payments or charges without losing itself too.
  await db().batch([
    q("DELETE FROM debt_payments WHERE debt_id=?").bound(id),
    q("DELETE FROM card_charges WHERE debt_id=?").bound(id),
    q("DELETE FROM debts WHERE id=?").bound(id),
  ]);
}

export async function listDebtPayments(debtId?: number): Promise<DebtPayment[]> {
  if (debtId != null)
    return q("SELECT * FROM debt_payments WHERE debt_id=? ORDER BY date, id").all<DebtPayment>(debtId);
  return q("SELECT * FROM debt_payments ORDER BY date, id").all<DebtPayment>();
}

export async function addDebtPayment(debtId: number, date: string, amount: number, note: string | null = null) {
  await q("INSERT INTO debt_payments(debt_id, date, amount, note) VALUES (?,?,?,?)")
    .run(debtId, date, Math.round(amount), note);
}

export async function updateDebtPayment(
  id: number, date: string, amount: number, note: string | null = null,
): Promise<boolean> {
  const meta = await q("UPDATE debt_payments SET date=?, amount=?, note=? WHERE id=?")
    .run(date, Math.round(amount), note, id);
  return (meta.changes ?? 0) > 0;
}

export async function deleteDebtPayment(id: number) {
  await q("DELETE FROM debt_payments WHERE id=?").run(id);
}

// ---------- card charges (credit-card spending) ----------

/** Every card charge, or one card's, oldest first. See `CardCharge` for how they count. */
export async function listCardCharges(debtId?: number): Promise<CardCharge[]> {
  if (debtId != null)
    return q("SELECT * FROM card_charges WHERE debt_id=? ORDER BY date, id").all<CardCharge>(debtId);
  return q("SELECT * FROM card_charges ORDER BY date, id").all<CardCharge>();
}

export async function addCardCharge(debtId: number, date: string, amount: number, category: string, note: string | null = null) {
  await q("INSERT INTO card_charges(debt_id, date, amount, category, note) VALUES (?,?,?,?,?)")
    .run(debtId, date, Math.round(amount), category, note);
}

export async function updateCardCharge(
  id: number, date: string, amount: number, category: string, note: string | null = null,
): Promise<boolean> {
  const meta = await q("UPDATE card_charges SET date=?, amount=?, category=?, note=? WHERE id=?")
    .run(date, Math.round(amount), category, note, id);
  return (meta.changes ?? 0) > 0;
}

export async function deleteCardCharges(ids: number[]) {
  if (!ids.length) return;
  const del = q("DELETE FROM card_charges WHERE id=?");
  await db().batch(ids.map((id) => del.bound(id)));
}

// ---------- expenses ----------
// Stored in `cash_entries` with the app's sign (− is money out) and read back as positive
// amounts. The table was made for income too; a positive row is left alone and never read.

/** Everything typed on the Expenses page. What else counts there is added by `expenseRows`. */
export async function listExpenses(): Promise<Expense[]> {
  return q("SELECT id, date, time, -amount AS amount, category, note, photo_at, created_at FROM cash_entries WHERE amount < 0 ORDER BY date, id")
    .all<Expense>();
}

/** What the form gives: everything but the id and the photo, which is `setExpensePhoto`. */
export type ExpenseFields = Pick<Expense, "date" | "time" | "amount" | "category" | "note">;

/** Returns the new row's id. */
export async function addExpense(e: ExpenseFields): Promise<number> {
  const meta = await q("INSERT INTO cash_entries(date, time, amount, category, note) VALUES (?,?,?,?,?)")
    .run(e.date, e.time, -Math.round(e.amount), e.category, e.note);
  return meta.last_row_id;
}

export async function updateExpense(id: number, e: ExpenseFields): Promise<boolean> {
  const meta = await q("UPDATE cash_entries SET date=?, time=?, amount=?, category=?, note=? WHERE id=?")
    .run(e.date, e.time, -Math.round(e.amount), e.category, e.note, id);
  return (meta.changes ?? 0) > 0;
}

export async function deleteExpense(id: number) {
  await db().batch([
    q("DELETE FROM expense_photos WHERE entry_id=?").bound(id),
    q("DELETE FROM cash_entries WHERE id=?").bound(id),
  ]);
}

/** An expense's photo, as the data: URL it was stored as. */
export async function getExpensePhoto(id: number): Promise<string | undefined> {
  return (await q("SELECT data FROM expense_photos WHERE entry_id=?").get<{ data: string }>(id))?.data;
}

/** Store (a data: URL) or, with null, remove an expense's photo. `photo_at` moves with it. */
export async function setExpensePhoto(id: number, data: string | null) {
  await db().batch([
    data == null
      ? q("DELETE FROM expense_photos WHERE entry_id=?").bound(id)
      : q("INSERT INTO expense_photos(entry_id, data) VALUES (?,?) ON CONFLICT(entry_id) DO UPDATE SET data=excluded.data").bound(id, data),
    q("UPDATE cash_entries SET photo_at=? WHERE id=?").bound(data == null ? null : nowIso(), id),
  ]);
}

/** Everything that counts as spending, for `expenseRows`. Cancelled plans and settled cards
 *  are included, since what they cost you was still spent. */
export async function expenseInput(): Promise<ExpenseInput> {
  const [expenses, charges, subscriptions, debts, payments] = await Promise.all([
    listExpenses(), listCardCharges(), listSubscriptions(true), listDebts(true), listDebtPayments(),
  ]);
  return { expenses, charges, subscriptions, debts, payments };
}

const BUDGET_KEY = "cash_budget";

export async function getBudget(): Promise<Budget> {
  try {
    return cleanBudget(JSON.parse((await metaGet(BUDGET_KEY)) ?? "null"));
  } catch {
    return cleanBudget(null);
  }
}

export async function setBudget(budget: Budget) {
  await metaSet(BUDGET_KEY, JSON.stringify(cleanBudget(budget)));
}

const INCOME_KEY = "monthly_income";

/** What you take home in a month, in ₫; null removes it. */
export async function setMonthlyIncome(amount: number | null) {
  if (amount == null) await q("DELETE FROM meta WHERE key=?").run(INCOME_KEY);
  else await metaSet(INCOME_KEY, String(Math.round(amount)));
}

/** Where that goes: spending, debts and the active rules, and what's left (`lib/income.ts`). */
export async function getIncomePlan(): Promise<IncomePlan> {
  const [saved, input, budget, rules] = await Promise.all([metaGet(INCOME_KEY), expenseInput(), getBudget(), listRecurring()]);
  const today = todayIso();
  return incomePlan({ ...input, income: Number(saved) || null, budget, rules, rows: expenseRows(input, today) }, today);
}

// ---------- subscriptions (recurring charges) ----------

/**
 * Everything you're subscribed to. Cancelled plans are excluded unless you ask for them —
 * the same default `listDebts` and `listGoals` take.
 *
 * The default is what keeps a cancelled plan out of the ₫/month figure without every caller
 * remembering to filter. The Subscriptions page passes `true`, because it's the one place
 * with somewhere to show them: a cancelled plan still holds what it cost you while it ran.
 */
export async function listSubscriptions(includeCancelled = false): Promise<Subscription[]> {
  const where = includeCancelled ? "" : "WHERE cancelled_date IS NULL";
  return q(`SELECT * FROM subscriptions ${where} ORDER BY name`).all<Subscription>();
}

export async function getSubscription(id: number): Promise<Subscription | undefined> {
  return q("SELECT * FROM subscriptions WHERE id=?").get<Subscription>(id);
}

export async function addSubscription(
  name: string, amount: number, cycle: string, startDate: string,
  category: string, paymentMethod: string | null, note: string | null = null,
) {
  await q(
    "INSERT INTO subscriptions(name, amount, cycle, start_date, category, payment_method, note) VALUES (?,?,?,?,?,?,?)",
  ).run(name.trim(), Math.round(amount), cycle, startDate, category, paymentMethod, note);
}

export async function updateSubscription(
  id: number, name: string, amount: number, cycle: string, startDate: string,
  category: string, paymentMethod: string | null, note: string | null,
) {
  await q(
    "UPDATE subscriptions SET name=?, amount=?, cycle=?, start_date=?, category=?, payment_method=?, note=? WHERE id=?",
  ).run(name.trim(), Math.round(amount), cycle, startDate, category, paymentMethod, note, id);
}

/** Stop a plan billing as of today, or start it again. The date is the whole state: clearing
 *  it puts the plan straight back on its original schedule, which is what reviving a
 *  subscription you re-subscribed to actually means. */
export async function setSubscriptionCancelled(id: number, cancelled: boolean) {
  await q("UPDATE subscriptions SET cancelled_date=? WHERE id=?")
    .run(cancelled ? todayIso() : null, id);
}

export async function deleteSubscription(id: number) {
  await q("DELETE FROM subscriptions WHERE id=?").run(id);
}

/** Bulk `setSubscriptionCancelled`. Only rows whose state changes are touched, so a plan
 *  cancelled earlier keeps the date it stopped billing. */
export async function setSubscriptionsCancelled(ids: number[], cancelled: boolean) {
  if (!ids.length) return;
  const stmt = cancelled
    ? q("UPDATE subscriptions SET cancelled_date=? WHERE id=? AND cancelled_date IS NULL")
    : q("UPDATE subscriptions SET cancelled_date=NULL WHERE id=? AND cancelled_date IS NOT NULL");
  const today = todayIso();
  await db().batch(ids.map((id) => (cancelled ? stmt.bound(today, id) : stmt.bound(id))));
}

export async function deleteSubscriptions(ids: number[]) {
  if (!ids.length) return;
  const stmt = q("DELETE FROM subscriptions WHERE id=?");
  await db().batch(ids.map((id) => stmt.bound(id)));
}

// ---------- real estate (land valuation — maths in lib/realestate.ts) ----------

export async function listProperties(): Promise<Property[]> {
  return q("SELECT * FROM properties ORDER BY instrument").all<Property>();
}

export async function getProperty(instrument: string): Promise<Property | undefined> {
  return q("SELECT * FROM properties WHERE instrument=?").get<Property>(instrument);
}

export async function saveProperty(
  instrument: string, lat: number, lng: number, areaM2: number,
  landUse: string, access: string, radiusKm: number, note: string | null,
) {
  await q(
    `INSERT INTO properties(instrument, lat, lng, area_m2, land_use, access, radius_km, note) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(instrument) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, area_m2=excluded.area_m2,
       land_use=excluded.land_use, access=excluded.access, radius_km=excluded.radius_km,
       note=excluded.note`,
  ).run(instrument, lat, lng, areaM2, landUse, access, radiusKm, note);
}

/** Forget where a plot is, with its index. The holding, its value and its valuation history
 *  stay — those are about what you own, not where it is — and so do its comps: they're still
 *  this plot's, and count again once it's placed. */
export async function deleteProperty(instrument: string) {
  await db().batch([
    q("DELETE FROM properties WHERE instrument=?").bound(instrument),
    q("DELETE FROM property_index WHERE instrument=?").bound(instrument),
  ]);
}

/** One plot's comps, or every plot's when no name is given (for the pages that value
 *  several plots at once, which then group them by `instrument`). */
export async function listComps(instrument?: string): Promise<PropertyComp[]> {
  return instrument
    ? q("SELECT * FROM property_comps WHERE instrument=? ORDER BY date DESC, id DESC").all<PropertyComp>(instrument)
    : q("SELECT * FROM property_comps ORDER BY date DESC, id DESC").all<PropertyComp>();
}

export async function getComp(id: number): Promise<PropertyComp | undefined> {
  return q("SELECT * FROM property_comps WHERE id=?").get<PropertyComp>(id);
}

const INSERT_COMP =
  "INSERT INTO property_comps(lat, lng, area_m2, price, date, kind, land_use, access, label, source, note, instrument) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)";

function compArgs(c: CompInput, instrument: string): Bind[] {
  return [
    c.lat, c.lng, c.area_m2, Math.round(c.price), c.date, c.kind, c.land_use, c.access,
    c.label, c.source, c.note, instrument,
  ];
}

export async function addComp(instrument: string, c: CompInput) {
  await q(INSERT_COMP).run(...compArgs(c, instrument));
}

/** Several comps for one plot in one round trip — an import of listings, typically. */
export async function addComps(instrument: string, list: CompInput[]) {
  if (list.length === 0) return;
  const stmt = q(INSERT_COMP);
  await db().batch(list.map((c) => stmt.bound(...compArgs(c, instrument))));
}

/** A price refresh's results in one round trip. A listing still up takes its current ask
 *  and area, re-dated to today — it's being asked today — and is marked listed again. One
 *  found gone keeps its row and last ask, stamped with the first day it was missed. */
export async function applyCompRefresh(
  listed: { id: number; price: number; area_m2: number; date: string }[],
  gone: { id: number; date: string }[],
) {
  const up = q("UPDATE property_comps SET price=?, area_m2=?, date=?, delisted_on=NULL WHERE id=?");
  const down = q("UPDATE property_comps SET delisted_on=COALESCE(delisted_on, ?) WHERE id=?");
  const stmts = [
    ...listed.map((l) => up.bound(l.price, l.area_m2, l.date, l.id)),
    ...gone.map((g) => down.bound(g.date, g.id)),
  ];
  if (stmts.length) await db().batch(stmts);
}

export async function updateComp(id: number, c: CompInput) {
  await q(
    "UPDATE property_comps SET lat=?, lng=?, area_m2=?, price=?, date=?, kind=?, land_use=?, access=?, label=?, source=?, note=? WHERE id=?",
  ).run(c.lat, c.lng, c.area_m2, Math.round(c.price), c.date, c.kind, c.land_use, c.access, c.label, c.source, c.note, id);
}

export async function deleteComp(id: number) {
  await q("DELETE FROM property_comps WHERE id=?").run(id);
}

/** Several of one plot's comps at once. `instrument` too, so an id can't reach another plot. */
export async function deleteComps(instrument: string, ids: number[]) {
  const del = q("DELETE FROM property_comps WHERE id=? AND instrument=?");
  if (ids.length) await db().batch(ids.map((id) => del.bound(id, instrument)));
}

export async function listPropertyIndex(instrument?: string): Promise<PropertyIndexPoint[]> {
  return instrument
    ? q("SELECT * FROM property_index WHERE instrument=? ORDER BY date").all<PropertyIndexPoint>(instrument)
    : q("SELECT * FROM property_index ORDER BY instrument, date").all<PropertyIndexPoint>();
}

/** One reading per date: a second one on the same day replaces the first. */
export async function savePropertyIndexPoint(instrument: string, date: string, level: number, source: string | null) {
  await q(
    "INSERT INTO property_index(instrument, date, level, source) VALUES (?,?,?,?) ON CONFLICT(instrument, date) DO UPDATE SET level=excluded.level, source=excluded.source",
  ).run(instrument, date, level, source);
}

export async function deletePropertyIndexPoint(instrument: string, date: string) {
  await q("DELETE FROM property_index WHERE instrument=? AND date=?").run(instrument, date);
}

export async function listValuations(): Promise<PropertyValuation[]> {
  return q("SELECT * FROM property_valuations ORDER BY instrument, date").all<PropertyValuation>();
}

/** Each manually-valued holding's dated values, oldest first — the steps `lib/pnl.ts`
 *  values a past day from. */
export async function valuationsByInstrument(): Promise<Record<string, [string, number][]>> {
  const out: Record<string, [string, number][]> = {};
  for (const v of await listValuations()) (out[v.instrument] ??= []).push([v.date, v.value]);
  return out;
}

/**
 * Book a value for a holding as of today.
 *
 * The first booking also records `previous` — the value it replaces — dated at the first
 * purchase, because that's what the holding was carried at until today. Without that row the
 * days before today would fall back to the first booking, which is the very back-dating this
 * table exists to stop. `manual_value` is set in the same batch, so today's figure and the
 * history can never disagree.
 */
export async function recordValuation(
  instrument: string, value: number, source: ValuationSource, previous: number | null,
) {
  const today = todayIso();
  const [existing, first] = await Promise.all([
    q("SELECT 1 FROM property_valuations WHERE instrument=? LIMIT 1").get(instrument),
    q("SELECT MIN(date) AS d FROM transactions WHERE instrument=?").get<{ d: string | null }>(instrument),
  ]);
  const v = Math.round(value);
  const stmts: D1PreparedStatement[] = [];
  if (!existing && previous != null && first?.d && first.d < today)
    stmts.push(q(
      "INSERT INTO property_valuations(instrument, date, value, source) VALUES (?,?,?,'initial') ON CONFLICT DO NOTHING",
    ).bound(instrument, first.d, Math.round(previous)));
  stmts.push(
    q(
      `INSERT INTO property_valuations(instrument, date, value, source) VALUES (?,?,?,?)
       ON CONFLICT(instrument, date) DO UPDATE SET value=excluded.value, source=excluded.source`,
    ).bound(instrument, today, v, source),
    q("UPDATE instruments SET manual_value=?, updated_at=? WHERE name=?").bound(v, nowIso(), instrument),
  );
  await db().batch(stmts);
  await bumpHistory();
}

/** Undo a booking: its row goes, and the holding falls back to the latest one left. */
export async function deleteValuation(instrument: string, date: string) {
  await db().batch([
    q("DELETE FROM property_valuations WHERE instrument=? AND date=?").bound(instrument, date),
    q(
      `UPDATE instruments SET updated_at=?, manual_value=(
         SELECT value FROM property_valuations WHERE instrument=? ORDER BY date DESC LIMIT 1)
       WHERE name=? AND EXISTS (SELECT 1 FROM property_valuations WHERE instrument=?)`,
    ).bound(nowIso(), instrument, instrument, instrument),
  ]);
  await bumpHistory();
}

/** What you paid for each Real Estate holding and when you started paying: the net of its
 *  transactions and the first one's date — the anchor a valuation shrinks toward. */
export async function realEstateAnchors(): Promise<Record<string, { cost: number; date: string }>> {
  const rows = await q(
    `SELECT t.instrument AS name, SUM(t.amount) AS cost, MIN(t.date) AS date
     FROM transactions t JOIN instruments i ON i.name = t.instrument
     WHERE i.asset_type = 'Real Estate' GROUP BY t.instrument`,
  ).all<{ name: string; cost: number; date: string }>();
  return Object.fromEntries(rows.map((r) => [r.name, { cost: r.cost, date: r.date }]));
}

/**
 * Every Real Estate holding that has a prediction, at its estimate beside its booked value.
 *
 * For the "predicted" figures on the dashboard and Investments, which sit *beside* the actual
 * ones and never replace them: net worth keeps counting only what you booked. The estimate's
 * middle, not its low end — booking is where the caution goes; this is the best guess.
 */
export async function realEstatePredictions(): Promise<PredictedHolding[]> {
  const [instruments, properties, comps, index, anchors] = await Promise.all([
    listInstruments(), listProperties(), listComps(), listPropertyIndex(), realEstateAnchors(),
  ]);
  const today = todayIso();
  return instruments.flatMap((inst) => {
    const property = properties.find((p) => p.instrument === inst.name);
    if (inst.asset_type !== "Real Estate" || inst.archived || !property) return [];
    const v = estimate(
      property, comps.filter((c) => c.instrument === inst.name),
      index.filter((p) => p.instrument === inst.name), anchors[inst.name] ?? null, today,
    );
    return hasPrediction(v) ? [{ name: inst.name, booked: holdingValue(inst), predicted: v.mid }] : [];
  });
}

// ---------- instruments ----------

export async function ensureInstrument(name: string, assetType: string) {
  await q(
    "INSERT INTO instruments(name, asset_type, updated_at) VALUES (?,?,?) ON CONFLICT(name) DO NOTHING",
  ).run(name, assetType, nowIso());
}

/** Create a managed holding. Returns false if one with that name already exists. */
export async function addInstrument(
  name: string, assetType: string, priceSource: string,
  symbol: string | null, quantity: number | null, manualValue: number | null,
): Promise<boolean> {
  const meta = await q(
    "INSERT INTO instruments(name, asset_type, price_source, symbol, quantity, manual_value, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(name) DO NOTHING",
  ).run(name.trim(), assetType, priceSource, symbol || null, roundUnits(quantity), manualValue, nowIso());
  return (meta.changes ?? 0) > 0;
}

export async function listInstruments(): Promise<Instrument[]> {
  return q("SELECT * FROM instruments ORDER BY asset_type, name").all<Instrument>();
}

export async function getInstrument(name: string): Promise<Instrument | undefined> {
  return q("SELECT * FROM instruments WHERE name=?").get<Instrument>(name);
}

export async function instrumentNames(): Promise<string[]> {
  const rows = await q("SELECT name FROM instruments ORDER BY name").all<{ name: string }>();
  return rows.map((r) => r.name);
}

/** Bumps the history stamp, because editing a holding moves days that are already settled.
 *  `quantity` is the reason: `buildDaily` anchors units to it through
 *  `offset = qtyNow - totalUnits`, so changing it re-prices *every* past day, not just
 *  today's. `manual_value` does the same for an untracked holding, and `asset_type` relabels
 *  its rows in the per-holding breakdown. Editing a share count by hand is how a stock
 *  dividend gets recorded (nothing models corporate actions), so this path runs whenever the
 *  chart most needs to be redrawn — and without the bump a dashboard already open keeps
 *  serving its cached series until `sweepRecentHistory` happens to bump within the half hour.
 *  Lives here rather than in the actions so `saveHoldings`' bulk edit is covered too. */
export async function updateInstrumentFields(
  name: string, assetType: string, priceSource: string,
  symbol: string | null, manualValue: number | null,
) {
  await q(
    "UPDATE instruments SET asset_type=?, price_source=?, symbol=?, manual_value=?, updated_at=? WHERE name=?",
  ).run(assetType, priceSource, symbol || null, manualValue, nowIso(), name);
  await bumpHistory();
}

/** Every column that holds a holding's name. Nothing in the schema links them to
 *  `instruments`, so a rename has to rewrite each one itself. */
const NAME_COLUMNS: [table: string, column: string][] = [
  ["instruments", "name"],
  ["transactions", "instrument"],
  ["recurring_rules", "instrument"],
  ["price_history", "instrument"],
  ["instrument_logos", "instrument"],
  ["properties", "instrument"],
  ["property_comps", "instrument"],
  ["property_comps", "auto_for"],
  ["property_index", "instrument"],
  ["property_valuations", "instrument"],
];

/** Rename a holding everywhere its name is the key, in one batch, so it lands whole or not
 *  at all. Also the two `meta` rows keyed by it: its dividend/split events, and the
 *  suggestions you dismissed (`name:kind:date`), or those would come back. */
export async function renameInstrument(from: string, to: string) {
  const { events, dismissed } = await corporateState();
  if (from in events) {
    events[to] = events[from];
    delete events[from];
  }
  const keys = [...dismissed].map((k) => (k.startsWith(`${from}:`) ? to + k.slice(from.length) : k));
  await db().batch([
    // `to` names no holding, so rows under it are leftovers of a deleted one, and would
    // collide with the ones moving in.
    ...ownRows(to),
    ...NAME_COLUMNS.map(([table, column]) =>
      q(`UPDATE ${table} SET ${column}=? WHERE ${column}=?`).bound(to, from)),
    q("INSERT OR REPLACE INTO meta(key, value) VALUES (?,?)").bound("corp_events", JSON.stringify(events)),
    q("INSERT OR REPLACE INTO meta(key, value) VALUES (?,?)").bound("corp_dismissed", JSON.stringify(keys)),
  ]);
  await bumpHistory();
}

/** Earmark a whole holding for a sinking fund, or release it (null). Nothing else about
 *  the holding changes: it stays in Investments, and only fills the fund. */
export async function setInstrumentGoal(name: string, goalId: number | null) {
  await q("UPDATE instruments SET goal_id=? WHERE name=?").run(goalId, name);
}

/** Hide a fully-sold holding from the active list without losing its transaction or
 *  P&L history. Reversible — net worth already ignores it since its value is 0. */
export async function setInstrumentArchived(name: string, archived: boolean) {
  await q("UPDATE instruments SET archived=?, updated_at=? WHERE name=?")
    .run(archived ? 1 : 0, nowIso(), name);
}

export async function updatePrice(name: string, price: number) {
  await q("UPDATE instruments SET last_price=?, last_price_at=? WHERE name=?")
    .run(price, nowIso(), name);
}

export function holdingValue(row: Instrument): number {
  if (row.quantity != null && row.last_price != null)
    return Math.round(row.quantity * row.last_price);
  return row.manual_value ?? 0;
}

/**
 * A holding no price could move — sold out, or put away and already worth nothing.
 *
 * Nothing on any screen changes when this one is repriced: the dashboard skips a
 * zero-value row outright (`livePayload`), and `buildDaily` stops emitting it the day
 * after the sale. Yet every five-minute tick still fetched a quote for it and the backfill
 * still pulled its whole daily series, for as long as the row existed.
 *
 * `quantity === 0` is the load-bearing test, and it is exact: value is `quantity ×
 * last_price`, so no price makes zero units worth anything. `quantity == null` is a
 * different thing entirely — units *unknown*, which is a fund awaiting confirmation or a
 * manually-valued holding — and must keep being priced.
 *
 * Archived alone is deliberately not enough. Archiving is a UI gesture ("hide this"), and
 * a holding you still own must keep its price up to date wherever you filed it, or net
 * worth drifts against a frozen `last_price` with nothing on screen to say so.
 */
export function isDormant(row: Instrument): boolean {
  return row.quantity === 0 || (row.archived === 1 && holdingValue(row) === 0);
}

/** True if any transaction or recurring rule references this holding. */
export async function instrumentInUse(name: string): Promise<boolean> {
  const [tx, rule] = await Promise.all([
    q("SELECT 1 FROM transactions WHERE instrument=? LIMIT 1").get(name),
    q("SELECT 1 FROM recurring_rules WHERE instrument=? LIMIT 1").get(name),
  ]);
  return Boolean(tx || rule);
}

/** Deletes everything kept under a holding's name but the holding itself, its transactions
 *  and its rules. */
function ownRows(name: string): D1PreparedStatement[] {
  return ["price_history", "instrument_logos", "properties", "property_comps", "property_index", "property_valuations"]
    .map((table) => q(`DELETE FROM ${table} WHERE instrument=?`).bound(name));
}

/** Delete a holding with no transactions or rules left (`instrumentInUse`), and what hangs
 *  off its name: left behind, another holding taking that name would inherit it. */
export async function deleteInstrument(name: string) {
  await db().batch([q("DELETE FROM instruments WHERE name=?").bound(name), ...ownRows(name)]);
}

/** An uploaded logo, as the data: URL it was stored as. */
export async function getInstrumentLogo(name: string): Promise<string | undefined> {
  const row = await q("SELECT data FROM instrument_logos WHERE instrument=?").get<{ data: string }>(name);
  return row?.data;
}

/** Store (a data: URL) or, with null, remove a holding's uploaded logo. `logo_at` moves
 *  either way, which is what changes the image's URL and so drops any cached copy. */
export async function setInstrumentLogo(name: string, data: string | null) {
  await db().batch(
    data == null
      ? [
          q("DELETE FROM instrument_logos WHERE instrument=?").bound(name),
          q("UPDATE instruments SET logo_at=NULL WHERE name=?").bound(name),
        ]
      : [
          q("INSERT INTO instrument_logos(instrument, data) VALUES (?,?) ON CONFLICT(instrument) DO UPDATE SET data=excluded.data").bound(name, data),
          q("UPDATE instruments SET logo_at=? WHERE name=?").bound(nowIso(), name),
        ],
  );
}

// ---------- recurring rules (auto-DCA) ----------

/** Everything a rule's form writes. A savings rule passes '' / `SAVINGS_RULE_TYPE` for the
 *  holding and null for `quantity`; a buy rule passes null for every deposit field. */
export type RuleWrite = Pick<
  RecurringRule,
  | "kind" | "instrument" | "asset_type" | "amount" | "quantity" | "freq" | "cron" | "start_date" | "note"
  | "saving_id" | "bank" | "rate" | "term" | "term_unit" | "interest_type" | "goal_id"
>;

const RULE_COLUMNS = [
  "kind", "instrument", "asset_type", "amount", "quantity", "freq", "cron", "start_date", "note",
  "saving_id", "bank", "rate", "term", "term_unit", "interest_type", "goal_id",
] as const;
// `recurring_rules.add_units` (migration 0028) is left in place, unused: a rule booking its
// own units at the latest price was a misreading. A fund run awaits its confirmed units.

function ruleArgs(r: RuleWrite): Bind[] {
  return RULE_COLUMNS.map((c) =>
    c === "instrument" ? r.instrument.trim() : c === "amount" ? Math.round(r.amount) : r[c]);
}

export async function addRecurring(r: RuleWrite) {
  await q(
    `INSERT INTO recurring_rules(${RULE_COLUMNS.join(", ")}) VALUES (${RULE_COLUMNS.map(() => "?").join(",")})`,
  ).run(...ruleArgs(r));
  if (r.kind === "buy") await ensureInstrument(r.instrument.trim(), r.asset_type);
}

/** Leaves `active` alone: a rule you paused stays paused through an edit. A top-up rule that
 *  paused itself at maturity is pointed at the next deposit here, then resumed. */
export async function updateRecurring(id: number, r: RuleWrite) {
  await q(
    `UPDATE recurring_rules SET ${RULE_COLUMNS.map((c) => `${c}=?`).join(", ")} WHERE id=?`,
  ).run(...ruleArgs(r), id);
  if (r.kind === "buy") await ensureInstrument(r.instrument.trim(), r.asset_type);
}

export async function listRecurring(): Promise<RecurringRule[]> {
  return q("SELECT * FROM recurring_rules ORDER BY active DESC, instrument").all<RecurringRule>();
}

/** Re-write the ₫ estimate of rules that buy by weight — `[id, amount]` pairs, one batch. */
export async function setRecurringAmounts(rows: [number, number][]) {
  if (!rows.length) return;
  const stmt = q("UPDATE recurring_rules SET amount=? WHERE id=?");
  await db().batch(rows.map(([id, amount]) => stmt.bound(Math.round(amount), id)));
}

/** What `last_run` becomes on resume, bound with `yesterdayIso()`: a pause skips the runs that
 *  fell in it, so a rule carries on from today (a run due today still books). It only moves
 *  forward, and a rule that wasn't paused keeps its own. */
const RESUMED_LAST_RUN = "CASE WHEN active=0 THEN MAX(COALESCE(last_run, ''), ?) ELSE last_run END";

function yesterdayIso(): string {
  const d = dateOf(todayIso());
  d.setDate(d.getDate() - 1);
  return isoOf(d);
}

export async function toggleRecurring(id: number) {
  await q(`UPDATE recurring_rules SET last_run = ${RESUMED_LAST_RUN}, active = 1 - active WHERE id=?`)
    .run(yesterdayIso(), id);
}

export async function deleteRecurring(id: number) {
  await q("DELETE FROM recurring_rules WHERE id=?").run(id);
}

/** Bulk pause / resume, in one batch. */
export async function setRecurringActive(ids: number[], active: boolean) {
  const stmt = active
    ? q(`UPDATE recurring_rules SET last_run = ${RESUMED_LAST_RUN}, active=1 WHERE id=?`)
    : q("UPDATE recurring_rules SET active=0 WHERE id=?");
  await db().batch(ids.map((id) => (active ? stmt.bound(yesterdayIso(), id) : stmt.bound(id))));
}

/** Bulk delete, in one batch. What the rules already booked stays. */
export async function deleteRecurrings(ids: number[]) {
  const stmt = q("DELETE FROM recurring_rules WHERE id=?");
  await db().batch(ids.map((id) => stmt.bound(id)));
}

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dateOf(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** ₫ per unit the dealer sells `instrument` at right now — what a rule buying by weight
 *  pays. Null when its feed quotes no sell price or can't be reached. */
export async function sellPriceOf(instrument: string): Promise<number | null> {
  const inst = await getInstrument(instrument);
  const src = inst?.symbol ? await getPriceSource(inst.price_source) : undefined;
  if (!inst?.symbol || !src) return null;
  const { sellPrices } = await import("./prices"); // lazily: prices.ts imports this module
  try {
    return (await sellPrices(src))[inst.symbol] ?? null;
  } catch {
    return null;
  }
}

/** Insert due transactions (and deposits, for savings rules) for active rules. Idempotent;
 *  called on page load. */
export async function materializeRecurring(): Promise<number> {
  // Every page that books rule runs should also show deposits that renewed themselves.
  await materializeRollovers();
  const today = dateOf(todayIso());
  let inserted = 0;
  const rules = await q("SELECT * FROM recurring_rules WHERE active=1").all<RecurringRule>();
  for (const rule of rules) {
    const start = dateOf(rule.start_date);
    const after = rule.last_run ? dateOf(rule.last_run) : null;
    const due = [...occurrences(rule.freq, start, after, today, rule.cron)];
    if (!due.length) continue;
    if (rule.kind === "topup" || rule.kind === "deposit") {
      inserted += await materializeSavingsRule(rule, due.map(isoOf));
      continue;
    }
    // shortcut: a backfilled run is priced at today's sell price, as the board keeps no
    // history of it; fix the amount on the transaction if it matters.
    const sell = rule.quantity != null ? await sellPriceOf(rule.instrument) : null;
    // No price, no run: last_run stays put, so the next page load tries again.
    if (rule.quantity != null && sell == null) continue;
    inserted += await materializeBuyRule(rule, due.map(isoOf), sell);
  }
  return inserted;
}

/** True only while a rule's `last_run` is what this request read. Page loads run
 *  `materializeRecurring` concurrently, and D1 runs batches one after the other, so a second
 *  request that read the same `last_run` finds it already moved and books nothing. */
const RULE_UNCHANGED = "EXISTS (SELECT 1 FROM recurring_rules WHERE id=? AND last_run IS ?)";

/** Book a buy rule's due runs, the units they bring (a metal's) and the `last_run` that marks
 *  them done in one batch, so a run is booked once and never half-booked. */
async function materializeBuyRule(rule: RecurringRule, due: string[], sell: number | null): Promise<number> {
  const guard: Bind[] = [rule.id, rule.last_run];
  const name = rule.instrument.trim();
  const amount = Math.round(sell != null ? rule.quantity! * sell : rule.amount);
  const insert = q(
    `INSERT INTO transactions(date, asset_type, instrument, amount, quantity, note)
     SELECT ?,?,?,?,?,? WHERE ${RULE_UNCHANGED}`,
  );
  await ensureInstrument(name, rule.asset_type);
  const done = await db().batch([
    ...due.map((date) => insert.bound(date, rule.asset_type, name, amount, rule.quantity, rule.note ?? "Auto-DCA", ...guard)),
    ...(rule.quantity != null
      ? [q(
          `UPDATE instruments SET quantity = ROUND(COALESCE(quantity, 0) + ?, ${UNIT_DP}), updated_at=?
            WHERE name=? AND ${RULE_UNCHANGED}`,
        ).bound(rule.quantity * due.length, nowIso(), name, ...guard)]
      : []),
    q("UPDATE recurring_rules SET last_run=? WHERE id=? AND last_run IS ?").bound(due.at(-1)!, ...guard),
  ]);
  if (!done.at(-1)?.meta.changes) return 0; // another request booked these runs first
  await bumpHistory();
  return due.length;
}

/**
 * Book a savings rule's due runs, all in one batch with the `last_run` that marks them done.
 *
 * Every insert is guarded by `RULE_UNCHANGED`, so a run can't open the same deposit twice.
 * Returns how many rows it booked.
 */
async function materializeSavingsRule(rule: RecurringRule, due: string[]): Promise<number> {
  const guard: Bind[] = [rule.id, rule.last_run];
  const note = rule.note ?? (rule.kind === "deposit" ? "Auto-deposit" : "Auto top-up");
  let book = due;
  let stillRuns = true;
  let insert: (date: string) => D1PreparedStatement;

  if (rule.kind === "deposit") {
    const stmt = q(
      `INSERT INTO savings(bank, principal, rate, start_date, term_months, term_unit, interest_type, goal_id, note)
       SELECT ?,?,?,?,?,?,?,?,? WHERE ${RULE_UNCHANGED}`,
    );
    insert = (date) => stmt.bound(
      rule.bank, Math.round(rule.amount), rule.rate ?? 0, date, rule.term ?? 1,
      rule.term_unit ?? "month", rule.interest_type ?? "simple", rule.goal_id, note, ...guard,
    );
  } else {
    const deposit = rule.saving_id != null ? await getSaving(rule.saving_id) : undefined;
    if (!deposit) {
      // Deleted: nothing left to add to. Paused, not deleted, so the rule's row says so.
      await q("UPDATE recurring_rules SET active=0 WHERE id=?").run(rule.id);
      return 0;
    }
    // A deposit takes money from the day it opens until the day before it matures, and not
    // after you've closed it. A run outside that is passed over for good (it still moves
    // `last_run`), and one past the end means the deposit is done, so the rule stops.
    const ends = deposit.archived_date && deposit.archived_date < maturityDate(deposit)
      ? addDaysIso(deposit.archived_date, 1)
      : maturityDate(deposit);
    book = due.filter((d) => d >= deposit.start_date && d < ends);
    stillRuns = due.at(-1)! < ends && deposit.archived_date == null;
    const stmt = q(
      `INSERT INTO saving_movements(saving_id, date, amount, note) SELECT ?,?,?,? WHERE ${RULE_UNCHANGED}`,
    );
    insert = (date) => stmt.bound(deposit.id, date, Math.round(rule.amount), note, ...guard);
  }

  const done = await db().batch([
    ...book.map(insert),
    q("UPDATE recurring_rules SET last_run=?, active=? WHERE id=? AND last_run IS ?")
      .bound(due.at(-1)!, stillRuns ? 1 : 0, ...guard),
  ]);
  return done.at(-1)?.meta.changes ? book.length : 0;
}

export function ruleNextDue(rule: RecurringRule): string | null {
  const start = dateOf(rule.start_date);
  const after = rule.last_run ? dateOf(rule.last_run) : null;
  // Past eight years, the longest gap between two 29 Februaries.
  const horizon = new Date(Date.now() + 3000 * 86400000);
  for (const occ of occurrences(rule.freq, start, after, horizon, rule.cron)) return isoOf(occ);
  return null;
}

// ---------- pending fund units (T+1 / T+2 business days) ----------

// amount > 0 only: a sale isn't "awaiting units", and confirming one would
// add units to the holding rather than remove them.
const AWAITING_UNITS = "asset_type='Funds' AND quantity IS NULL AND amount > 0";

/** `AWAITING_UNITS` for a row already in hand. */
export function awaitingUnits(tx: Pick<Tx, "asset_type" | "quantity" | "amount">): boolean {
  return tx.asset_type === "Funds" && tx.quantity == null && tx.amount > 0;
}

/** How long a fund buy reads as "awaiting" (a T+2 confirmation, with room for a holiday)
 *  before it reads as plain missing units. */
const AWAITING_DAYS = 14;

function awaitingCutoff(days: number): string {
  return isoOf(new Date(Date.now() - days * 86400000));
}

export async function pendingFundUnits(days = AWAITING_DAYS): Promise<Tx[]> {
  return q(
    `SELECT * FROM transactions WHERE ${AWAITING_UNITS} AND date >= ? ORDER BY date DESC, id DESC`,
  ).all<Tx>(awaitingCutoff(days));
}

// ---------- buys read from a broker's receipt ----------

/** The day an instant falls on in the app's calendar. A Binance receipt is stamped in UTC,
 *  and a buy at 20:00 UTC is the next morning here. */
export function dayOfInstant(at: Date): string {
  return dayFormatter.format(at);
}

/**
 * The crypto holdings a receipt's ticker ("BTC") could mean, unarchived first. A holding
 * is named however you like and priced by a CoinGecko id ("bitcoin"), so the ticker is
 * matched against its name ("BTC", "Bitcoin (BTC)"), its symbol ("BTC", Yahoo's "BTC-USD")
 * and the ticker the symbol catalog gives that symbol (`symbol_catalog.detail` is
 * "BTC · #1" for CoinGecko). More than one hit is for the caller to refuse, not to guess.
 */
export async function cryptoHoldingsFor(ticker: string): Promise<Instrument[]> {
  const t = ticker.trim().toUpperCase();
  if (!t) return [];
  return q(
    `SELECT * FROM instruments i
      WHERE i.asset_type = 'Crypto' AND (
            UPPER(i.name) = ? OR UPPER(i.name) LIKE '%(' || ? || ')%'
         OR UPPER(i.symbol) = ? OR UPPER(i.symbol) LIKE ? || '-%'
         OR i.symbol IN (SELECT c.symbol FROM symbol_catalog c
                          WHERE c.source = i.price_source AND (c.detail = ? OR c.detail LIKE ? || ' ·%')))
      ORDER BY i.archived, i.name`,
  ).all<Instrument>(t, t, t, t, t, t);
}

export type ReceiptBuy = {
  /** `<source>:<the broker's transaction id>`, stored as `transactions.source_ref`. */
  ref: string;
  instrument: string;
  assetType: string;
  date: string;
  amount: number;
  quantity: number;
  note: string;
};

function shiftDay(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Book a buy read from a receipt, once, whichever way it is already known:
 *
 * - **duplicate**: a transaction already carries this `ref` — the same email read again.
 * - **matched**: a buy of this holding for exactly this amount, within a day of the receipt
 *   and not tied to a receipt yet, is already there: a recurring rule's run (with no units,
 *   or units priced at the latest close) or a buy you typed in. It takes the receipt's units
 *   and date, and the holding moves by the difference. Booking a second row instead would
 *   count the same 2,000,000 ₫ twice.
 * - **added**: otherwise, a new buy.
 *
 * The unique index on `source_ref` is the real guard: a second writer with the same ref
 * fails, and reads back as a duplicate.
 */
export async function bookReceiptBuy(b: ReceiptBuy): Promise<{ status: "duplicate" | "matched" | "added"; tx: Tx }> {
  const byRef = () => q("SELECT * FROM transactions WHERE source_ref=?").get<Tx>(b.ref);
  const amount = Math.round(b.amount);
  const quantity = roundUnits(b.quantity)!;
  const seen = await byRef();
  if (seen) return { status: "duplicate", tx: seen };

  try {
    const match = await q(
      `SELECT * FROM transactions
        WHERE instrument = ? AND amount = ? AND source_ref IS NULL AND date BETWEEN ? AND ?
        ORDER BY ABS(julianday(date) - julianday(?)), id
        LIMIT 1`,
    ).get<Tx>(b.instrument, amount, shiftDay(b.date, -1), shiftDay(b.date, 1), b.date);
    if (match) {
      const { changes } = await q(
        "UPDATE transactions SET date=?, quantity=?, source_ref=? WHERE id=? AND source_ref IS NULL",
      ).run(b.date, quantity, b.ref, match.id);
      if (changes) {
        await adjustHoldingQuantity(b.instrument, quantity - (match.quantity ?? 0));
        await bumpHistory();
        return { status: "matched", tx: { ...match, date: b.date, quantity, source_ref: b.ref } };
      }
    }
    const [ins] = await db().batch([
      q("INSERT INTO transactions(date, asset_type, instrument, amount, quantity, note, source_ref) VALUES (?,?,?,?,?,?,?)")
        .bound(b.date, b.assetType, b.instrument, amount, quantity, b.note, b.ref),
      q(`UPDATE instruments SET quantity = ROUND(COALESCE(quantity, 0) + ?, ${UNIT_DP}), updated_at=? WHERE name=?`)
        .bound(quantity, nowIso(), b.instrument),
    ]);
    await bumpHistory();
    return { status: "added", tx: (await getTransaction(Number(ins.meta.last_row_id)))! };
  } catch (e) {
    // Lost a race on the unique index: the other writer booked this very receipt.
    const won = await byRef();
    if (won) return { status: "duplicate", tx: won };
    throw e;
  }
}

/** A transaction with money and no unit count, carrying the close it is being priced at. */
export type MissingUnitsTx = Tx & { px_at: number | null };

/**
 * Buys and sells of a **priced**, non-fund holding that were recorded without a unit count.
 *
 * Nothing breaks on one — `buildDaily` divides the amount by that day's close and carries
 * on — but the units it invents are the close's, not your fill's, so the history drifts by
 * the spread and fees, and a metal's comes out at the buy-back price.
 *
 * Left out on purpose: **funds**, which have their own place — `pendingFundUnits`, for the
 * T+1/T+2 window only. An older fund buy without units is one whose units you carried into
 * the holding some other way (its quantity typed in, before only a transaction could move
 * it), and listing every one of them buried the rows that do need units. Also out: a
 * manually-valued holding (no units to have), a dividend or units adjustment (both carry a
 * `quantity` by shape, see `txKind`), and a zero-amount row.
 * `px_at` is that close — the figure the app is assuming now, offered as the estimate —
 * falling back to the earliest close for a row older than the series, as `priceAt` does.
 */
export async function missingUnitsTxs(): Promise<MissingUnitsTx[]> {
  return q(
    `SELECT t.*,
            COALESCE(
              (SELECT p.price FROM price_history p
                WHERE p.instrument = t.instrument AND p.date <= t.date
                ORDER BY p.date DESC LIMIT 1),
              (SELECT p.price FROM price_history p
                WHERE p.instrument = t.instrument
                ORDER BY p.date ASC LIMIT 1)) AS px_at
       FROM transactions t
       JOIN instruments i ON i.name = t.instrument
      WHERE t.quantity IS NULL AND t.amount <> 0 AND i.price_source <> ?
        AND t.asset_type <> 'Funds'
      ORDER BY t.date DESC, t.id DESC`,
  ).all<MissingUnitsTx>(MANUAL_SOURCE);
}

export function addBusinessDays(iso: string, n: number): Date {
  const d = dateOf(iso);
  let left = n;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) left -= 1;
  }
  return d;
}

/** Confirmation window: T+1 business day (before 2pm) to T+2 (after 2pm). */
export function expectedUnitsWindow(purchaseDate: string): [string, string] {
  return [isoOf(addBusinessDays(purchaseDate, 1)), isoOf(addBusinessDays(purchaseDate, 2))];
}

/** Give a transaction the units it was saved without, and add them to its holding: a
 *  holding's quantity only moves through a transaction, so these were never in it. For a new
 *  holding whose first buy was awaiting units, they are its first units. */
export async function setTransactionQuantity(id: number, quantity: number): Promise<boolean> {
  const tx = await getTransaction(id);
  if (!tx) return false;
  // Units are typed unsigned; a sale's leave the holding, so they're stored negative, the
  // way `signedTx` stores them.
  quantity = tx.amount < 0 ? -Math.abs(quantity) : Math.abs(quantity);
  // Only while still awaiting: a second confirmation of the same buy (a re-run of the Gmail
  // script, a double-clicked Save) must not add its units to the holding twice.
  const { changes } = await q("UPDATE transactions SET quantity=? WHERE id=? AND quantity IS NULL").run(quantity, id);
  if (!changes) return false;
  await adjustHoldingQuantity(tx.instrument, quantity);
  // Units, not amount — but `buildDaily` prices a holding by its units, so every day from
  // this transaction on is repriced.
  await bumpHistory();
  return true;
}

// ---------- price sources (user-defined price feeds) ----------

const PRICE_SOURCE_COLS =
  "key, label, kind, method, url, body, batch, rows_path, key_field, price_field, name_field, price_path, price_regex, history_strategy, price_multiplier, builtin, created_at";

export async function listPriceSources(): Promise<PriceSource[]> {
  return q(`SELECT ${PRICE_SOURCE_COLS} FROM price_sources ORDER BY builtin DESC, key`)
    .all<PriceSource>();
}

export async function getPriceSource(key: string): Promise<PriceSource | undefined> {
  return q(`SELECT ${PRICE_SOURCE_COLS} FROM price_sources WHERE key=?`).get<PriceSource>(key);
}

/** Upsert a price source. `builtin` is never changed on an existing row.
 *
 *  Was `@named` binding; D1 is positional only, so the VALUES list and the DO UPDATE list
 *  both re-bind the same values in order. Seventeen `?`s in VALUES, then fourteen more for the
 *  update (key and builtin are deliberately not re-set). */
export async function savePriceSource(s: Omit<PriceSource, "created_at">): Promise<void> {
  await q(
    `INSERT INTO price_sources
       (key, label, kind, method, url, body, batch, rows_path, key_field,
        price_field, name_field, price_path, price_regex, history_strategy, price_multiplier, builtin, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET
       label=?, kind=?, method=?, url=?, body=?, batch=?,
       rows_path=?, key_field=?, price_field=?, name_field=?,
       price_path=?, price_regex=?, history_strategy=?, price_multiplier=?`,
  ).run(
    s.key, s.label, s.kind, s.method, s.url, s.body, s.batch, s.rows_path, s.key_field,
    s.price_field, s.name_field, s.price_path, s.price_regex, s.history_strategy, s.price_multiplier, s.builtin, nowIso(),
    s.label, s.kind, s.method, s.url, s.body, s.batch,
    s.rows_path, s.key_field, s.price_field, s.name_field,
    s.price_path, s.price_regex, s.history_strategy, s.price_multiplier,
  );
}

/** True if any instrument currently uses this source key. */
export async function priceSourceInUse(key: string): Promise<boolean> {
  return Boolean(await q("SELECT 1 FROM instruments WHERE price_source=? LIMIT 1").get(key));
}

export async function deletePriceSource(key: string): Promise<void> {
  await db().batch([
    q("DELETE FROM price_sources WHERE key=?").bound(key),
    q("DELETE FROM symbol_catalog WHERE source=?").bound(key),
  ]);
}

// ---------- symbol catalog (what the holding form's Symbol field searches) ----------

/** D1 binds at most 100 parameters to a statement, and runs a bounded number per batch. */
const CATALOG_ROWS_PER_INSERT = 20; // × 5 columns
const CATALOG_KEYS_PER_DELETE = 90;
const STATEMENTS_PER_BATCH = 50;

export async function catalogSize(source: string): Promise<number> {
  return (await q("SELECT COUNT(*) n FROM symbol_catalog WHERE source=?").get<{ n: number }>(source))?.n ?? 0;
}

/**
 * Make `source`'s catalog exactly `rows`, in the feed's order, writing only what changed:
 * most rows are the same from one day to the next, and rewriting all of them daily would
 * spend D1 writes to change nothing.
 */
export async function replaceSymbolCatalog(source: string, rows: SymbolHit[]): Promise<void> {
  type Row = SymbolHit & { position: number };
  const have = await q("SELECT symbol, label, detail, position FROM symbol_catalog WHERE source=?").all<Row>(source);
  const old = new Map(have.map((r) => [r.symbol, r]));
  const keep = new Set(rows.map((r) => r.symbol));
  const changed: Row[] = rows
    .map((r, position) => ({ ...r, position }))
    .filter((r) => {
      const o = old.get(r.symbol);
      return !o || o.label !== r.label || o.detail !== r.detail || o.position !== r.position;
    });
  const gone = have.filter((r) => !keep.has(r.symbol)).map((r) => r.symbol);

  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < changed.length; i += CATALOG_ROWS_PER_INSERT) {
    const chunk = changed.slice(i, i + CATALOG_ROWS_PER_INSERT);
    stmts.push(
      q(`INSERT INTO symbol_catalog(source, symbol, label, detail, position) VALUES ${chunk.map(() => "(?,?,?,?,?)").join(",")}
         ON CONFLICT(source, symbol) DO UPDATE SET label=excluded.label, detail=excluded.detail, position=excluded.position`)
        .bound(...chunk.flatMap((r) => [source, r.symbol, r.label, r.detail, r.position])),
    );
  }
  for (let i = 0; i < gone.length; i += CATALOG_KEYS_PER_DELETE) {
    const chunk = gone.slice(i, i + CATALOG_KEYS_PER_DELETE);
    stmts.push(
      q(`DELETE FROM symbol_catalog WHERE source=? AND symbol IN (${chunk.map(() => "?").join(",")})`)
        .bound(source, ...chunk),
    );
  }
  for (let i = 0; i < stmts.length; i += STATEMENTS_PER_BATCH)
    await db().batch(stmts.slice(i, i + STATEMENTS_PER_BATCH));
}

/**
 * One page of `source`'s catalog matching `query` anywhere in the symbol, name or second
 * line, best first: the exact symbol, then symbols and names starting with it, then the
 * rest. Within a band, named rows lead (PNJ's SJC bar before its bare product codes), then
 * the feed's own order — market cap, for CoinGecko — so "bitcoin" outranks "bitcoin-cash".
 */
export async function searchSymbolCatalog(
  source: string, query: string, limit: number, offset: number,
): Promise<SymbolHit[]> {
  const exact = query.toLowerCase();
  const esc = exact.replace(/[\\%_]/g, (c) => `\\${c}`);
  const prefix = `${esc}%`;
  const anywhere = `%${esc}%`;
  return q(
    `SELECT symbol, label, detail FROM symbol_catalog
      WHERE source=? AND (symbol LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\')
      ORDER BY CASE
                 WHEN lower(symbol) = ? THEN 0
                 WHEN lower(symbol) LIKE ? ESCAPE '\\' OR lower(label) LIKE ? ESCAPE '\\' THEN 1
                 ELSE 2
               END, label IS NULL, position, symbol
      LIMIT ? OFFSET ?`,
  ).all<SymbolHit>(source, anywhere, anywhere, anywhere, exact, prefix, prefix, limit, offset);
}

// ---------- price history + meta ----------

export async function upsertPriceHistory(instrument: string, map: Record<string, number>) {
  const stmt = q("INSERT OR REPLACE INTO price_history(instrument, date, price) VALUES (?,?,?)");
  const rows = Object.entries(map).filter(([, price]) => price);
  if (!rows.length) return;
  // D1 caps how much one batch may carry, and a backfill can hand us years of daily closes.
  // Chunked so a long history lands as a few atomic batches rather than one oversized one.
  const CHUNK = 100;
  for (let i = 0; i < rows.length; i += CHUNK) {
    await db().batch(
      rows.slice(i, i + CHUNK).map(([date, price]) => stmt.bound(instrument, date, price)),
    );
  }
  // Only a *settled* day matters to the cached series. The five-minute price refresh stamps
  // today and nothing else, and the dashboard already keeps today fresh through `?today=1` —
  // bumping for that would expire the cache on every tick and buy nothing. The backfill and
  // the recent-days sweep both reach further back, and those do bump.
  if (rows.some(([date]) => date < todayIso())) await bumpHistory();
}

/**
 * Drop stored closes for specific dates.
 *
 * For a day whose bar a feed published but never settled — see the volume cross-check in
 * `fetchEntradeHistory`. There is no honest price to replace it with (the *other* feed's
 * figure is on another basis), and leaving the bad one in place is worse than having no
 * row at all: with no row the day resolves back to the last close actually struck, reads
 * as `partial` in the calendar, and the move lands on the day it belongs to once the feed
 * catches up. Always bumps the series cache — every date here is a settled day by
 * construction, so removing one always changes the reconstruction.
 */
export async function deletePriceHistory(instrument: string, dates: string[]) {
  if (!dates.length) return;
  const stmt = q("DELETE FROM price_history WHERE instrument=? AND date=?");
  await db().batch(dates.map((date) => stmt.bound(instrument, date)));
  await bumpHistory();
}

/** The transaction columns `lib/pnl.ts` reconstructs the daily series from. Exists because
 *  that module used to reach for the raw handle via `getDb()`, which no longer exists — the
 *  D1 binding is private to this file so every query stays somewhere it can be found. */
export async function pnlTransactions(): Promise<
  { date: string; instrument: string; amount: number; quantity: number | null }[]
> {
  // A fund purchase still awaiting its units is left out until confirmed: its units aren't in
  // `instruments.quantity` yet, so counting its amount booked the whole of it as a loss.
  return q(`SELECT date, instrument, amount, quantity FROM transactions WHERE NOT (${AWAITING_UNITS}) ORDER BY date, id`)
    .all<{ date: string; instrument: string; amount: number; quantity: number | null }>();
}

/**
 * Daily closes for `buildDaily`, trimmed to the span it can actually reach.
 *
 * A feed hands us its whole history — years of it for a fund — but the series starts at
 * your first transaction in that instrument, and `buildDaily` only ever prices a day where
 * `ds >= tr.first`. Every close before then is read, parsed and thrown away. On this
 * database that was **4,625 of 5,534 rows**, and the full-history endpoint was the single
 * largest consumer of D1 reads in the app.
 *
 * So each instrument starts at its *anchor*: the newest close on or before its first
 * transaction. Not the first transaction itself — `priceAt` resolves a date to the last
 * close at or before it, so on the opening day that anchor is the price, and dropping it
 * would silently reprice the first day (and the units bought on it) from a later close.
 * One row of slack, and the reconstruction is bit-for-bit what it was.
 *
 * `''` when an instrument has no close that old: history starting after the first
 * transaction keeps every row, matching `priceLookup`'s fall back to the earliest point.
 * Instruments with no transactions drop out entirely — `buildDaily` skips them anyway.
 *
 * Both halves are index seeks on the (instrument, date) primary key, not scans; check
 * `EXPLAIN QUERY PLAN` before changing the shape of this.
 */
export async function priceHistoryByInstrument(): Promise<Record<string, [string, number][]>> {
  const rows = await q(
    `WITH firsts AS (
       SELECT instrument, MIN(date) AS first_date FROM transactions GROUP BY instrument
     ), anchors AS (
       SELECT f.instrument,
              COALESCE((SELECT MAX(p.date) FROM price_history p
                         WHERE p.instrument = f.instrument AND p.date <= f.first_date), '') AS from_date
         FROM firsts f
     )
     SELECT ph.instrument, ph.date, ph.price
       FROM price_history ph
       JOIN anchors a ON a.instrument = ph.instrument
      WHERE ph.date >= a.from_date
      ORDER BY ph.instrument, ph.date`,
  ).all<{ instrument: string; date: string; price: number }>();
  const out: Record<string, [string, number][]> = {};
  for (const r of rows) (out[r.instrument] ??= []).push([r.date, r.price]);
  return out;
}

/** Last close of each whole calendar month in `[sinceIso, beforeIso)`, per named instrument.
 *
 *  Not `priceHistoryByInstrument`: that one starts each series at your first purchase, which is
 *  right for P&L but throws away the years of prices an instrument had before you bought it —
 *  and how volatile something is doesn't depend on when you bought it.
 *
 *  `price` rides along with `MAX(date)` as a bare column, which SQLite documents as taking the
 *  row the max came from. */
export async function monthEndCloses(
  instruments: string[], sinceIso: string, beforeIso: string,
): Promise<Record<string, [string, number][]>> {
  if (!instruments.length) return {};
  const holes = instruments.map(() => "?").join(",");
  const rows = await q(
    `SELECT instrument, MAX(date) AS date, price
       FROM price_history
      WHERE instrument IN (${holes}) AND date >= ? AND date < ?
      GROUP BY instrument, substr(date, 1, 7)
      ORDER BY instrument, date`,
  ).all<{ instrument: string; date: string; price: number }>(...instruments, sinceIso, beforeIso);
  const out: Record<string, [string, number][]> = {};
  for (const r of rows) (out[r.instrument] ??= []).push([r.date, r.price]);
  return out;
}

// ---------- the live point (see `buildLatest` in lib/pnl.ts) ----------
//
// The three queries below exist so today's P&L point can be computed without reading the
// whole of `transactions` and `price_history`. They are what `pnlTransactions` +
// `priceHistoryByInstrument` are to `buildDaily`, except that none of them is bounded by
// how many days of history the app has accumulated — which is the property that matters,
// since the dashboard re-asks for today's point on every live-price tick.

/** One row per instrument, rolling up everything `buildLatest` needs from `transactions`.
 *
 *  Conditional aggregation rather than a `WHERE date <= end`, because the two figures want
 *  different windows: `invested` must ignore a future-dated transaction (the day loop in
 *  `buildDaily` only consumes rows with `date <= ds`), while `first_date` is the true
 *  minimum over *all* rows — an instrument whose only transaction is in the future has not
 *  started yet and must value at zero, which a filtered MIN would hide. */
export interface TxRollup {
  instrument: string;
  /** SUM(amount) over rows dated on or before `end`. */
  invested: number;
  /** SUM(amount) over *every* row, future-dated included — the cost basis, which is not a
   *  function of today. Feeds `livePayload`, so a tick needs no extra query for it. */
  cost_all: number;
  /** MIN(date) over every row, future ones included. */
  first_date: string;
  /** SUM(amount) for rows dated exactly `end` — the day's contribution, netted out of P&L. */
  today_amount: number;
  /** Units bought today that state their own quantity. */
  today_qty: number;
  /** Amount bought today with no recorded quantity — units are `amount / price(end)`. */
  today_amount_unqty: number;
  /** Rows dated after `end`. Normally 0; non-zero means `buildLatest` must price them. */
  future_count: number;
}

export async function txRollup(endIso: string): Promise<TxRollup[]> {
  return q(
    `SELECT instrument,
            SUM(CASE WHEN date <= ?1 THEN amount ELSE 0 END)  AS invested,
            SUM(amount)                                        AS cost_all,
            MIN(date)                                          AS first_date,
            SUM(CASE WHEN date  = ?1 THEN amount ELSE 0 END)  AS today_amount,
            SUM(CASE WHEN date  = ?1 AND quantity IS NOT NULL
                     THEN quantity ELSE 0 END)                 AS today_qty,
            SUM(CASE WHEN date  = ?1 AND quantity IS NULL
                     THEN amount ELSE 0 END)                   AS today_amount_unqty,
            COUNT(CASE WHEN date > ?1 THEN 1 END)              AS future_count
       FROM transactions
      WHERE NOT (${AWAITING_UNITS})
      GROUP BY instrument`,
  ).all<TxRollup>(endIso);
}

/** The two most recent stored closes per instrument, newest first.
 *
 *  Two is exactly enough. The newest is `priceAt(end)`; yesterday's is the same row when it
 *  predates yesterday (the feed has not settled today yet) and the second row otherwise.
 *  The row's `date` is what `anchorAt` returns, which is how `buildLatest` recovers the
 *  span a live move is really measured over.
 *
 *  Restricted to `date <= end`, which also serves as the tracked/manual test: an instrument
 *  with no close on or before today has nothing to price against and falls back to its
 *  manual value, exactly as an instrument with no price history at all does.
 *
 *  **One seek per instrument, batched — deliberately not a window function.** The obvious
 *  spelling of "top 2 per group" is `ROW_NUMBER() OVER (PARTITION BY instrument ...)`, and
 *  that is what this was. It returns the right answer and looks bounded, but SQLite cannot
 *  rank rows within a partition without first reading every row the `WHERE` admits:
 *  `EXPLAIN QUERY PLAN` reports `SCAN price_history`, and D1 measured it reading ~22k rows
 *  a call against a 5.5k-row table. That is the whole point of this function defeated — the
 *  read grew with the length of the history, which is the thing `buildLatest` exists to
 *  stop depending on.
 *
 *  Asked one instrument at a time it is a `SEARCH ... (instrument=? AND date<?)` against the
 *  `(instrument, date)` primary key — an index seek that reads exactly the 2 rows it
 *  returns. `batch()` keeps the whole set to a single round trip, so this is N seeks but not
 *  N network hops. Check the query plan, not just the wall clock, before believing either
 *  shape is cheap: on a table this small a full scan still returns in single-digit ms. */
export async function recentCloses(
  instruments: string[], endIso: string,
): Promise<{ instrument: string; date: string; price: number }[]> {
  if (!instruments.length) return [];
  const stmt = q(
    "SELECT date, price FROM price_history WHERE instrument=? AND date<=? ORDER BY date DESC LIMIT 2",
  );
  const batched = await db().batch<{ date: string; price: number }>(
    instruments.map((name) => stmt.bound(name, endIso)),
  );
  const out: { instrument: string; date: string; price: number }[] = [];
  for (let i = 0; i < batched.length; i += 1)
    for (const r of batched[i].results) out.push({ instrument: instruments[i], ...r });
  return out;
}

/** Transactions for named instruments, each carrying the close it would have been priced
 *  at — the SQL form of `priceLookup(points).priceAt(t.date)`, including its fallback to
 *  the earliest stored price for a transaction that predates the whole series.
 *
 *  Only called for instruments `buildLatest` cannot shortcut: one with no `quantity` of its
 *  own (its unit count is the sum of its transactions, so every one has to be priced) or
 *  one holding future-dated rows. Both are rare, and the read is bounded by those
 *  instruments' transaction counts — never by the length of the price history. */
export async function txUnitPrices(instruments: string[]): Promise<
  { instrument: string; date: string; amount: number; quantity: number | null;
    px_at: number | null; px_first: number | null }[]
> {
  if (!instruments.length) return [];
  const holes = instruments.map(() => "?").join(",");
  return q(
    `SELECT t.instrument, t.date, t.amount, t.quantity,
            (SELECT p.price FROM price_history p
              WHERE p.instrument = t.instrument AND p.date <= t.date
              ORDER BY p.date DESC LIMIT 1) AS px_at,
            (SELECT p.price FROM price_history p
              WHERE p.instrument = t.instrument
              ORDER BY p.date ASC LIMIT 1)  AS px_first
       FROM transactions t
      WHERE t.instrument IN (${holes}) AND NOT (${AWAITING_UNITS})
      ORDER BY t.date, t.id`,
  ).all(...instruments);
}

export async function metaGet(key: string): Promise<string | null> {
  const row = await q("SELECT value FROM meta WHERE key=?").get<{ value: string }>(key);
  return row?.value ?? null;
}

export async function metaSet(key: string, value: string) {
  await q("INSERT OR REPLACE INTO meta(key, value) VALUES (?,?)").run(key, value);
}

// ---------- table layouts ----------
// Each DataTable's sorting / column order / pinning / sizing / page size, as JSON under
// `table:<storageKey>`, so a layout follows you from the laptop to the phone.

const TABLE_PREFIX = "table:";

/** Every table's saved layout, keyed by its `storageKey` — one query for the whole app. */
export async function tableConfigs(): Promise<Record<string, unknown>> {
  const rows = await q("SELECT key, value FROM meta WHERE key LIKE 'table:%'").all<{ key: string; value: string }>();
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      out[r.key.slice(TABLE_PREFIX.length)] = JSON.parse(r.value);
    } catch {
      // A corrupt row reads as no layout; the next change overwrites it.
    }
  }
  return out;
}

export async function setTableConfig(key: string, json: string) {
  await metaSet(TABLE_PREFIX + key, json);
}

// ---------- dividends and splits ----------

/** Yahoo's events per holding (`refreshCorporateEvents`) and the suggestions you dismissed,
 *  both in `meta`: the events are a cache of someone else's data, and a dismissal is a
 *  key, so neither needs a table. */
export async function corporateState(): Promise<{ events: Record<string, CorpEvents>; dismissed: Set<string> }> {
  const [events, dismissed] = await Promise.all([metaGet("corp_events"), metaGet("corp_dismissed")]);
  return { events: JSON.parse(events ?? "{}"), dismissed: new Set(JSON.parse(dismissed ?? "[]")) };
}

/** shortcut: one read-modify-write, so two dismissals at the same instant could lose one;
 *  fine for one person clicking. */
export async function dismissCorporateAction(key: string) {
  const { dismissed } = await corporateState();
  await metaSet("corp_dismissed", JSON.stringify([...dismissed.add(key)]));
}

/** The suggestions the /transactions panel and the dashboard alert show. */
export async function missedCorporateActions(): Promise<MissedAction[]> {
  const [instruments, txs, { events, dismissed }] = await Promise.all([
    listInstruments(), allTransactions(), corporateState(),
  ]);
  return missedActions(instruments, txs, events, dismissed, todayIso());
}

// ---------- unattended jobs ----------

/** How the last runs of a job that nobody watches went: the nightly backup, the Gmail
 *  script (its heartbeat on /api/fund-units), and the market summary. In `meta` as `job:<name>`. */
export interface JobStatus {
  ok_at: string | null;
  error: string | null;
  error_at: string | null;
  /** Something a successful run still wants you to see, e.g. emails it couldn't read. */
  detail: string | null;
}

export type JobName = "backup" | "gmail" | "summary";

export async function recordJob(name: JobName, error: string | null, detail: string | null = null) {
  const prev = (await jobStatuses())[name];
  // With the Z, unlike `nowIso`: these are read back with `new Date`, which takes a bare
  // timestamp as local time.
  const now = new Date().toISOString();
  await metaSet(`job:${name}`, JSON.stringify(
    error
      ? { ...prev, error, error_at: now }
      : { ok_at: now, error: null, error_at: null, detail },
  ));
}

export async function jobStatuses(): Promise<Record<JobName, JobStatus | undefined>> {
  const [backup, gmail, summary] = await Promise.all([metaGet("job:backup"), metaGet("job:gmail"), metaGet("job:summary")]);
  return {
    backup: backup ? JSON.parse(backup) : undefined,
    gmail: gmail ? JSON.parse(gmail) : undefined,
    summary: summary ? JSON.parse(summary) : undefined,
  };
}

// ---------- the market summary ----------
//
// Only the latest one is kept, in `meta`: it describes a moment, and the figures it quotes can
// be worked out again from the rows. See lib/market-summary-run.ts.

const SUMMARY_KEY = "market_summary";
const SUMMARY_TRIED_KEY = "market_summary_tried_at";
/** When the cron writes one (JSON, `SummarySchedule`). */
const SUMMARY_SCHEDULE_KEY = "market_summary_schedule";
/** Set while a summary is being written, by whichever tab, device or cron tick started it. */
const SUMMARY_WRITING_KEY = "market_summary_writing_at";
/** A run cut off before it could release its claim holds it this long. One takes under a minute. */
const SUMMARY_WRITING_MS = 3 * 60_000;
const PERSONA_KEY = "ai_persona";

export async function getMarketSummary(): Promise<MarketSummary | null> {
  return JSON.parse((await metaGet(SUMMARY_KEY)) ?? "null");
}

export async function setMarketSummary(s: MarketSummary) {
  await metaSet(SUMMARY_KEY, JSON.stringify(s));
}

const parseSummaryScheduleRow = (raw: string | null | undefined): SummarySchedule =>
  parseSummarySchedule(JSON.parse(raw ?? "null")) ?? DEFAULT_SUMMARY_SCHEDULE;

export async function getSummarySchedule(): Promise<SummarySchedule> {
  return parseSummaryScheduleRow(await metaGet(SUMMARY_SCHEDULE_KEY));
}

export async function setSummarySchedule(s: SummarySchedule) {
  await metaSet(SUMMARY_SCHEDULE_KEY, JSON.stringify(s));
}

/** What the cron needs to tell whether one is due, in one query since it asks every minute: the
 *  schedule, when the summary was last written, and when the cron last tried to. */
export async function summaryState(): Promise<{ schedule: SummarySchedule; writtenAt: string | null; triedAt: string | null }> {
  const rows = await q("SELECT key, value FROM meta WHERE key IN (?,?,?)")
    .all<{ key: string; value: string }>(SUMMARY_SCHEDULE_KEY, SUMMARY_KEY, SUMMARY_TRIED_KEY);
  const by = new Map(rows.map((r) => [r.key, r.value]));
  const summary: MarketSummary | null = JSON.parse(by.get(SUMMARY_KEY) ?? "null");
  return {
    schedule: parseSummaryScheduleRow(by.get(SUMMARY_SCHEDULE_KEY)),
    writtenAt: summary?.at ?? null,
    triedAt: by.get(SUMMARY_TRIED_KEY) ?? null,
  };
}

export async function markSummaryTried() {
  await metaSet(SUMMARY_TRIED_KEY, new Date().toISOString());
}

/** Claim the account's one summary run: the stamp to release it with, or null when another run
 *  holds it. One statement, so two presses at the same moment can't both get it. */
export async function claimSummary(): Promise<string | null> {
  const now = new Date();
  const done = await q(
    `INSERT INTO meta(key, value) VALUES (?,?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE meta.value < ?`,
  ).run(SUMMARY_WRITING_KEY, now.toISOString(), new Date(now.getTime() - SUMMARY_WRITING_MS).toISOString());
  return done.changes ? now.toISOString() : null;
}

/** Only its own claim: a run that outlived its claim mustn't release the next one's. */
export async function releaseSummary(stamp: string) {
  await q("DELETE FROM meta WHERE key=? AND value=?").run(SUMMARY_WRITING_KEY, stamp);
}

/** Your answers about yourself, for the summary's next step. */
export async function getPersona(): Promise<Persona> {
  return cleanPersona(JSON.parse((await metaGet(PERSONA_KEY)) ?? "{}"));
}

export async function setPersona(p: Persona) {
  await metaSet(PERSONA_KEY, JSON.stringify(p));
}

/** The stock market's sessions, read off the closes stored for your stocks, which skip
 *  weekends and holidays by themselves: the last one before `today`, and whether today is one. */
export async function stockSessions(today: string): Promise<{ last: string | null; tradedToday: boolean }> {
  const row = await q(
    `SELECT MAX(CASE WHEN date < ? THEN date END) AS last, MAX(date = ?) AS today
       FROM price_history
      WHERE instrument IN (SELECT name FROM instruments WHERE asset_type = 'Stocks')
        AND date >= date(?, '-30 day') AND date <= ?`,
  ).get<{ last: string | null; today: number | null }>(today, today, today, today);
  return { last: row?.last ?? null, tradedToday: row?.today === 1 };
}

// ---------- the price refresh schedule ----------
//
// One cadence for the account, in `meta` beside the FX stamps rather than in a table:
// there is exactly one row of it, and it is configuration, not data with a history.
// `lib/prices.ts` reads it on every cron tick; the header pill writes it.

const PRICE_INTERVAL_KEY = "price_refresh_ms";
/** When a refresh last *ran*. Stamped even when every feed failed — this is the throttle's
 *  clock, and a feed that is down must not be retried every single minute. */
const PRICES_REFRESHED_AT_KEY = "prices_refreshed_at";

/** The cron schedule (JSON, `PriceRefreshSchedule`). Kept even while disabled, so turning it
 *  back on from the header restores the lines you wrote. */
const PRICE_SCHEDULE_KEY = "price_refresh_schedule";

const parseSchedule = (raw: string | null | undefined): PriceRefreshSchedule => {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<PriceRefreshSchedule> | null;
    return typeof v?.cron === "string" ? { enabled: v.enabled === true, cron: v.cron } : DEFAULT_PRICE_SCHEDULE;
  } catch {
    return DEFAULT_PRICE_SCHEDULE;
  }
};

/** The schedule and its last run, in one query — the two are never wanted apart, and on D1
 *  a second `metaGet` is a second network round trip. */
export async function priceStatus(): Promise<PriceStatus> {
  return (await priceSchedulingState()).status;
}

/** `priceStatus`, plus the schedule itself for the cron tick that has to apply it. */
export async function priceSchedulingState(): Promise<{ status: PriceStatus; schedule: PriceRefreshSchedule }> {
  const rows = await q("SELECT key, value FROM meta WHERE key IN (?,?,?,?)")
    .all<{ key: string; value: string }>(PRICE_INTERVAL_KEY, PRICES_REFRESHED_AT_KEY, PRICE_SCHEDULE_KEY, SUMMARY_WRITING_KEY);
  const by = new Map(rows.map((r) => [r.key, r.value]));
  const at = by.get(PRICES_REFRESHED_AT_KEY);
  // `nowIso` trims the "Z", so put it back before parsing or this reads as local time.
  const atMs = at ? Date.parse(at + "Z") : NaN;
  const schedule = parseSchedule(by.get(PRICE_SCHEDULE_KEY));
  return {
    status: {
      atMs: Number.isFinite(atMs) ? atMs : null,
      intervalMs: normalizePriceRefreshMs(Number(by.get(PRICE_INTERVAL_KEY))),
      scheduled: schedule.enabled,
      summaryWriting: Date.parse(by.get(SUMMARY_WRITING_KEY) ?? "") > Date.now() - SUMMARY_WRITING_MS,
    },
    schedule,
  };
}

/** A flat cadence. Picking one turns the schedule off — otherwise the pick would do nothing
 *  until the schedule was turned off somewhere else. */
export async function setPriceRefreshMs(ms: number) {
  const schedule = await getPriceSchedule();
  const set = q("INSERT OR REPLACE INTO meta(key, value) VALUES (?,?)");
  await db().batch([
    set.bound(PRICE_INTERVAL_KEY, String(normalizePriceRefreshMs(ms))),
    set.bound(PRICE_SCHEDULE_KEY, JSON.stringify({ ...schedule, enabled: false })),
  ]);
}

export async function getPriceSchedule(): Promise<PriceRefreshSchedule> {
  return parseSchedule(await metaGet(PRICE_SCHEDULE_KEY));
}

export async function setPriceSchedule(s: PriceRefreshSchedule) {
  await metaSet(PRICE_SCHEDULE_KEY, JSON.stringify(s));
}

// ---------- the streak's commitment ----------

/** Where the streak's monthly bar comes from (JSON, `StreakCommitment`). One row of
 *  configuration, like the price schedule. */
const STREAK_COMMITMENT_KEY = "streak_commitment";

export async function getStreakCommitment(): Promise<StreakCommitment> {
  try {
    const v = JSON.parse((await metaGet(STREAK_COMMITMENT_KEY)) ?? "null") as Partial<StreakCommitment> | null;
    const mode = COMMITMENT_MODES.find((m) => m === v?.mode);
    if (!mode) return DEFAULT_STREAK_COMMITMENT;
    const amount = typeof v?.amount === "number" && v.amount > 0 ? Math.round(v.amount) : null;
    return { mode, amount };
  } catch {
    return DEFAULT_STREAK_COMMITMENT;
  }
}

export async function setStreakCommitment(c: StreakCommitment) {
  await metaSet(STREAK_COMMITMENT_KEY, JSON.stringify(c));
}

export async function markPricesRefreshed() {
  await metaSet(PRICES_REFRESHED_AT_KEY, nowIso());
}

// ---------- exchange rates ----------
//
// One rate per currency, in `meta` rather than a table of its own: there is no history to
// keep (a goal is measured at today's rate, and yesterday's is of no interest to anything
// here) and no per-row state beyond the number itself. A currency is emphatically *not* an
// `instrument` — that would put the dollar in the portfolio, the allocation donut and the
// P&L series, none of which you own.

/** VND per one unit of `ccy`, as last fetched. */
const fxKey = (ccy: string) => `fx_${ccy.toLowerCase()}_vnd`;
/** When the rates were last fetched, and from whom — both are shown to the user, because
 *  a target that moves on its own has to say what moved it. */
const FX_FETCHED_AT = "fx_fetched_at";
const FX_SOURCE = "fx_source";

export interface FxRates {
  /** VND per unit, keyed by currency code. Missing = never successfully fetched. */
  rate: Record<string, number>;
  /** ISO instant of the last successful fetch. */
  asOf: string | null;
  /** Who quoted it, e.g. "Vietcombank (sell)". */
  source: string | null;
}

export async function fxRates(): Promise<FxRates> {
  const rows = await q("SELECT key, value FROM meta WHERE key LIKE 'fx\\_%' ESCAPE '\\'")
    .all<{ key: string; value: string }>();
  const rate: Record<string, number> = {};
  let asOf: string | null = null;
  let source: string | null = null;
  for (const r of rows) {
    if (r.key === FX_FETCHED_AT) asOf = r.value;
    else if (r.key === FX_SOURCE) source = r.value;
    else {
      // fx_usd_vnd -> USD
      const ccy = r.key.slice(3, -4).toUpperCase();
      const v = Number(r.value);
      if (ccy && Number.isFinite(v) && v > 0) rate[ccy] = v;
    }
  }
  return { rate, asOf, source };
}

/** Store a fetched set of rates. One batch, so a reader can never catch half of them. */
export async function setFxRates(rate: Record<string, number>, source: string) {
  const set = q("INSERT OR REPLACE INTO meta(key, value) VALUES (?,?)");
  await db().batch([
    ...Object.entries(rate).map(([ccy, v]) => set.bound(fxKey(ccy), String(v))),
    set.bound(FX_FETCHED_AT, nowIso()),
    set.bound(FX_SOURCE, source),
  ]);
}

/**
 * Re-cache `goals.target` for every foreign-denominated goal at the given rates.
 *
 * The projection converts at request time regardless, so this is not what makes the
 * dashboard correct — it's what keeps the stored column from being a lie for anything
 * reading the row directly. Only rows whose figure actually moved are written: rates are
 * refreshed far more often than they change, and a no-op UPDATE per goal per tick is a
 * network round trip to D1 for nothing.
 */
export async function syncFxTargets(rate: Record<string, number>): Promise<number> {
  const rows = await q(
    "SELECT id, target, target_ccy, target_amount FROM goals WHERE target_ccy <> 'VND' AND target_amount IS NOT NULL",
  ).all<{ id: number; target: number; target_ccy: string; target_amount: number }>();
  const set = q("UPDATE goals SET target = ? WHERE id = ?");
  const writes = [];
  for (const g of rows) {
    const px = rate[g.target_ccy];
    if (!px) continue;
    const vnd = Math.round(g.target_amount * px);
    if (vnd !== g.target) writes.push(set.bound(vnd, g.id));
  }
  if (writes.length) await db().batch(writes);
  return writes.length;
}

// ---------- the history stamp (see `DashboardCharts`) ----------
//
// The dashboard's full P&L series is the most expensive read in the app, and it is fetched
// again every time you navigate back to `/`. It only *changes*, though, when something
// underneath it changes — so the client keeps the series it already has and re-fetches only
// when this stamp moves.
//
// It is a change marker, not a sequence: any write that could move a settled day writes the
// current instant here, and the client compares two of them for equality. That is why it is
// a plain timestamp rather than a counter — a counter would need a read before every write.
//
// Everything that can move a settled day must bump it. Today's own point is deliberately
// *not* covered: it moves on every price tick, and the client keeps it fresh through
// `?today=1` instead, which is the cheap query. Missing a writer therefore costs staleness,
// not wrongness, and is bounded — `sweepRecentHistory` rewrites the last few days every
// thirty minutes, and that bumps.

/** Record that the settled history moved. Called from the write paths below, never from a
 *  page: a read must not bump the stamp it is about to hand out. */
async function bumpHistory() {
  await metaSet("history_changed_at", nowIso());
}

/** What the dashboard's cached series is keyed on.
 *
 *  The day is part of it because midnight adds a point to the series without any write
 *  happening at all — a tab left open overnight must not keep yesterday's chart. Reading
 *  the day here, on the server, is also what keeps it out of the client's clock. */
export async function historyStamp(): Promise<string> {
  return `${todayIso()}:${(await metaGet("history_changed_at")) ?? ""}`;
}

// ---------- goals ----------

/** Ranked order: you decide it (`position`), so it wins over any date or metric. */
export async function listGoals(includeArchived = false): Promise<Goal[]> {
  const where = includeArchived ? "" : "WHERE archived = 0";
  return q(`SELECT * FROM goals ${where} ORDER BY archived, position, id`).all<Goal>();
}

export async function getGoal(id: number): Promise<Goal | undefined> {
  return q("SELECT * FROM goals WHERE id=?").get<Goal>(id);
}

/** `target` is always the VND figure — for a foreign-denominated goal, `targetAmount` units
 *  of `targetCcy` converted at the rate the caller resolved. See `0007_goal_target_currency`. */
export async function addGoal(
  name: string, metric: string, target: number, baseline: number,
  monthlyPlan: number | null, targetDate: string | null, note: string | null = null,
  targetCcy: string = "VND", targetAmount: number | null = null,
) {
  // New goals land at the bottom of the ranking — a fresh goal shouldn't quietly outrank
  // the ones you've already thought about.
  const row = await q("SELECT COALESCE(MAX(position), 0) p FROM goals").get<{ p: number }>();
  const last = row?.p ?? 0;
  const meta = await q(
    "INSERT INTO goals(name, metric, target, target_ccy, target_amount, baseline, monthly_plan, target_date, position, note) VALUES (?,?,?,?,?,?,?,?,?,?)",
  ).run(name.trim(), metric, Math.round(target), targetCcy,
    targetAmount == null ? null : Math.round(targetAmount), Math.round(baseline),
    monthlyPlan == null ? null : Math.round(monthlyPlan), targetDate, last + 1, note);
  return meta.last_row_id as number;
}

export async function updateGoal(
  id: number, name: string, metric: string, target: number, baseline: number,
  monthlyPlan: number | null, targetDate: string | null, note: string | null,
  targetCcy: string = "VND", targetAmount: number | null = null,
) {
  await q(
    "UPDATE goals SET name=?, metric=?, target=?, target_ccy=?, target_amount=?, baseline=?, monthly_plan=?, target_date=?, note=? WHERE id=?",
  ).run(name.trim(), metric, Math.round(target), targetCcy,
    targetAmount == null ? null : Math.round(targetAmount), Math.round(baseline),
    monthlyPlan == null ? null : Math.round(monthlyPlan), targetDate, note, id);
}

/**
 * Move a goal one place up or down the ranking, by swapping positions with its neighbour.
 *
 * The swap is done among goals in the same archived state — an active goal steps over the
 * active goal above it, never over an archived one it can't even see. Returns false when
 * there's no neighbour to swap with (already top or bottom), so the UI can say nothing
 * happened rather than toast a lie.
 */
export async function moveGoal(id: number, direction: "up" | "down"): Promise<boolean> {
  const goal = await getGoal(id);
  if (!goal) return false;

  const neighbour = await q(
    direction === "up"
      ? `SELECT id, position FROM goals WHERE archived = ? AND (position < ? OR (position = ? AND id < ?))
         ORDER BY position DESC, id DESC LIMIT 1`
      : `SELECT id, position FROM goals WHERE archived = ? AND (position > ? OR (position = ? AND id > ?))
         ORDER BY position ASC, id ASC LIMIT 1`,
  ).get<{ id: number; position: number }>(goal.archived, goal.position, goal.position, id);
  if (!neighbour) return false;

  // Ties are possible (a DB seeded before positions existed, say), and swapping equal
  // positions would be a no-op that silently does nothing — so re-rank by index instead.
  // Batched, so the board can never be left with both goals on the same position.
  const set = q("UPDATE goals SET position = ? WHERE id = ?");
  await db().batch(
    goal.position === neighbour.position
      ? [set.bound(direction === "up" ? goal.position - 1 : goal.position + 1, id)]
      : [set.bound(neighbour.position, id), set.bound(goal.position, neighbour.id)],
  );
  return true;
}

export async function setGoalArchived(id: number, archived: boolean) {
  await q("UPDATE goals SET archived=? WHERE id=?").run(archived ? 1 : 0, id);
}

export async function deleteGoal(id: number) {
  await db().batch([
    q("DELETE FROM goal_contributions WHERE goal_id=?").bound(id),
    // Un-earmark, don't delete: the deposits and holdings are real money and outlive the goal.
    q("UPDATE savings SET goal_id=NULL WHERE goal_id=?").bound(id),
    q("UPDATE instruments SET goal_id=NULL WHERE goal_id=?").bound(id),
    q("UPDATE recurring_rules SET goal_id=NULL WHERE goal_id=?").bound(id),
    q("DELETE FROM goals WHERE id=?").bound(id),
    // An apartment goal's location and evidence are its own, so they go with it.
    q("DELETE FROM properties WHERE instrument=?").bound(goalPropertyKey(id)),
    q("DELETE FROM property_comps WHERE instrument=?").bound(goalPropertyKey(id)),
    q("DELETE FROM property_index WHERE instrument=?").bound(goalPropertyKey(id)),
  ]);
}

/** Release every deposit earmarked for a goal, leaving the deposits themselves untouched. */
export async function unlinkGoalSavings(goalId: number) {
  // A bought goal needs no more money: rules stop earmarking the deposits they open for it.
  await db().batch([
    q("UPDATE savings SET goal_id=NULL WHERE goal_id=?").bound(goalId),
    q("UPDATE recurring_rules SET goal_id=NULL WHERE goal_id=?").bound(goalId),
  ]);
}

/** Release every holding earmarked for a goal. The holdings themselves are untouched — selling
 *  one is a transaction you record, not something a goal can do for you. */
export async function unlinkGoalHoldings(goalId: number) {
  await q("UPDATE instruments SET goal_id=NULL WHERE goal_id=?").run(goalId);
}

/** Holdings earmarked for a sinking fund, keyed by goal id. */
export async function holdingsByGoal(): Promise<Record<number, Instrument[]>> {
  const rows = await q("SELECT * FROM instruments WHERE goal_id IS NOT NULL ORDER BY name").all<Instrument>();
  const byGoal: Record<number, Instrument[]> = {};
  for (const r of rows) (byGoal[r.goal_id!] ??= []).push(r);
  return byGoal;
}

/** Deposits earmarked for a sinking fund, keyed by goal id. */
export async function savingsByGoal(): Promise<Record<number, Saving[]>> {
  const byGoal: Record<number, Saving[]> = {};
  for (const s of await listSavings()) {
    if (s.goal_id != null) (byGoal[s.goal_id] ??= []).push(s);
  }
  return byGoal;
}

// ---------- sinking-fund contributions ----------

/** Every contribution, or just one goal's. Oldest first, so a ledger reads top-down. */
export async function listGoalContributions(goalId?: number): Promise<GoalContribution[]> {
  return goalId == null
    ? q("SELECT * FROM goal_contributions ORDER BY date, id").all<GoalContribution>()
    : q("SELECT * FROM goal_contributions WHERE goal_id=? ORDER BY date, id").all<GoalContribution>(goalId);
}

export async function addGoalContribution(
  goalId: number, date: string, amount: number, note: string | null = null,
) {
  await q("INSERT INTO goal_contributions(goal_id, date, amount, note) VALUES (?,?,?,?)")
    .run(goalId, date, Math.round(amount), note);
}

export async function deleteGoalContribution(id: number) {
  await q("DELETE FROM goal_contributions WHERE id=?").run(id);
}

/** The *cash* a fund holds right now — the ledger only, not its earmarked deposits. */
export async function fundCash(goalId: number, today = new Date()): Promise<number> {
  return fundCashAt(await listGoalContributions(goalId), today);
}

/**
 * Everything a fund is worth: cash set aside, plus the live value of the deposits
 * earmarked for it (each with its own rate and term — see `Saving.goal_id`) and of its
 * earmarked holdings (`Instrument.goal_id`).
 */
export async function fundValue(goalId: number, today = new Date()): Promise<number> {
  const [byGoal, held] = await Promise.all([savingsByGoal(), holdingsByGoal()]);
  const deposits = (byGoal[goalId] ?? []).reduce((a, s) => a + currentValue(s, today), 0);
  const holdings = (held[goalId] ?? []).reduce((a, i) => a + holdingValue(i), 0);
  return (await fundCash(goalId, today)) + deposits + holdings;
}

/**
 * Cash set aside across every sinking fund — net worth's extra line.
 *
 * Deposits are deliberately NOT in here: an earmarked deposit is already counted under
 * Savings, and adding it again would inflate net worth by the same money twice. Only the
 * un-deposited cash is new. Archived funds still count — "mark as bought" drains the pot,
 * so anything left in one is money you still hold, watched or not.
 */
export async function fundsCashTotal(today = new Date()): Promise<number> {
  // One query for every fund's ledger, rather than one per fund: on D1 each round trip has
  // real latency, so the old per-goal loop would have cost a request each.
  const rows = await q(
    `SELECT c.goal_id, c.date, c.amount
       FROM goal_contributions c
       JOIN goals g ON g.id = c.goal_id
      WHERE g.metric = 'fund'
      ORDER BY c.date, c.id`,
  ).all<GoalContribution>();
  const byGoal: Record<number, GoalContribution[]> = {};
  for (const r of rows) (byGoal[r.goal_id] ??= []).push(r);
  return Object.values(byGoal).reduce((a, ledger) => a + fundCashAt(ledger, today), 0);
}

/** ₫/month you've committed to via active recurring rules — the *forward* contribution
 *  rate, which is what a projection actually wants (a trailing average only looks back).
 *  `kind` narrows it to one kind of rule: the streak's bar counts only "buy". */
export async function plannedMonthly(kind?: RuleKind): Promise<number> {
  const rules = await q(`SELECT amount, freq, cron FROM recurring_rules WHERE active=1${kind ? " AND kind=?" : ""}`)
    .all<{ amount: number; freq: string; cron: string | null }>(...(kind ? [kind] : []));
  return rules.reduce((a, r) => a + ruleMonthly(r), 0);
}

/** ₫ **bought** into each holding over the trailing `months`, by name. Purchases only, the
 *  same reading as the Transactions page's "Monthly average" and `tradesByMonth`: netting a
 *  sell in would read a month you took profit in as a quiet one. */
export async function recentBuys(months = FUND_PACE_WINDOW_MONTHS): Promise<Record<string, number>> {
  const since = addMonthsIso(todayIso(), -months);
  const rows = await q(
    "SELECT instrument, SUM(amount) s FROM transactions WHERE date >= ? AND amount > 0 GROUP BY instrument",
  ).all<{ instrument: string; s: number }>(since);
  return Object.fromEntries(rows.map((r) => [r.instrument, r.s]));
}

/** ₫/month **bought** into investments over the trailing window — what a goal compares
 *  against your recurring rules (see `resolvePace`). */
export async function actualMonthly(months = FUND_PACE_WINDOW_MONTHS): Promise<number> {
  return monthlyOf(await recentBuys(months), months);
}

function monthlyOf(buys: Record<string, number>, months: number): number {
  return Object.values(buys).reduce((a, b) => a + b, 0) / months;
}

/**
 * ₫/month of new money put to work over the trailing `months`, the way a net-worth goal
 * counts it (`GoalWorld.netWorthMonthly`): what you bought, plus new deposit principal and
 * top-ups. Anything earmarked for a fund is left out, since the goal's value leaves it out.
 * A rollover counts only the principal above the old deposit's payout (`freshPrincipal`).
 * Sells and withdrawals aren't netted: with no cash account, the app can't tell money spent
 * from money held, the same reading the streak takes.
 */
function netWorthMonthly(
  buys: Record<string, number>,
  earmarkedBuys: Record<string, number>,
  savings: Saving[],
  months: number,
): number {
  const bought = monthlyOf(buys, 1) - monthlyOf(earmarkedBuys, 1);
  return bought / months + depositsMonthly(savings, months);
}

/** ₫/month of new deposit principal and top-ups over the trailing `months`: un-earmarked ones
 *  (the deposit half of `netWorthMonthly`, and a savings goal's history on its own), or one
 *  sinking fund's. `savings` includes archived deposits, which a rollover is measured against.
 *  A deposit rolled into a fund from outside it is new money to that fund. */
function depositsMonthly(savings: Saving[], months: number, goalId: number | null = null): number {
  const since = addMonthsIso(todayIso(), -months);
  const deposited = savings
    .filter((s) => s.goal_id === goalId)
    .reduce((a, s) => {
      const from = savings.find((f) => f.id === s.rolled_from);
      const opened = s.start_date >= since
        ? freshPrincipal(s, goalId == null || from?.goal_id === goalId ? from : undefined)
        : 0;
      const topUps = s.movements
        .filter((m) => m.amount > 0 && m.date >= since)
        .reduce((b, m) => b + m.amount, 0);
      return a + opened + topUps;
    }, 0);
  return deposited / months;
}

/**
 * ₫ **bought** into investments per calendar month, keyed `YYYY-MM`. Sales are never netted
 * against purchases here.
 *
 * Aggregated in SQL rather than by pulling the ledger: it's one row per month however many
 * years of transactions there are, which is what lets the streak walk the whole history on
 * a page that also has to draw a chart.
 *
 * This was `SUM(amount)`, signed, so a month of net selling came back negative. That netted
 * a sale against whatever the proceeds went on — which is right when they landed somewhere
 * the app tracks, and wrong when they didn't, since there is no cash account for them to sit
 * in. Buys-only is the reading the app can always justify from its own rows; the cost is
 * that money moved from investments to a tracked debt now counts on both sides.
 */
export async function tradesByMonth(): Promise<{ bought: Record<string, number> }> {
  const rows = await q(
    "SELECT substr(date,1,7) m, SUM(amount) b FROM transactions WHERE amount > 0 GROUP BY 1",
  ).all<{ m: string; b: number }>();
  return { bought: Object.fromEntries(rows.map((r) => [r.m, r.b])) };
}

function addDaysIso(iso: string, days: number): string {
  return new Date(Date.parse(iso + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(d, lastDay));
  return base.toISOString().slice(0, 10);
}

/** Gathers everything `lib/goals.ts` needs to project a goal forward. */
export async function buildGoalWorld(investments: number): Promise<GoalWorld> {
  // Independent reads, so they go out together — eight sequential round trips to D1 would
  // otherwise be the slowest thing on the dashboard.
  const [payments, contribs, funds, allSavings, debts, byGoal, held, planned, rules, buys, fx, apartments, charges] = await Promise.all([
    listDebtPayments(),
    listGoalContributions(),
    q("SELECT id FROM goals WHERE metric='fund'").all<{ id: number }>(),
    // Archived too, for the net-worth pace: a deposit opened and withdrawn inside the window
    // still happened, and a rollover needs the deposit it rolled from.
    listSavings(true),
    listDebts(),
    savingsByGoal(),
    holdingsByGoal(),
    plannedMonthly(),
    q("SELECT kind, instrument, goal_id, amount, freq, cron, active FROM recurring_rules WHERE active=1")
      .all<Pick<RecurringRule, "kind" | "instrument" | "goal_id" | "amount" | "freq" | "cron" | "active">>(),
    // One read serves both your overall buying pace and each earmarked holding's share of it.
    recentBuys(),
    fxRates(),
    apartmentEstimates(),
    listCardCharges(),
  ]);

  // Only the earmarked holdings travel with the world — it's shipped to the dashboard.
  const holdingsByGoalNames: Record<number, string[]> = {};
  const holdingValues: Record<string, number> = {};
  const holdingBuys: Record<string, number> = {};
  for (const [id, list] of Object.entries(held)) {
    holdingsByGoalNames[Number(id)] = list.map((i) => i.name);
    for (const i of list) {
      holdingValues[i.name] = holdingValue(i);
      if (buys[i.name]) holdingBuys[i.name] = buys[i.name];
    }
  }

  const savings = allSavings.filter((s) => s.archived_date == null);

  const paymentsByDebt: Record<number, Payment[]> = {};
  for (const p of payments) (paymentsByDebt[p.debt_id] ??= []).push(p);
  // Only the date and amount: the world is shipped to the dashboard.
  const chargesByDebt: Record<number, Payment[]> = {};
  for (const c of charges) (chargesByDebt[c.debt_id] ??= []).push({ date: c.date, amount: c.amount });

  const contributions: Record<number, GoalContribution[]> = {};
  for (const c of contribs) (contributions[c.goal_id] ??= []).push(c);

  return {
    today: todayIso(),
    nowMs: Date.now(),
    investments,
    savings,
    debts,
    paymentsByDebt,
    chargesByDebt,
    // Every fund, archived included — see `fundsCashTotal`. Net worth has to see the money
    // even when the goal watching it has been put away.
    funds,
    contributions,
    savingsByGoal: byGoal,
    holdingsByGoal: holdingsByGoalNames,
    holdingValues,
    holdingBuys,
    plannedMonthly: planned,
    rulePace: rulePaces(rules, Object.fromEntries(
      Object.entries(held).flatMap(([id, list]) => list.map((i) => [i.name, Number(id)])),
    )),
    savingsMonthly: depositsMonthly(allSavings, FUND_PACE_WINDOW_MONTHS),
    fundDepositsMonthly: Object.fromEntries(
      funds.map((f) => [f.id, depositsMonthly(allSavings, FUND_PACE_WINDOW_MONTHS, f.id)])),
    actualMonthly: monthlyOf(buys, FUND_PACE_WINDOW_MONTHS),
    netWorthMonthly: netWorthMonthly(buys, holdingBuys, allSavings, FUND_PACE_WINDOW_MONTHS),
    rates: fx.rate,
    ratesAsOf: fx.asOf,
    ratesSource: fx.source,
    apartments,
  };
}

/** Every placed apartment goal's estimated price, by goal id (see `GoalWorld.apartments`).
 *  Three reads for all of them, never one per goal. */
async function apartmentEstimates(): Promise<Record<number, ApartmentEstimate>> {
  const like = "goal:%";
  const [properties, comps, index] = await Promise.all([
    q("SELECT * FROM properties WHERE instrument LIKE ?").all<Property>(like),
    q("SELECT * FROM property_comps WHERE instrument LIKE ?").all<PropertyComp>(like),
    q("SELECT * FROM property_index WHERE instrument LIKE ? ORDER BY date").all<PropertyIndexPoint>(like),
  ]);
  const today = todayIso();
  const out: Record<number, ApartmentEstimate> = {};
  for (const p of properties) {
    const id = goalIdOfProperty(p.instrument);
    // No anchor: you haven't bought it, so there's no price paid to shrink toward.
    const v = estimate(p, comps.filter((c) => c.instrument === p.instrument),
      index.filter((i) => i.instrument === p.instrument), null, today);
    if (id != null && v.used > 0)
      out[id] = { price: v.mid, low: v.low, high: v.high, perM2: v.perM2, area_m2: p.area_m2, used: v.used, confidence: v.confidence };
  }
  return out;
}

/** An apartment fund's down payment %, or null to make it an ordinary fund. */
export async function setGoalDownPayment(id: number, pct: number | null) {
  await q("UPDATE goals SET down_payment_pct=? WHERE id=?").run(pct, id);
}

// ---------- dashboard payload ----------

/**
 * The price-derived figures, from rows the caller already holds. Pure — no queries.
 *
 * Shared by `buildPayload` (a full page render) and `buildLatest` (a live tick), which is
 * the point: the dashboard shows these numbers continuously, and two code paths computing
 * them separately would eventually disagree and make the KPI tiles contradict the
 * allocation donut beside them.
 *
 * `costByInstrument` is `SUM(amount) GROUP BY instrument` over all transactions but fund
 * buys awaiting units — unfiltered by date, which is what the cost basis means. Note this is a different
 * valuation basis from `lib/pnl.ts`: here a holding is `quantity × last_price`
 * (`holdingValue`), whereas the P&L series prices a NAV fund at its stored close because
 * its `last_price` is a past valuation day's NAV. Both are right in their own place; don't
 * cross them.
 */
export function livePayload(
  instruments: Instrument[],
  costByInstrument: Record<string, number>,
): LivePayload {
  const portfolio: LivePayload["portfolio"] = [];
  for (const row of instruments) {
    const value = holdingValue(row);
    if (!value) continue;
    const cost = costByInstrument[row.name] ?? 0;
    portfolio.push({
      name: row.name, value, type: row.asset_type, logo: instrumentLogo(row),
      live: row.quantity != null && row.last_price != null,
      cost, pnl: value - cost,
    });
  }
  portfolio.sort((a, b) => b.value - a.value);

  const portfolioTotal = portfolio.reduce((a, p) => a + p.value, 0);
  // Summing the per-instrument totals is the same figure the old dedicated
  // `SELECT SUM(amount) FROM transactions` returned — the GROUP BY covers every row —
  // so that query, and the MAX(last_price_at) one below it, are no longer issued.
  let investedTotal = 0;
  for (const c of Object.values(costByInstrument)) investedTotal += c;

  const alloc: Record<string, number> = {};
  for (const p of portfolio) alloc[p.type] = (alloc[p.type] ?? 0) + p.value;

  let pricesAsOf: string | null = null;
  for (const r of instruments)
    if (r.last_price_at && (pricesAsOf === null || r.last_price_at > pricesAsOf))
      pricesAsOf = r.last_price_at;

  return {
    portfolio, portfolioTotal, investedTotal,
    pnl: portfolioTotal - investedTotal,
    allocation: Object.entries(alloc)
      .map(([type, value]) => ({ type, value }))
      .sort((a, b) => b.value - a.value),
    pricesAsOf,
  };
}

export async function buildPayload(): Promise<Payload> {
  const [costRows, instruments] = await Promise.all([
    q(`SELECT instrument, SUM(amount) c FROM transactions WHERE NOT (${AWAITING_UNITS}) GROUP BY instrument`)
      .all<{ instrument: string; c: number }>(),
    listInstruments(),
  ]);

  const costByInstrument: Record<string, number> = {};
  for (const r of costRows) costByInstrument[r.instrument] = r.c;

  return {
    ...livePayload(instruments, costByInstrument),
    generated: new Date().toLocaleString("sv-SE").slice(0, 16),
  };
}
