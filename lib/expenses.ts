/**
 * What you spend, month by month, and how full your budget is. Pure, safe on client and server.
 *
 * What you type on the Expenses page is only part of it. The rest is already recorded
 * elsewhere, so it's read from there instead of typed twice:
 *
 * - a **payment on a debt marked as an expense** counts in full, on the day you paid it. Until
 *   then its bill does, in the month it's due;
 * - a **card charge** counts on the day you bought the thing, unless the card itself is marked as an
 *   expense. Then its payments are what count, so the same money is never spent twice;
 * - a **subscription** counts on each day it bills, worked out from its schedule, and this month's
 *   count from the 1st.
 *
 * Only expenses count. Income isn't tracked, and investments and deposits are money you still
 * have. Whether paying a debt is spending is yours to say, debt by debt (`Debt.is_expense`).
 *
 * Nothing is stored beyond the rows, and nothing after today's month counts.
 *
 * Self-check: `node scripts/check-expenses.mjs`.
 */
import { addMonths, debtOwed, installmentTotal, isInstallment, maturityDate, maturityValue, paidOff } from "./savings";
import { chargesBetween } from "./subscriptions";
import {
  EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type CardCharge, type Debt, type DebtPayment, type Expense, type Subscription,
} from "./types";

export type ExpenseSource = "typed" | "card" | "payment" | "subscription";

/** One thing you paid for, whichever table it came from. */
export interface ExpenseRow {
  /** Unique across sources: "typed:12", "sub:3:2026-11-05". */
  key: string;
  date: string;
  /** "HH:MM", when it's known. */
  time?: string | null;
  amount: number;
  /** A key of `EXPENSE_CATEGORY_LABELS`. */
  category: string;
  /** Your note, or what it was paid to. Null when there's nothing to add to the category. */
  label: string | null;
  source: ExpenseSource;
  /** A bill that hasn't been paid (`unpaidRows`). It counts toward its month all the same. */
  unpaid?: boolean;
  /** The debt an unpaid bill is for. */
  debtId?: number;
  /** The stored row, when it's one you can edit on the Expenses page. */
  expense?: Expense;
}

export interface ExpenseInput {
  expenses: Expense[];
  charges: CardCharge[];
  /** Cancelled plans included: what they billed was spent too. */
  subscriptions: Subscription[];
  /** Settled ones included: what you paid was spent either way. */
  debts: Debt[];
  payments: DebtPayment[];
}

export const categoryLabel = (c: string) => EXPENSE_CATEGORY_LABELS[c] ?? c;

/** When a row happened, as text that sorts. One with no time comes first in its day. */
export const stamp = (r: Pick<ExpenseRow, "date" | "time">) => `${r.date} ${r.time ?? ""}`;

/** Every line, newest first: all that's been paid up to `today`, and the bills that haven't
 *  been. A month counts its bills from the 1st, so the total is what it will cost you. */
export function expenseRows(d: ExpenseInput, today: string): ExpenseRow[] {
  const card = new Map(d.debts.map((x) => [x.id, x.lender]));
  const marked = new Set(d.debts.filter((x) => x.is_expense).map((x) => x.id));
  const rows: ExpenseRow[] = [
    ...d.expenses.map((e): ExpenseRow => ({
      key: `typed:${e.id}`, date: e.date, time: e.time, amount: e.amount, category: e.category, label: e.note, source: "typed", expense: e,
    })),
    ...d.charges.filter((c) => !marked.has(c.debt_id)).map((c): ExpenseRow => ({
      key: `card:${c.id}`, date: c.date, amount: c.amount, category: c.category,
      label: c.note ?? card.get(c.debt_id) ?? null, source: "card",
    })),
    ...d.payments.filter((p) => marked.has(p.debt_id)).map((p): ExpenseRow => ({
      key: `payment:${p.id}`, date: p.date, amount: p.amount, category: "card",
      label: card.get(p.debt_id) ?? p.note, source: "payment",
    })),
    ...d.subscriptions.flatMap((s) =>
      chargesBetween(s, s.start_date, today).map((date): ExpenseRow => ({
        key: `sub:${s.id}:${date}`, date, amount: s.amount, category: "subscriptions", label: s.name, source: "subscription",
      })),
    ),
  ];
  return [...rows.filter((r) => r.date <= today), ...unpaidRows(d, today)]
    .sort((a, b) => stamp(b).localeCompare(stamp(a)) || b.key.localeCompare(a.key, "en", { numeric: true }));
}

