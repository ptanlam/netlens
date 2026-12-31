"use client";

import * as React from "react";
import Link from "next/link";
import { Download, TriangleAlert } from "lucide-react";
import { say } from "@/components/comic/say";
import { AddTxDialog } from "@/components/add-tx-dialog";
import type { InstrumentOption } from "@/components/tx-form";
import type { Goal, LivePayload, Payload } from "@/lib/types";
import { fmtSigned, fmtVND, MONTHS } from "@/lib/format";
import { NetWorthPanel } from "@/components/net-worth";
import { NetWorthChart, useNetWorthDays } from "@/components/net-worth-chart";
import type { ClosedItems } from "@/lib/net-worth";
import { GoalStrip } from "@/components/goal-strip";
import { MarketSummaryCard } from "@/components/market-summary";
import type { MarketSummary } from "@/lib/market-summary";
import { StreakCard } from "@/components/streak-card";
import type { Streak } from "@/lib/score";
import type { PredictedHolding } from "@/lib/realestate";
import { SummaryCards, type Stat } from "@/components/stat-card";
import { PageHeader } from "@/components/page-header";
import { QuickActions } from "@/components/quick-actions";
import { Button } from "@/components/ui/button";
import { project, withLivePrices, type GoalView, type GoalWorld } from "@/lib/goals";
import { PortfolioChart } from "@/components/portfolio-chart";
import { PnlCalendar } from "@/components/pnl-calendar";
import { usePnlHistory } from "@/components/use-pnl-history";
import { ComicDashboard } from "@/components/comic/comic-dashboard";
import { predictionDelta } from "@/lib/realestate";
import type { Villains } from "@/lib/villains";
import { cn } from "@/lib/utils";

export interface DashboardAlert {
  title: string;
  detail: string;
  /** Where it's dealt with; none for one fixed outside the app. */
  href?: string;
}

