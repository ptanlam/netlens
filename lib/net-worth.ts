/**
 * Net worth on every past day, rebuilt from dated rows. Pure — safe on client and server.
 * Nothing is stored: correcting an old deposit or repayment corrects the curve.
 */
import { currentValue, debtOwed, type Payment } from "./savings";
import type { GoalWorld } from "./goals";
import type { Debt, Saving } from "./types";

export interface NetWorthParts {
  investments: number;
  savings: number;
  /** Cash set aside in sinking funds. */
  funds: number;
  debts: number;
}

export interface NetWorthPoint extends NetWorthParts {
  date: string;
  net: number;
}

/** What has left net worth but was in it once: withdrawn deposits and settled debts. The
 *  world carries only the open ones. */
export interface ClosedItems {
  savings: Saving[];
  debts: Debt[];
}

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export const netOf = (p: NetWorthParts) => p.investments + p.savings + p.funds - p.debts;

/**
 * The curve, from the earliest dated row to today, sampled to at most ~`maxPoints` days.
 *
 * - `now` is what the net-worth panel shows, and is the last point as it stands, so the
 *   curve always ends on the figure above it.
 * - A closed item counts up to the day *before* it closed. A rollover opens the new deposit
 *   on the day it archives the old one, so counting both that day would double the money.
 * - A debt settled with no date and no repayment has no known end, so it's left out, as on
 *   the Debts page.
 * - `undated` is the value of holdings with no transaction. Nothing says when you got them,
 *   so they're carried flat; leaving them out would draw a jump on the last day.
 */
export function netWorthSeries({
  portfolio,
  undated = 0,
  world,
  closed,
  now,
  maxPoints = 800,
}: {
  /** Daily portfolio value, ascending. */
  portfolio: { date: string; value: number }[];
  undated?: number;
  world: Pick<GoalWorld, "today" | "savings" | "debts" | "paymentsByDebt" | "chargesByDebt" | "funds" | "contributions">;
  closed: ClosedItems;
  now: NetWorthParts;
  maxPoints?: number;
}): NetWorthPoint[] {
  const savings = [
    ...world.savings.map((s) => ({ s, end: "" })),
    ...closed.savings.map((s) => ({ s, end: s.archived_date ?? "" })),
  ];
  const paymentsOf = (id: number): Payment[] => world.paymentsByDebt[id] ?? [];
  const debts = [
    ...world.debts.map((d) => ({ d, end: "" })),
    ...closed.debts
      .map((d) => ({ d, end: d.settled_date ?? paymentsOf(d.id).at(-1)?.date ?? "" }))
      .filter((x) => x.end),
  ];
  const cash = world.funds.flatMap((f) => world.contributions[f.id] ?? []);

  const { today } = world;
  const starts = [
    ...portfolio.slice(0, 1).map((p) => p.date),
    ...savings.map((x) => x.s.start_date),
    ...debts.map((x) => x.d.start_date),
    ...cash.map((c) => c.date),
  ].filter((d) => d < today);
  const last: NetWorthPoint = { date: today, ...now, net: netOf(now) };
  if (!starts.length) return [last];
  const start = starts.reduce((a, d) => (d < a ? d : a));

  const valueOn = new Map(portfolio.map((p) => [p.date, p.value]));
  const live = (from: string, end: string, date: string) => from <= date && (!end || date < end);

  const nDays = Math.round((utc(today) - utc(start)) / DAY_MS);
  const step = Math.max(1, Math.ceil(nDays / maxPoints));
  const out: NetWorthPoint[] = [];
  // From the start, so a day's rollover to tomorrow doesn't shift which days are sampled.
  for (let i = 0; i < nDays; i += step) {
    const at = new Date(utc(start) + i * DAY_MS);
    const date = at.toISOString().slice(0, 10);
    const parts: NetWorthParts = {
      investments: (valueOn.get(date) ?? 0) + undated,
      savings: savings.reduce((a, { s, end }) => (live(s.start_date, end, date) ? a + currentValue(s, at) : a), 0),
      funds: cash.reduce((a, c) => (c.date <= date ? a + c.amount : a), 0),
      debts: debts.reduce(
        (a, { d, end }) =>
          live(d.start_date, end, date)
            ? a + debtOwed(d, paymentsOf(d.id), at, world.chargesByDebt?.[d.id] ?? [])
            : a,
        0,
      ),
    };
    out.push({ date, ...parts, net: netOf(parts) });
  }
  return [...out, last];
}
