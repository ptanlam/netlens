"use server";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { revalidatePath } from "next/cache";
import * as db from "@/lib/db";
import {
  refreshAll, refreshHistory, refreshRecentHistory, testPriceSource as runPriceSourceTest,
} from "@/lib/prices";
import { cleanChat, type ChatMessage } from "@/lib/chat";
import { answer } from "@/lib/chat-run";
import { BUDGET_CATEGORIES, categoryLabel, cleanBudget, expenseRows, newlyFilled, type ExpenseInput } from "@/lib/expenses";
import { cronLines, parseCron } from "@/lib/cron";
import { parseSummarySchedule } from "@/lib/market-summary";
import { writeSummary } from "@/lib/market-summary-run";
import { cleanPersona } from "@/lib/persona";
import { symbolPage } from "@/lib/symbol-search";
import { fmtUnits, fmtVND } from "@/lib/format";
import { currentValue, isInstallment, maturityDate } from "@/lib/savings";
import { occurrences } from "@/lib/recurring";
import { checkListings, listingComp, nearbyListings, type Listing } from "@/lib/listings";
import { distanceKm, estimate, listingId, parseLatLng, type LatLng } from "@/lib/realestate";
import {
  BILLING_CYCLES, CARD_CATEGORIES, COMMITMENT_MODES, EXPENSE_CATEGORIES, RULE_KINDS, SAVINGS_RULE_TYPE, COMP_KINDS, CRON_FREQ, GOAL_METRICS, LAND_USES, METAL_UNIT, METALS, PRICE_REFRESH_INTERVALS, RECURRING_FREQS, ROAD_ACCESS,
  SUBSCRIPTION_CATEGORIES, TARGET_CURRENCIES, TERM_UNITS, goalIdOfProperty, normalizePriceRefreshMs,
  type BillingCycle, type CompInput, type CompKind, type GoalMetric, type Instrument, type LandUse,
  type PriceRefreshSchedule, type RecurringFreq, type RuleKind, type RoadAccess, type SymbolPage, type SubscriptionCategory, type TargetCurrency, type TermUnit,
} from "@/lib/types";

function num(v: FormDataEntryValue | null): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: FormDataEntryValue | null): string {
  return typeof v === "string" ? v.trim() : "";
}

function revalidateAll() {
  for (const p of ["/", "/investments", "/transactions", "/recurring", "/savings", "/debts", "/subscriptions", "/expenses", "/forecast", "/settings/price-sources"])
    revalidatePath(p);
  // "layout" for the same reason as below: an apartment goal's page is /goals/<id>.
  revalidatePath("/goals", "layout");
  // "layout", so every plot's page under it (/real-estate/<name>) is refreshed too.
  revalidatePath("/real-estate", "layout");
}

/** Ids from a bulk action: the client sends them, so keep only distinct positive integers. */
function idList(ids: unknown): number[] {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((id): id is number => Number.isInteger(id) && id > 0))].slice(0, 500);
}

/** "1 debt", "3 debts". */
function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

// ---------- transactions ----------

/** The form always submits positive numbers and a separate buy/sell direction.
 *  BOTH amount and quantity must carry the sign: `lib/pnl.ts` reads `tx.quantity`
 *  straight through as signed units, so an unsigned sell quantity would be counted
 *  as *buying* those units. */
function signedTx(fd: FormData): { amount: number; quantity: number | null } | null {
  // The two corporate actions carry one figure each; their shapes are `txKind`'s.
  if (fd.get("direction") === "bonus") {
    // Signed: a reconciliation that takes units away is this kind too.
    const units = num(fd.get("quantity"));
    return units ? { amount: 0, quantity: units } : null;
  }
  const amountRaw = num(fd.get("amount"));
  if (fd.get("direction") === "dividend")
    return amountRaw != null && amountRaw > 0 ? { amount: -amountRaw, quantity: 0 } : null;
  if (amountRaw == null || amountRaw <= 0) return null;
  const sell = fd.get("direction") === "sell";
  const qtyRaw = num(fd.get("quantity"));
  // See `METALS`: pricing a metal's units out of the amount would invent the dealer's spread.
  if (fd.get("asset_type") === METALS && !qtyRaw) return null;
  return {
    amount: sell ? -Math.abs(amountRaw) : Math.abs(amountRaw),
    quantity: qtyRaw == null ? null : sell ? -Math.abs(qtyRaw) : Math.abs(qtyRaw),
  };
}

function missingTxMessage(fd: FormData): string {
  return fd.get("asset_type") === METALS
    ? `A holding, a positive amount and the weight in ${METAL_UNIT} are required.`
    : "A holding and a positive amount (or units) are required.";
}

/** A units adjustment moves units with no money, so the note is the only record of why. */
function adjustmentError(fd: FormData): string | null {
  return fd.get("direction") === "bonus" && !str(fd.get("note"))
    ? "A units adjustment needs a reason in the note — a split, bonus shares, a transfer fee."
    : null;
}

export async function addTx(fd: FormData) {
  const instrument = str(fd.get("instrument"));
  const signed = signedTx(fd);
  if (!instrument || !signed)
    return { ok: false, message: missingTxMessage(fd) };
  const unexplained = adjustmentError(fd);
  if (unexplained) return { ok: false, message: unexplained };
  await db.addTransaction(
    str(fd.get("date")) || db.todayIso(),
    str(fd.get("asset_type")) || "Funds",
    instrument, signed.amount, signed.quantity,
    str(fd.get("note")) || null,
  );
  revalidateAll();
  return { ok: true, message: "Transaction saved." };
}

export async function updateTx(id: number, fd: FormData) {
  if (!await db.getTransaction(id)) return { ok: false, message: "Not found." };
  const instrument = str(fd.get("instrument"));
  const signed = signedTx(fd);
  if (!instrument || !signed)
    return { ok: false, message: missingTxMessage(fd) };
  const unexplained = adjustmentError(fd);
  if (unexplained) return { ok: false, message: unexplained };
  await db.updateTransaction(
    id,
    str(fd.get("date")) || db.todayIso(),
    str(fd.get("asset_type")) || "Funds",
    instrument, signed.amount, signed.quantity,
    str(fd.get("note")) || null,
  );
  revalidateAll();
  return { ok: true, message: "Transaction updated." };
}

export async function deleteTx(id: number) {
  await db.deleteTransaction(id);
  revalidateAll();
  return { ok: true, message: "Transaction deleted." };
}

/** Bulk `deleteTx`. */
export async function deleteTxs(ids: number[]) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No transactions selected." };
  const n = await db.deleteTransactions(list);
  revalidateAll();
  return { ok: true, message: `${count(n, "transaction")} deleted.` };
}

export async function setTxQty(id: number, quantity: number) {
  if (!Number.isFinite(quantity) || quantity <= 0) return { ok: false, message: "Enter a positive number of units." };
  const ok = await db.setTransactionQuantity(id, quantity);
  revalidateAll();
  return { ok, message: ok ? "Units saved." : "Not found, or already confirmed." };
}

/** Record a suggested dividend or bonus as a transaction. The suggestion is looked up again
 *  here rather than trusted from the page; only `value` is yours, since the panel lets you
 *  correct it (a different tax, odd lots, a rights issue you didn't take up). */
export async function recordCorporateAction(key: string, value: number) {
  const action = (await db.missedCorporateActions()).find((a) => a.key === key);
  if (!action) return { ok: false, message: "Already recorded or dismissed." };
  if (!Number.isFinite(value) || value <= 0) return { ok: false, message: "Enter a positive figure." };
  const bonus = action.kind === "bonus";
  await db.addTransaction(
    action.date, action.asset_type, action.instrument,
    bonus ? 0 : -Math.round(value), bonus ? value : 0,
    `${bonus ? "Bonus units" : "Cash dividend"}: ${action.basis}`,
  );
  revalidateAll();
  return { ok: true, message: bonus ? "Bonus units recorded." : "Dividend recorded." };
}

export async function dismissCorporateAction(key: string) {
  await db.dismissCorporateAction(key);
  revalidateAll();
  return { ok: true, message: "Dismissed." };
}

// ---------- savings (term deposits) ----------

type ParsedSaving = {
  bank: string | null;
  principal: number;
  rate: number;
  start_date: string;
  term_months: number;
  term_unit: TermUnit;
  interest_type: "simple" | "compound";
  /** The matured deposit this one rolls over, or null for new money. */
  rolled_from: number | null;
  /** Earmarked for a sinking fund, or null for an ordinary deposit. */
  goal_id: number | null;
  note: string | null;
  auto_rollover: boolean;
};

function parseSaving(fd: FormData): { ok: true; value: ParsedSaving } | { ok: false; message: string } {
  const principal = num(fd.get("principal"));
  const rate = num(fd.get("rate"));
  const term = num(fd.get("term_months"));
  if (principal == null || principal <= 0)
    return { ok: false, message: "A positive principal is required." };
  if (rate == null || rate < 0)
    return { ok: false, message: "A valid interest rate is required." };
  // Whole, because it's stored whole: 0.4 would round to 0, which reads as never maturing.
  if (term == null || term <= 0 || !Number.isInteger(term))
    return { ok: false, message: "A positive whole term is required." };
  return {
    ok: true,
    value: {
      bank: str(fd.get("bank")) || null,
      principal,
      rate,
      start_date: str(fd.get("start_date")) || db.todayIso(),
      term_months: term,
      term_unit: TERM_UNITS.find((u) => u === fd.get("term_unit")) ?? "month",
      rolled_from: num(fd.get("rolled_from")),
      interest_type: fd.get("interest_type") === "compound" ? "compound" : "simple",
      // "" (the None option) means the deposit isn't earmarked for anything.
      goal_id: num(fd.get("goal_id")),
      note: str(fd.get("note")) || null,
      auto_rollover: fd.get("auto_rollover") === "on",
    },
  };
}

