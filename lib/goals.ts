/**
 * Goal maths: progress toward a target on a metric you already track, and — the whole
 * point of the feature — whether the pace you've *committed* to actually gets you there.
 *
 * Pure (no Node deps), so both the server pages and the client manager can use it.
 *
 * Three deliberate assumptions, all conservative — a goal that says "on track" is on
 * track without needing anything to go right:
 *  - **Market return is 0%.** Investments grow only by money you put in. Any gain is
 *    upside the projection never counted on.
 *  - **Fixed/flexible debts are cleared on schedule**: what's owed declines straight-line
 *    to zero at maturity. Credit lines decline by their `monthly_payment`.
 *  - **Term deposits don't grow by new deposits** — we can't see money you haven't
 *    scheduled. Interest accrues (that part is deterministic); nothing else does.
 */

import {
  currentValue,
  debtOwed,
  isRevolving,
  maturityDate,
  type Accruing,
  type Payment,
} from "./savings";
import { MONTHS } from "./format";
import type { Goal, GoalContribution, GoalMetric, LivePayload } from "./types";
import type { RulePace } from "./recurring";

/** Past this we call a goal unreachable rather than print a date in the next century. */
const MAX_HORIZON_MONTHS = 600;
const DAY_MS = 86_400_000;
const AVG_MONTH_MS = 30.44 * DAY_MS;

/** How far back a fund's own contribution history is averaged for its fallback pace. */
export const FUND_PACE_WINDOW_MONTHS = 6;

/** The forward walk samples whole months, so sub-month precision is an illusion. Landing
 *  within half a month of the deadline is "on time" — without this, a goal arriving 13
 *  days late reads as "Behind" while the copy rounds it to "right on time". */
const ON_TIME_TOLERANCE_MONTHS = 0.5;

export type GoalDebt = Accruing & {
  id: number;
  kind: string;
  monthly_payment: number | null;
};

/** Everything a projection needs, gathered from the DB by the caller (a server page). */
export interface GoalWorld {
  /** ISO date the projection is anchored to — used for month/deadline arithmetic. */
  today: string;
  /**
   * The same anchor as an instant. Interest accrues by the *second*, so a goal evaluated
   * at midnight would disagree with the net-worth hero (which accrues to `new Date()`) by
   * a fraction of a day's interest — two different numbers for the same figure, one above
   * the other on the dashboard. Passed in rather than read from the clock so a projection
   * stays deterministic given its world.
   */
  nowMs: number;
  /** Portfolio value today (`payload.portfolioTotal`). */
  investments: number;
  savings: Accruing[];
  debts: GoalDebt[];
  paymentsByDebt: Record<number, Payment[]>;
  /** Credit-card charges, keyed by debt id (`card_charges`). Optional so a hand-built world
   *  (the self-checks) needn't carry one. */
  chargesByDebt?: Record<number, Payment[]>;
  /** Every sinking fund — archived ones too, since the cash in them is still yours and
   *  still belongs in net worth. */
  funds: FundRef[];
  /** Each fund's cash ledger, keyed by goal id. */
  contributions: Record<number, GoalContribution[]>;
  /** Deposits earmarked for a fund, keyed by goal id. They keep their own rate and term,
   *  and stay part of `savings` — a deposit belongs to a goal, it doesn't leave savings. */
  savingsByGoal: Record<number, Accruing[]>;
  /** Holdings earmarked for a fund, by name, keyed by goal id. Like an earmarked deposit,
   *  a holding stays part of `investments`; the fund only says what it's for. */
  holdingsByGoal: Record<number, string[]>;
  /** Today's value of each earmarked holding, by name. Held flat into the future — market
   *  return is 0%, as everywhere else here — and swapped on a price tick (`withLivePrices`). */
  holdingValues: Record<string, number>;
  /** ₫ bought into each earmarked holding over the fund-pace window, by name: buying more of
   *  a holding you've set aside for a car is feeding the car fund. */
  holdingBuys: Record<string, number>;
  /** ₫/month you've committed to, from active recurring rules. */
  plannedMonthly: number;
  /** ₫/month your active rules promise each kind of goal (`rulePaces`): the "planned" side
   *  of a forecast, and a savings goal's own pace. */
  rulePace: RulePace;
  /** ₫/month of new un-earmarked deposit principal and top-ups over the trailing window — a
   *  savings goal's history. */
  savingsMonthly: number;
  /** ₫/month you've actually bought into investments over the trailing window. */
  actualMonthly: number;
  /** ₫/month of new money you actually put to work over the trailing window, as a net-worth
   *  goal counts it: investment buys plus new deposit principal and top-ups, leaving out
   *  whatever is earmarked for a fund (the goal leaves those out too). A rollover counts only
   *  its fresh principal. This, not your recurring rules, is a net-worth goal's pace. */
  netWorthMonthly: number;
  /** VND per one unit of each foreign currency, latest known. A goal denominated in one
   *  ("$100k") is converted through this on every projection, so the target tracks the
   *  rate instead of freezing at whatever it was the day you typed it. */
  rates: Record<string, number>;
  /** When those rates were fetched, and who quoted them. Both are shown: a target that
   *  moves on its own has to say what moved it. */
  ratesAsOf: string | null;
  ratesSource: string | null;
  /** Each apartment goal's estimated price, by goal id: only those placed, with comps that
   *  count. Estimated per request, like a foreign target is converted per request. */
  apartments: Record<number, ApartmentEstimate>;
}

