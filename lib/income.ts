/**
 * Where a month's income goes: what you spend, what debts take, what your recurring rules move,
 * and what's left. Pure, safe on client and server. It's a plan, so nothing here touches net
 * worth, goals or the streak, and only the income itself is stored (`meta.monthly_income`).
 *
 * Self-check: `node scripts/check-income.mjs`.
 */
import { monthsTo, spentIn, type Budget, type ExpenseRow } from "./expenses";
import { ruleMonthly } from "./recurring";
import { debtOwed, type Payment } from "./savings";
import type { Debt, RecurringRule } from "./types";

/** Full months averaged when there's no budget to go by. */
const SPEND_MONTHS = 3;

export interface IncomePlan {
  /** ₫ a month. Null = not given, and nothing below means much without it. */
  income: number | null;
  spending: number;
  /** What `spending` is: the overall budget, an average of this many past months, or (0) this month so far. */
  spendingFrom: "budget" | number;
  /** Monthly payments on debts not marked as an expense. A marked one is in `spending` already. */
  debts: number;
  /** Active rules, at their monthly equivalent. */
  investing: number;
  saving: number;
  /** Negative when it all comes to more than you earn. Null without an income. */
  left: number | null;
}

export interface IncomeInput {
  income: number | null;
  budget: Budget;
  /** `expenseRows`, newest first. */
  rows: ExpenseRow[];
  debts: Debt[];
  payments: (Payment & { debt_id: number })[];
  charges: (Payment & { debt_id: number })[];
  rules: Pick<RecurringRule, "kind" | "amount" | "freq" | "cron" | "active">[];
}

export function incomePlan(d: IncomeInput, today: string): IncomePlan {
  const month = today.slice(0, 7);
  const oldest = d.rows.at(-1)?.date.slice(0, 7) ?? month;
  // The last of these is this month, which isn't over and would drag an average down.
  const full = monthsTo(d.rows, month, SPEND_MONTHS + 1).slice(0, -1).filter((m) => m.month >= oldest);
  const spending = d.budget.total
    ?? (full.length ? full.reduce((a, m) => a + m.spent, 0) / full.length : spentIn(d.rows, month));
  const at = new Date(`${today}T00:00:00Z`);
  const of = (rows: (Payment & { debt_id: number })[], id: number) => rows.filter((r) => r.debt_id === id);
  const debts = d.debts.reduce(
    (a, x) => (!x.monthly_payment || x.is_expense || x.archived || debtOwed(x, of(d.payments, x.id), at, of(d.charges, x.id)) <= 0
      ? a : a + x.monthly_payment), 0);
  const moved = (buys: boolean) =>
    d.rules.reduce((a, r) => (r.active && (r.kind === "buy") === buys ? a + ruleMonthly(r) : a), 0);
  const plan = {
    spending: Math.round(spending), debts, investing: Math.round(moved(true)), saving: Math.round(moved(false)),
  };
  return {
    ...plan,
    income: d.income,
    spendingFrom: d.budget.total != null ? "budget" : full.length,
    left: d.income == null ? null : d.income - plan.spending - plan.debts - plan.investing - plan.saving,
  };
}
