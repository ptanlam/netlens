import * as React from "react";
import Link from "next/link";
import { fmtCcy, fmtVND } from "@/lib/format";
import { GOAL_METRIC_LABELS, type GoalMetric } from "@/lib/types";
import { STATUS_LABELS, verdict, type GoalFx, type GoalStatus, type GoalView } from "@/lib/goals";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Amt } from "@/components/amt";

/** Chip tones reuse the net-worth pill's language: green = fine, rust = not.
 *  `stalled` deliberately stays neutral — "No pace" means you never set a monthly
 *  commitment, not that you're failing one. Painting it the same coral as `behind`
 *  flagged every unplanned goal as a problem and drained the colour of its meaning. */
const STATUS_TONE: Record<GoalStatus, "accent" | "destructive" | "secondary"> = {
  hit: "accent",
  on_track: "accent",
  behind: "destructive",
  stalled: "secondary",
  open: "secondary",
};

/** The bar's fill takes the colour of the thing it tracks, from the fixed chart palette, so
 *  a row of goals reads as which parts of your money they're about before you read a single
 *  label. A stalled goal drops to the disabled grey instead. */
const METRIC_FILL: Record<GoalMetric, string> = {
  net_worth: "var(--chart-1)",
  investments: "var(--chart-3)",
  savings: "var(--chart-4)",
  debts: "var(--chart-2)",
  fund: "var(--chart-5)",
};

/** A sage track with a flat bar in it. `.goal-fill` (see globals.css) pours out to the
 *  target on load. `live` (an on-track goal) then keeps a slow sheen running along the fill:
 *  the one bar on the page that is moving is the one that is going somewhere. Only on-track —
 *  a hit goal has arrived, and animating a behind or stalled one would read as praise. */
export function GoalBar({
  progress,
  muted,
  metric,
  live,
}: {
  progress: number;
  muted?: boolean;
  metric?: GoalMetric;
  live?: boolean;
}) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
      <div
        className={cn("goal-fill h-full rounded-full", muted && "goal-fill-muted", live && !muted && "goal-fill-live")}
        style={
          {
            width: `${Math.round(progress * 100)}%`,
            // `goal-fill-muted` sets the same custom property in CSS, so it has to win —
            // hence only setting it here when the goal isn't muted.
            ...(metric && !muted ? { "--goal-fill-color": METRIC_FILL[metric] } : {}),
          } as React.CSSProperties
        }
      />
    </div>
  );
}

/** The metric tag, tinted to match the bar below it. Same hue, two places — the tag names
 *  the thing and the bar measures it, so painting them apart would be a wasted signal. */
export function GoalMetricTag({ metric, className }: { metric: GoalMetric; className?: string }) {
  const c = METRIC_FILL[metric];
  return (
    <Badge
      variant="tag"
      data-tinted=""
      className={className}
      style={{
        "--tint": c,
        background: `color-mix(in oklch, ${c} 15%, transparent)`,
        color: `color-mix(in oklch, ${c} 78%, var(--foreground))`,
      } as React.CSSProperties}
    >
      {GOAL_METRIC_LABELS[metric]}
    </Badge>
  );
}