/** What `estimate` (lib/realestate.ts) made of an apartment goal's comps. */
export interface ApartmentEstimate {
  price: number;
  low: number;
  high: number;
  perM2: number;
  area_m2: number;
  used: number;
  confidence: "high" | "medium" | "low";
}

export interface FundRef {
  id: number;
}

/** What `valueAt` needs to know about the thing being projected. A whole `Goal` satisfies
 *  it; a bare `{ metric }` is enough for the metrics that carry no per-goal state. */
export type GoalLike = { metric: GoalMetric; id?: number };

/** Where the projected pace came from — the UI says which, so the number is never a
 *  black box. `schedule` means the debt's own amortization is doing the work. */
export type PaceSource = "goal" | "actual" | "rules" | "schedule" | "none";

/** One forecast: a pace and when it gets you there (null if it never does). */
export type Scenario = { pace: number; projectedDate: string | null };

export type GoalStatus = "hit" | "on_track" | "behind" | "open" | "stalled";

/** How a foreign-denominated target was converted — everything the UI needs to attribute
 *  a target that moved without you touching it. */
export interface GoalFx {
  ccy: string;
  /** Whole units of `ccy` — the figure you actually committed to. */
  amount: number;
  /** VND per unit, as applied. */
  rate: number;
  asOf: string | null;
  source: string | null;
  /** True when no rate has ever been fetched, so `target` is the last stored conversion
   *  rather than a live one. The UI says so instead of quietly showing a stale number. */
  stale: boolean;
}

export interface GoalProjection {
  /**
   * The target in VND, converted at today's rate for a foreign-denominated goal.
   *
   * **Every display of a goal's target must read this, not `Goal.target`** — the column is
   * only as fresh as the last FX refresh, and this is resolved per request.
   */
  target: number;
  /** Set only when the goal is denominated in another currency. */
  fx: GoalFx | null;
  /** Set on an apartment goal with an estimate: the target is `downPct` of `price`. */
  apartment: (ApartmentEstimate & { downPct: number }) | null;
  /** The metric's value today. */
  current: number;
  /** 0…1, measured from `baseline` so a payoff bar starts empty. */
  progress: number;
  /** Still to cover, in the direction of the target (0 once hit). */
  remaining: number;
  pace: number;
  paceSource: PaceSource;
  /** Months until `target_date` (null when the goal has no deadline). */
  monthsLeft: number | null;
  /** ₫/month needed to land exactly on `target_date` (null if hit or no deadline). */
  requiredPerMonth: number | null;
  /** True when `requiredPerMonth` is money needed *on top of* a debt's own repayment
   *  schedule, rather than a total pace to aim for. The two aren't comparable, so the UI
   *  has to word them differently. */
  requiredIsExtra: boolean;
  /** The forecast at your 6-month history and at your recurring rules, each with its own
   *  arrival (null if never). Null for a debt goal. */
  scenarios: { history: Scenario; rules: Scenario } | null;
  /** ISO date you arrive at the current pace — null if you never do. */
  projectedDate: string | null;
  /** Projected minus target date, in months. Positive = late. */
  driftMonths: number | null;
  status: GoalStatus;
}

