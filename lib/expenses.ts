/**
 * What you spend, month by month, and how full your budget is. Pure, safe on client and server.
 *
 * What you type on the Expenses page is only part of it. The rest is already recorded
 * elsewhere, so it's read from there instead of typed twice:
 *
 * - a **card charge** counts on the day you bought the thing;
 * - a **payment on a debt marked as an expense** counts for whatever it pays that wasn't already counted. Purchases
 *   recorded on the card are settled first, so they're never spent twice, and the rest is
 *   spending the app has no other record of. Record no purchases and the whole payment counts;
 * - a **subscription** counts on each day it billed, worked out from its schedule.
 *
 * Only expenses count. Income isn't tracked, and investments and deposits are money you still
 * have. Whether paying a debt is spending is yours to say, debt by debt (`Debt.is_expense`).
 *
 * Nothing is stored beyond the rows, and nothing dated after `today` counts.
 *
 * Self-check: `node scripts/check-expenses.mjs`.
 */
import { addMonths, debtOwed, maturityDate, maturityValue } from "./savings";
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
  amount: number;
  /** A key of `EXPENSE_CATEGORY_LABELS`. */
  category: string;
  /** Your note, or what it was paid to. Null when there's nothing to add to the category. */
  label: string | null;
  source: ExpenseSource;
  /** A debt payment's full amount. `amount` is the part that counts, 0 when its purchases
   *  were all counted already. */
  paid?: number;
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

/** Whether a subscription bills to this card, going by what you typed in "Paid with". */
function billsTo(s: Subscription, card: Debt): boolean {
  const [a, b] = [s.payment_method, card.lender].map((x) => x?.trim().toLowerCase() ?? "");
  return a !== "" && b !== "" && (a.includes(b) || b.includes(a));
}

/**
 * Matches one debt's payments against the spending on it that already counts (its charges, and
 * subscriptions billed to it; a loan has neither). `counted` is what each payment adds, by payment id. `unpaid` is
 * counted spending no payment has covered yet.
 */
function settleDebt(d: ExpenseInput, card: Debt, today: string): { counted: Map<number, number>; unpaid: number } {
  const spent = [
    ...d.charges.filter((c) => c.debt_id === card.id),
    ...d.subscriptions.filter((s) => card.kind === "credit" && billsTo(s, card))
      .flatMap((s) => chargesBetween(s, s.start_date, today).map((date) => ({ date, amount: s.amount }))),
  ].filter((x) => x.date <= today);
  const payments = d.payments
    .filter((p) => p.debt_id === card.id && p.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const counted = new Map<number, number>();
  let covered = 0;
  for (const p of payments) {
    const open = spent.reduce((a, x) => (x.date <= p.date ? a + x.amount : a), 0) - covered;
    const settles = Math.min(open, p.amount);
    covered += settles;
    counted.set(p.id, p.amount - settles);
  }
  return { counted, unpaid: spent.reduce((a, x) => a + x.amount, 0) - covered };
}

export const categoryLabel = (c: string) => EXPENSE_CATEGORY_LABELS[c] ?? c;

/** Every line up to and including `today`, newest first. */
export function expenseRows(d: ExpenseInput, today: string): ExpenseRow[] {
  const card = new Map(d.debts.map((x) => [x.id, x.lender]));
  const counted = new Map(d.debts.filter((x) => x.is_expense).flatMap((c) => [...settleDebt(d, c, today).counted]));
  const rows: ExpenseRow[] = [
    ...d.expenses.map((e): ExpenseRow => ({
      key: `typed:${e.id}`, date: e.date, amount: e.amount, category: e.category, label: e.note, source: "typed", expense: e,
    })),
    ...d.charges.map((c): ExpenseRow => ({
      key: `card:${c.id}`, date: c.date, amount: c.amount, category: c.category,
      label: c.note ?? card.get(c.debt_id) ?? null, source: "card",
    })),
    // `counted` has no entry for a payment on a debt you haven't marked as an expense.
    ...d.payments.flatMap((p): ExpenseRow[] => {
      const amount = counted.get(p.id);
      return amount == null ? [] : [{
        key: `payment:${p.id}`, date: p.date, amount, paid: p.amount, category: "card",
        label: card.get(p.debt_id) ?? p.note, source: "payment",
      }];
    }),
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
    if (r.amount > 0 && r.date.startsWith(month)) m.set(r.category, (m.get(r.category) ?? 0) + r.amount);
  return [...m].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}

/** A bill to get ready for, on a debt marked as an expense. */
export interface DebtDue {
  id: number;
  name: string;
  /** What's left to pay this month. */
  due: number;
  /** The part of it that will add to your spending: the rest is purchases already counted. */
  adds: number;
  /** What `due` is: the monthly payment, a loan reaching its due date, or the whole balance
   *  of a card entered without a monthly payment. */
  why: "monthly" | "term" | "balance";
}

/**
 * What each open debt marked as an expense still has to be paid in today's month, biggest first.
 * A monthly payment is due every month until the debt is cleared, less what you've paid this
 * month. A loan has no set payment, so only its due date puts it here. A card with neither is
 * taken to be paid off in full, and as dealt with once you've paid anything this month.
 */
export function debtsDue(d: ExpenseInput, today: string): DebtDue[] {
  const at = new Date(`${today}T00:00:00Z`);
  const month = today.slice(0, 7);
  return d.debts.flatMap((c): DebtDue[] => {
    if (!c.is_expense || c.archived || c.start_date.slice(0, 7) > month) return [];
    const payments = d.payments.filter((p) => p.debt_id === c.id);
    const paid = (from: string) => payments.reduce((a, p) => (p.date.startsWith(from) && p.date <= today ? a + p.amount : a), 0);
    const owed = debtOwed(c, payments, at, d.charges.filter((x) => x.debt_id === c.id));
    const [why, left]: [DebtDue["why"], number] = c.monthly_payment
      ? ["monthly", Math.min(c.monthly_payment - paid(month), owed)]
      : c.kind === "credit"
        ? ["balance", paid(month) > 0 ? 0 : owed]
        : maturityDate(c).slice(0, 7) > month
          ? ["term", 0]
          // A fixed loan's interest runs to its due date, so that's the figure to have ready.
          : ["term", c.kind === "fixed" ? maturityValue(c) - paid("") : owed];
    const due = Math.round(left);
    if (due <= 0) return [];
    return [{ id: c.id, name: c.lender ?? "Debt", due, why, adds: Math.max(0, due - settleDebt(d, c, today).unpaid) }];
  }).sort((a, b) => b.due - a.due);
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