export async function addSaving(fd: FormData) {
  const p = parseSaving(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const s = p.value;
  await db.addSaving(s.bank, s.principal, s.rate, s.start_date, s.term_months, s.term_unit, s.interest_type, s.goal_id, s.note, s.rolled_from, s.auto_rollover);
  await archiveRolledOver(s);
  revalidateAll();
  return { ok: true, message: "Deposit saved." };
}

export async function updateSaving(id: number, fd: FormData) {
  if (!await db.getSaving(id)) return { ok: false, message: "Not found." };
  const p = parseSaving(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const s = p.value;
  if (s.rolled_from === id) return { ok: false, message: "A deposit can't roll over from itself." };
  await db.updateSaving(id, s.bank, s.principal, s.rate, s.start_date, s.term_months, s.term_unit, s.interest_type, s.goal_id, s.note, s.rolled_from, s.auto_rollover);
  await archiveRolledOver(s);
  revalidateAll();
  return { ok: true, message: "Deposit updated." };
}

/** A rolled-over deposit has been paid out: archive it on the day the new one started, so
 *  the money isn't in net worth twice. Already-archived ones keep their date. */
async function archiveRolledOver(s: ParsedSaving) {
  if (s.rolled_from == null) return;
  const from = await db.getSaving(s.rolled_from);
  if (from && !from.archived_date) await db.setSavingArchived(from.id, true, s.start_date);
}

/** Put a withdrawn deposit away, or restore it. Keeps its history — unlike deleting it. */
export async function archiveSaving(id: number, archived: boolean) {
  if (!await db.getSaving(id)) return { ok: false, message: "Not found." };
  await db.setSavingArchived(id, archived);
  revalidateAll();
  return { ok: true, message: archived ? "Deposit archived." : "Deposit restored." };
}

/** Record a top-up or a withdrawal on a deposit. The form sends a positive amount and a
 *  `kind`; the row is signed (+ in, − out). */
export async function addSavingMovement(savingId: number, fd: FormData) {
  const saving = await db.getSaving(savingId);
  if (!saving) return { ok: false, message: "Deposit not found." };
  const amount = num(fd.get("amount"));
  if (amount == null || amount <= 0) return { ok: false, message: "A positive amount is required." };
  const date = str(fd.get("date")) || db.todayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "Invalid date." };
  if (date < saving.start_date) return { ok: false, message: `The deposit opened on ${saving.start_date}.` };
  const withdraw = str(fd.get("kind")) !== "topup";
  if (withdraw) {
    // Against what it held that day, and after each later withdrawal, so neither a typo nor a
    // backdated row can take out money that was never there.
    const later = saving.movements.filter((m) => m.amount < 0 && m.date > date).map((m) => m.date);
    for (const day of [date, ...later]) {
      const held = Math.round(currentValue(saving, new Date(`${day}T00:00:00Z`)));
      if (amount > held) return { ok: false, message: `It held ${fmtVND(held)} on ${day}.` };
    }
  }
  await db.addSavingMovement(savingId, date, withdraw ? -amount : amount, str(fd.get("note")) || null);
  revalidateAll();
  return { ok: true, message: withdraw ? "Withdrawal recorded." : "Top-up recorded." };
}

export async function deleteSavingMovement(id: number) {
  await db.deleteSavingMovement(id);
  revalidateAll();
  return { ok: true, message: "Movement deleted." };
}

export async function deleteSaving(id: number) {
  await db.deleteSaving(id);
  revalidateAll();
  return { ok: true, message: "Deposit deleted." };
}

const deposits = (n: number) => count(n, "deposit");

/** Bulk `archiveSaving`. */
export async function archiveSavings(ids: number[], archived: boolean) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No deposits selected." };
  await db.setSavingsArchived(list, archived);
  revalidateAll();
  return { ok: true, message: `${deposits(list.length)} ${archived ? "archived" : "restored"}.` };
}

/** Bulk earmark for a sinking fund; `goalId` null releases them. */
export async function earmarkSavings(ids: number[], goalId: number | null) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No deposits selected." };
  if (goalId != null) {
    const goal = await db.getGoal(goalId);
    if (!goal || goal.metric !== "fund" || goal.archived) return { ok: false, message: "That fund isn't open." };
    await db.setSavingsGoal(list, goalId);
    revalidateAll();
    return { ok: true, message: `${deposits(list.length)} earmarked for ${goal.name}.` };
  }
  await db.setSavingsGoal(list, null);
  revalidateAll();
  return { ok: true, message: `${deposits(list.length)} no longer earmarked.` };
}

/** Bulk `deleteSaving`. */
export async function deleteSavings(ids: number[]) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No deposits selected." };
  await db.deleteSavings(list);
  revalidateAll();
  return { ok: true, message: `${deposits(list.length)} deleted.` };
}

// ---------- debts (loans) ----------

type ParsedDebt = {
  lender: string | null;
  principal: number;
  rate: number;
  start_date: string;
  term_months: number;
  interest_type: "simple" | "compound";
  kind: "fixed" | "flexible" | "credit";
  monthly_payment: number | null;
  note: string | null;
  is_expense: boolean;
};

function parseDebt(fd: FormData): { ok: true; value: ParsedDebt } | { ok: false; message: string } {
  const principal = num(fd.get("principal"));
  const rate = num(fd.get("rate"));
  const kindRaw = str(fd.get("kind"));
  const kind = kindRaw === "flexible" ? "flexible" : kindRaw === "credit" ? "credit" : "fixed";
  const credit = kind === "credit";
  const term = num(fd.get("term_months"));
  const monthly = credit ? num(fd.get("monthly_payment")) : null;
  if (principal == null || principal <= 0)
    return { ok: false, message: "A positive amount is required." };
  if (term == null || term <= 0 || !Number.isInteger(term))
    return { ok: false, message: "The period has to be a whole number of months." };
  if (credit) {
    if (monthly == null || monthly <= 0)
      return { ok: false, message: "A monthly payment is required for a credit card debt." };
    // A bank rounds each payment, so a hair under what was borrowed is fine.
    if (monthly * term < principal * 0.99)
      return { ok: false, message: `${count(term, "payment")} of ${fmtVND(monthly)} only pays back ${fmtVND(monthly * term)} of ${fmtVND(principal)}. Check the amount, payment and months.` };
  } else if (rate == null || rate < 0)
    return { ok: false, message: "A valid interest rate is required." };
  return {
    ok: true,
    value: {
      lender: str(fd.get("lender")) || null,
      principal,
      // Installments quote no rate, so it's what the payments add up to: interest on the original
      // amount, per year, the same footing as a fixed loan's.
      rate: credit ? Math.max(0, Math.round(((monthly! * term) / principal - 1) * (12 / term) * 10_000) / 100) : rate!,
      start_date: str(fd.get("start_date")) || db.todayIso(),
      term_months: term,
      interest_type: !credit && fd.get("interest_type") === "compound" ? "compound" : "simple",
      kind,
      monthly_payment: monthly,
      note: str(fd.get("note")) || null,
      is_expense: fd.get("is_expense") === "on",
    },
  };
}

export async function addDebt(fd: FormData) {
  const p = parseDebt(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const d = p.value;
  await db.addDebt(d.lender, d.principal, d.rate, d.start_date, d.term_months, d.interest_type, d.kind, d.monthly_payment, d.note, d.is_expense);
  revalidateAll();
  return { ok: true, message: "Debt saved." };
}

export async function updateDebt(id: number, fd: FormData) {
  if (!await db.getDebt(id)) return { ok: false, message: "Not found." };
  const p = parseDebt(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const d = p.value;
  await db.updateDebt(id, d.lender, d.principal, d.rate, d.start_date, d.term_months, d.interest_type, d.kind, d.monthly_payment, d.note, d.is_expense);
  revalidateAll();
  return { ok: true, message: "Debt updated." };
}

/** Close a paid-off debt, or reopen one. Keeps every repayment — unlike deleting it. */
export async function archiveDebt(id: number, archived: boolean) {
  if (!await db.getDebt(id)) return { ok: false, message: "Not found." };
  await db.setDebtArchived(id, archived);
  revalidateAll();
  return { ok: true, message: archived ? "Debt settled." : "Debt reopened." };
}

export async function deleteDebt(id: number) {
  await db.deleteDebt(id);
  revalidateAll();
  return { ok: true, message: "Debt deleted." };
}

/** Bulk `archiveDebt`. */
export async function settleDebts(ids: number[], settled: boolean) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No debts selected." };
  await db.setDebtsArchived(list, settled);
  revalidateAll();
  return { ok: true, message: `${count(list.length, "debt")} ${settled ? "settled" : "reopened"}.` };
}

/** Bulk `deleteDebt`. */
export async function deleteDebts(ids: number[]) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No debts selected." };
  await db.deleteDebts(list);
  revalidateAll();
  return { ok: true, message: `${count(list.length, "debt")} deleted.` };
}

export async function addDebtPayment(debtId: number, fd: FormData) {
  const debt = await db.getDebt(debtId);
  if (!debt) return { ok: false, message: "Debt not found." };
  const amount = num(fd.get("amount"));
  if (amount == null || amount <= 0)
    return { ok: false, message: "A positive payment amount is required." };
  const date = str(fd.get("date")) || db.todayIso();
  const note = str(fd.get("note")) || null;
  const warning = await budgetWarning(({ payments }) => ({
    payments: [...payments, { id: 0, debt_id: debtId, date, amount, note, created_at: "" }],
  }));
  await db.addDebtPayment(debtId, date, amount, note);
  revalidateAll();
  return {
    ok: true,
    // As for a charge: say why the balance didn't move.
    message: debt.kind === "credit" && date < debt.start_date
      ? "Payment saved. It's dated before the debt's start date, so it doesn't lower what you owe."
      : "Payment recorded.",
    warning,
  };
}

