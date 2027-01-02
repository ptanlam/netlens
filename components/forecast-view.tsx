"use client";

import * as React from "react";
import { areaY, defineChart, differenceY, lineY } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { scaleUtc } from "d3-scale";
import { say } from "@/components/comic/say";
import { fmtMil, fmtVND, MONTHS } from "@/lib/format";
import { applyGrowth, type ForecastEvent, type ForecastEventKind, type ForecastPaceSource, type ForecastPoint, type GrownPoint } from "@/lib/forecast";
import { MIN_MONTHS, PATHS, simulateBand, type PortfolioReturns } from "@/lib/volatility";
import { PageHeader } from "@/components/page-header";
import { PanelHead } from "@/components/panel-head";
import { SummaryCards } from "@/components/stat-card";
import { bareAxis, CHART_HOST_STYLE, CHART_MOTION, CHART_THEME } from "@/components/ui/chart";
import { halftone, inkBase, inkLine, wash } from "@/components/comic/ink";
import { useLook } from "@/lib/look";
import { cn } from "@/lib/utils";

/** The horizons the picker offers. Past five years nearly every deposit has matured and every
 *  loan cleared, so 10Y and 20Y are mostly the pace extrapolated — useful for scale, not detail. */
const HORIZONS = [12, 24, 36, 60, 120, 240] as const;

/**
 * The assumed annual return on investments, in %/yr.
 *
 * **0 is the default and it is not a placeholder** — it is the reading the rest of the app
 * is built on (`lib/goals.ts`, `lib/score.ts`), and everything above it is the reader's own
 * assumption rather than the app's. Picking a house rate here would put a number nobody
 * agreed to underneath every figure on the page.
 *
 * A negative option, first, and deliberately: a forecast that can only bend upward is a
 * sales pitch. "What if it goes badly" is the half of the question worth asking, so it can't
 * be the option you have to go looking for.
 */
const RATES = [-5, 0, 5, 8, 12] as const;

/** Where the assumed pace came from, said plainly. The forecast never quotes a number
 *  without saying where it came from. */
const PACE_LABEL: Record<ForecastPaceSource, string> = {
  average: "Your 6-month average",
  recurring: "From your recurring rules",
  goals: "From your goals' monthly plans",
  custom: "Your monthly commitment",
  none: "No commitment set",
};

const KIND_LABEL: Record<ForecastEventKind, string> = {
  maturity: "Deposit matures",
  payoff: "Debt cleared",
  goal: "Goal date",
  renewal: "Annual renewal",
};

/** Each event is tinted with the hue of the page it came from — the same five-slot palette
 *  the nav tints its sections with, and the streak its levers. */
const KIND_COLOR: Record<ForecastEventKind, string> = {
  maturity: "var(--color-hue-green)",
  payoff: "var(--color-hue-amber)",
  goal: "var(--color-hue-violet)",
  renewal: "var(--color-hue-amber)",
};

/** What the chart draws: the whole net worth, or one pocket of it. */
type Scope = "net" | "investments" | "savings";
const SCOPE_LABEL: Record<Scope, string> = { net: "Net worth", investments: "Investments", savings: "Savings" };

/** "2027-03-14" → "Mar 2027". */
function fmtMonth(iso: string): string {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
}