export function GoalStatusChip({ status, className }: { status: GoalStatus; className?: string }) {
  return (
    <Badge variant={STATUS_TONE[status]} className={className}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}

/** An instant in Vietnam time (+07), from the UTC-without-the-Z that `nowIso` stores.
 *
 *  A fixed offset rather than the reader's locale, for two reasons: these components render
 *  on the server, so anything locale-dependent would hydrate to a different string on the
 *  client; and Vietcombank posts its board on this clock, so this is the time the rate was
 *  actually quoted at. */
function ictStamp(iso: string): string {
  return new Date(Date.parse(`${iso}Z`) + 7 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
}

/**
 * Where a foreign-denominated target's VND figure came from.
 *
 * The target moves on its own now, which means a goal can slip to "Behind" on a week you
 * saved perfectly well. That's honest — the dollars really did get more expensive — but it
 * is only honest if the page says so, hence the amount you committed to, the rate applied,
 * and who quoted it, on the row itself.
 */
export function FxNote({ fx, className }: { fx: GoalFx; className?: string }) {
  return (
    <div className={cn("mt-0.5 font-mono text-caption text-faint tabular-nums", className)}>
      <Amt>{fmtCcy(fx.amount, fx.ccy)}</Amt> @ {fmtVND(fx.rate)}
      {fx.stale
        ? " · no live rate yet — last known"
        : `${fx.source ? ` · ${fx.source}` : ""}${fx.asOf ? ` · ${ictStamp(fx.asOf)}` : ""}`}
    </div>
  );
}

/** The dashboard's goals rail: one row per active goal, sitting under the net-worth hero.
 *  Read-only — the row links through to `/goals`, where they're actually managed. */
export function GoalStrip({ goals }: { goals: GoalView[] }) {
  if (goals.length === 0) return null;

  return (
    // A container query, not a viewport one: what decides whether a goal fits on one line is
    // this panel's own width, not the window's. That is what lets the strip be moved between
    // the dashboard's analysis column and its rail — it has lived in both — and reflow to a
    // row per line in the narrow one without a prop or a breakpoint.
    <div className="@container card-surface flex flex-col">
      <div className="flex items-center justify-between px-6 pt-5 pb-3.5">
        <span className="text-body-lg font-semibold tracking-[-0.01em]">Goals</span>
        <Link href="/goals" className="text-body-sm font-semibold text-foreground underline underline-offset-2 hover:text-muted-foreground">
          Manage →
        </Link>
      </div>
      {/* One grid for the whole list, and every row a `subgrid` of it: name, bar, figures and
          chip then share four columns across rows instead of each row sizing its own. That is
          what keeps the bars on a common track — before this, a longer figure (a target with
          its foreign amount spelled out) ate its row's bar down to a stub while the rows above
          kept theirs full width. `max-content` on the last two columns means the list is as
          wide as its widest number and no wider.

          Between @2xl and @4xl (a tablet) a row is two lines instead, name and bar over
          figures and chip: one line there left the name a few letters wide. The bar column
          is a fixed width, so the bars still line up without the shared grid. */}
      <div className="@4xl:grid @4xl:grid-cols-[minmax(0,1fr)_minmax(6rem,0.5fr)_max-content_max-content] @4xl:gap-x-5">
        {goals.map(({ goal, proj }, i) => (
          <Link
            key={goal.id}
            href="/goals"
            className="flex flex-col gap-2 border-t border-divider px-6 py-4 transition-colors hover:bg-pane/60 @2xl:grid @2xl:grid-cols-[minmax(0,1fr)_18rem] @2xl:items-center @2xl:gap-x-5 @4xl:col-span-4 @4xl:grid-cols-subgrid"
          >
            <div className="flex min-w-0 items-center gap-2">
              {/* The rank you set on /goals — the rail is ordered by it, so showing the
                  number is what makes that order legible rather than arbitrary. */}
              <span className="shrink-0 font-mono text-caption text-faint tabular-nums">{i + 1}</span>
              <span className="truncate text-body font-semibold">{goal.name}</span>
              {/* First thing to go when the row gets tight: the bar below already carries
                  this goal's metric as its colour, so the tag is the redundant copy. */}
              <GoalMetricTag metric={goal.metric} className="hidden @3xl:inline-flex" />
            </div>

            <div className="flex min-w-0 flex-1 items-center gap-3">
              <GoalBar progress={proj.progress} muted={proj.status === "stalled"} metric={goal.metric} live={proj.status === "on_track"} />
              {/* A fixed slot: "0%" and "100%" must not move where the bar ends, or the
                  bars stop lining up down the column again. */}
              <span className="w-10 shrink-0 text-right font-mono text-body-sm font-semibold text-muted-foreground tabular-nums">
                {Math.round(proj.progress * 100)}%
              </span>
            </div>

            {/* Stacked on a phone this is one line, figures left and chip right, and the second
                line of a two-line row; from @4xl it dissolves (`contents`) so both land in
                their own shared column. */}
            <div className="flex items-center justify-between gap-3 @2xl:col-span-2 @4xl:contents">
              {/* Only once it has a column of its own does this refuse to break: on a phone
                  the figures need to be able to wrap under themselves, or a foreign amount
                  shoves the status chip off the card. `min-w-0` + clip is for Hide amounts:
                  the mask turns every glyph into a dot, spaces too, so the figures become
                  one unbreakable run that would push the chip out just the same. */}
              <span data-amount className="min-w-0 overflow-hidden font-mono text-body-sm font-semibold tabular-nums @4xl:text-right @4xl:whitespace-nowrap">
                {fmtVND(proj.current)}{" "}
                <span className="font-normal text-muted-foreground">
                  <span className="whitespace-nowrap">/ {fmtVND(proj.target)}</span>
                  {/* The dong figure is the one that compares to what you have; the amount
                      you actually committed to is what explains it moving. The full
                      attribution (rate, source, when) lives on /goals — this is a glance
                      surface, and the row has to survive a phone. */}
                  {proj.fx && (
                    <span className="whitespace-nowrap"> ({fmtCcy(proj.fx.amount, proj.fx.ccy)})</span>
                  )}
                </span>
              </span>
              <GoalStatusChip status={proj.status} className="shrink-0 @4xl:justify-self-end" />
            </div>
          </Link>
        ))}
      </div>
      <div className="mt-auto border-t border-divider px-6 py-3.5 text-caption text-faint">
        {goals.length === 1
          ? verdict(goals[0].goal, goals[0].proj)
          : "Projected at your committed pace · market growth counted as zero"}
      </div>
    </div>
  );
}
