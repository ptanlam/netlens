"use client";

import * as React from "react";
import type { HoldingPnlPoint, LivePayload, PnlPoint } from "@/lib/types";
import type { GoalWorld } from "@/lib/goals";
import { netWorthSeries, type ClosedItems, type NetWorthParts } from "@/lib/net-worth";
import { ValueOverTime, type SeriesPoint } from "@/components/value-over-time";

const INFO =
  "Investments + savings + set aside − debts on each day, rebuilt from your dated records and daily closing prices. The last point is the net worth above.";

/** The net-worth panel's figure over time. Waits for the P&L history, which holds what the
 *  portfolio was worth on each day. */
export function NetWorthChart({
  series,
  holdings,
  error,
  portfolio,
  world,
  closed,
  investments,
  savings,
  funds,
  debts,
}: NetWorthParts & {
  series: PnlPoint[] | null;
  holdings: HoldingPnlPoint[] | null;
  error: string | null;
  /** Today's holdings, to find any the history doesn't know about. */
  portfolio: LivePayload["portfolio"];
  world: GoalWorld;
  closed: ClosedItems;
}) {
  // Holdings with no transaction never enter the P&L history, but they are in net worth.
  const undated = React.useMemo(() => {
    const dated = new Set(holdings?.at(-1)?.holdings.map((h) => h.name));
    return portfolio.reduce((a, p) => (dated.has(p.name) ? a : a + p.value), 0);
  }, [holdings, portfolio]);

  const points = React.useMemo<SeriesPoint[]>(() => {
    if (!series) return [];
    return netWorthSeries({
      portfolio: series, undated, world, closed, now: { investments, savings, funds, debts },
    }).map((p) => ({
      date: p.date,
      v: p.net,
      parts: [
        { label: "Investments", value: p.investments },
        { label: "Savings", value: p.savings },
        ...(Math.round(p.funds) !== 0 ? [{ label: "Set aside", value: p.funds }] : []),
        { label: "Debts", value: -p.debts },
      ],
    }));
  }, [series, undated, world, closed, investments, savings, funds, debts]);

  return (
    <ValueOverTime
      // The panel picks its opening window when it mounts, and there is none to pick until
      // the history lands.
      key={points.length ? `${points[0].date}:${points[points.length - 1].date}` : "empty"}
      title="Net worth over time"
      subtitle={undated ? `${INFO} Holdings with no transactions have no dates, so they count at today's value throughout.` : INFO}
      series={points}
      stroke="var(--chart-ink)"
      areaFill="rgb(var(--positive-rgb) / 0.09)"
      tipLabel="Net worth"
      smooth
      emptyMessage={
        error ? `Couldn't load history: ${error}`
          : !series ? "Loading…"
            : "No history yet. The curve starts the day after your first record."
      }
    />
  );
}