/** What a goal's rates look like to the conversion — the whole `GoalWorld` satisfies it,
 *  and so does a caller that only has a rate table (the form validator in `app/actions`). */
export type RateSource = Pick<GoalWorld, "rates" | "ratesAsOf" | "ratesSource">;

/**
 * A goal's target in VND: itself for a VND goal, the live conversion for a foreign one.
 *
 * Falls back to the stored `target` when the currency has no rate — that column is the
 * last conversion that succeeded (see `syncFxTargets`), which is a far better answer than
 * zero on the day the feed is down, and it means a rate outage degrades a target's
 * *freshness*, never its existence.
 */
export function targetVnd(g: Goal, w: RateSource): number {
  if (g.target_ccy === "VND" || g.target_amount == null) return g.target;
  const rate = w.rates[g.target_ccy];
  return rate ? Math.round(g.target_amount * rate) : g.target;
}

/** The conversion behind `targetVnd`, for the UI to show. Null for a plain VND goal. */
export function goalFx(g: Goal, w: RateSource): GoalFx | null {
  if (g.target_ccy === "VND" || g.target_amount == null) return null;
  const rate = w.rates[g.target_ccy];
  return {
    ccy: g.target_ccy,
    amount: g.target_amount,
    // With no live rate, the rate *implied* by the stored target is the one on screen —
    // quoting a live-looking number we don't have would be the one dishonest option.
    rate: rate ?? (g.target_amount ? g.target / g.target_amount : 0),
    asOf: rate ? w.ratesAsOf : null,
    source: rate ? w.ratesSource : null,
    stale: !rate,
  };
}

/** A goal counts up toward its target — except debts, which count down to it. */
export function isUpward(metric: GoalMetric): boolean {
  return metric !== "debts";
}

/** Fractional months from one ISO date to another. Negative if `to` is in the past. */
export function monthsBetween(from: string, to: string): number {
  const [ya, ma, da] = from.split("-").map(Number);
  const [yb, mb, db] = to.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma) + (db - da) / 30.44;
}

function dateAfter(w: GoalWorld, months: number): Date {
  return new Date(w.nowMs + months * AVG_MONTH_MS);
}

