/**
 * Schedule maths for recurring rules. Pure — safe on client and server.
 *
 * Self-check: `node scripts/check-recurring.mjs`.
 *
 * Like subscriptions, every run is counted forward from `start_date` rather than chained
 * off the previous one, so a rule anchored on the 31st lands on the 31st again in every
 * long month instead of drifting down to the 28th for good.
 */
import { cronDayMatcher } from "./cron";
import { fmtTerm, fmtVND } from "./format";
import { maturityDate } from "./savings";
import { CRON_FREQ, type RecurringFreq, type RecurringRule, type Saving } from "./types";

/** How a frequency steps: a fixed number of days, or of calendar months. */
const STEP: Record<RecurringFreq, { days: number } | { months: number }> = {
  daily: { days: 1 },
  weekly: { days: 7 },
  biweekly: { days: 14 },
  monthly: { months: 1 },
  quarterly: { months: 3 },
  semiannually: { months: 6 },
  yearly: { months: 12 },
};

/** Runs a year. Weekly is 52 rather than 365.25/7 — the same figure `PERIODS_PER_YEAR` in
 *  lib/subscriptions.ts uses, so a weekly subscription and a weekly rule can't quote
 *  different monthly equivalents. */
const PER_YEAR: Record<RecurringFreq, number> = {
  daily: 365,
  weekly: 52,
  biweekly: 26,
  monthly: 12,
  quarterly: 4,
  semiannually: 2,
  yearly: 1,
};

/** Anything unknown (a hand-edited row) reads as monthly — the rule still runs. */
function freqOf(freq: string): RecurringFreq {
  return freq in STEP ? (freq as RecurringFreq) : "monthly";
}

/** Whether a day matches a cron rule — or null if the expression doesn't parse. A rule runs
 *  once a day at most, so minute and hour are ignored. */
function cronDays(expr: string | null | undefined): ((d: Date) => boolean) | null {
  try {
    return cronDayMatcher(expr ?? "");
  } catch {
    return null;
  }
}

/** Runs a year on average, over four years so a leap day and every weekday count fairly. */
function cronPerYear(expr: string | null | undefined): number {
  const matches = cronDays(expr);
  if (!matches) return 0;
  let n = 0;
  for (let d = new Date(2024, 0, 1); d.getFullYear() < 2028; d.setDate(d.getDate() + 1))
    if (matches(d)) n++;
  return n / 4;
}

/** One rule's ₫/month. */
export function ruleMonthly(r: { amount: number; freq: string; cron?: string | null }): number {
  const perYear = r.freq === CRON_FREQ ? cronPerYear(r.cron) : PER_YEAR[freqOf(r.freq)];
  return (r.amount * perYear) / 12;
}

/** ₫/month your active rules promise each kind of goal — the "planned" side of a goal's
 *  forecast. Top-up rules are left out everywhere: each stops when its deposit matures, so
 *  carrying it forward would count money that won't arrive. Earmarked money (a deposit rule
 *  with a `goal_id`, a buy into a holding earmarked for a fund) feeds that fund, and so is
 *  out of net worth and savings, as their goals' values leave it out. */
export type RulePace = { investments: number; net_worth: number; savings: number; byFund: Record<number, number> };

export function rulePaces(
  rules: Pick<RecurringRule, "kind" | "instrument" | "goal_id" | "amount" | "freq" | "cron" | "active">[],
  /** Goal id of each earmarked holding, by name. */
  holdingGoal: Record<string, number>,
): RulePace {
  const out: RulePace = { investments: 0, net_worth: 0, savings: 0, byFund: {} };
  for (const r of rules) {
    if (!r.active || r.kind === "topup") continue;
    const m = ruleMonthly(r);
    const fund = r.kind === "deposit" ? r.goal_id : holdingGoal[r.instrument] ?? null;
    if (r.kind === "buy") out.investments += m;
    if (fund != null) out.byFund[fund] = (out.byFund[fund] ?? 0) + m;
    else {
      out.net_worth += m;
      if (r.kind === "deposit") out.savings += m;
    }
  }
  return out;
}

/** Whole days between two local dates, immune to a DST shift in between. */
function daysBetween(a: Date, b: Date): number {
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000,
  );
}

/** The k-th run: `start` plus k steps, the day clamped to the month for month steps. */
function runAt(freq: RecurringFreq, start: Date, k: number): Date {
  const step = STEP[freq];
  if ("days" in step)
    return new Date(start.getFullYear(), start.getMonth(), start.getDate() + k * step.days);
  const m = start.getMonth() + k * step.months;
  const daysInMonth = new Date(start.getFullYear(), m + 1, 0).getDate();
  return new Date(start.getFullYear(), m, Math.min(start.getDate(), daysInMonth));
}

/** Every run strictly after `after` (if set), from `start` up to and including `until`.
 *  A cron rule whose expression doesn't parse never runs (the form refuses one anyway). */
export function* occurrences(
  freq: string, start: Date, after: Date | null, until: Date, cron?: string | null,
): Generator<Date> {
  if (freq === CRON_FREQ) {
    const matches = cronDays(cron);
    if (!matches) return;
    const d = after && after >= start
      ? new Date(after.getFullYear(), after.getMonth(), after.getDate() + 1)
      : new Date(start.getFullYear(), start.getMonth(), start.getDate());
    for (; d <= until; d.setDate(d.getDate() + 1)) if (matches(d)) yield new Date(d);
    return;
  }
  const f = freqOf(freq);
  const step = STEP[f];
  let k = 0;
  // Skip straight past `after` rather than walking a daily rule's whole history.
  if (after && after >= start) {
    const days = daysBetween(start, after);
    k = "days" in step
      ? Math.floor(days / step.days) + 1
      : Math.max(0, Math.floor(days / 31 / step.months));
  }
  for (;; k++) {
    const occ = runAt(f, start, k);
    if (occ > until) return;
    if (!after || occ > after) yield occ;
  }
}

/** A deposit as a top-up rule sees it: what to call it, and the days it can take money. */
export interface DepositOption {
  id: number;
  label: string;
  start_date: string;
  /** Takes top-ups up to the day before this. */
  matures: string;
  archived: boolean;
}

export function depositOptions(savings: Saving[]): DepositOption[] {
  return savings.map((s) => ({
    id: s.id,
    label: `${s.bank ?? "Term deposit"} · ${fmtVND(s.principal)} · ${s.rate}%`,
    start_date: s.start_date,
    matures: maturityDate(s),
    archived: s.archived_date != null,
  }));
}

/** Whether a top-up rule's deposit can still take money on `today` (YYYY-MM-DD). */
export function depositOpen(d: DepositOption | undefined, today: string): boolean {
  return d != null && !d.archived && d.matures > today;
}

/** What a rule feeds, in a few words: the holding, the deposit it tops up, or the bank its
 *  new deposits open at. */
export function ruleTarget(rule: RecurringRule, deposits: DepositOption[]): string {
  if (rule.kind === "topup") {
    const d = deposits.find((x) => x.id === rule.saving_id);
    return `Top up · ${d ? d.label : "deleted deposit"}`;
  }
  if (rule.kind === "deposit")
    return `New deposit · ${rule.bank ?? "Term deposit"} · ${rule.rate ?? 0}% · ${fmtTerm(rule.term ?? 0, rule.term_unit ?? "month")}`;
  return rule.instrument;
}