export async function updateDebtPayment(id: number, fd: FormData) {
  const amount = num(fd.get("amount"));
  if (amount == null || amount <= 0)
    return { ok: false, message: "A positive payment amount is required." };
  const date = str(fd.get("date")) || db.todayIso();
  const warning = await budgetWarning(({ payments }) => ({ payments: payments.map((p) => (p.id === id ? { ...p, date, amount } : p)) }));
  const ok = await db.updateDebtPayment(id, date, amount, str(fd.get("note")) || null);
  revalidateAll();
  return { ok, message: ok ? "Payment updated." : "Payment not found.", warning };
}

export async function deleteDebtPayment(id: number) {
  await db.deleteDebtPayment(id);
  revalidateAll();
  return { ok: true, message: "Payment deleted." };
}

// ---------- card charges (credit-card spending) ----------

type ParsedCharge = { date: string; amount: number; category: string; note: string | null };

function parseCharge(fd: FormData): { ok: true; value: ParsedCharge } | { ok: false; message: string } {
  const amount = num(fd.get("amount"));
  if (amount == null || amount <= 0)
    return { ok: false, message: "A positive amount is required. Record a refund as a payment." };
  const date = str(fd.get("date")) || db.todayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "A valid date is required." };
  const cat = str(fd.get("category"));
  return {
    ok: true,
    value: {
      date,
      amount,
      category: (CARD_CATEGORIES as readonly string[]).includes(cat) ? cat : "other",
      note: str(fd.get("note")) || null,
    },
  };
}

export async function addCardCharge(debtId: number, fd: FormData) {
  const debt = await db.getDebt(debtId);
  if (!debt) return { ok: false, message: "Card not found." };
  if (debt.kind !== "credit") return { ok: false, message: "Only a credit card takes charges." };
  const p = parseCharge(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const c = p.value;
  const warning = await budgetWarning(({ charges }) => ({ charges: [...charges, { ...c, id: 0, debt_id: debtId, created_at: "" }] }));
  await db.addCardCharge(debtId, c.date, c.amount, c.category, c.note);
  revalidateAll();
  return {
    ok: true,
    // Said out loud, because otherwise the balance not moving reads as a bug.
    message: "Charge saved." +
      (isInstallment(debt) ? " It doesn't change what you owe on your installments."
        : c.date < debt.start_date ? " It's dated before the card's balance date, so it's already in that balance." : "") +
      (debt.is_expense ? " Expenses counts this card's payments, so the purchase isn't added there." : ""),
    warning,
  };
}

export async function updateCardCharge(id: number, fd: FormData) {
  const p = parseCharge(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const c = p.value;
  const warning = await budgetWarning(({ charges }) => ({ charges: charges.map((x) => (x.id === id ? { ...x, ...c } : x)) }));
  const ok = await db.updateCardCharge(id, c.date, c.amount, c.category, c.note);
  revalidateAll();
  return { ok, message: ok ? "Charge updated." : "Charge not found.", warning };
}

/** One charge or many, in one batch. */
export async function deleteCardCharges(ids: number[]) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No charges selected." };
  await db.deleteCardCharges(list);
  revalidateAll();
  return { ok: true, message: `${count(list.length, "charge")} deleted.` };
}

// ---------- expenses ----------

/** `0032` says why a photo has to stay this small. */
const MAX_PHOTO_CHARS = 90_000;
const PHOTO_DATA_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

/** `photo`: undefined leaves it as it is, null removes it. */
type ParsedExpense = { fields: db.ExpenseFields; photo: string | null | undefined };

function parseExpense(fd: FormData): { ok: true; value: ParsedExpense } | { ok: false; message: string } {
  const amount = num(fd.get("amount"));
  if (amount == null || amount <= 0) return { ok: false, message: "A positive amount is required." };
  const today = db.todayIso();
  const date = str(fd.get("date")) || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "A valid date is required." };
  // The month's totals say what has happened, and a later date would be left out of them.
  if (date > today) return { ok: false, message: "That date hasn't come yet. Record it on the day." };
  const time = str(fd.get("time"));
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, message: "A valid time is required, or leave it blank." };
  const photo = str(fd.get("photo"));
  if (photo && photo !== "remove" && (photo.length > MAX_PHOTO_CHARS || !PHOTO_DATA_URL.test(photo)))
    return { ok: false, message: "That photo couldn't be read. Try another one." };
  const cat = str(fd.get("category"));
  return {
    ok: true,
    value: { photo: photo === "remove" ? null : photo || undefined, fields: {
      date,
      time: time || null,
      amount,
      category: (EXPENSE_CATEGORIES as readonly string[]).includes(cat) ? cat : "other",
      note: str(fd.get("note")) || null,
    } },
  };
}

/** Which of this month's limits a write is about to fill, in words; null when it fills none.
 *  `change` makes the same change to what's read. Called before the write. */
async function budgetWarning(change: (now: ExpenseInput) => Partial<ExpenseInput>): Promise<string | null> {
  const [input, budget] = await Promise.all([db.expenseInput(), db.getBudget()]);
  const today = db.todayIso();
  const filled = newlyFilled(budget, expenseRows(input, today), expenseRows({ ...input, ...change(input) }, today), today.slice(0, 7));
  if (!filled.length) return null;
  return filled.map((f) => {
    const name = f.category == null ? "Your monthly budget" : `${categoryLabel(f.category)} budget`;
    const over = f.spent - f.limit;
    return f.status === "near" ? `${name} is ${Math.floor((f.spent / f.limit) * 100)}% full.`
      : over > 0 ? `${name} is full, and ${fmtVND(over)} over.` : `${name} is full.`;
  }).join(" ");
}

export async function addExpense(fd: FormData) {
  const p = parseExpense(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const { fields: e, photo } = p.value;
  const warning = await budgetWarning(({ expenses }) => ({ expenses: [...expenses, { ...e, id: 0, photo_at: null, created_at: "" }] }));
  const id = await db.addExpense(e);
  if (photo) await db.setExpensePhoto(id, photo);
  revalidateAll();
  return { ok: true, message: "Expense saved.", warning };
}

export async function updateExpense(id: number, fd: FormData) {
  const p = parseExpense(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const { fields: e, photo } = p.value;
  const warning = await budgetWarning(({ expenses }) => ({ expenses: expenses.map((x) => (x.id === id ? { ...x, ...e } : x)) }));
  const ok = await db.updateExpense(id, e);
  if (ok && photo !== undefined) await db.setExpensePhoto(id, photo);
  revalidateAll();
  return { ok, message: ok ? "Expense updated." : "Expense not found.", warning };
}

export async function deleteExpense(id: number) {
  await db.deleteExpense(id);
  revalidateAll();
  return { ok: true, message: "Expense deleted." };
}

/** The monthly limits. A blank field means no limit. */
export async function saveBudget(fd: FormData) {
  const budget = cleanBudget({
    total: num(fd.get("total")),
    categories: Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, num(fd.get(`limit-${c}`))])),
  });
  await db.setBudget(budget);
  revalidateAll();
  const any = budget.total != null || Object.keys(budget.categories).length > 0;
  return { ok: true, message: any ? "Budget saved." : "Budget cleared." };
}

// ---------- subscriptions (recurring charges) ----------

type ParsedSubscription = {
  name: string;
  amount: number;
  cycle: BillingCycle;
  start_date: string;
  category: SubscriptionCategory;
  payment_method: string | null;
  note: string | null;
};

function parseSubscription(
  fd: FormData,
): { ok: true; value: ParsedSubscription } | { ok: false; message: string } {
  const name = str(fd.get("name"));
  const amount = num(fd.get("amount"));
  const cycleRaw = str(fd.get("cycle")) as BillingCycle;
  const categoryRaw = str(fd.get("category")) as SubscriptionCategory;
  if (!name) return { ok: false, message: "A subscription name is required." };
  if (amount == null || amount <= 0)
    return { ok: false, message: "A positive amount is required." };
  return {
    ok: true,
    value: {
      name,
      amount,
      // The amount means nothing without its period, so an unrecognised cycle can't be
      // waved through the way a missing note can — but the select only ever posts one of
      // the four, so this is a guard, not a branch the UI can reach.
      cycle: BILLING_CYCLES.includes(cycleRaw) ? cycleRaw : "monthly",
      start_date: str(fd.get("start_date")) || db.todayIso(),
      category: SUBSCRIPTION_CATEGORIES.includes(categoryRaw) ? categoryRaw : "Other",
      payment_method: str(fd.get("payment_method")) || null,
      note: str(fd.get("note")) || null,
    },
  };
}

export async function addSubscription(fd: FormData) {
  const p = parseSubscription(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const s = p.value;
  await db.addSubscription(s.name, s.amount, s.cycle, s.start_date, s.category, s.payment_method, s.note);
  revalidateAll();
  return { ok: true, message: "Subscription saved." };
}

export async function updateSubscription(id: number, fd: FormData) {
  if (!await db.getSubscription(id)) return { ok: false, message: "Not found." };
  const p = parseSubscription(fd);
  if (!p.ok) return { ok: false, message: p.message };
  const s = p.value;
  await db.updateSubscription(id, s.name, s.amount, s.cycle, s.start_date, s.category, s.payment_method, s.note);
  revalidateAll();
  return { ok: true, message: "Subscription updated." };
}

/** Stop a plan billing, or put it back on its schedule. Keeps what it has cost you —
 *  unlike deleting it, which is for a row you added by mistake. */
export async function cancelSubscription(id: number, cancelled: boolean) {
  if (!await db.getSubscription(id)) return { ok: false, message: "Not found." };
  await db.setSubscriptionCancelled(id, cancelled);
  revalidateAll();
  return { ok: true, message: cancelled ? "Subscription cancelled." : "Subscription resumed." };
}

export async function deleteSubscription(id: number) {
  await db.deleteSubscription(id);
  revalidateAll();
  return { ok: true, message: "Subscription deleted." };
}

/** Bulk `cancelSubscription`. */
export async function cancelSubscriptions(ids: number[], cancelled: boolean) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No subscriptions selected." };
  await db.setSubscriptionsCancelled(list, cancelled);
  revalidateAll();
  return { ok: true, message: `${count(list.length, "subscription")} ${cancelled ? "cancelled" : "resumed"}.` };
}