function isoOf(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Midnight of `d`'s LOCAL day, as the same UTC-midnight basis the ledger's dates parse to
 *  (rows store a local ISO date). Using UTC here instead would push "today" forward by the
 *  timezone offset, so money added late in the evening wouldn't appear until morning. */
function startOfDayMs(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Total term-deposit value `months` from now: interest only, no new deposits. */
function savingsAt(w: GoalWorld, months: number): number {
  const at = dateAfter(w, months);
  return w.savings.reduce((a, s) => a + currentValue(s, at), 0);
}

/**
 * What a debt will still owe `months` from now, assuming you keep to its schedule.
 *
 * `debtOwed` can't be asked this directly: at a future date it accrues interest but
 * subtracts only the payments already *recorded*, so it would project every debt as
 * growing forever. We model the repayments instead.
 *
 * Exported for `lib/forecast.ts`, which projects the same debts on the same schedule. A
 * second copy of this would be a second opinion about when a loan is cleared, and the two
 * screens would eventually disagree about it.
 */
export function projectedOwed(w: GoalWorld, d: GoalDebt, months: number): number {
  const owedNow = debtOwed(d, w.paymentsByDebt[d.id] ?? [], new Date(w.nowMs), w.chargesByDebt?.[d.id] ?? []);
  if (owedNow <= 0) return 0;

  // A credit line is a snapshot balance, not a curve — it shrinks by what you pay it.
  if (d.kind === "credit" || isRevolving(d)) {
    const monthly = d.monthly_payment ?? 0;
    return Math.max(0, owedNow - monthly * months);
  }

  // Fixed / flexible: assume it's cleared by maturity, declining straight-line.
  const monthsLeft = monthsBetween(w.today, maturityDate(d));
  if (monthsLeft <= 0) return owedNow; // already past maturity — whatever's left, stays
  return owedNow * Math.max(0, (monthsLeft - months) / monthsLeft);
}

/**
 * Total owed `months` from now, under one of two models:
 *  - **schedule** (`usePlan = false`): each debt follows its own repayment path.
 *  - **plan** (`usePlan = true`): you've told the goal what you'll pay each month, and
 *    that *replaces* the schedule — otherwise the two would be counted twice over.
 */
function debtsAt(w: GoalWorld, months: number, monthlyPayment: number, usePlan: boolean): number {
  if (usePlan) {
    const owedNow = w.debts.reduce((a, d) => a + projectedOwed(w, d, 0), 0);
    return Math.max(0, owedNow - monthlyPayment * months);
  }
  return w.debts.reduce((a, d) => a + projectedOwed(w, d, months), 0);
}

/**
 * The *cash* a fund holds at `at` — its ledger, summed up to that date. Cash set aside
 * earns nothing: interest comes from the deposits earmarked to the fund, each with its own
 * rate and term (`Saving.goal_id`), because you take whatever rate was on offer the month
 * you had the money — a single fund-wide rate could never say that.
 *
 * Evaluated at the START of `at`'s day: the ledger only knows dates, so a row dated today
 * counts today, and the balance you're shown is exactly the one a withdrawal settles
 * against — no "Mark as bought" quoting one figure and writing another.
 */
export function fundCashAt(rows: GoalContribution[], at: Date): number {
  const atMs = startOfDayMs(at);
  return rows.reduce(
    (a, c) => (Date.parse(c.date + "T00:00:00Z") <= atMs ? a + c.amount : a),
    0,
  );
}

/** Today's value of the holdings earmarked for one fund — or, with no id, for every fund.
 *  Not a function of time: a holding grows only by money put into it, never by the market. */
function heldFor(w: GoalWorld, goalId?: number): number {
  const names = goalId == null ? Object.values(w.holdingsByGoal).flat() : (w.holdingsByGoal[goalId] ?? []);
  return names.reduce((a, n) => a + (w.holdingValues[n] ?? 0), 0);
}

/** What one sinking fund is worth `months` from now: cash set aside, plus the deposits
 *  earmarked to it, each accruing on its own terms, plus its holdings at today's value.
 *  No new money is assumed. */
function fundAt(w: GoalWorld, g: GoalLike, months: number): number {
  if (g.id == null) return 0; // an unsaved fund has no ledger yet
  const at = dateAfter(w, months);
  const cash = fundCashAt(w.contributions[g.id] ?? [], at);
  const deposits = (w.savingsByGoal[g.id] ?? []).reduce((a, s) => a + currentValue(s, at), 0);
  return cash + deposits + heldFor(w, g.id);
}

/** Everything earmarked for a sinking fund, `months` from now: cash pots plus the deposits
 *  and holdings linked to them. This money is spoken for, which is why a net-worth goal
 *  leaves it out. */
function earmarkedAt(w: GoalWorld, months: number): number {
  const at = dateAfter(w, months);
  const cash = w.funds.reduce((a, f) => a + fundCashAt(w.contributions[f.id] ?? [], at), 0);
  return cash + earmarkedDepositsAt(w, months) + heldFor(w);
}

/** Just the deposits earmarked for any sinking fund, `months` from now. */
function earmarkedDepositsAt(w: GoalWorld, months: number): number {
  const at = dateAfter(w, months);
  return Object.values(w.savingsByGoal)
    .flat()
    .reduce((a, s) => a + currentValue(s, at), 0);
}

/**
 * The world re-priced by a live tick: the portfolio total, and each earmarked holding's value
 * from the tick's own rows. Both have to move together — a fund holding shares would
 * otherwise sit at the render-time price while net worth above it moved on.
 */
export function withLivePrices(w: GoalWorld, live: Pick<LivePayload, "portfolio" | "portfolioTotal">): GoalWorld {
  const byName = new Map(live.portfolio.map((p) => [p.name, p.value]));
  // A holding missing from the tick is worth nothing right now (`livePayload` drops zeros).
  const holdingValues = Object.fromEntries(
    Object.keys(w.holdingValues).map((n) => [n, byName.get(n) ?? 0]),
  );
  return { ...w, investments: live.portfolioTotal, holdingValues };
}

/** What one fund is worth today. */
export function fundValue(w: GoalWorld, g: GoalLike): number {
  return fundAt(w, g, 0);
}

/**
 * The goal's metric, `months` from now, assuming `pace` ₫/month goes toward it.
 *
 * Takes the goal rather than just its metric because a fund's value lives in its own
 * ledger — every other metric is a figure the whole world shares.
 *
 * `paceRepaysDebt` says the pace is money aimed at the debt itself (a debt goal with a
 * monthly plan). It must be threaded through rather than inferred from `pace > 0`,
 * because the required-per-month figure is derived by evaluating this at `pace = 0` —
 * and that has to stay on the *same* model, or it silently answers a different question.
 */
export function valueAt(
  w: GoalWorld,
  g: GoalLike,
  months: number,
  pace: number,
  paceRepaysDebt = false,
): number {
  switch (g.metric) {
    case "investments":
      return w.investments + pace * months;
    case "savings":
      // A deposit earmarked for a sinking fund is spoken for, so it can't back a savings
      // goal (an emergency fund) too — the same reason a net-worth goal leaves it out.
      return savingsAt(w, months) - earmarkedDepositsAt(w, months) + pace * months;
    case "debts":
      return debtsAt(w, months, pace, paceRepaysDebt);
    case "fund":
      // Future contributions are counted as cash: money you haven't set aside yet can't
      // be earning interest, which keeps the projection on the conservative side.
      return fundAt(w, g, months) + pace * months;
    case "net_worth":
      // Contributions land in investments; debts follow their own schedule.
      //
      // Money earmarked for a sinking fund is deliberately NOT here — neither the cash pot
      // nor the deposits and holdings linked to it. It counts in your net worth on the dashboard (you
      // do hold it), but a net-worth *goal* asks a different question: how far you've got
      // toward a number that's yours to keep. Money already promised to a car isn't, and
      // counting it would let a goal look reached on the strength of savings that are about
      // to walk out the door.
      return (
        w.investments +
        pace * months +
        savingsAt(w, months) -
        earmarkedAt(w, months) -
        debtsAt(w, months, 0, false)
      );
  }
}

/**
 * The pace to project at, in priority order:
 *  1. what you told the goal you'd put in (`monthly_plan`) — always wins;
 *  2. your own history over the trailing window, never your recurring rules — for a
 *     net-worth goal buys plus new deposits (`netWorthMonthly`), for an investments goal
 *     buys alone (`actualMonthly`). A rule that runs shows up there as the transactions it
 *     books; one that hasn't run yet is a promise, and the projection only counts what you did.
 *
 * Debts default to their own repayment schedule, and term deposits to nothing at all. A
 * recurring savings rule doesn't change that: like a buy rule, it shows up as the deposits
 * and top-ups it books, never as a promise.
 */
export function resolvePace(g: Goal, w: GoalWorld): { pace: number; paceSource: PaceSource } {
  if (g.monthly_plan != null && g.monthly_plan > 0)
    return { pace: g.monthly_plan, paceSource: "goal" };
  if (g.metric === "debts") return { pace: 0, paceSource: "schedule" };
  // A savings goal trusts its deposit rules first (they open deposits by themselves), then
  // what you actually deposited over the window.
  if (g.metric === "savings")
    return w.rulePace.savings > 0 ? { pace: w.rulePace.savings, paceSource: "rules" }
      : w.savingsMonthly > 0 ? { pace: w.savingsMonthly, paceSource: "actual" }
        : { pace: 0, paceSource: "none" };
  if (g.metric === "fund") {
    // A fund is fed by hand, so the global rules say nothing about it — but its own
    // ledger does. Withdrawals are excluded: taking money out isn't a slower pace, it's
    // a different act, and averaging it in would quietly project the pot shrinking.
    const rate = fundContributionRate(w, g);
    return rate > 0 ? { pace: rate, paceSource: "actual" } : { pace: 0, paceSource: "none" };
  }
  if (g.metric === "net_worth")
    // Measured on what you actually did, not what your rules promise: net worth grows by
    // deposits as much as by buys, and a rule says nothing about either of those you make by hand.
    return w.netWorthMonthly > 0
      ? { pace: w.netWorthMonthly, paceSource: "actual" }
      : { pace: 0, paceSource: "none" };
  // An investments goal reads your buys alone — earmarked holdings included, since they never
  // left Investments and the goal's value still counts them.
  return w.actualMonthly > 0
    ? { pace: w.actualMonthly, paceSource: "actual" }
    : { pace: 0, paceSource: "none" };
}

/** The goal's two forecasts side by side — what your last 6 months add up to, and what your
 *  recurring rules promise — whichever pace drives its status. Not for a debt, which runs on
 *  its own schedule. */
function scenarios(g: Goal, w: GoalWorld): GoalProjection["scenarios"] {
  if (g.metric === "debts") return null;
  const history = g.metric === "fund" ? fundContributionRate(w, g)
    : g.metric === "savings" ? w.savingsMonthly
      : g.metric === "net_worth" ? w.netWorthMonthly
        : w.actualMonthly;
  const rules = g.metric === "fund" ? w.rulePace.byFund[g.id] ?? 0 : w.rulePace[g.metric];
  const at = (pace: number) => ({ pace, projectedDate: pace > 0 ? arrival(g, w, pace, false) : null });
  return { history: at(history), rules: at(rules) };
}

/** The first month the goal is met at `pace`, or null within the horizon. Walks a month at a
 *  time: cheap (a handful of rows), and it copes with the non-linear bits — compounding
 *  interest, a debt hitting zero. */
function arrival(g: Goal, w: GoalWorld, pace: number, repaysDebt: boolean): string | null {
  for (let m = 1; m <= MAX_HORIZON_MONTHS; m++) {
    if (hasReached(g, valueAt(w, g, m, pace, repaysDebt))) return isoOf(dateAfter(w, m));
  }
  return null;
}

/** ₫/month put into this fund over the trailing window — cash you set aside, deposits you
 *  opened for it, and what you bought of its holdings. All of it is you feeding the fund;
 *  only the vehicle differs. */
function fundContributionRate(w: GoalWorld, g: Goal): number {
  const recent = (date: string) => monthsBetween(date, w.today) <= FUND_PACE_WINDOW_MONTHS;
  const cash = (w.contributions[g.id] ?? [])
    .filter((c) => c.amount > 0 && recent(c.date))
    .reduce((a, c) => a + c.amount, 0);
  const deposited = (w.savingsByGoal[g.id] ?? []).reduce(
    (a, s) =>
      a +
      (recent(s.start_date) ? s.principal : 0) +
      (s.movements ?? []).filter((m) => m.amount > 0 && recent(m.date)).reduce((b, m) => b + m.amount, 0),
    0,
  );
  const bought = (w.holdingsByGoal[g.id] ?? []).reduce((a, n) => a + (w.holdingBuys[n] ?? 0), 0);
  return (cash + deposited + bought) / FUND_PACE_WINDOW_MONTHS;
}

function hasReached(g: Goal, value: number): boolean {
  return isUpward(g.metric) ? value >= g.target : value <= g.target;
}

/** Fraction of the journey covered, measured from `baseline` (0…1). */
export function progressOf(g: Goal, current: number): number {
  const span = isUpward(g.metric) ? g.target - g.baseline : g.baseline - g.target;
  if (span <= 0) return hasReached(g, current) ? 1 : 0; // degenerate target
  const done = isUpward(g.metric) ? current - g.baseline : g.baseline - current;
  return Math.min(1, Math.max(0, done / span));
}

export function project(goal: Goal, w: GoalWorld): GoalProjection {
  // The goal as the maths must see it: a foreign-denominated target is converted to VND
  // once, here, so everything downstream keeps comparing two figures in the same money and
  // never has to know a currency was involved.
  const fx = goalFx(goal, w);
  // An apartment's target is its share of the estimated price; until there is an estimate,
  // the figure you typed.
  const est = goal.down_payment_pct != null ? w.apartments[goal.id] : undefined;
  const apartment = est ? { ...est, downPct: goal.down_payment_pct! } : null;
  const g: Goal = apartment
    ? { ...goal, target: Math.round((apartment.price * apartment.downPct) / 100) }
    : fx ? { ...goal, target: targetVnd(goal, w) } : goal;

  const { pace, paceSource } = resolvePace(g, w);
  // A monthly plan on a *debt* goal is money aimed at the debt, so it stands in for the
  // repayment schedule. Anywhere else the pace is a contribution.
  const repaysDebt = g.metric === "debts" && paceSource === "goal";
  const current = valueAt(w, g, 0, pace, repaysDebt);
  const hit = hasReached(g, current);

  const monthsLeftRaw = g.target_date ? monthsBetween(w.today, g.target_date) : null;
  const monthsLeft = monthsLeftRaw == null ? null : Math.max(0, monthsLeftRaw);

  // Linear in pace, so the pace that lands exactly on the target date solves directly:
  // whatever the metric drifts to on its own by then is credited first. For a debt on its
  // own schedule that drift IS the schedule, so the answer is what you'd need *on top* of
  // it — which is why `requiredIsExtra` exists rather than the UI guessing.
  let requiredPerMonth: number | null = null;
  if (!hit && monthsLeft != null && monthsLeft > 0) {
    const drifted = valueAt(w, g, monthsLeft, 0, repaysDebt);
    const gap = isUpward(g.metric) ? g.target - drifted : drifted - g.target;
    requiredPerMonth = Math.max(0, gap / monthsLeft);
  }

  const projectedDate = hit ? w.today : arrival(g, w, pace, repaysDebt);

  const driftMonths =
    projectedDate && g.target_date ? monthsBetween(g.target_date, projectedDate) : null;

  let status: GoalStatus;
  if (hit) status = "hit";
  else if (!projectedDate) status = "stalled"; // no pace, or a pace that never arrives
  else if (!g.target_date) status = "open";
  else status = (driftMonths ?? 0) <= ON_TIME_TOLERANCE_MONTHS ? "on_track" : "behind";

  const remaining = hit
    ? 0
    : isUpward(g.metric)
      ? g.target - current
      : current - g.target;

  return {
    target: g.target,
    fx,
    apartment,
    current,
    progress: progressOf(g, current),
    remaining,
    pace,
    paceSource,
    monthsLeft,
    requiredPerMonth,
    requiredIsExtra: paceSource === "schedule",
    scenarios: hit ? null : scenarios(g, w),
    projectedDate,
    driftMonths,
    status,
  };
}

/** A goal plus its projection — what the pages hand to the UI. */
export interface GoalView {
  goal: Goal;
  proj: GoalProjection;
}

// ---------- display copy (kept here so both surfaces word it identically) ----------

export const STATUS_LABELS: Record<GoalStatus, string> = {
  hit: "Reached",
  on_track: "On track",
  behind: "Behind",
  open: "No deadline",
  stalled: "No pace",
};

/** "2028-02-14" → "Feb 2028". */
export function monthYear(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Whole months, rounded — "2 months late" reads better than "1.7 months late". */
export function roundMonths(m: number): number {
  return Math.round(Math.abs(m));
}

/** The one-line answer: when you arrive, and how that compares to the deadline. */
export function verdict(g: Goal, p: GoalProjection): string {
  if (p.status === "hit") return "Target reached";
  if (p.status === "stalled")
    return p.paceSource === "none"
      ? "No pace yet — set a monthly plan"
      : "Not reachable at this pace";
  const eta = p.projectedDate ? monthYear(p.projectedDate) : "—";
  if (p.status === "open") return `On pace for ${eta}`;
  const drift = roundMonths(p.driftMonths ?? 0);
  if (drift === 0) return `Arriving ${eta} — right on time`;
  const late = (p.driftMonths ?? 0) > 0;
  return `Arriving ${eta} — ${drift} month${drift === 1 ? "" : "s"} ${late ? "late" : "early"}`;
}

/** How much more per month than the current pace it takes to land on the deadline.
 *  Meaningless when the required figure is already an "extra" (see `requiredIsExtra`). */
export function shortfall(p: GoalProjection): number {
  if (p.requiredPerMonth == null || p.requiredIsExtra) return 0;
  return Math.max(0, p.requiredPerMonth - p.pace);
}
