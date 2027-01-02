/**
 * What you spend, month by month, and how full your budget is. Pure, safe on client and server.
 *
 * What you type on the Expenses page is only part of it. The rest is already recorded
 * elsewhere, so it's read from there instead of typed twice:
 *
 * - a **card charge** counts on the day you bought the thing. Paying the card off later
 *   doesn't count again, or every purchase would be spent twice;
 * - a **subscription** counts on each day it billed, worked out from its schedule.
 *
 * Only expenses count. Income isn't tracked. A loan repayment is a debt being paid down, which
 * is the Debts page's business, and investments and deposits are money you still have.
 *
 * Nothing is stored beyond the rows, and nothing dated after `today` counts.
 *
 * Self-check: `node scripts/check-expenses.mjs`.
 */
import { addMonths } from "./savings";
import { chargesBetween } from "./subscriptions";
import {
  EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type CardCharge, type Debt, type Expense, type Subscription,
} from "./types";

export type ExpenseSource = "typed" | "card" | "subscription";

/** One thing you paid for, whichever table it came from. */
export interface ExpenseRow {
  /** Unique across sources: "typed:12", "sub:3:2026-11-05". */
  key: string;
  date: string;
  amount: number;
  /** A key of `EXPENSE_CATEGORY_LABELS`. */
  category: string;
  /** Your note, or what it was paid to. Null when there's nothing to add to the category. */
  label: string | null;
  source: ExpenseSource;
  /** The stored row, when it's one you can edit on the Expenses page. */
  expense?: Expense;
}

export interface ExpenseInput {
  expenses: Expense[];
  charges: CardCharge[];
  /** Cancelled plans included: what they billed was spent too. */
  subscriptions: Subscription[];
  /** Only to name the card a charge was made on, so settled ones are included. */
  debts: Pick<Debt, "id" | "lender">[];
}

export const categoryLabel = (c: string) => EXPENSE_CATEGORY_LABELS[c] ?? c;

/** Every line up to and including `today`, newest first. */
export function expenseRows(d: ExpenseInput, today: string): ExpenseRow[] {
  const card = new Map(d.debts.map((x) => [x.id, x.lender]));
  const rows: ExpenseRow[] = [
    ...d.expenses.map((e): ExpenseRow => ({
      key: `typed:${e.id}`, date: e.date, amount: e.amount, category: e.category, label: e.note, source: "typed", expense: e,
    })),
    ...d.charges.map((c): ExpenseRow => ({
      key: `card:${c.id}`, date: c.date, amount: c.amount, category: c.category,
      label: c.note ?? card.get(c.debt_id) ?? null, source: "card",
    })),
    ...d.subscriptions.flatMap((s) =>
      chargesBetween(s, s.start_date, today).map((date): ExpenseRow => ({
        key: `sub:${s.id}:${date}`, date, amount: s.amount, category: "subscriptions", label: s.name, source: "subscription",
      })),
    ),
  ];
  return rows
    .filter((r) => r.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key, "en", { numeric: true }));
}

/** Everything spent in a month (`YYYY-MM`). */
export function spentIn(rows: ExpenseRow[], month: string): number {
  return rows.reduce((a, r) => (r.date.startsWith(month) ? a + r.amount : a), 0);
}

/** The month `n` months from `month` (negative goes back). */
export function shiftMonth(month: string, n: number): string {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

/** The `n` months ending with `last`, oldest first. An empty month is listed at 0. */
export function monthsTo(rows: ExpenseRow[], last: string, n = 6): { month: string; spent: number }[] {
  return Array.from({ length: n }, (_, i) => shiftMonth(last, i - n + 1)).map((month) => ({ month, spent: spentIn(rows, month) }));
}

/** What was spent in a month by category, largest first. */
export function spendByCategory(rows: ExpenseRow[], month: string): { category: string; total: number }[] {
  const m = new Map<string, number>();
  for (const r of rows)
    if (r.date.startsWith(month)) m.set(r.category, (m.get(r.category) ?? 0) + r.amount);
  return [...m].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}

/** What subscriptions will still bill after `today` in today's own month. */
export function stillToBill(subscriptions: Subscription[], today: string): number {
  const end = `${today.slice(0, 7)}-31`;
  return subscriptions.reduce(
    (a, s) => a + chargesBetween(s, today, end).filter((d) => d > today).length * s.amount, 0,
  );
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

/** What a limit can be set on: what you type, plus subscriptions, which come from their own page. */
export const BUDGET_CATEGORIES: readonly string[] = [...EXPENSE_CATEGORIES, "subscriptions"];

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
