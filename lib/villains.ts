/** What the comic-book dashboard's villains hold, from the debts and subscriptions you
 *  recorded. Pure. Null (or zero plans) means that villain isn't in town. */
import { utilization } from "./cards";
import { debtOwed, isInstallment, type Payment } from "./savings";
import { summarize, type Billable } from "./subscriptions";
import type { Debt } from "./types";

export interface Villains {
  /** Open loans: what's left, out of what you borrowed. */
  loan: { owed: number; borrowed: number } | null;
  /** Open cards together. `share` is of the limits, and only cards that have one count. */
  card: { owed: number; limit: number; share: number | null } | null;
  subs: { active: number; monthly: number; yearly: number };
}

/** Payments or charges, grouped by the debt they're on. */
export function byDebt<T extends { debt_id: number }>(rows: T[]): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const r of rows) map.set(r.debt_id, [...(map.get(r.debt_id) ?? []), r]);
  return map;
}

export function villainsOf(
  /** Open debts only. */
  debts: Debt[],
  payments: Map<number, Payment[]>,
  charges: Map<number, Payment[]>,
  subs: Billable[],
  today: string,
  nowMs: number,
): Villains {
  const at = new Date(nowMs);
  const owed = (list: Debt[]) =>
    list.reduce((a, d) => a + debtOwed(d, payments.get(d.id) ?? [], at, charges.get(d.id) ?? []), 0);
  const loans = debts.filter((d) => d.kind !== "credit");
  const cards = debts.filter((d) => d.kind === "credit");
  const limited = cards.filter((d) => d.credit_limit && !isInstallment(d));
  const limit = limited.reduce((a, d) => a + (d.credit_limit ?? 0), 0);
  const { active, monthly, yearly } = summarize(subs, today);
  return {
    loan: loans.length ? { owed: owed(loans), borrowed: loans.reduce((a, d) => a + d.principal, 0) } : null,
    card: cards.length ? { owed: owed(cards), limit, share: utilization(owed(limited), limit) } : null,
    subs: { active, monthly, yearly },
  };
}