/** Bulk `deleteSubscription`. */
export async function deleteSubscriptions(ids: number[]) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No subscriptions selected." };
  await db.deleteSubscriptions(list);
  revalidateAll();
  return { ok: true, message: `${count(list.length, "subscription")} deleted.` };
}

// ---------- goals ----------

type ParsedGoal = {
  name: string;
  metric: GoalMetric;
  target: number;
  target_ccy: TargetCurrency;
  target_amount: number | null;
  baseline: number;
  monthly_plan: number | null;
  target_date: string | null;
  note: string | null;
  /** An apartment fund's down payment %, else null. */
  down_payment_pct: number | null;
};

/**
 * `rates` is VND per unit of each foreign currency (`db.fxRates().rate`). It's a parameter
 * rather than a read in here because parsing a form is sync and because the caller already
 * has to touch the DB — but it does mean a dollar goal cannot be saved before the first
 * rate has landed, which is exactly what the error below says.
 */
function parseGoal(
  fd: FormData,
  rates: Record<string, number>,
): { ok: true; value: ParsedGoal } | { ok: false; message: string } {
  const name = str(fd.get("name"));
  const metricRaw = str(fd.get("metric")) as GoalMetric;
  const metric = GOAL_METRICS.includes(metricRaw) ? metricRaw : "net_worth";
  const ccyRaw = str(fd.get("target_ccy")) as TargetCurrency;
  const ccy: TargetCurrency = TARGET_CURRENCIES.includes(ccyRaw) ? ccyRaw : "VND";
  // The one amount field means whatever the currency picker says it means: dong for a VND
  // goal, whole dollars for a USD one.
  const amount = num(fd.get("target"));
  const rate = ccy === "VND" ? 1 : rates[ccy];
  if (ccy !== "VND" && !rate)
    return {
      ok: false,
      message: `No ${ccy} exchange rate yet — refresh prices, then save this goal.`,
    };
  const target = amount == null ? null : Math.round(amount * rate);
  const isFund = metric === "fund";
  // A fund starts empty by definition — its balance IS its progress, so there's nothing
  // to measure from and no baseline field on the form.
  const baseline = isFund ? 0 : (num(fd.get("baseline")) ?? 0);
  const plan = num(fd.get("monthly_plan"));
  // Only a fund can be an apartment: the money saved for it is the fund's cash and deposits.
  const downPct = isFund && fd.get("apartment") === "on" ? num(fd.get("down_payment_pct")) : null;
  if (!name) return { ok: false, message: "A goal name is required." };
  if (isFund && fd.get("apartment") === "on" && (downPct == null || downPct <= 0 || downPct > 100))
    return { ok: false, message: "The down payment is a percentage, from 1 to 100." };
  if (target == null || target <= 0)
    return { ok: false, message: "A target amount is required." };
  // A debt goal counts DOWN from the baseline, so the two can't be the same number —
  // there'd be no distance to cover and the bar could never move.
  if (metric === "debts" && baseline <= target)
    return { ok: false, message: "For a debt goal the starting balance must be above the target." };
  if (metric !== "debts" && baseline >= target)
    return { ok: false, message: "The target must be above the starting point." };
  return {
    ok: true,
    value: {
      name,
      metric,
      target,
      target_ccy: ccy,
      // Only a foreign goal keeps an amount — for a VND one the target IS the amount, and
      // storing it twice would leave two numbers that could disagree.
      target_amount: ccy === "VND" ? null : amount,
      baseline,
      monthly_plan: plan != null && plan > 0 ? plan : null,
      target_date: str(fd.get("target_date")) || null,
      note: str(fd.get("note")) || null,
      down_payment_pct: downPct,
    },
  };
}

export async function addGoal(fd: FormData) {
  const p = parseGoal(fd, (await db.fxRates()).rate);
  if (!p.ok) return { ok: false, message: p.message };
  const g = p.value;
  const id = await db.addGoal(g.name, g.metric, g.target, g.baseline, g.monthly_plan, g.target_date, g.note,
    g.target_ccy, g.target_amount);
  if (g.down_payment_pct != null) await db.setGoalDownPayment(id, g.down_payment_pct);
  revalidateAll();
  return { ok: true, message: g.down_payment_pct != null ? "Goal saved. Now place the apartment to price it." : "Goal saved." };
}

export async function updateGoal(id: number, fd: FormData) {
  const [existing, fx] = await Promise.all([db.getGoal(id), db.fxRates()]);
  if (!existing) return { ok: false, message: "Not found." };
  const p = parseGoal(fd, fx.rate);
  if (!p.ok) return { ok: false, message: p.message };
  const g = p.value;
  // Switching a fund to another metric would strand its ledger — the money would vanish
  // from net worth while its rows sat in the table. Renaming and re-targeting are fine.
  // Its earmarks too: a deposit or holding set aside for a goal that isn't a fund is left out
  // of your other goals and fills none.
  if (existing.metric === "fund" && g.metric !== "fund") {
    const [ledger, deposits, held] = await Promise.all([
      db.listGoalContributions(id), db.savingsByGoal(), db.holdingsByGoal(),
    ]);
    if (ledger.length || deposits[id]?.length || held[id]?.length)
      return {
        ok: false,
        message: "This fund holds money. Withdraw it and release its deposits and holdings (or mark it as bought) before changing what it tracks.",
      };
  }
  await db.updateGoal(id, g.name, g.metric, g.target, g.baseline, g.monthly_plan, g.target_date, g.note,
    g.target_ccy, g.target_amount);
  // Turning it off keeps the location and comps, so turning it back on loses nothing.
  await db.setGoalDownPayment(id, g.down_payment_pct);
  revalidateAll();
  return { ok: true, message: "Goal updated." };
}

/** Put money into a sinking fund (or take it out — a negative amount is a withdrawal). */
export async function addGoalContribution(goalId: number, fd: FormData) {
  const goal = await db.getGoal(goalId);
  if (!goal) return { ok: false, message: "Goal not found." };
  if (goal.metric !== "fund")
    return { ok: false, message: "Only a sinking fund holds money." };
  const amount = num(fd.get("amount"));
  if (amount == null || amount === 0)
    return { ok: false, message: "An amount is required." };
  const withdraw = str(fd.get("direction")) === "withdraw";
  const signed = withdraw ? -Math.abs(amount) : Math.abs(amount);
  // A pot can't go below empty: the shortfall would come off net worth.
  const cash = withdraw ? await db.fundCash(goalId) : 0;
  if (withdraw && Math.abs(amount) > cash) return { ok: false, message: `The fund holds ${fmtVND(cash)} in cash.` };
  await db.addGoalContribution(goalId, str(fd.get("date")) || db.todayIso(), signed, str(fd.get("note")) || null);
  revalidateAll();
  return { ok: true, message: withdraw ? "Withdrawal recorded." : "Money added." };
}

export async function deleteGoalContribution(id: number) {
  await db.deleteGoalContribution(id);
  revalidateAll();
  return { ok: true, message: "Entry deleted." };
}

/**
 * You bought the thing: drain the cash pot in one withdrawal and archive the goal.
 *
 * Earmarked deposits are only un-earmarked, never deleted. A deposit is real money in a
 * real bank until you actually withdraw it — Netlens can't cash it out for you, and
 * deleting the row here would erase it from net worth while the bank still holds it. Once
 * you've broken the deposit for real, delete it on the Savings page.
 *
 * Earmarked holdings are released the same way: selling one is a transaction, at a price
 * only you know, so it's recorded on Investments when it happens.
 */
export async function spendGoalFund(goalId: number) {
  const goal = await db.getGoal(goalId);
  if (!goal) return { ok: false, message: "Goal not found." };
  if (goal.metric !== "fund") return { ok: false, message: "Only a sinking fund holds money." };

  const cash = await db.fundCash(goalId);
  const [savingsBy, holdingsBy] = await Promise.all([db.savingsByGoal(), db.holdingsByGoal()]);
  const deposits = savingsBy[goalId] ?? [];
  const holdings = holdingsBy[goalId] ?? [];
  if (cash <= 0 && deposits.length === 0 && holdings.length === 0) return { ok: false, message: "This fund is empty." };

  if (cash > 0) await db.addGoalContribution(goalId, db.todayIso(), -Math.round(cash), `Bought: ${goal.name}`);
  await db.unlinkGoalSavings(goalId);
  await db.unlinkGoalHoldings(goalId);
  await db.setGoalArchived(goalId, true);
  revalidateAll();

  const parts = [cash > 0 ? `${fmtVND(cash)} in cash spent` : null,
    deposits.length > 0
      ? `${deposits.length} deposit${deposits.length === 1 ? "" : "s"} released — delete ${deposits.length === 1 ? "it" : "them"} on Savings once withdrawn`
      : null,
    holdings.length > 0
      ? `${holdings.length} holding${holdings.length === 1 ? "" : "s"} released — record the sale on Investments`
      : null].filter(Boolean);
  return { ok: true, message: `${parts.join(" · ")} — goal archived.` };
}

