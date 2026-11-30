/**
 * Credit-card usage: statement cycles, spending per cycle, and utilisation.
 *
 * A card's statement closes on `statement_day` each month (clamped to the month's last
 * day, so 31 closes on 30 Nov and 28 Feb). A charge belongs to the cycle that closes on
 * or after its date. With no statement day the cycle is the calendar month.
 *
 * Nothing here is stored. Every figure is counted from the dated `card_charges` rows, so
 * correcting an old charge corrects every cycle it touches.
 *
 * Self-check: `node scripts/check-cards.mjs`.
 */

export interface Cycle {
  /** First day in the cycle, `YYYY-MM-DD`. */
  start: string;
  /** Closing day (the statement date), `YYYY-MM-DD`. Also the cycle's key. */
  end: string;
}

export interface CycleSpend extends Cycle {
  total: number;
  count: number;
}

interface Dated {
  date: string;
  amount: number;
}

const iso = (y: number, m0: number, d: number) => new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);
const daysIn = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/** The statement date in a given month: `day` clamped to the month's length. */
function closeIn(y: number, m0: number, day: number): string {
  return iso(y, m0, Math.min(day, daysIn(y, m0)));
}

function dayAfter(d: string): string {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

/** A usable statement day, or null for calendar months. */
export function statementDay(day: number | null | undefined): number | null {
  return day != null && Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

/** The cycle a date falls in. */
export function cycleOf(date: string, day: number | null | undefined): Cycle {
  const y = Number(date.slice(0, 4));
  const m0 = Number(date.slice(5, 7)) - 1;
  const sd = statementDay(day);
  if (sd == null) return { start: iso(y, m0, 1), end: iso(y, m0, daysIn(y, m0)) };

  const here = closeIn(y, m0, sd);
  // Date.UTC rolls month −1 and 12 over into the neighbouring year.
  const end = date <= here ? here : closeIn(new Date(Date.UTC(y, m0 + 1, 1)).getUTCFullYear(), (m0 + 1) % 12, sd);
  const ey = Number(end.slice(0, 4));
  const em0 = Number(end.slice(5, 7)) - 1;
  const prev = new Date(Date.UTC(ey, em0 - 1, 1));
  return { start: dayAfter(closeIn(prev.getUTCFullYear(), prev.getUTCMonth(), sd)), end };
}

/** The cycle `n` cycles before the one containing `date` (n = 0 is that cycle). */
export function cycleBefore(date: string, day: number | null | undefined, n: number): Cycle {
  let c = cycleOf(date, day);
  for (let i = 0; i < n; i++) {
    const t = new Date(c.start + "T00:00:00Z");
    t.setUTCDate(t.getUTCDate() - 1);
    c = cycleOf(t.toISOString().slice(0, 10), day);
  }
  return c;
}

/** Charges inside a cycle (both ends inclusive). */
export function inCycle<T extends Dated>(charges: T[], c: Cycle): T[] {
  return charges.filter((x) => x.date >= c.start && x.date <= c.end);
}

/**
 * The last `n` cycles up to and including today's, oldest first, each with what was
 * charged in it. A cycle with no spending is still listed (at 0), so a chart's columns are
 * evenly spaced in time.
 */
export function spendByCycle(charges: Dated[], day: number | null | undefined, today: string, n = 6): CycleSpend[] {
  const out: CycleSpend[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const c = cycleBefore(today, day, i);
    const rows = inCycle(charges, c);
    out.push({ ...c, total: rows.reduce((a, r) => a + r.amount, 0), count: rows.length });
  }
  return out;
}

/** Spending per category, largest first. */
export function byCategory(charges: (Dated & { category: string })[]): { category: string; total: number }[] {
  const m = new Map<string, number>();
  for (const c of charges) m.set(c.category, (m.get(c.category) ?? 0) + c.amount);
  return [...m].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}

/** Balance as a share of the limit (0–1+, since a card can go over), or null with no limit. */
export function utilization(owed: number, limit: number | null | undefined): number | null {
  return limit != null && limit > 0 ? owed / limit : null;
}

/** Above this share of the limit a card reads as heavily used. 30% is the usual guidance. */
export const HIGH_UTILIZATION = 0.3;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov" for a calendar month, "15 Nov" for a statement cycle (its closing day). */
export function cycleLabel(c: Cycle, day: number | null | undefined): string {
  const m = MONTHS[Number(c.end.slice(5, 7)) - 1];
  return statementDay(day) == null ? m : `${Number(c.end.slice(8, 10))} ${m}`;
}

/** "16 Oct – 15 Nov 2026", or without the year. */
export function cycleRange(c: Cycle, withYear = true): string {
  const f = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
  return `${f(c.start)} – ${f(c.end)}${withYear ? ` ${c.end.slice(0, 4)}` : ""}`;
}