/** "2027-03-14" → "14 Mar". */
function fmtDay(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

interface Point extends GrownPoint {
  /** The month as a `Date`, because the x axis is a real time scale. */
  at: Date;
  label: string;
  /** Set only in historical mode — the bootstrapped band's percentiles. */
  p10?: number;
  p50?: number;
  p90?: number;
}

/** A point's `floor`/`net`/`grown` (and band) here are the scope's, not always net worth's. */
function tip(datum: unknown, scope: Scope) {
  const p = datum as Point | undefined;
  if (!p || typeof p.net !== "number") return { rows: [] };
  const rows = [
    { label: SCOPE_LABEL[scope], value: fmtVND(p.grown), color: "var(--chart-ink)" },
    { label: "Locked in", value: fmtVND(p.floor), color: "var(--chart-gold)" },
  ];
  if (scope === "savings") {
    if (p.deposited > 0)
      rows.push({ label: "New deposits", value: fmtVND(p.deposited), color: "var(--chart-positive)" });
    return { title: p.label, rows };
  }
  const add = scope === "net" ? p.contributed + p.deposited : p.contributed;
  // Named by where a path landed, not "best/worst case": a tenth of paths still fell outside.
  if (p.p10 !== undefined && p.p50 !== undefined && p.p90 !== undefined)
    rows.push(
      { label: "Top 10% of paths", value: fmtVND(p.p90), color: "var(--color-hue-violet)" },
      { label: "Median path", value: fmtVND(p.p50), color: "var(--color-hue-violet)" },
      { label: "Bottom 10% of paths", value: fmtVND(p.p10), color: "var(--color-hue-violet)" },
    );
  if (add > 0)
    rows.push({ label: "You add", value: fmtVND(add), color: "var(--chart-positive)" });
  // Named "assumed", never "growth" or "gains": it is the only row here that isn't derived
  // from something already written down.
  if (p.growth !== 0)
    rows.push({
      label: "Assumed return",
      value: `${p.growth < 0 ? "−" : "+"}${fmtVND(Math.abs(p.growth))}`,
      color: p.growth < 0 ? "var(--chart-negative)" : "var(--chart-positive)",
    });
  if (scope === "investments") return { title: p.label, rows };
  rows.push({ label: "Savings", value: fmtVND(p.savings + p.deposited), color: "var(--color-hue-green)" });
  if (p.debts > 0)
    rows.push({ label: "Owed", value: `−${fmtVND(p.debts)}`, color: "var(--chart-negative)" });
  return { title: p.label, rows };
}

/**
 * Net worth, projected forward from what you've already committed to.
 *
 * The walk arrives finished from the server and is never re-projected here. The dashboard
 * ships a whole `GoalWorld` to the client so a price tick can move its goals without a round
 * trip; this page doesn't, because that channel is fed by `/api/pnl-history` — the most
 * expensive read in the app — and nothing here draws the series. A price refresh still
 * reaches it the ordinary way, through the `router.refresh()` in `useRefreshPrices`, which
 * re-renders the tree server-side exactly as it does for /investments and /goals.
 *
 * Which is enough at this resolution: the curve is monthly and runs for years, so a quote
 * moving the first point by a hair would redraw all of it to say nothing.
 */
export function ForecastView({
  points,
  events,
  pace,
  savingsPace,
  paceSource,
  today,
  portfolioReturns,
  scene,
}: {
  /** The full 60-month walk. The picker slices it rather than asking for another one — the
   *  maths is pure and the payload is a few dozen rows either way. */
  points: ForecastPoint[];
  events: ForecastEvent[];
  pace: number;
  /** ₫/month your "open a deposit" rules put into savings. */
  savingsPace: number;
  paceSource: ForecastPaceSource;
  today: string;
  portfolioReturns: PortfolioReturns;
  /** The comic-book look's opening panel (`components/comic/scenes.tsx`); absent in the classic one. */
  scene?: React.ReactNode;
}) {
  const [horizon, setHorizon] = React.useState<number>(12);
  // Opt-in every visit, and never remembered. A rate left switched on from last week would
  // quietly become the number you think the app is telling you.
  const [rate, setRate] = React.useState<number>(0);
  // Mutually exclusive with the rate: one assumption on screen at a time.
  const [mode, setMode] = React.useState<"rate" | "historical">("rate");
  const canBand = portfolioReturns.coverage > 0;
  const historical = mode === "historical" && canBand;
  const effectiveRate = historical ? 0 : rate;
  const [scope, setScope] = React.useState<Scope>("net");
  // Deposits earn their own contracted rates, so neither assumption reaches the savings view.
  const drawBand = historical && scope !== "savings";
  const drawRate = effectiveRate !== 0 && scope !== "savings";

  const shown = React.useMemo(
    () => applyGrowth(points.slice(0, horizon + 1), pace, effectiveRate),
    [points, horizon, pace, effectiveRate],
  );
  const band = React.useMemo(
    () => (historical ? simulateBand(points.slice(0, horizon + 1), pace, portfolioReturns) : null),
    [historical, points, horizon, pace, portfolioReturns],
  );
  const pts = React.useMemo<Point[]>(
    () =>
      shown.map((p, i) => {
        // One pocket's lines, under the same names, so the marks below draw any scope.
        const inv = p.investments + p.contributed;
        const view =
          scope === "investments" ? { floor: p.investments, net: inv, grown: inv + p.growth }
          : scope === "savings" ? { floor: p.savings, net: p.savings + p.deposited, grown: p.savings + p.deposited, growth: 0 }
          : {};
        // The band is of net worth; take off what isn't investments to read it as theirs.
        const rest = scope === "investments" ? p.net - inv : 0;
        return {
          ...p,
          ...view,
          at: new Date(Date.parse(p.date + "T00:00:00Z")),
          label: fmtMonth(p.date),
          ...(band && scope !== "savings"
            ? { p10: band[i].p10 - rest, p50: band[i].p50 - rest, p90: band[i].p90 - rest }
            : {}),
        };
      }),
    [shown, band, scope],
  );

  const now = points[0];
  const end = shown[shown.length - 1];
  const horizonEvents = React.useMemo(
    () => events.filter((e) => e.date <= (end?.date ?? today)),
    [events, end, today],
  );

  // Grouped by month for the ledger. A plain loop rather than a reduce over a map: the
  // React Compiler's immutability rule forbids accumulating into a captured variable inside
  // a `.map()`, and this stays readable without working around it.
  const byMonth = React.useMemo(() => {
    const groups = new Map<string, ForecastEvent[]>();
    for (const e of horizonEvents) {
      const key = e.date.slice(0, 7);
      const list = groups.get(key);
      if (list) list.push(e);
      else groups.set(key, [e]);
    }
    return [...groups];
  }, [horizonEvents]);

  const comic = useLook() === "comic";
  const definition = React.useMemo(
    () =>
      defineChart({
        marks: [
          crosshair({
            x: { stroke: "var(--foreground)", strokeOpacity: 0.4, strokeDasharray: "3 3" },
            y: false,
            marker: { radius: 4.5, stroke: "var(--card)", strokeWidth: 2 },
          }),
          // Everything under the contracted line: money you hold whatever you do next.
          areaY(pts, {
            x: "at",
            y1: 0,
            y2: "floor",
            fill: comic ? wash("value") : "var(--chart-gold)",
            fillOpacity: comic ? 1 : 0.09,
          }),
          // The gap between contracted and committed, drawn as a gap rather than as a
          // second slab: its height is exactly the part of the future that depends on you
          // keeping the pace, which is the one thing on this chart you can change.
          differenceY(pts, {
            x: "at",
            y1: "floor",
            y2: "net",
            positiveFill: comic ? halftone("gain") : "var(--chart-positive)",
            positiveFillOpacity: comic ? 1 : 0.2,
            negativeFill: comic ? halftone("loss") : "var(--chart-negative)",
            negativeFillOpacity: comic ? 1 : 0.18,
            stroke: "var(--chart-ink)",
            strokeWidth: 2,
            // Dashed, and the one on top: the contracted line is the promise, the solid ink
            // above it is the projection built on top of it.
            comparisonStroke: "var(--chart-gold)",
            comparisonStrokeWidth: 1.5,
            comparisonStrokeDasharray: "5 4",
          }),
          // The assumed return, as a third band above (or below) the solid line — never
          // folded into it. The solid ink line keeps meaning "money, at no assumed return",
          // so whatever a rate does to this chart you can still see the figure without it by
          // reading one line down. Dashed, because a dashed edge is what the rest of the app
          // uses for a number that isn't settled, and its comparison edge is suppressed —
          // the band below already draws that line.
          // The historical range: where 80% of bootstrapped paths landed, and the median.
          // Violet is this page's own nav tint — it isn't a gain or a loss, so it borrows
          // neither of those colours.
          ...(drawBand
            ? [
                areaY(pts, {
                  x: "at",
                  y1: "p10",
                  y2: "p90",
                  fill: "var(--color-hue-violet)",
                  fillOpacity: 0.16,
                }),
                lineY(pts, {
                  x: "at",
                  y: "p50",
                  stroke: "var(--color-hue-violet)",
                  strokeWidth: 2,
                  strokeDasharray: "4 3",
                }),
              ]
            : []),
          ...(drawRate
            ? [
                differenceY(pts, {
                  x: "at",
                  y1: "net",
                  y2: "grown",
                  positiveFill: "var(--chart-positive)",
                  positiveFillOpacity: 0.34,
                  negativeFill: "var(--chart-negative)",
                  negativeFillOpacity: 0.3,
                  stroke: "var(--chart-ink)",
                  strokeOpacity: 0.55,
                  strokeWidth: 1.5,
                  strokeDasharray: "4 3",
                  comparisonStrokeWidth: 0,
                  comparisonStrokeOpacity: 0,
                }),
              ]
            : []),
          ...(comic
            ? [
                inkBase(),
                ...inkLine(pts, (p) => p.floor, "gold", { dashed: true }),
                ...(drawBand ? inkLine(pts, (p) => p.p50, "violet", { dashed: true }) : []),
                ...(drawRate ? inkLine(pts, (p) => p.grown, "gain", { dashed: true }) : []),
                ...inkLine(pts, (p) => p.net, "value"),
              ]
            : []),
        ],
        scales: {
          x: { scale: scaleUtc, axis: bareAxis<Date>() },
          y: {
            scale: scaleLinear,
            nice: true,
            grid: true,
            axis: bareAxis<number>({ format: fmtMil }),
          },
        },
        theme: CHART_THEME,
        svgAnimation: CHART_MOTION,
        focus: "nearest-x",
        maxFocusDistance: Number.POSITIVE_INFINITY,
        tooltip: { use: tooltip, content: (focused) => tip(focused[0]?.datum, scope) },
      }),
    [pts, drawRate, drawBand, scope, comic],
  );

  if (!now || !end) return null;

  const added = end.net - end.floor;
  const endBand = band?.[band.length - 1];
  const headline = endBand ? endBand.p50 : end.grown;
  const change = headline - now.net;
  const assumed = effectiveRate !== 0;
  const excludedShare = 1 - portfolioReturns.coverage;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Forecast">
        {say(<>
        Where the decisions you&apos;ve already made leave you. Deposits accrue, loans amortise,
        and money keeps arriving at the pace you&apos;ve been adding it —{" "}
        {historical ? (
          <>
            on top of which this page is showing{" "}
            <strong className="font-semibold">
              the range your current holdings&apos; own past returns would give
            </strong>
            . That&apos;s how volatile they have been, not a prediction of what they&apos;ll do.
          </>
        ) : assumed ? (
          <>
            on top of which this page is currently{" "}
            <strong className="font-semibold">assuming {rate}%/yr on investments</strong>, which is
            your assumption and nobody else&apos;s.
          </>
        ) : (
          <>
            <strong className="font-semibold">investments are assumed to return nothing</strong>, so
            this is a floor rather than a bet.
          </>
        )}
        </>, <>
          Meanwhile, in the future... This is where the decisions you’ve already made lead. Deposits grow,
          loans shrink, and money keeps arriving at the pace you’ve been adding it.{" "}
          {historical ? (
            <>
              On top of that, you’re seeing <strong>the range your current holdings’ own past returns would give</strong>.
              That’s how wild they have been, not a prophecy.
            </>
          ) : assumed ? (
            <>
              On top of that, this page is <strong>assuming {rate}%/yr on investments</strong>. That’s your
              assumption and nobody else’s.
            </>
          ) : (
            <>
              <strong>Investments are assumed to return nothing</strong>, so this is a floor, not a bet.
            </>
          )}
        </>)}
      </PageHeader>

      {scene}

      <SummaryCards
        stats={[
          { label: "Net worth today", value: fmtVND(now.net), sub: "The dashboard's figure" },
          {
            label: horizon > 60 ? `In ${horizon / 12} years` : `In ${horizon} months`,
            value: fmtVND(headline),
            // With a rate on, the tile names both figures. Showing only the grown one would
            // let an assumption occupy the page's headline without saying so, and showing
            // only the flat one would make the dial look broken. The historical median gets
            // its spread for the same reason.
            sub: endBand
              ? `Median · 80% of paths ${fmtMil(endBand.p10)}–${fmtMil(endBand.p90)}`
              : assumed
                ? `${fmtVND(end.net)} at 0% · assumes ${rate}%/yr`
                : `${change >= 0 ? "+" : "−"}${fmtVND(Math.abs(change))} from today`,
            subAmount: true,
            tone: change >= 0 ? "gain" : "loss",
          },
          {
            label: "Locked in",
            value: fmtVND(end.floor),
            sub: "If you add nothing more from today",
          },
          {
            label: assumed ? "Assumed return" : "You add",
            value: assumed ? fmtVND(end.growth) : pace + savingsPace > 0 ? fmtVND(added) : "—",
            sub: assumed
              ? `On what you hold and what you add, at ${rate}%/yr`
              : savingsPace > 0
                ? `${fmtVND(pace)}/month invested · ${fmtVND(savingsPace)}/month into deposits`
                : pace > 0
                  ? `${fmtVND(pace)}/month · ${PACE_LABEL[paceSource]}`
                  : PACE_LABEL.none,
            subAmount: !assumed && pace + savingsPace > 0,
            tone: assumed ? (end.growth >= 0 ? "gain" : "loss") : undefined,
          },
        ]}
      />

      <div className="card-surface panel-body">
        <PanelHead
          title={`${SCOPE_LABEL[scope]}, projected`}
          info={
            scope === "savings"
              ? say("Two lines: your deposits, each at its own rate until it matures (dashed), and the same plus what your \"open a deposit\" rules add each month, at no interest (solid). Deposits you open by hand aren't projected.", "Two paths. Dashed: your deposits, each at its own rate until it matures. Solid: the same, plus what your \"open a deposit\" rules add each month, at no interest. Deposits you open by hand aren’t projected.")
              : scope === "investments"
              ? say("What you hold today, held flat (dashed), and the same plus your monthly buying (solid). A rate or the historical range, if you pick one, applies here.", "Two paths. Dashed: what you hold today, standing still. Solid: the same, plus your monthly buying. If you pick a rate or the historical range, it applies here.")
              : historical
              ? say(`Two lines as usual — what you hold adding nothing more (dashed gold), and the same plus your monthly pace (solid) — plus a violet band: ${PATHS.toLocaleString("en-US")} simulated paths, each month drawing a return at random from what each holding actually did in a past month, weighted by today's mix. The band holds the middle 80% of paths; the dashed violet line is the median. Holdings move independently in the simulation, so it understates how much they fall together in a crash.`, `The two usual paths: what you hold adding nothing more (dashed gold), and the same plus your monthly pace (solid). Then the violet band: ${PATHS.toLocaleString("en-US")} possible futures, each month drawing a return at random from what each holding actually did in a past month, weighted by today’s mix. The band holds the middle 80% of them, and the dashed violet line is the median. Holdings move independently here, so it understates how much they fall together in a crash.`)
              : assumed
              ? say(`Three bands: what you hold adding nothing more (dashed gold), the same plus your monthly pace (solid), and on top of that ${rate}%/yr assumed on investments. Only the top band is an assumption — read one line down to see the figure without it.`, `Three bands: what you hold adding nothing more (dashed gold), the same plus your monthly pace (solid), and on top of that ${rate}%/yr assumed on investments. Only the top band is guesswork. Read one line down to see the figure without it.`)
              : say("Two lines: what you hold if you add nothing more from today (dashed), and the same plus your monthly pace (solid). Investments are held flat — no market return is assumed either way.", "Two paths. Dashed: what you hold if you add nothing more from today. Solid: the same, plus your monthly pace. Investments stand still on both, with no market return assumed.")
          }
          actions={
            <div className="flex gap-0.5 rounded-full bg-pane p-1">
              {HORIZONS.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizon(h)}
                  className={cn(
                    "cursor-pointer rounded-full border-0 px-3.5 py-1.5 text-body-sm font-semibold transition-colors",
                    horizon === h
                      ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {`${h / 12}Y`}
                </button>
              ))}
            </div>
          }
        />
        {/* On its own row under the head, with a label, rather than as a second pill group
            beside the horizon: the horizon only chooses how much of a computed walk to show,
            while this one changes what the walk claims. Two controls of such different
            weight shouldn't sit side by side looking alike. */}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-caption text-muted-foreground">Show</span>
          <div className="flex gap-0.5 rounded-full bg-pane p-1">
            {(Object.keys(SCOPE_LABEL) as Scope[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={cn(
                  "cursor-pointer rounded-full border-0 px-3 py-1.5 text-body-sm font-semibold transition-colors",
                  scope === s
                    ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {SCOPE_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        {scope !== "savings" && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-caption text-muted-foreground">Investments</span>
          <div className="flex gap-0.5 rounded-full bg-pane p-1">
            {(
              [
                ["rate", "Fixed rate"],
                ["historical", "Historical range"],
              ] as const
            ).map(([m, label]) => {
              const disabled = m === "historical" && !canBand;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={disabled}
                  onClick={() => setMode(m)}
                  title={
                    disabled
                      ? `No holding has ${MIN_MONTHS} months of price history yet — nothing to draw a range from.`
                      : undefined
                  }
                  className={cn(
                    "cursor-pointer rounded-full border-0 px-3 py-1.5 text-body-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                    (m === "historical") === historical
                      ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {!historical && (
            <div className="flex gap-0.5 rounded-full bg-pane p-1">
              {RATES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRate(r)}
                  className={cn(
                    "cursor-pointer rounded-full border-0 px-3 py-1.5 text-body-sm font-semibold transition-colors",
                    rate === r
                      ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {r > 0 ? `+${r}%` : `${r}%`}
                </button>
              ))}
            </div>
          )}
          <span className="text-caption text-faint">
            {historical
              ? say("Everything in violet comes from your holdings' past — it's a spread, not a promise.", "Everything in violet comes from your holdings’ past. It’s a spread, not a promise.")
              : assumed
                ? say("Everything above the solid line is this assumption — nothing else on the page uses it.", "Above the solid line lies the unknown: it’s all this assumption, and nothing else on the page uses it.")
                : say("Nothing is assumed. The rest of the app reads 0% too.", "No crystal ball here: nothing is assumed. The rest of the app reads 0% too.")}
          </span>
        </div>
        )}

        <div className="mt-3">
          <Chart
            definition={definition}
            height={260}
            initialWidth={1000}
            className="w-full"
            style={CHART_HOST_STYLE}
            ariaLabel={`${SCOPE_LABEL[scope]} projected forward`}
          />
        </div>
        {drawBand && portfolioReturns.excluded.length > 0 && (
          <p className="mt-2 text-caption text-faint">
            Held flat in the range, with under {MIN_MONTHS} months of price history to sample
            from: {portfolioReturns.excluded.map((e) => e.name).join(", ")} (
            {Math.round(excludedShare * 100)}% of your portfolio). They still count in the total
            — they just don&apos;t swing.
          </p>
        )}
        {/* The composition, at the far end of the window. A single line hides which half of
            it is a deposit maturing and which is a loan going away. */}
        <div
          className={cn(
            "mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-divider-soft pt-4 sm:grid-cols-3",
            assumed ? "lg:grid-cols-6" : "lg:grid-cols-5",
          )}
        >
          {/* The lines sum to the figure above, "You add" included — it is money that has to
              land somewhere, and giving it a column of its own is what stops the other four
              from having to pretend they know which pocket. The assumed return joins them as
              a column rather than being spread across the others, for the same reason it is
              its own band on the chart. */}
          {[
            { label: "Investments", now: now.investments, then: end.investments },
            { label: "Savings", now: now.savings, then: end.savings },
            { label: "Set aside", now: now.fundCash, then: end.fundCash },
            { label: "Owed", now: -now.debts, then: -end.debts },
            { label: "You add", now: 0, then: end.contributed + end.deposited },
            ...(assumed ? [{ label: `Assumed at ${rate}%`, now: 0, then: end.growth }] : []),
          ].map((row) => (
            <div key={row.label}>
              <div className="text-caption text-muted-foreground">{row.label}</div>
              <div data-amount className="mt-1 font-mono text-body-sm tabular-nums">{fmtVND(row.then)}</div>
              <div
                data-amount
                className={cn(
                  "mt-0.5 font-mono text-caption tabular-nums",
                  row.then - row.now >= 0 ? "text-accent-brand" : "text-destructive",
                )}
              >
                {row.then - row.now >= 0 ? "+" : "−"}
                {fmtVND(Math.abs(row.then - row.now))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {pace === 0 && savingsPace === 0 && (
        <div className="rounded-xl border border-warning-border bg-warning-bg px-5 py-4 text-body-sm">
          <span className="font-semibold">{say("No pace, so nothing is projected.", "The next page is blank: no pace, so nothing is projected.")}</span>{" "}
          <span className="text-muted-foreground">
            You haven&apos;t bought anything in the last 6 months, and nothing is committed. The
            line above is only what you already hold. Record a purchase, set a recurring rule, or
            put a monthly plan on a goal, and the forecast has a pace to work from.
          </span>
        </div>
      )}

      <div className="card-surface panel-body">
        <PanelHead
          title="What's already scheduled"
          info={say(
          "Every dated event inside the window — the things that make the line change shape. A projection you can't interrogate is a decoration.",
          "Coming up in future issues: every dated event inside the window. These are what make the line change shape.",
        )}
        />
        {byMonth.length === 0 ? (
          <p className="py-6 text-body-sm text-muted-foreground">
            {say("Nothing scheduled", "No plot twists")} in the next {horizon > 60 ? `${horizon / 12} years` : `${horizon} months`}: no deposit matures, no debt clears
            and no goal falls due.
          </p>
        ) : (
          <div className="mt-3 flex flex-col">
            {byMonth.map(([month, list]) => (
              <div
                key={month}
                className="flex flex-col gap-2 border-t border-divider-soft py-3 first:border-t-0 sm:flex-row sm:gap-5"
              >
                <div className="shrink-0 pt-0.5 font-mono text-caption text-faint sm:w-[76px]">
                  {fmtMonth(`${month}-01`)}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  {list.map((e, i) => (
                    <div key={`${e.date}:${e.label}:${i}`} className="flex items-baseline justify-between gap-3">
                      <div className="flex min-w-0 items-baseline gap-2.5">
                        <span
                          className="size-[9px] shrink-0 translate-y-[-1px] rounded-[2px]"
                          style={{ background: KIND_COLOR[e.kind] }}
                        />
                        <span className="min-w-0 text-body-sm">{e.label}</span>
                        {/* The kind is spelled out from `sm` only. On a phone the row has
                            just enough width for the name and the amount, and the swatch
                            already says which kind it is. */}
                        <span className="shrink-0 text-caption text-faint">
                          {fmtDay(e.date)}
                          <span className="hidden sm:inline"> · {KIND_LABEL[e.kind]}</span>
                        </span>
                      </div>
                      {e.amount != null && (
                        <span
                          data-amount
                          className={cn(
                            "shrink-0 font-mono text-body-sm tabular-nums",
                            e.outside && "text-faint",
                          )}
                        >
                          {fmtVND(e.amount)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Renewals are listed but never drawn: a subscription is a rate of spend, neither a
            thing you own nor a debt you owe, and it stays out of net worth here for exactly
            the reason it stays out of it on the dashboard. */}
        {horizonEvents.some((e) => e.outside) && (
          <p className="mt-3 text-caption text-faint">
            Annual renewals are shown in grey — they land in that month, but bills and
            subscriptions sit outside net worth, so they don&apos;t move the line above.
          </p>
        )}
      </div>
    </div>
  );
}