/** Move a goal one place up or down your ranking. */
export async function moveGoal(id: number, direction: "up" | "down") {
  const moved = await db.moveGoal(id, direction);
  if (!moved) return { ok: false, message: "Already at the end." };
  revalidateAll();
  return { ok: true, message: "" };
}

export async function archiveGoal(id: number, archived: boolean) {
  if (!await db.getGoal(id)) return { ok: false, message: "Not found." };
  await db.setGoalArchived(id, archived);
  revalidateAll();
  return { ok: true, message: archived ? "Goal archived." : "Goal restored." };
}

export async function deleteGoal(id: number) {
  await db.deleteGoal(id);
  revalidateAll();
  return { ok: true, message: "Goal deleted." };
}

// ---------- real estate (land valuation) ----------

const oneOf = <T extends string>(list: readonly T[], v: string, fallback: T): T =>
  (list as readonly string[]).includes(v) ? (v as T) : fallback;

/** Hosts a shared map link may pass through on its way to the coordinates. Anything else is
 *  refused rather than fetched — this runs on the server, with whatever the form says. */
const MAP_HOSTS = /(^|\.)(goo\.gl|google\.com|google\.com\.vn)$/;

/**
 * Coordinates from what was pasted. A link shared from the Google Maps app is a short
 * `maps.app.goo.gl` one with no coordinates in it until it's followed, so the server follows
 * it — a few redirects at most, and only through Google's own hosts.
 */
async function resolveLocation(input: string): Promise<LatLng | null> {
  const direct = parseLatLng(input);
  if (direct) return direct;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  for (let hop = 0; hop < 4 && MAP_HOSTS.test(url.hostname); hop++) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      const next = res.headers.get("location");
      if (!next) return null;
      const hit = parseLatLng(next);
      if (hit) return hit;
      url = new URL(next, url);
    } catch {
      return null;
    }
  }
  return null;
}

const LOCATION_HELP = "Paste coordinates (10.4012, 107.2345) or a Google Maps link.";

export async function saveProperty(instrument: string, fd: FormData) {
  // A Real Estate holding, or an apartment goal's `goal:<id>`.
  const goalId = goalIdOfProperty(instrument);
  if (goalId != null) {
    if ((await db.getGoal(goalId))?.down_payment_pct == null)
      return { ok: false, message: "That isn't an apartment goal." };
  } else {
    const inst = await db.getInstrument(instrument);
    if (!inst || inst.asset_type !== "Real Estate")
      return { ok: false, message: "That isn't a Real Estate holding." };
  }
  const at = await resolveLocation(str(fd.get("location")));
  if (!at) return { ok: false, message: LOCATION_HELP };
  const area = num(fd.get("area_m2"));
  if (area == null || area <= 0) return { ok: false, message: "A positive area (m²) is required." };
  const radius = num(fd.get("radius_km")) ?? 3;
  if (radius <= 0 || radius > 50) return { ok: false, message: "Radius must be between 0 and 50 km." };
  await db.saveProperty(
    instrument, at.lat, at.lng, area,
    // An apartment goal is always an apartment, so only flats are comps for it.
    goalId != null ? "apartment" : oneOf<LandUse>(LAND_USES, str(fd.get("land_use")), "residential"),
    oneOf<RoadAccess>(ROAD_ACCESS, str(fd.get("access")), "alley"),
    radius, str(fd.get("note")) || null,
  );
  revalidateAll();
  return { ok: true, message: "Location saved." };
}

export async function deleteProperty(instrument: string) {
  await db.deleteProperty(instrument);
  revalidateAll();
  return { ok: true, message: "Location removed. The holding keeps its value." };
}

async function parseComp(
  fd: FormData,
): Promise<{ ok: true; value: CompInput } | { ok: false; message: string }> {
  const at = await resolveLocation(str(fd.get("location")));
  if (!at) return { ok: false, message: LOCATION_HELP };
  const area = num(fd.get("area_m2"));
  if (area == null || area <= 0) return { ok: false, message: "A positive area (m²) is required." };
  const price = num(fd.get("price"));
  if (price == null || price <= 0) return { ok: false, message: "A positive price is required." };
  return {
    ok: true,
    value: {
      lat: at.lat,
      lng: at.lng,
      area_m2: area,
      price,
      date: str(fd.get("date")) || db.todayIso(),
      kind: oneOf<CompKind>(COMP_KINDS, str(fd.get("kind")), "asking"),
      land_use: oneOf<LandUse>(LAND_USES, str(fd.get("land_use")), "residential"),
      access: oneOf<RoadAccess>(ROAD_ACCESS, str(fd.get("access")), "alley"),
      label: str(fd.get("label")) || null,
      source: str(fd.get("source")) || null,
      note: str(fd.get("note")) || null,
    },
  };
}

export async function addComp(instrument: string, fd: FormData) {
  if (!await db.getProperty(instrument)) return { ok: false, message: "Set the location first." };
  const p = await parseComp(fd);
  if (!p.ok) return { ok: false, message: p.message };
  await db.addComp(instrument, p.value);
  revalidateAll();
  return { ok: true, message: "Comp added." };
}

export async function updateComp(id: number, fd: FormData) {
  if (!await db.getComp(id)) return { ok: false, message: "Not found." };
  const p = await parseComp(fd);
  if (!p.ok) return { ok: false, message: p.message };
  await db.updateComp(id, p.value);
  revalidateAll();
  return { ok: true, message: "Comp updated." };
}

export async function deleteComp(id: number) {
  await db.deleteComp(id);
  revalidateAll();
  return { ok: true, message: "Comp deleted." };
}

/** Delete the plot's comps farther out than its radius, which on its own only weighs them
 *  down (`scoreComp`). For after shrinking the radius: what's left is what a search today
 *  would find. Distances are worked out here, not taken from the page. */
export async function removeFarComps(instrument: string) {
  const property = await db.getProperty(instrument);
  if (!property) return { ok: false, message: "Set the location first." };
  const far = (await db.listComps(instrument)).filter((c) => distanceKm(property, c) > property.radius_km);
  if (!far.length) return { ok: false, message: `No comps beyond ${property.radius_km} km.` };
  await db.deleteComps(instrument, far.map((c) => c.id));
  revalidateAll();
  return { ok: true, message: `Removed ${far.length} comp${far.length === 1 ? "" : "s"} beyond ${property.radius_km} km.` };
}

/** Nhà Tốt listings around a placed plot, each flagged if it's already one of *this plot's*
 *  comps (matched on its listing URL, which is what an import stores as `source`). */
export async function findListings(
  instrument: string,
): Promise<{ ok: true; listings: (Listing & { added: boolean })[] } | { ok: false; message: string }> {
  const property = await db.getProperty(instrument);
  if (!property) return { ok: false, message: "Set the location first." };
  const [found, comps] = await Promise.all([
    nearbyListings(property, property.radius_km, property.land_use === "apartment"), db.listComps(instrument),
  ]);
  if (!found.ok) return found;
  const have = new Set(comps.map((c) => c.source));
  return { ok: true, listings: found.listings.map((l) => ({ ...l, added: have.has(l.url) })) };
}

/**
 * Save the chosen listings as asking-price comps. Takes ids, not listings: the search is run
 * again here, so what's stored is what Nhà Tốt says rather than whatever the browser sent.
 */
export async function importListings(instrument: string, ids: number[]) {
  const property = await db.getProperty(instrument);
  if (!property) return { ok: false, message: "Set the location first." };
  const [found, comps] = await Promise.all([
    nearbyListings(property, property.radius_km, property.land_use === "apartment"), db.listComps(instrument),
  ]);
  if (!found.ok) return found;
  const want = new Set(ids);
  const have = new Set(comps.map((c) => c.source));
  const picked = found.listings.filter((l) => want.has(l.id) && !have.has(l.url));
  await db.addComps(instrument, picked.map(listingComp));
  revalidateAll();
  const gone = ids.length - picked.length;
  return {
    ok: true,
    message: `Added ${picked.length} comp${picked.length === 1 ? "" : "s"} from Nhà Tốt.` +
      (gone > 0 ? ` ${gone} had already been added or were taken down.` : ""),
  };
}

/** Most listings one refresh re-reads. Each is an upstream request, and a Worker invocation
 *  has a subrequest budget; the stalest go first, so a second press covers the rest. */
const MAX_PRICE_CHECKS = 40;

/**
 * Re-read every Nhà Tốt comp of a plot from the listing itself: a new ask replaces the old,
 * and a listing taken down is marked, not deleted. Comps you entered by hand have no listing
 * to re-read and are left alone. Only price, area and date change — a land use or road you
 * corrected on a comp stays corrected.
 */
export async function refreshCompPrices(instrument: string) {
  const targets = (await db.listComps(instrument))
    .flatMap((c) => {
      const id = listingId(c.source);
      return id == null ? [] : [{ comp: c, id }];
    })
    .sort((a, b) => a.comp.date.localeCompare(b.comp.date))
    .slice(0, MAX_PRICE_CHECKS);
  if (targets.length === 0)
    return { ok: false, message: "No Nhà Tốt comps to refresh. Comps you entered by hand have no listing to re-read." };

  const checks = await checkListings(targets.map((t) => t.id));
  const today = db.todayIso();
  const listed = targets.flatMap((t, i) => {
    const c = checks[i];
    return c.status === "listed" ? [{ id: t.comp.id, price: c.price, area_m2: c.area_m2, date: today, was: t.comp }] : [];
  });
  const gone = targets.filter((_, i) => checks[i].status === "gone");
  const unknown = checks.filter((c) => c.status === "unknown").length;
  if (listed.length === 0 && gone.length === 0)
    return { ok: false, message: "Couldn't reach Nhà Tốt. Try again in a moment." };

  await db.applyCompRefresh(listed, gone.map((t) => ({ id: t.comp.id, date: today })));
  revalidateAll();
  const repriced = listed.filter((l) => l.price !== l.was.price || l.area_m2 !== l.was.area_m2).length;
  const newlyGone = gone.filter((t) => t.comp.delisted_on == null).length;
  const parts = [
    repriced > 0 ? `${repriced} new price${repriced === 1 ? "" : "s"}` : "no price has changed",
    newlyGone > 0 && `${newlyGone} no longer listed`,
    unknown > 0 && `${unknown} couldn't be read`,
  ].filter(Boolean);
  return { ok: true, message: `Checked ${targets.length} listing${targets.length === 1 ? "" : "s"}: ${parts.join(", ")}.` };
}