/** Everything spent in a month (`YYYY-MM`), or in all of `rows` without one. */
export function spentIn(rows: ExpenseRow[], month = ""): number {
  return rows.reduce((a, r) => (r.date.startsWith(month) ? a + r.amount : a), 0);
}

/** The month `n` months from `month` (negative goes back). */
export function shiftMonth(month: string, n: number): string {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

/** The `n` months ending with `last`, oldest first. An empty month is listed at 0. */
export function monthsTo(rows: ExpenseRow[], last: string, n = 6): { month: string; spent: number; unpaid: number }[] {
  const bills = rows.filter((r) => r.unpaid);
  return Array.from({ length: n }, (_, i) => shiftMonth(last, i - n + 1)).map((month) => ({ month, spent: spentIn(rows, month), unpaid: spentIn(bills, month) }));
}

/** What was spent in a month (or in all of `rows`) by category, largest first. */
export function spendByCategory(rows: ExpenseRow[], month = ""): { category: string; total: number }[] {
  const m = new Map<string, number>();
  for (const r of rows)
    if (r.date.startsWith(month)) m.set(r.category, (m.get(r.category) ?? 0) + r.amount);
  return [...m].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}

/** A bill on a debt marked as an expense, still to be paid. */
export interface DebtDue {
  id: number;
  name: string;
  /** The day it's due: the day of the month the debt started on. */
  date: string;
  /** What's left to pay of it. */
  due: number;
}

const monthsApart = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

/**
 * The installments up to this month that no payment covers, newest first. A month's own payments
 * settle it, and anything paid beyond a month's installment catches up the months missed before
 * it. Never more in all than is still owed, dropping the oldest first.
 */
function missedInstallments(c: Debt, payments: DebtPayment[], today: string): { date: string; due: number }[] {
  const at = new Date(`${today}T00:00:00Z`);
  let left = installmentTotal(c) - paidOff(c, payments, at);
  let extra = 0;
  const out: { date: string; due: number }[] = [];
  for (let k = monthsApart(c.start_date, today); k >= 0; k -= 1) {
    const date = addMonths(c.start_date, k);
    const paid = payments.reduce((a, p) => (p.date <= today && p.date.startsWith(date.slice(0, 7)) ? a + p.amount : a), 0);
    const short = (k < c.term_months ? c.monthly_payment ?? 0 : 0) - paid;
    if (short <= 0) {
      extra -= short;
      continue;
    }
    const caughtUp = Math.min(extra, short);
    extra -= caughtUp;
    const due = Math.min(short - caughtUp, left);
    left -= Math.max(0, due);
    if (due > 0) out.push({ date, due });
  }
  return out;
}

/**
 * What each open debt marked as an expense is still due. Installments follow their schedule, every
 * month since the first payment. The others only ever have a bill in today's month: an older card
 * with no period owes its monthly payment less what you've paid this month, one with no payment
 * either owes its whole balance until you pay something, and a loan owes the lot once its due date
 * comes, since no payment is set for it before then.
 */
export function debtsDue(d: ExpenseInput, today: string): DebtDue[] {
  const at = new Date(`${today}T00:00:00Z`);
  const month = today.slice(0, 7);
  return d.debts.flatMap((c): DebtDue[] => {
    if (!c.is_expense || c.archived || c.start_date.slice(0, 7) > month) return [];
    const payments = d.payments.filter((p) => p.debt_id === c.id);
    const bill = { id: c.id, name: c.lender ?? "Debt" };
    if (isInstallment(c)) return missedInstallments(c, payments, today).map((x) => ({ ...bill, ...x }));
    const paid = (from: string) => payments.reduce((a, p) => (p.date.startsWith(from) && p.date <= today ? a + p.amount : a), 0);
    const owed = debtOwed(c, payments, at, d.charges.filter((x) => x.debt_id === c.id));
    const due = Math.round(
      c.monthly_payment ? Math.min(c.monthly_payment - paid(month), owed)
        : c.kind === "credit" ? (paid(month) > 0 ? 0 : owed)
          : maturityDate(c).slice(0, 7) > month ? 0
            // A fixed loan's interest runs to its due date, so that's the figure to have ready.
            : c.kind === "fixed" ? maturityValue(c) - paid("") : owed,
    );
    return due > 0 ? [{ ...bill, date: addMonths(c.start_date, monthsApart(c.start_date, today)), due }] : [];
  });
}

/** The bills in `expenseRows` that haven't been paid: what debts are due, and what subscriptions
 *  have yet to bill this month. */
function unpaidRows(d: ExpenseInput, today: string): ExpenseRow[] {
  const end = `${today.slice(0, 7)}-31`;
  return [
    ...debtsDue(d, today).map((x): ExpenseRow => ({
      key: `due:${x.id}:${x.date}`, date: x.date, amount: x.due, category: "card", label: x.name,
      source: "payment", unpaid: true, debtId: x.id,
    })),
    ...d.subscriptions.flatMap((s) =>
      chargesBetween(s, today, end).filter((date) => date > today).map((date): ExpenseRow => ({
        key: `sub:${s.id}:${date}`, date, amount: s.amount, category: "subscriptions", label: s.name,
        source: "subscription", unpaid: true,
      })),
    ),
  ];
}

// ---------- the monthly budget ----------

/**
 * How much you mean to spend in a month: in total, and for any category you want to watch.
 * One setting for every month, kept in `meta` (`cash_budget`). Only the limits are stored.
 * How full they are is counted from the rows.
 */
export interface Budget {
  /** ₫ for everything you spend. Null = no overall limit. */
  total: number | null;
  /** ₫ per category. A category that's missing has no limit. */
  categories: Record<string, number>;
}

/** What a limit can be set on: what you type, plus the two that come from other pages. */
export const BUDGET_CATEGORIES: readonly string[] = [...EXPENSE_CATEGORIES, "subscriptions", "card"];

/** From this share of a limit, its bar warns that it's filling up. */
export const NEARLY_FULL = 0.8;

export type FillStatus = "ok" | "near" | "full";

export function fillStatus(spent: number, limit: number): FillStatus {
  return spent >= limit ? "full" : spent >= limit * NEARLY_FULL ? "near" : "ok";
}

/** A budget from storage or a form: whole positive amounts for known categories, or nothing. */
export function cleanBudget(raw: unknown): Budget {
  const b = (raw ?? {}) as { total?: unknown; categories?: Record<string, unknown> };
  const limit = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && Math.round(v) > 0 ? Math.round(v) : null);
  const categories: Record<string, number> = {};
  for (const c of BUDGET_CATEGORIES) {
    const v = limit(b.categories?.[c]);
    if (v != null) categories[c] = v;
  }
  return { total: limit(b.total), categories };
}