export function DashboardCharts({
  payload,
  savings,
  funds,
  debts,
  alerts,
  goalRows,
  world,
  closed,
  streak,
  historyStamp,
  instruments,
  predictions,
  marketSummary,
  personaComplete,
  comic,
  villains,
}: {
  payload: Payload;
  savings: number;
  funds: number;
  debts: number;
  /** Things to act on, each a banner above net worth: units awaiting confirmation, missed
   *  dividends, an unattended job that failed. */
  alerts: DashboardAlert[];
  goalRows: Goal[];
  world: GoalWorld;
  /** Withdrawn deposits and settled debts: out of net worth now, but part of its history. */
  closed: ClosedItems;
  /** Finished on the server — nothing a price tick does can move it. Null when no monthly
   *  commitment is set, which the card renders as its own empty state. */
  streak: Streak | null;
  /** Changes when a settled day moves, or when the day does — see `usePnlHistory`. */
  historyStamp: string;
  /** Live holdings, for the header's Add transaction dialog. */
  instruments: InstrumentOption[];
  /** Real Estate holdings with a predicted value — the hero's second, predicted figure. */
  predictions: PredictedHolding[];
  marketSummary: MarketSummary | null;
  personaComplete: boolean;
  /** Drawn in the comic-book look (`lib/look.ts`). */
  comic: boolean;
  villains: Villains | null;
}) {
  const { series, holdings: holdingSeries, live, asOf, error: seriesError } = usePnlHistory(historyStamp);

  // Everything price-derived reads through here, so a panel can't accidentally keep
  // rendering the render-time snapshot after a tick has moved on.
  const figures: LivePayload = live ?? payload;

  // Goals track the investments total, so they'd contradict the net-worth panel above them
  // within one tick if they didn't move with it. Re-projected from the same world the
  // server built, with only the prices swapped — `investments`, and the value of any
  // holding earmarked for a fund. The rest is price-independent.
  const goals: GoalView[] = React.useMemo(
    () =>
      goalRows.map((goal) => ({
        goal,
        proj: project(goal, live ? withLivePrices(world, live) : world),
      })),
    [goalRows, world, live],
  );

  // Today's move + this-month total, derived from the cumulative P&L series.
  const { todayDelta, todayFrom, monthPnl, monthLabel } = React.useMemo(() => {
    if (!series || series.length === 0)
      return { todayDelta: null as number | null, todayFrom: null as string | null, monthPnl: 0, monthLabel: "" };
    const last = series[series.length - 1];
    const prev = series.length >= 2 ? series[series.length - 2] : null;
    const today = prev ? last.pnl - prev.pnl : last.pnl;
    // The move only means "today" if the prices it was subtracted from were yesterday's.
    // When a feed's last close is older, the intervening days were carried forward flat and
    // this figure covers the whole span back to `baseline` — so hand that date on and let
    // the panel say so, rather than passing off a five-day move as a one-day one.
    const from = prev && last.baseline && last.baseline < prev.date ? last.baseline : null;
    const mk = last.date.slice(0, 7);
    let prevMonthEnd = 0;
    for (const p of series) if (p.date.slice(0, 7) < mk) prevMonthEnd = p.pnl;
    const [y, m] = mk.split("-").map(Number);
    return {
      todayDelta: today, todayFrom: from,
      monthPnl: last.pnl - prevMonthEnd, monthLabel: `${MONTHS[m - 1]} ${y}`,
    };
  }, [series]);

  const pnlPct = figures.investedTotal ? (figures.pnl / figures.investedTotal) * 100 : 0;

  // No "Portfolio value" tile here, unlike the Investments page: the hero already carries
  // that exact figure as its Investments part, directly above this strip.
  const kpis: Stat[] = [
    { label: "Total invested", value: fmtVND(figures.investedTotal), sub: "Cost basis, all time" },
    {
      label: "Total P&L",
      value: `${figures.pnl >= 0 ? "+" : "−"}₫${Math.abs(Math.round(figures.pnl)).toLocaleString("de-DE")}`,
      tone: figures.pnl >= 0 ? "gain" : "loss",
      sub: `${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}% of invested`,
    },
    {
      label: "This month P&L",
      value: series ? fmtSigned(monthPnl) : "—",
      tone: monthPnl >= 0 ? "gain" : "loss",
      sub: monthLabel ? `${monthLabel}, unrealized` : "unrealized",
    },
  ];

  const top = (
    <>
      {/* The design's opening row: the title, then Export as the quiet action and Add
          transaction as the one green button on the page. */}
      <PageHeader
        title="Dashboard"
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<a href="/export.csv" download />}>
              <Download />
              Export CSV
            </Button>
            <AddTxDialog instruments={instruments} variant="default" />
          </>
        }
      >
        {say(
          <>Net worth, holdings and daily P&amp;L, priced from the latest close.</>,
          <>The story so far: your net worth, holdings and daily P&amp;L, priced from the latest close.</>,
        )}
      </PageHeader>

      {alerts.map((a) => {
        const body = (
          <>
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" />
            <div>
              <div className="text-body font-semibold">{a.title}</div>
              <div className="mt-0.5 text-body-sm text-muted-foreground">{a.detail}</div>
            </div>
          </>
        );
        const cls = "flex items-start gap-3 rounded-2xl bg-warning-bg px-5 py-4";
        return a.href ? (
          <Link
            key={a.title}
            href={a.href}
            className={`${cls} transition-colors hover:bg-[color-mix(in_oklab,var(--warning-bg),var(--warning)_8%)]`}
          >
            {body}
          </Link>
        ) : (
          <div key={a.title} role="alert" className={cls}>{body}</div>
        );
      })}

    </>
  );

  if (comic)
    return (
      <div className="flex flex-col gap-3 sm:gap-4">
        {top}
        <ComicBody
          history={{
            series, holdings: holdingSeries, portfolio: figures.portfolio, world, closed,
            investments: figures.portfolioTotal, savings, funds, debts,
          }}
          error={seriesError}
          todayDelta={todayDelta}
          todayFrom={todayFrom}
          landDelta={Math.round(predictionDelta(predictions))}
          kpis={kpis}
          goals={goals}
          villains={villains}
          monthlyBar={streak?.bar ?? null}
          marketUp={(marketSummary?.pnl ?? todayDelta ?? 0) >= 0}
          marketSummary={<MarketSummaryCard summary={marketSummary} personaComplete={personaComplete} />}
          streak={<StreakCard streak={streak} />}
          portfolioChart={<PortfolioChart series={series} asOf={asOf} error={seriesError} />}
          calendar={<PnlCalendar series={series} holdings={holdingSeries} error={seriesError} />}
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      {top}

      {/* Net worth leads, full width and in the brand's loudest type, as in the design.
          Everything under it is detail on that one figure. */}
      <NetWorthPanel
        investments={figures.portfolioTotal}
        savings={savings}
        funds={funds}
        debts={debts}
        todayDelta={todayDelta}
        todayFrom={todayFrom}
        predictions={predictions}
      />

      <SummaryCards stats={kpis} />

      <MarketSummaryCard summary={marketSummary} personaComplete={personaComplete} />

      {/* The body is a two-column grid whose rows pair panels of similar height: the
          streak with the quick actions, the portfolio chart with the goals. Net worth over time
          spans the full width between them, and the P&L calendar (the tall one) spans the full width at the foot. Before, the two columns ran
          independently and the rail ran out a screen and a half before the charts did,
          leaving a tall empty strip down the right.
          A container query on the grid itself, not a viewport breakpoint: the sidebar is
          expanded, collapsed or a drawer, and each leaves the content a different width.
          Source order is the phone's order (quick actions first, within thumb reach); from
          two columns up, `order` places each panel beside its partner. Every cell stretches
          its card to the row's height, so paired panels end on the same line.
          Three equal tracks with the KPI row's gutter, not a 2fr/1fr split with its own:
          the wide panels span two, so every card edge down the page lands on the same two
          vertical lines as the three figures above. Two grids whose gutters miss each other
          by a few pixels read as a mistake even when you can't say why. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 sm:gap-4 @4xl:grid-cols-3 [&>*]:flex [&>*]:min-w-0 [&>*]:flex-col [&>*>*]:flex-1">
          {/* Beside the streak the card is as tall as the streak is, so the four doors go
              2×2 there instead of one row floating in the middle of it. */}
          <div className="@4xl:order-2 @4xl:[&>section]:grid-cols-2 @4xl:[&>section]:gap-y-5">
            <QuickActions />
          </div>
          {/* Ahead of the portfolio chart, which is the deliberate order: the chart is what
              the market did to you and the streak is what you did yourself, and only one of
              those is a thing you can act on this month. Allocation and Holdings are on
              Investments, beside the holdings they describe. */}
          <div className="@4xl:order-1 @4xl:col-span-2">
            <StreakCard streak={streak} />
          </div>
          <div className="@4xl:order-3 @4xl:col-span-3">
            <NetWorthChart
              series={series}
              holdings={holdingSeries}
              error={seriesError}
              portfolio={figures.portfolio}
              world={world}
              closed={closed}
              investments={figures.portfolioTotal}
              savings={savings}
              funds={funds}
              debts={debts}
            />
          </div>
          <div className={cn("@4xl:order-4", goals.length > 0 ? "@4xl:col-span-2" : "@4xl:col-span-3")}>
            <PortfolioChart series={series} asOf={asOf} error={seriesError} />
          </div>
          {goals.length > 0 && (
            <div className="@4xl:order-5">
              <GoalStrip goals={goals} />
            </div>
          )}
          <div className="@4xl:order-6 @4xl:col-span-3">
            <PnlCalendar series={series} holdings={holdingSeries} error={seriesError} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The comic-book dashboard, with net worth's history worked out for its skyline. A component
 *  of its own so the classic look never does that sum twice. */
function ComicBody({
  history,
  error,
  todayDelta,
  todayFrom,
  landDelta,
  ...rest
}: Omit<React.ComponentProps<typeof ComicDashboard>, "skyline" | "portfolio"> & {
  history: Parameters<typeof useNetWorthDays>[0];
  error: string | null;
  todayDelta: number | null;
  todayFrom: string | null;
  landDelta: number;
}) {
  const { points } = useNetWorthDays(history);
  const { investments, savings, funds, debts } = history;
  return (
    <ComicDashboard
      {...rest}
      portfolio={history.portfolio}
      skyline={{
        points,
        net: investments + savings + funds - debts,
        parts: [
          { label: "Investments", value: investments },
          { label: "Savings", value: savings },
          ...(Math.round(funds) !== 0 ? [{ label: "Set aside", value: funds }] : []),
          { label: "Debts", value: -debts },
        ],
        todayDelta,
        todayFrom,
        landDelta,
        loading: !history.series && !error,
        message: error
          ? `Couldn't load history: ${error}`
          : history.series ? "The city starts the day after your first record." : "Loading the city...",
      }}
    />
  );
}