export async function addIndexPoint(instrument: string, fd: FormData) {
  if (!await db.getProperty(instrument)) return { ok: false, message: "Set the location first." };
  const level = num(fd.get("level"));
  if (level == null || level <= 0) return { ok: false, message: "A positive index level is required." };
  await db.savePropertyIndexPoint(instrument, str(fd.get("date")) || db.todayIso(), level, str(fd.get("source")) || null);
  revalidateAll();
  return { ok: true, message: "Index reading saved." };
}

export async function deleteIndexPoint(instrument: string, date: string) {
  await db.deletePropertyIndexPoint(instrument, date);
  revalidateAll();
  return { ok: true, message: "Index reading deleted." };
}

/**
 * Book the estimate's *low* end as the holding's value. Recomputed here rather than taken
 * from the client, so what's written is what the evidence says right now. The low end,
 * because net worth is a number you plan against — the same reason goals assume 0% return.
 */
export async function applyEstimate(instrument: string) {
  const [inst, property, comps, index, anchors] = await Promise.all([
    db.getInstrument(instrument), db.getProperty(instrument), db.listComps(instrument),
    db.listPropertyIndex(instrument), db.realEstateAnchors(),
  ]);
  if (!inst || !property) return { ok: false, message: "Set the location first." };
  // `holdingValue` prefers units × price whenever both exist, so a manual value written
  // under them would be saved and then silently never read.
  if (inst.quantity != null && inst.last_price != null)
    return { ok: false, message: "This holding is valued by units × price, not a manual value." };
  const v = estimate(property, comps, index, anchors[instrument] ?? null, db.todayIso());
  if (v.method === "none" || v.low <= 0) return { ok: false, message: "Nothing to estimate from yet." };
  await db.recordValuation(inst.name, v.low, "estimate", inst.manual_value);
  revalidateAll();
  return { ok: true, message: `${inst.name} now valued at ${fmtVND(v.low)} from today.` };
}

/** Undo a booking. The holding goes back to the latest value booked before it. */
export async function deleteValuation(instrument: string, date: string) {
  await db.deleteValuation(instrument, date);
  revalidateAll();
  return { ok: true, message: "Booking removed." };
}

/**
 * A Real Estate value typed on Investments is a booking too, dated today — or the history
 * would treat it the old way and move the change onto the purchase day. Other manually-valued
 * holdings keep the one flat figure they always had.
 */
async function recordManualEdit(before: Instrument | undefined, assetType: string, manual: number | null) {
  if (!before || assetType !== "Real Estate" || manual == null || manual === before.manual_value) return;
  await db.recordValuation(before.name, manual, "manual", before.manual_value);
}

// ---------- holdings ----------

/** A logo the browser drew is a 96px PNG/WebP/JPEG of a few KB; this is generous headroom
 *  for that, and a hard stop for anything that skipped the resize. */
const MAX_LOGO_CHARS = 200_000;
const LOGO_DATA_URL = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;

/** The form's `logo` field: blank = leave it, "remove" = drop the upload, else a data: URL. */
async function applyLogo(name: string, fd: FormData): Promise<string | null> {
  const logo = str(fd.get("logo"));
  if (!logo) return null;
  if (logo === "remove") {
    await db.setInstrumentLogo(name, null);
    return null;
  }
  if (logo.length > MAX_LOGO_CHARS || !LOGO_DATA_URL.test(logo))
    return "The logo must be a PNG, WebP or JPEG image.";
  await db.setInstrumentLogo(name, logo);
  return null;
}

/**
 * The fund a holding form earmarks it for: `undefined` when the form has no such field (no
 * fund to pick, so leave the holding as it is), null for "Not earmarked", else a fund's id.
 * Only a sinking fund holds money, so any other goal is refused.
 */
async function parseHoldingGoal(fd: FormData): Promise<{ ok: true; goalId: number | null | undefined } | { ok: false; message: string }> {
  if (!fd.has("goal_id")) return { ok: true, goalId: undefined };
  const id = num(fd.get("goal_id"));
  if (id == null) return { ok: true, goalId: null };
  const goal = await db.getGoal(id);
  if (!goal || goal.metric !== "fund") return { ok: false, message: "A holding can only be earmarked for a sinking fund." };
  return { ok: true, goalId: id };
}

export async function addHolding(fd: FormData) {
  const name = str(fd.get("name"));
  if (!name) return { ok: false, message: "A holding name is required." };
  if (await db.getInstrument(name)) return { ok: false, message: `"${name}" already exists.` };
  const goal = await parseHoldingGoal(fd);
  if (!goal.ok) return goal;
  await db.addInstrument(
    name,
    str(fd.get("asset_type")) || "Funds",
    str(fd.get("price_source")) || "manual",
    str(fd.get("symbol")) || null,
    // Never typed in: a holding's quantity is what its transactions add up to (see
    // `adjustQuantity`), so it starts with none and its first buy sets it.
    null,
    num(fd.get("manual_value")),
  );
  if (goal.goalId != null) await db.setInstrumentGoal(name, goal.goalId);
  const logoError = await applyLogo(name, fd);
  revalidateAll();
  if (logoError) return { ok: true, message: `Holding added, but not its logo. ${logoError}` };
  return { ok: true, message: "Holding added." };
}

export async function updateHolding(name: string, fd: FormData) {
  const before = await db.getInstrument(name);
  if (!before) return { ok: false, message: "Holding not found." };
  const to = str(fd.get("name")) || name;
  if (to !== name && (await db.getInstrument(to)))
    return { ok: false, message: `"${to}" already exists.` };
  const goal = await parseHoldingGoal(fd);
  if (!goal.ok) return goal;
  const assetType = str(fd.get("asset_type")) || "Funds";
  const manual = num(fd.get("manual_value"));
  await db.updateInstrumentFields(
    name,
    assetType,
    str(fd.get("price_source")) || "manual",
    str(fd.get("symbol")) || null,
    manual,
  );
  await recordManualEdit(before, assetType, manual);
  if (goal.goalId !== undefined && goal.goalId !== before.goal_id) await db.setInstrumentGoal(name, goal.goalId);
  const logoError = await applyLogo(name, fd);
  // Last, so everything above wrote under the old name and moves with the rest.
  if (to !== name) await db.renameInstrument(name, to);
  revalidateAll();
  const done = to !== name ? `Renamed to "${to}".` : "Holding updated.";
  if (logoError) return { ok: true, message: `${done} Not its logo: ${logoError}` };
  return { ok: true, message: done };
}

/**
 * The one way to change a holding's quantity by hand: a units adjustment — a transaction
 * with no money and the difference in units — dated and explained. Coins moved to a cold
 * wallet net of the network fee, dust swept by an exchange, a recount.
 *
 * Typing over the quantity used to replace it in place, with no date and no reason. The new
 * figure then applied to every past day too, so a fee vanished from the P&L instead of
 * landing on the day it was paid, and nothing said what had happened. The holding forms no
 * longer send a quantity, and the server ignores one if they do.
 */
export async function adjustQuantity(name: string, fd: FormData) {
  const inst = await db.getInstrument(name);
  if (!inst) return { ok: false, message: "Holding not found." };
  const target = num(fd.get("quantity"));
  const reason = str(fd.get("reason"));
  if (target == null || target < 0) return { ok: false, message: "Enter the quantity it holds now." };
  if (!reason) return { ok: false, message: "Say why the quantity changed — it's the only record of it." };
  const delta = Math.round((target - (inst.quantity ?? 0)) * 1e8) / 1e8;
  if (!delta) return { ok: false, message: "That's the quantity it already has." };
  await db.addTransaction(str(fd.get("date")) || db.todayIso(), inst.asset_type, name, 0, delta, reason);
  revalidateAll();
  return { ok: true, message: `Logged a units adjustment of ${delta > 0 ? "+" : "−"}${fmtUnits(Math.abs(delta))}.` };
}

export async function setHoldingArchived(name: string, archived: boolean) {
  if (!await db.getInstrument(name)) return { ok: false, message: "Holding not found." };
  await db.setInstrumentArchived(name, archived);
  revalidateAll();
  return { ok: true, message: archived ? "Holding archived." : "Holding restored." };
}

export async function deleteHolding(name: string) {
  if (await db.instrumentInUse(name))
    return { ok: false, message: "Remove its transactions and recurring rules first." };
  await db.deleteInstrument(name);
  revalidateAll();
  return { ok: true, message: "Holding deleted." };
}

export async function saveHoldings(fd: FormData) {
  const rows = Number(fd.get("rows") ?? 0);
  // Read once up front: a Real Estate row whose value changed is booked, which needs the
  // value it had before this save overwrote it.
  const before = new Map((await db.listInstruments()).map((i) => [i.name, i]));
  for (let i = 0; i < rows; i++) {
    const name = str(fd.get(`inst_${i}`));
    if (!name) continue;
    const assetType = str(fd.get(`type_${i}`)) || "Funds";
    const manual = num(fd.get(`manual_${i}`));
    await db.updateInstrumentFields(
      name,
      assetType,
      str(fd.get(`source_${i}`)) || "manual",
      str(fd.get(`symbol_${i}`)) || null,
      manual,
    );
    await recordManualEdit(before.get(name), assetType, manual);
  }
  revalidateAll();
  return { ok: true, message: "Holdings saved." };
}