export interface BudgetFill {
  /** Null for the overall limit. */
  category: string | null;
  limit: number;
  spent: number;
  status: FillStatus;
}

/** Every limit and how full it is in a month: the overall one first, then the fullest. */
export function budgetFills(budget: Budget, rows: ExpenseRow[], month: string): BudgetFill[] {
  const spentOn = new Map(spendByCategory(rows, month).map((c) => [c.category, c.total]));
  const fill = (category: string | null, limit: number, spent: number): BudgetFill =>
    ({ category, limit, spent, status: fillStatus(spent, limit) });
  const categories = Object.entries(budget.categories)
    .map(([c, limit]) => fill(c, limit, spentOn.get(c) ?? 0))
    .sort((a, b) => b.spent / b.limit - a.spent / a.limit);
  return budget.total == null ? categories : [fill(null, budget.total, spentIn(rows, month)), ...categories];
}

const RANK: Record<FillStatus, number> = { ok: 0, near: 1, full: 2 };

/** The limits a change pushed into "nearly full" or "full", so saving it can say so once. */
export function newlyFilled(budget: Budget, before: ExpenseRow[], after: ExpenseRow[], month: string): BudgetFill[] {
  const was = new Map(budgetFills(budget, before, month).map((f) => [f.category, f.status]));
  return budgetFills(budget, after, month).filter((f) => RANK[f.status] > RANK[was.get(f.category) ?? "ok"]);
}

/** Days left in today's month, today included. */
export function daysLeft(today: string): number {
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate() - d + 1;
}