/**
 * Refresh now, on demand — the header button and the pull-to-refresh gesture, and nothing
 * else. The *schedule* is the cron's (see `setPriceRefresh` and `refreshScheduled`); this
 * is the reader saying "don't wait for it".
 *
 * It also pulls the last couple of days of closes/NAVs: a fund publishes its NAV a day
 * late, so a live refresh alone can't move it and the day would otherwise sit unsettled
 * until the 12h backfill. That used to be conditional, because the every-few-seconds
 * auto-tick called this too and would have hit each upstream history feed every minute.
 * There is no auto-tick in the browser any more, so every call is a deliberate one and
 * they all want the full thing.
 */
export async function refreshPrices() {
  const [updated, errors] = await refreshAll();
  errors.push(...(await refreshRecentHistory())[1]);
  revalidateAll();
  return {
    ok: errors.length === 0,
    message: `Updated ${updated} price(s).` + (errors.length ? ` ${errors.length} failed.` : ""),
    // Per-source failure reasons, so the client can log which feed was down — the toast
    // only has room for the count.
    errors,
  };
}

/** Save one DataTable's layout for every device. No `revalidateAll`: nothing server-drawn
 *  depends on it, and the table that sent it already shows it. */
export async function saveTableConfig(key: string, config: unknown) {
  const json = JSON.stringify(config ?? null);
  if (!/^[a-z0-9-]{1,64}$/.test(String(key)) || !config || typeof config !== "object" || json.length > 16_000) {
    return { ok: false };
  }
  await db.setTableConfig(key, json);
  return { ok: true };
}

/**
 * Set how often the *server* re-quotes prices, for the whole account.
 *
 * One clock, stored once. The cadence used to be a localStorage value per browser, and the
 * browser that held it did the fetching — so the schedule was whatever tab happened to be
 * open, two devices ran two of them, and the setting could not be changed from the phone
 * for the laptop. Writing it here means the cron in `custom-worker.ts` is the only thing
 * that fetches on a schedule, and every device is merely reading what it wrote.
 *
 * No `revalidateAll()`: nothing server-rendered is derived from the cadence. The pill that
 * sets it reads `/api/price-status`, which is uncached.
 */
export async function setPriceRefresh(ms: number) {
  const value = normalizePriceRefreshMs(ms);
  await db.setPriceRefreshMs(value);
  const label = PRICE_REFRESH_INTERVALS.find((i) => i.ms === value)?.label;
  return {
    ok: true,
    ms: value,
    // `setPriceRefreshMs` also turns a schedule off — a flat pick replaces it.
    message: value ? `Prices refresh every ${label}, on every device.` : "Automatic price refresh off.",
  };
}

/** Save the cron schedule (Settings → Price refresh). Every line must parse — a typo is
 *  refused here rather than silently never matching. Nothing server-rendered reads it; the
 *  header picks it up from `/api/price-status`. */
export async function savePriceSchedule(input: PriceRefreshSchedule) {
  const cron = String(input.cron ?? "").trim();
  const lines = cronLines(cron);
  if (input.enabled && !lines.length) return { ok: false, message: "Add at least one cron line." };
  for (const line of lines) {
    try { parseCron(line); } catch (e) { return { ok: false, message: (e as Error).message }; }
  }
  const enabled = input.enabled === true;
  await db.setPriceSchedule({ enabled, cron });
  return { ok: true, message: enabled ? "Prices now refresh on your cron schedule." : "Schedule saved, off." };
}

/** Settings → Investing streak: where the streak's monthly bar comes from. A typed amount is
 *  kept whichever mode is picked, so switching back to it restores the figure. */
export async function saveStreakCommitment(input: { mode: string; amount: number | null }) {
  const mode = COMMITMENT_MODES.find((m) => m === input.mode);
  if (!mode) return { ok: false, message: "Pick where the commitment comes from." };
  const amount = input.amount != null && Number.isFinite(input.amount) && input.amount > 0 ? Math.round(input.amount) : null;
  if (mode === "custom" && amount == null) return { ok: false, message: "Enter a monthly amount above zero." };
  await db.setStreakCommitment({ mode, amount });
  revalidateAll();
  revalidatePath("/settings/streak");
  return { ok: true, message: "Streak commitment saved." };
}

/** The dashboard card's button: write the market summary now. Each press uses some of Workers AI's daily allowance. */
export async function summarizeMarket() {
  try {
    await writeSummary(getCloudflareContext().env.AI);
  } catch (e) {
    return { ok: false, message: `${(e as Error).message}.` };
  }
  revalidatePath("/");
  return { ok: true, message: "Summary written." };
}

/** The chat window: answer the last message. */
export async function askChat(input: unknown): Promise<{ ok: true; reply: ChatMessage } | { ok: false; message: string }> {
  const messages = cleanChat(input);
  if (!messages) return { ok: false, message: "Type a question first." };
  try {
    // Books what's due first, as the pages do, so an answer agrees with the page you'd check it on.
    if (await db.materializeRecurring()) revalidateAll();
    return { ok: true, reply: await answer(getCloudflareContext().env.AI, messages) };
  } catch (e) {
    const reason = (e instanceof Error ? e.message : String(e)).replace(/\.$/, "");
    console.error(`[chat] failed: ${reason}`, e);
    return { ok: false, message: `${reason}.` };
  }
}

/** Settings → AI summary: when the cron writes one. It's read on the next tick. */
export async function saveSummarySchedule(input: unknown) {
  const schedule = parseSummarySchedule(input);
  if (!schedule) return { ok: false, message: "Enter a time." };
  await db.setSummarySchedule(schedule);
  revalidatePath("/settings/ai-summary");
  const { days, time } = schedule;
  return {
    ok: true,
    message: days === "off" ? "Automatic summaries are off."
      : `Summaries are now written ${days === "daily" ? "every day" : "on trading days"} at ${time}.`,
  };
}

/** Settings → AI summary: the persona steps, saved after each answer. */
export async function savePersona(input: unknown) {
  await db.setPersona(cleanPersona(input));
  revalidatePath("/");
  revalidatePath("/settings/ai-summary");
  return { ok: true, message: "Persona saved. The next summary will use it." };
}

/** Turn the saved schedule on or off — the header pill's "On schedule" item. */
export async function setPriceScheduleEnabled(enabled: boolean) {
  return savePriceSchedule({ ...(await db.getPriceSchedule()), enabled });
}

/**
 * Refetch the full daily history behind the P&L chart, now, ignoring the 12h throttle
 * (`maxAgeHours = 0` — the age of `history_fetched_at` can never be below zero, so the
 * early return can't fire).
 *
 * The chart is reconstructed on every request from `price_history`, so there is nothing
 * stored to "rebuild" but those closes — refetch them and the whole series moves. Worth
 * having a button for when a feed backfilled a day it had previously skipped, or served a
 * bad close that has since been corrected: waiting up to 12h for the cron to notice is the
 * whole complaint.
 *
 * Upserts, like every other history fetch — it corrects and extends what is stored and
 * never drops it. A row for an instrument no longer served upstream therefore survives,
 * which is why this is a refetch rather than a wipe-and-reload: a partial upstream failure
 * must not be able to leave the chart with less history than it started with.
 *
 * Slow by nature (every instrument's full range, from four upstreams), so the caller is
 * expected to show it as pending rather than fire it silently.
 */
export async function rebuildPnlHistory() {
  const [updated, errors] = await refreshHistory(0);
  revalidateAll();
  return {
    ok: errors.length === 0,
    message:
      `Rebuilt history for ${updated} holding${updated === 1 ? "" : "s"}.` +
      (errors.length ? ` ${errors.length} failed.` : ""),
    errors,
  };
}

// ---------- price sources ----------

/** Build a source config from the form fields, minus key validation (which only the
 *  save paths enforce — the test path doesn't care about the key). */
function priceSourceFields(fd: FormData, key: string, builtin: number): db.PriceSource | { error: string } {
  const url = str(fd.get("url"));
  if (!url) return { error: "A request URL is required." };
  const nullable = (name: string) => str(fd.get(name)) || null;
  return {
    key,
    label: str(fd.get("label")) || key,
    kind: fd.get("kind") === "html" ? "html" : "json",
    method: fd.get("method") === "POST" ? "POST" : "GET",
    url,
    body: nullable("body"),
    batch: fd.get("batch") === "on" || fd.get("batch") === "1" ? 1 : 0,
    rows_path: nullable("rows_path"),
    key_field: nullable("key_field"),
    price_field: nullable("price_field"),
    name_field: nullable("name_field"),
    price_path: nullable("price_path"),
    price_regex: nullable("price_regex"),
    history_strategy: str(fd.get("history_strategy")) || "none",
    // Blank, zero or junk is 1: a multiplier that zeroes every price is never what was meant.
    price_multiplier: (num(fd.get("price_multiplier")) ?? 0) > 0 ? num(fd.get("price_multiplier"))! : 1,
    builtin,
    created_at: null,
  };
}

/** Shared validation + field parsing for add/update. */
function priceSourceFromForm(fd: FormData, builtin: number): db.PriceSource | { error: string } {
  const key = str(fd.get("key")).toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(key)) return { error: "Key must be lowercase letters, numbers, - or _." };
  if (key === db.MANUAL_SOURCE) return { error: `"${db.MANUAL_SOURCE}" is reserved.` };
  return priceSourceFields(fd, key, builtin);
}

export async function addPriceSource(fd: FormData) {
  const parsed = priceSourceFromForm(fd, 0);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  if (await db.getPriceSource(parsed.key)) return { ok: false, message: `"${parsed.key}" already exists.` };
  await db.savePriceSource(parsed);
  revalidateAll();
  return { ok: true, message: "Price source added." };
}

export async function updatePriceSource(key: string, fd: FormData) {
  const current = await db.getPriceSource(key);
  if (!current) return { ok: false, message: "Price source not found." };
  const parsed = priceSourceFromForm(fd, current.builtin);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  if (parsed.key !== key) return { ok: false, message: "The key cannot be changed." };
  await db.savePriceSource(parsed);
  revalidateAll();
  return { ok: true, message: "Price source updated." };
}

export async function deletePriceSource(key: string) {
  const current = await db.getPriceSource(key);
  if (!current) return { ok: false, message: "Price source not found." };
  if (await db.priceSourceInUse(key))
    return { ok: false, message: "A holding still uses this source — reassign it first." };
  await db.deletePriceSource(key);
  revalidateAll();
  return { ok: true, message: "Price source deleted." };
}

/** The holding form's symbol search, against the feed the holding would be priced from.
 *  Writes nothing. */
export async function searchSymbols(sourceKey: string, query: string, page = 0): Promise<SymbolPage> {
  const src = sourceKey === db.MANUAL_SOURCE ? undefined : await db.getPriceSource(sourceKey);
  if (!src) return { items: [], hasMore: false, searchable: false };
  return symbolPage(src, query.trim().slice(0, 64), Math.max(0, Math.min(50, Math.floor(page) || 0)));
}

/** Dry-run the (possibly unsaved) config in the form against a sample symbol. */
export async function testPriceSource(fd: FormData) {
  const parsed = priceSourceFields(fd, str(fd.get("key")) || "test", 0);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  return runPriceSourceTest(parsed, str(fd.get("test_symbol")));
}

// ---------- recurring rules ----------

function recurringFreq(v: FormDataEntryValue | null): RecurringFreq | typeof CRON_FREQ {
  if (v === CRON_FREQ) return CRON_FREQ;
  return RECURRING_FREQS.includes(v as RecurringFreq) ? (v as RecurringFreq) : "weekly";
}

/** The rule's schedule, or why it can't be saved: a cron rule needs an expression that
 *  parses and that some day in the next two years actually matches (`0 0 30 2 *` never does). */
function ruleSchedule(fd: FormData): { freq: RecurringFreq | typeof CRON_FREQ; cron: string | null } | { error: string } {
  const freq = recurringFreq(fd.get("freq"));
  if (freq !== CRON_FREQ) return { freq, cron: null };
  const cron = str(fd.get("cron")).replace(/\s+/g, " ");
  try {
    parseCron(cron);
  } catch (e) {
    return { error: `Cron expression: ${(e as Error).message}.` };
  }
  const from = new Date(`${str(fd.get("start_date")) || db.todayIso()}T00:00:00`);
  const until = new Date(from.getFullYear() + 2, from.getMonth(), from.getDate());
  if (occurrences(CRON_FREQ, from, null, until, cron).next().done)
    return { error: `"${cron}" matches no day in the next two years.` };
  return { freq, cron };
}

/** The rule's amount and weight, or why it can't be saved. A metal is bought by weight (see
 *  `METALS`): its amount is only today's estimate, weight × the dealer's sell price, and
 *  each run is priced on its own day. */
async function buyFields(fd: FormData): Promise<{ amount: number; quantity: number | null } | { error: string }> {
  const instrument = str(fd.get("instrument"));
  if (fd.get("asset_type") === METALS) {
    const quantity = num(fd.get("quantity"));
    if (!instrument || quantity == null || quantity <= 0)
      return { error: `A holding and a positive weight in ${METAL_UNIT} are required.` };
    const sell = await db.sellPriceOf(instrument);
    if (sell == null)
      // e.g. RAW_9999: raw gold PNJ only buys back, so its board leaves the sell price blank.
      return { error: `No sell price for ${instrument}: PNJ doesn't sell that product, or its board couldn't be reached. A rule can buy a product PNJ sells, such as SJC bars or N24K rings.` };
    return { amount: Math.round(quantity * sell), quantity };
  }
  const amount = num(fd.get("amount"));
  if (!instrument || amount == null || amount <= 0)
    return { error: "Instrument and a positive amount are required." };
  return { amount, quantity: null };
}

/** Everything the rule form posts, checked — or why it can't be saved. */
async function ruleWrite(fd: FormData): Promise<db.RuleWrite | { error: string }> {
  const schedule = ruleSchedule(fd);
  if ("error" in schedule) return schedule;
  const kind = RULE_KINDS.find((k) => k === fd.get("kind")) ?? "buy";
  const base = {
    kind, freq: schedule.freq, cron: schedule.cron,
    start_date: str(fd.get("start_date")) || db.todayIso(),
    note: str(fd.get("note")) || null,
    instrument: "", asset_type: SAVINGS_RULE_TYPE, quantity: null,
    saving_id: null, bank: null, rate: null, term: null, term_unit: null, interest_type: null, goal_id: null,
  } satisfies Omit<db.RuleWrite, "amount">;

  if (kind === "buy") {
    const fields = await buyFields(fd);
    if ("error" in fields) return fields;
    return {
      ...base, ...fields,
      instrument: str(fd.get("instrument")), asset_type: str(fd.get("asset_type")) || "Funds",
    };
  }

  const amount = num(fd.get("amount"));
  if (amount == null || amount <= 0) return { error: "A positive amount is required." };

  if (kind === "topup") {
    const id = num(fd.get("saving_id"));
    const deposit = id != null ? await db.getSaving(id) : undefined;
    if (!deposit) return { error: "Pick the deposit to top up." };
    if (deposit.archived_date) return { error: "That deposit is archived — it can't take top-ups." };
    const matures = maturityDate(deposit);
    if (matures <= db.todayIso()) return { error: `That deposit matured on ${matures}.` };
    return { ...base, amount, saving_id: deposit.id };
  }

  const rate = num(fd.get("rate"));
  const term = num(fd.get("term"));
  // Blank = not known until the day it opens: the deposit books at 0% and Savings asks for it.
  if (rate != null && rate < 0) return { error: "The interest rate can't be negative." };
  if (term == null || term <= 0 || !Number.isInteger(term)) return { error: "A positive whole term is required." };
  return {
    ...base, amount,
    bank: str(fd.get("bank")) || null,
    rate, term,
    term_unit: TERM_UNITS.find((u) => u === fd.get("term_unit")) ?? "month",
    interest_type: fd.get("interest_type") === "compound" ? "compound" : "simple",
    goal_id: num(fd.get("goal_id")),
  };
}

/** What adding a rule booked straight away (missed dates are backfilled), for the toast. */
function bookedMessage(kind: RuleKind, n: number): string {
  if (!n) return "Rule added.";
  if (kind === "deposit") return `Rule added — ${count(n, "deposit")} opened.`;
  if (kind === "topup") return `Rule added — ${count(n, "top-up")} booked.`;
  return `Rule added — ${count(n, "transaction")} created.`;
}

/** What you take home in a month. Blank removes it. */
export async function saveIncome(fd: FormData) {
  const income = num(fd.get("income"));
  if (income != null && income <= 0) return { ok: false, message: "Enter a positive amount, or leave it blank." };
  await db.setMonthlyIncome(income);
  revalidateAll();
  return { ok: true, message: income == null ? "Income removed." : "Income saved." };
}

/** Said after a rule is added, changed or resumed: that the month now costs more than it brings
 *  in. Null when it doesn't, or when no income is set. Called after the write. */
async function incomeWarning(): Promise<string | null> {
  const { left } = await db.getIncomePlan();
  return left != null && left < 0 ? `Your spending and rules come to ${fmtVND(-left)} a month more than your income.` : null;
}

export async function addRule(fd: FormData) {
  const rule = await ruleWrite(fd);
  if ("error" in rule) return { ok: false, message: rule.error };
  await db.addRecurring(rule);
  const created = await db.materializeRecurring();
  revalidateAll();
  return { ok: true, message: bookedMessage(rule.kind, created), warning: await incomeWarning() };
}

export async function updateRule(id: number, fd: FormData) {
  const rule = await ruleWrite(fd);
  if ("error" in rule) return { ok: false, message: rule.error };
  await db.updateRecurring(id, rule);
  revalidateAll();
  // Editing a paused rule changes nothing until it runs again.
  const active = (await db.listRecurring()).some((r) => r.id === id && r.active);
  return { ok: true, message: "Rule updated.", warning: active ? await incomeWarning() : null };
}

export async function toggleRule(id: number) {
  await db.toggleRecurring(id);
  revalidateAll();
  const active = (await db.listRecurring()).some((r) => r.id === id && r.active);
  return { ok: true, message: "Rule updated.", warning: active ? await incomeWarning() : null };
}

export async function deleteRule(id: number) {
  await db.deleteRecurring(id);
  revalidateAll();
  return { ok: true, message: "Rule deleted." };
}

/** Bulk pause / resume. */
export async function setRulesActive(ids: number[], active: boolean) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No rules selected." };
  await db.setRecurringActive(list, active);
  revalidateAll();
  return { ok: true, message: `${count(list.length, "rule")} ${active ? "resumed" : "paused"}.` };
}

/** Bulk `deleteRule`. */
export async function deleteRules(ids: number[]) {
  const list = idList(ids);
  if (!list.length) return { ok: false, message: "No rules selected." };
  await db.deleteRecurrings(list);
  revalidateAll();
  return { ok: true, message: `${count(list.length, "rule")} deleted.` };
}

// No auth actions here any more. Signing in and out is Cloudflare Access's job — the nav's
// "Sign out" is a link to `/cdn-cgi/access/logout`, which the edge answers before a request
// ever reaches this app.
