"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { say } from "@/components/comic/say";
import type { ColumnDef } from "@/components/data-table";
import { areaY, defineChart, lineY, rect, ruleY } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { controlledSignal } from "@tanstack/charts/interaction/signal";
import {
  interactiveColorLegend, type InteractiveColorLegendChange,
} from "@tanstack/charts/legend";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { stackRowsY } from "@tanstack/charts/transform/stack";
import { scaleUtc } from "d3-scale";
import { Download, RefreshCw, Trash2 } from "lucide-react";
import { ASSET_TYPES, TX_KIND_LABEL, txKind, type Tx } from "@/lib/types";
import { BIL_FROM, fmtUnits, fmtVND, MIL_FROM, MONTHS } from "@/lib/format";
import { readMasked } from "@/lib/mask";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BulkButton, DataTable, useBulkAction, type RowSelection } from "@/components/data-table";
import { deleteTxs } from "@/app/actions";
import { AddRecurringDialog } from "@/components/add-recurring-dialog";
import { AddTxDialog } from "@/components/add-tx-dialog";
import { TxRowActions } from "@/components/tx-row-actions";
import type { InstrumentOption } from "@/components/tx-form";
import { PageHeader } from "@/components/page-header";
import { PanelHead } from "@/components/panel-head";
import {
  bareAxis, CHART_HOST_STYLE, CHART_MOTION, CHART_THEME, CHIP_LEGEND_CLASS, ChipLegendStyle,
  INITIAL_PANEL_WIDTH, legendChartMetrics, legendItemWidth, useLegendBand, usePanelWidth,
} from "@/components/ui/chart";
import { EntityAvatar } from "@/components/entity-avatar";
import { DateRange, defaultWindow } from "@/components/date-range";
import { bucketOf, type Bucket } from "@/components/pnl-chart";
import { inkBase, inkLine, wash } from "@/components/comic/ink";
import { useLook } from "@/lib/look";
import { cn } from "@/lib/utils";

const TYPE_COLORS: Record<string, string> = {
  Funds: "var(--chart-1)",
  Stocks: "var(--chart-2)",
  Crypto: "var(--chart-3)",
  "Real Estate": "var(--chart-4)",
  "Precious Metals": "var(--chart-5)",
};
const typeColor = (t: string) => TYPE_COLORS[t] ?? "var(--chart-5)";

const PER_PAGE = 6;

function isoNow(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function milVND(n: number): string {
  const abs = Math.abs(n);
  if (abs >= BIL_FROM) return `${n < 0 ? "−" : ""}₫${+(abs / 1e9).toFixed(1)}bil`;
  if (abs >= MIL_FROM) return `${n < 0 ? "−" : ""}₫${Math.round(abs / 1e6)}mil`;
  if (abs === 0) return "—";
  return `${n < 0 ? "−" : ""}₫${Math.round(abs / 1e3)}k`;
}

/**
 * The Transactions page: every transaction across every holding, with the date window, the
 * filters, the two capital-deployed charts and the table all reading the same selection.
 *
 * It was a panel on the Investments page until the two were split. A holding is a position
 * you hold now; a transaction is a thing that happened on a date — they answer different
 * questions, and the one page had to carry two date models at once (a live valuation and a
 * window over history) to serve both. `/investments` now keeps the positions and links each
 * holding through to here, pre-filtered.
 */
export function TransactionsView({
  txs,
  options,
  logos,
  initialHolding = "All",
  banner,
  scene,
}: {
  txs: Tx[];
  options: InstrumentOption[];
  /** Holding name → `instrumentLogo`, for every holding (archived too — their rows show). */
  logos: Record<string, string>;
  /** Page-level alert — the awaiting-fund-units panel. Rendered under the heading, because
   *  the design opens every view with its <h1> and a banner above it pushes the page title
   *  off the top of the screen. */
  banner?: React.ReactNode;
  /** From `?holding=` — how a holding on `/investments` opens its own history. Only the
   *  initial value: the picker below owns it from the first render on, so changing the
   *  filter here doesn't rewrite the URL and the Back button still goes back a page. */
  initialHolding?: string;
  /** The comic-book look's opening panel (`components/comic/scenes.tsx`); absent in the classic one. */
  scene?: React.ReactNode;
}) {
  const today = isoNow();
  const year = today.slice(0, 4);
  const minDate = txs.length ? txs.reduce((m, t) => (t.date < m ? t.date : m), txs[0].date) : `${year}-01-01`;

  // Opens on the last twelve months — or on everything, when activity started since.
  // Seeded once: `today` and `minDate` don't move within a mount.
  //
  // Arriving pre-filtered to one holding is the exception, and it has to be: a position you
  // stopped adding to two years ago would open on a year that contains none of it, so the
  // link from /investments would land on an empty page. Scoped to a holding, the window
  // opens on that holding's whole history instead. `min` below stays the portfolio's, so
  // "All" still reaches everything.
  const initial =
    initialHolding === "All"
      ? defaultWindow(minDate, today)
      : { from: txs.reduce((m, t) => (t.instrument === initialHolding && t.date < m ? t.date : m), today), to: today };
  const [from, setFrom] = React.useState(initial.from);
  const [to, setTo] = React.useState(initial.to);
  const [filterHolding, setFilterHolding] = React.useState(initialHolding);
  const [filterType, setFilterType] = React.useState("All");
  const [filterAsset, setFilterAsset] = React.useState("All");

  // The holding types that have any activity, in the app's own order, with anything outside
  // `ASSET_TYPES` (an older row's type) after them.
  const assetTypes = React.useMemo(() => {
    const seen = new Set(txs.map((t) => t.asset_type));
    const known: string[] = ASSET_TYPES.filter((a) => seen.has(a));
    return [...known, ...[...seen].filter((a) => !known.includes(a)).sort()];
  }, [txs]);

  // Narrowed by the holding-type picker, so the holding list only offers what it admits.
  const holdingNames = React.useMemo(
    () => Array.from(new Set(
      txs.filter((t) => filterAsset === "All" || t.asset_type === filterAsset).map((t) => t.instrument),
    )).sort(),
    [txs, filterAsset],
  );

  // Everything the window and the holding-type and type pickers admit, for every holding:
  // the columns need the others too, since their legend is how you switch between them.
  const allHoldings = React.useMemo(() => {
    return txs
      .filter((t) => filterAsset === "All" || t.asset_type === filterAsset)
      .filter((t) => filterType === "All" || txKind(t) === filterType)
      .filter((t) => t.date >= from && t.date <= to)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  }, [txs, filterAsset, filterType, from, to]);

  // Narrowed to the picked holding. Everything else on the page reads this, tiles and table
  // included, because a panel quoting two different selections at once is unreadable.
  const filtered = React.useMemo(
    () => (filterHolding === "All" ? allHoldings : allHoldings.filter((t) => t.instrument === filterHolding)),
    [allHoldings, filterHolding],
  );

  const invested = filtered.filter((t) => t.amount >= 0).reduce((a, t) => a + t.amount, 0);
  const proceeds = filtered.filter((t) => t.amount < 0).reduce((a, t) => a - t.amount, 0);
  const net = invested - proceeds;

  // Monthly capital deployed within range, and what came back out of it.
  //
  // `amt` stays buys only, because it is what "Monthly average" and "Best month" mean — net
  // a sell into it and a busy month you also took profit in reads as a quiet one. `sold` is
  // carried beside it as a positive magnitude, for the columns to draw under the axis.
  const bars = React.useMemo(() => {
    const bought = new Map<string, number>();
    const sold = new Map<string, number>();
    for (const t of filtered) {
      const k = t.date.slice(0, 7);
      if (t.amount >= 0) bought.set(k, (bought.get(k) ?? 0) + t.amount);
      else sold.set(k, (sold.get(k) ?? 0) - t.amount);
    }
    // month buckets from `from` to `to`
    const out: { key: string; label: string; amt: number; sold: number }[] = [];
    let y = Number(from.slice(0, 4));
    let m = Number(from.slice(5, 7));
    const ey = Number(to.slice(0, 4));
    const em = Number(to.slice(5, 7));
    let guard = 0;
    while ((y < ey || (y === ey && m <= em)) && guard++ < 60) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      out.push({ key, label: MONTHS[m - 1], amt: bought.get(key) ?? 0, sold: sold.get(key) ?? 0 });
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }, [filtered, from, to]);

  // Averaged over the month buckets actually in range, not over the ones that had a buy —
  // a month you deployed nothing in is a real zero, and dropping it would flatter the pace.
  const monthlyAvg = bars.length ? bars.reduce((a, b) => a + b.amt, 0) / bars.length : 0;
  const best = bars.reduce<(typeof bars)[number] | null>(
    (b, m) => (m.amt > 0 && (!b || m.amt > b.amt) ? m : b),
    null,
  );

  const columns = React.useMemo<ColumnDef<Tx>[]>(
    () => [
      {
        accessorKey: "date",
        header: "Date",
        size: 120,
        meta: { phone: false },
        cell: ({ row }) => (
          <span className="font-mono text-caption text-muted-foreground tabular-nums">{row.original.date}</span>
        ),
      },
      {
        accessorKey: "instrument",
        header: "Holding",
        size: 216,
        meta: { phone: 106 },
        cell: ({ row }) => {
          const kind = txKind(row.original);
          return (
            <div className="flex items-center gap-2.5 overflow-hidden">
              {/* A phone gives this column ~100px, and the name and date need it more. */}
              <span className="contents max-sm:hidden">
                <EntityAvatar
                  name={row.original.instrument}
                  color={typeColor(row.original.asset_type)}
                  logo={logos[row.original.instrument]}
                />
              </span>
              <div className="min-w-0">
                <div className="whitespace-normal text-body-sm font-semibold">{row.original.instrument}</div>
                {/* On a phone the Date and Type columns give way, so their gist rides here. */}
                <div className="whitespace-normal font-mono text-caption text-muted-foreground tabular-nums sm:hidden">
                  {row.original.date}
                  {kind !== "buy" && <span className="font-sans text-accent-brand"> · {TX_KIND_LABEL[kind]}</span>}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        id: "type",
        header: "Type",
        // Wide enough for the longest tag, "Units adjustment".
        size: 156,
        meta: { phone: false },
        enableSorting: false,
        cell: ({ row }) => {
          const kind = txKind(row.original);
          return (
            // Every kind keeps the tag's shape — only the tone moves, because anything but
            // a buy is the rare event worth spotting down a long column.
            <Badge variant="tag" className={cn(kind !== "buy" && "bg-accent text-accent-brand")}>
              {TX_KIND_LABEL[kind]}
            </Badge>
          );
        },
      },
      {
        accessorKey: "quantity",
        header: "Units",
        size: 145,
        meta: { align: "right", phone: false },
        cell: ({ row }) => (
          <span data-amount className="font-mono text-caption text-muted-foreground tabular-nums">
            {row.original.quantity != null ? fmtUnits(row.original.quantity) : "—"}
          </span>
        ),
      },
      {
        id: "price",
        header: "Price",
        size: 145,
        // No price without both sides: bonus units cost nothing, a dividend moves no units.
        accessorFn: (t) => (t.quantity && t.amount ? t.amount / t.quantity : null),
        meta: { align: "right", phone: false },
        cell: ({ row }) => {
          const t = row.original;
          const price = t.quantity && t.amount ? t.amount / t.quantity : null;
          return (
            <span className="font-mono text-caption text-muted-foreground tabular-nums">
              {price != null ? Math.round(price).toLocaleString("de-DE") : "—"}
            </span>
          );
        },
      },
      {
        accessorKey: "amount",
        header: "Amount",
        size: 160,
        meta: { align: "right", phone: 118 },
        cell: ({ row }) => (
          <span data-amount className="font-mono text-caption tabular-nums">{fmtVND(row.original.amount)}</span>
        ),
      },
      {
        id: "actions",
        header: "",
        // Two 28px icon buttons and the cell's padding; at 72 the delete button was cut off.
        // A phone shows only Edit: deleting there is the row's checkbox and the bulk bar, and
        // the width that buys is what lets the checkbox column fit at all.
        size: 96,
        meta: { phone: 44 },
        enableSorting: false,
        cell: ({ row }) => <TxRowActions tx={row.original} instruments={options} />,
      },
    ],
    [options, logos],
  );

  // Re-reads the page's data without a reload: units confirmed from elsewhere (the Gmail
  // script, another tab) are written on the server, and an open page only sees them here.
  const router = useRouter();
  const [refreshing, startRefresh] = React.useTransition();

  return (
    <div>
      {/* Export CSV lives here rather than on /investments: the file it downloads is the
          transaction ledger, row for row — the same thing this page is a view of. */}
      <PageHeader
        title="Transactions"
        className="mb-4"
        actions={
          <>
            <IconTooltip label="Refresh transactions">
              <Button
                variant="outline"
                size="icon"
                aria-label="Refresh transactions"
                disabled={refreshing}
                onClick={() => startRefresh(() => router.refresh())}
              >
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
              </Button>
            </IconTooltip>
            <Button variant="outline" nativeButton={false} render={<a href="/export.csv" download />}>
              <Download className="size-3.5" />
              Export CSV
            </Button>
            <AddRecurringDialog instruments={options} />
            <AddTxDialog instruments={options} />
          </>
        }
      >
        {say(
          <>Every buy and sell across your holdings, and what they add up to over time.</>,
          <>No move goes unrecorded. Here’s every buy and sell across your holdings, and what they add up to over time.</>,
        )}
      </PageHeader>

      {scene && <div className="mb-4">{scene}</div>}

      {banner && <div className="mb-4">{banner}</div>}

      <div className="card-surface panel-body">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <PanelHead title="Activity" info={say(
          "Every transaction across all holdings, inside the selected date range.",
          "Every move you made, across all your holdings, inside the dates you picked.",
        )} />
          <div className="flex flex-wrap items-center justify-end gap-3">
            <DateRange
              from={from}
              to={to}
              min={minDate}
              max={today}
              onChange={(f, t) => { setFrom(f); setTo(t); }}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <span className="text-caption text-muted-foreground">Filter</span>
          {/* Picking a type drops a holding of another type rather than leaving the two
              pickers agreeing on nothing, which would read as an empty history. */}
          <Select
            value={filterAsset}
            onValueChange={(v) => {
              const asset = String(v ?? "All");
              setFilterAsset(asset);
              if (asset !== "All" && !txs.some((t) => t.instrument === filterHolding && t.asset_type === asset))
                setFilterHolding("All");
            }}
            items={{ All: "All holding types", ...Object.fromEntries(assetTypes.map((a) => [a, a])) }}
          >
            <SelectTrigger size="sm" aria-label="Holding type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="All">All holding types</SelectItem>
              {assetTypes.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
            </SelectContent>
          </Select>
          {/* The house Select rather than a native one, so the list opens animated like every
              other picker in the app. `items` gives the "All" value its label. */}
          <Select
            value={filterHolding}
            onValueChange={(v) => setFilterHolding(String(v ?? "All"))}
            items={{ All: "All holdings", ...Object.fromEntries(holdingNames.map((n) => [n, n])) }}
          >
            <SelectTrigger size="sm" aria-label="Holding">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="All">All holdings</SelectItem>
              {holdingNames.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select
            value={filterType}
            onValueChange={(v) => setFilterType(String(v ?? "All"))}
            items={{ All: "All activity", ...TX_KIND_LABEL }}
          >
            <SelectTrigger size="sm" aria-label="Type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="All">All activity</SelectItem>
              {Object.entries(TX_KIND_LABEL).map(([k, label]) => (
                <SelectItem key={k} value={k}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Summary tiles. Monthly average and Best month are scoped to the selected range
            like everything else here, so they move with the 1M/3M/YTD/1Y/All picker. */}
        <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
          <SummaryTile label="Transactions" value={String(filtered.length)} unmask />
          <SummaryTile label="Invested" value={fmtVND(invested)} />
          <SummaryTile label="Proceeds" value={proceeds > 0 ? fmtVND(proceeds) : "₫0"} valueCls="text-accent-brand" />
          <SummaryTile label="Net deployed" value={fmtVND(net)} />
          <SummaryTile label="Monthly average" value={fmtVND(monthlyAvg)} />
          <SummaryTile label="Best month" value={best ? `${best.label} · ${fmtVND(best.amt)}` : "—"} />
        </div>

        <CumulativeChart txs={filtered} from={from} to={to} />

        {/* "in and out", not "deployed": the columns run both ways now, and a heading that
            named only the half above the axis would be read as a label for the whole chart. */}
        <div className="mt-6 mb-2.5 text-body-sm font-semibold text-muted-foreground">
          Capital in and out by month
        </div>
        <DeployedByMonth
          txs={allHoldings}
          months={bars}
          picked={filterHolding === "All" ? null : filterHolding}
          onPick={(name) => setFilterHolding(name ?? "All")}
        />

        {/* Transactions table */}
        <div className="mt-6 border-t border-divider pt-4">
          <DataTable
            columns={columns}
            data={filtered}
            initialSorting={[{ id: "date", desc: true }]}
            pageSize={PER_PAGE}
            emptyMessage={say("No transactions in this range.", "A quiet chapter: no transactions in this range.")}
            storageKey="activity"
            selection={TX_SELECTION}
          />
        </div>
      </div>
    </div>
  );
}

function TxBulkActions({ rows, clear }: { rows: Tx[]; clear: () => void }) {
  const { pending, run } = useBulkAction(clear);
  return (
    <BulkButton
      icon={Trash2}
      label="Delete"
      variant="destructive"
      disabled={pending}
      onClick={() => {
        const holdings = new Set(rows.map((t) => t.instrument)).size;
        const ok = confirm(
          rows.length === 1
            ? `Delete ${rows[0].date} ${rows[0].instrument} (${fmtVND(rows[0].amount)})?`
            : `Delete ${rows.length} transactions across ${holdings} holding${holdings === 1 ? "" : "s"}? ` +
                "Their units come off those holdings too. This can't be undone.",
        );
        if (ok) run(() => deleteTxs(rows.map((t) => t.id)));
      }}
    />
  );
}

/** Ticks follow the row, not the filter: narrowing the window hides a ticked row from the
 *  bar's count and from Delete, since only rows the table holds can be acted on. */
const TX_SELECTION: RowSelection<Tx> = {
  getRowId: (t) => String(t.id),
  noun: "transaction",
  actions: (rows, clear) => <TxBulkActions rows={rows} clear={clear} />,
};

function SummaryTile({
  label,
  value,
  valueCls,
  unmask,
}: {
  label: string;
  value: string;
  valueCls?: string;
  /** A count, not an amount: stays readable under "Hide amounts". */
  unmask?: boolean;
}) {
  // Wise's sage feature card, one per figure: separate tiles on the white panel rather
  // than one box ruled into cells.
  return (
    <div data-stat-tile className="rounded-2xl bg-pane px-4 py-3.5 sm:px-5 sm:py-4">
      <div className="text-body-sm text-muted-foreground">{label}</div>
      {/* Same label/figure recipe as <StatCard>, one step smaller: "Best month" carries a
          month label as well as an amount, so it's the widest thing in the grid — the whole
          row steps down rather than letting that one tile wrap. */}
      <div data-amount={!unmask || undefined} className={cn("summary-figure mt-1.5 font-mono text-body font-semibold tracking-[-0.01em] whitespace-nowrap tabular-nums sm:text-body-lg", valueCls)}>
        {value}
      </div>
    </div>
  );
}

interface CumPoint {
  /** The instant this step lands on — the temporal x scale plots from this. */
  at: Date;
  v: number;
  /** What the period ending here added (signed). Absent on the range-start bookend. */
  delta?: number;
  date: string;
  label: string;
  /** What this point *is*, across redraws: its period, or a bookend's name. Without it the
   *  library falls back to row position, which is not identity here — a transaction dated
   *  earlier in the window would renumber every point after it. */
  key: string;
}

/** The same four steps as Portfolio value over time, so the two charts bucket alike. */
const CUM_TIMEFRAMES: Bucket[] = ["Daily", "Weekly", "Monthly", "Yearly"];

const PERIOD_NOUN: Record<Bucket, string> = {
  Daily: "This day", Weekly: "This week", Monthly: "This month", Yearly: "This year",
};

function periodLabel(date: string, b: Bucket): string {
  if (b === "Yearly") return date.slice(0, 4);
  if (b === "Monthly") return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
  return b === "Weekly" ? `Week of ${bucketOf(date, b)}` : date;
}

/** The ISO day after `iso`, in UTC so no clock change can skip or repeat one. */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function CumulativeChart({
  txs,
  from,
  to,
}: {
  /** The window's transactions — what the curve draws. */
  txs: Tx[];
  /** The window's bounds, which the curve's x domain is fixed to. */
  from: string;
  to: string;
}) {
  const [timeframe, setTimeframe] = React.useState<Bucket>("Monthly");

  // The running total across the window, one point at the close of each period — every
  // period, including the ones with no transaction, so a quiet month reads as a flat run
  // rather than as a line sloping across it toward the next buy. The last period closes on
  // `to`, and the curve opens with a zero at `from`.
  //
  // It starts at zero rather than carrying in what was deployed before `from`, which is what
  // makes it the same claim as the "Invested" tile above and the table below: everything in
  // this panel reads the window, and a curve that opened partway up the axis would be the one
  // thing here quoting a figure from outside it.
  const pts = React.useMemo(() => {
    const byDay = new Map<string, number>();
    for (const t of txs) byDay.set(t.date, (byDay.get(t.date) ?? 0) + t.amount); // signed
    const out: CumPoint[] = [];
    if (!from || !to || from > to) return out;
    let cum = 0;
    let opened = cum;
    for (let d = from; d <= to; d = nextDay(d)) {
      cum += byDay.get(d) ?? 0;
      const next = nextDay(d);
      if (d === to || bucketOf(next, timeframe) !== bucketOf(d, timeframe)) {
        out.push({
          at: new Date(`${d}T00:00:00Z`),
          v: cum,
          delta: cum - opened,
          date: d,
          label: periodLabel(d, timeframe),
          key: `${timeframe}:${bucketOf(d, timeframe)}`,
        });
        opened = cum;
      }
    }
    // The zero bookend, unless the first period already closes on `from` (a daily view),
    // where it would stack a second point on the same x.
    if (out[0]?.date !== from)
      out.unshift({ at: new Date(`${from}T00:00:00Z`), v: 0, date: from, label: "Range start", key: "start" });
    return out;
  }, [txs, from, to, timeframe]);

  const comic = useLook() === "comic";
  const definition = React.useMemo(
    () =>
      defineChart({
        marks: [
          crosshair({
            x: { stroke: "var(--foreground)", strokeWidth: 1, strokeDasharray: "3 3", strokeOpacity: 0.4 },
            y: false,
            marker: { radius: 4.5, fill: "var(--card)", stroke: "var(--chart-gold)", strokeWidth: 2 },
          }),
          areaY(pts, { x: "at", y1: 0, y2: "v", key: "key", fill: comic ? wash("gold") : "rgb(var(--gold-rgb) / 0.15)", fillOpacity: 1 }),
          lineY(pts, { x: "at", y: "v", key: "key", stroke: "var(--chart-gold)", strokeWidth: 2 }),
          ...(comic ? [inkBase(), ...inkLine(pts, (p) => p.v, "gold")] : []),
        ],
        // Fixed to the window, not to the transactions: an empty stretch at either end is
        // information — it is when you weren't buying.
        scales: {
          x: {
            scale: scaleUtc().domain([new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`)]),
            axis: bareAxis<Date>(),
          },
          // `milVND` renders zero as an em dash, which is right in a table cell reading "no
          // spend this month" and wrong on an axis, where the baseline has to name itself.
          y: {
            scale: scaleLinear,
            nice: true,
            grid: comic,
            axis: bareAxis<number>({ format: (v) => (v === 0 ? "₫0" : milVND(v)) }),
          },
        },
        theme: CHART_THEME,
        // For a curve redrawn over the same periods — a transaction added or edited. The
        // window and timeframe controls change how many samples there are, and that lands
        // as a cut whatever is set here (see `CHART_MOTION`).
        svgAnimation: CHART_MOTION,
        // The date is what you point at, and an unbounded radius means anywhere along a
        // long flat run still reaches the nearest point.
        focus: "nearest-x",
        maxFocusDistance: Number.POSITIVE_INFINITY,
        tooltip: {
          use: tooltip,
          content: (points) => {
            const p = points[0]?.datum;
            if (!p) return { rows: [] };
            return {
              title: p.label,
              rows: [
                { label: "Deployed", value: fmtVND(p.v), color: "var(--chart-gold)" },
                ...(p.delta != null ? [{ label: PERIOD_NOUN[timeframe], value: fmtVND(p.delta) }] : []),
              ],
            };
          },
        },
      }),
    [pts, from, to, timeframe, comic],
  );

  const pill = (active: boolean) =>
    cn(
      "cursor-pointer rounded-full border-0 px-3.5 py-1.5 text-body-sm font-semibold transition-colors",
      active ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2" : "text-muted-foreground hover:text-foreground",
    );

  return (
    <div>
      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="text-body-sm font-semibold text-muted-foreground">Cumulative capital deployed</div>
        <div className="flex gap-0.5 rounded-full bg-pane p-1">
          {CUM_TIMEFRAMES.map((t) => (
            <button key={t} type="button" className={pill(timeframe === t)} onClick={() => setTimeframe(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <Chart
        definition={definition}
        height={260}
        initialWidth={800}
        className="w-full"
        style={CHART_HOST_STYLE}
        ariaLabel="Capital deployed over the selected range"
      />
    </div>
  );
}

/** The five hues the theme defines, as chart series slots. */
const SERIES_HUES = [
  "var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)",
];

/**
 * The strengths a hue is painted at, in the order the slots are handed out: every hue at
 * full strength first, then every hue again a lap weaker, and so on.
 *
 * Both weaker laps mix toward something that reads the same way in Daylight and in Midnight
 * — *transparent*, which thins the hue against whatever the card is, and *the foreground*,
 * which is near-black in one theme and near-white in the other and so always lands on the
 * far side of the full-strength hue from the thinned one. Three paints per hue that no
 * reader has to hold a key in their head to tell apart.
 */
const SERIES_LAPS: ((hue: string) => string)[] = [
  (hue) => hue,
  (hue) => `color-mix(in srgb, ${hue} 55%, transparent)`,
  (hue) => `color-mix(in srgb, ${hue} 62%, var(--foreground))`,
];

/** How many segments of one column can be given a paint of their own. */
const PALETTE_SLOTS = SERIES_HUES.length * SERIES_LAPS.length;

/**
 * How many holdings keep a colour of their own before the rest are folded into one segment.
 *
 * Derived from the palette rather than picked, which is the point: the cap used to be the
 * literal 8 that the palette happened to afford back when it was five hues over two laps,
 * so buying into a ninth holding quietly folded the newest (and so usually the smallest)
 * position into "Other" — the one line on the chart you had just added it to see. A third
 * lap and a computed cap mean adding a holding widens the legend instead, and the number
 * here can never drift from the number of paints that actually exist.
 *
 * There is still a ceiling, and it is the honest one: past it two holdings in the same
 * month would be painted alike, and a long tail of hairline segments is better said once in
 * a row named "Other" than drawn as fourteen slivers nobody can pick apart. `OTHER` is
 * painted from outside the palette, so it costs no slot — the spare one is legibility
 * margin for the legend, which is a line you read rather than a wall of chips.
 */
const TOP_INSTRUMENTS = PALETTE_SLOTS - 1;

/** The fold-in row. A name, because it is a series key like any other. */
const OTHER = "Other";

/**
 * A slot's paint: the hues in order, coming back a lap weaker each time round.
 *
 * Colour follows the stack position here rather than the holding, which is the opposite of
 * `TYPE_COLORS` above and deliberate: the series set is itself derived from the window (the
 * top holdings *within the picked range*), so there is no stable list of holdings to hand
 * fixed slots to. What a reader needs instead is the guarantee that no two segments of one
 * column share a paint, and ranking gives exactly that.
 */
function slotFill(i: number): string {
  const hue = SERIES_HUES[i % SERIES_HUES.length];
  return SERIES_LAPS[Math.floor(i / SERIES_HUES.length) % SERIES_LAPS.length](hue);
}

/** Which side of the axis a segment sits on. Buys stack up from zero, sells stack down. */
type Side = "buy" | "sell";
const SIDES: readonly Side[] = ["buy", "sell"];

/**
 * A holding's buys and its sells are two *stack* series but one colour.
 *
 * Two, because a stack takes at most one value per position per series and a month where you
 * both topped up and trimmed a holding has two. One colour, because they are the same
 * holding — the sign is what says which way the money went, and giving the sell its own hue
 * would double the legend to say something the axis already says.
 */
const seriesKey = (side: Side, name: string) => `${side}:${name}`;

/** One rectangle: what a single holding bought — or sold — in a single month. */
interface DeployedSegment {
  month: string;
  /** Tooltip heading — carries the year, which the axis label drops. */
  full: string;
  /** A holding's name, or `OTHER`. What the colour scale and the legend read. */
  name: string;
  side: Side;
  /** The stack series: the name, qualified by side. */
  series: string;
  /** Signed — buys positive, sells negative. The sign is what puts the segment below zero. */
  amount: number;
  /** What the whole month deployed, and what it returned (a positive magnitude) — the two
   *  figures the column's two halves add up to. */
  bought: number;
  sold: number;
}

/**
 * Capital deployed each month, split by holding — and, below the axis, what came back out.
 *
 * The two directions are drawn rather than netted: a column that subtracted its sells from
 * its buys would read as a quiet month rather than as a busy one you also took profit in.
 * Above the line is money going in, below it money coming back, and the axis between them is
 * the only thing that has to be read to tell which. A month that moved nothing keeps its
 * empty column — that zero is the same information the "monthly average" tile is built on.
 */
function DeployedByMonth({
  txs,
  months,
  picked,
  onPick,
}: {
  /** Every holding's rows, whichever one is picked. */
  txs: Tx[];
  /** Every month in the window, in order, with the totals the summary tiles quote. Passed in
   *  rather than re-derived, so the columns and the tiles can never disagree. */
  months: { key: string; label: string; amt: number; sold: number }[];
  /** The page's Holding filter. The legend reads and writes it, so picking a holding here
   *  narrows the tiles, the curve and the table as well, and the picker says so. */
  picked: string | null;
  onPick: (name: string | null) => void;
}) {
  const plan = React.useMemo(() => {
    // Ranked on gross flow, not on what was bought: a holding you only sold inside this
    // window is a real column under the line, and ranking it on its buys alone would fold it
    // into "Other" while its sell was the biggest thing on the chart.
    const totals = new Map<string, number>();
    for (const t of txs) {
      totals.set(t.instrument, (totals.get(t.instrument) ?? 0) + Math.abs(t.amount));
    }
    // Ties broken by name, so two equal holdings don't swap places in the stack between
    // renders.
    const ranked = [...totals.entries()].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
    );
    const top = ranked.slice(0, TOP_INSTRUMENTS).map(([name]) => name);
    // A picked holding always has a series of its own, or it couldn't be shown alone.
    if (picked !== null && totals.has(picked) && !top.includes(picked)) top[top.length - 1] = picked;
    const named = new Set(top);
    // "Other" last, and so always the cap of the column: a fold-in row that moved around the
    // stack as the range changed would read as a holding.
    const series = ranked.length > top.length ? [...top, OTHER] : top;

    const cells = new Map<string, number>();
    for (const t of txs) {
      const side: Side = t.amount >= 0 ? "buy" : "sell";
      const name = named.has(t.instrument) ? t.instrument : OTHER;
      const key = `${t.date.slice(0, 7)} ${seriesKey(side, name)}`;
      cells.set(key, (cells.get(key) ?? 0) + t.amount);
    }

    const segments: DeployedSegment[] = [];
    for (const m of months) {
      for (const side of SIDES) {
        for (const name of series) {
          const amount = cells.get(`${m.key} ${seriesKey(side, name)}`) ?? 0;
          if (!amount) continue;
          segments.push({
            month: m.key,
            full: `${m.label} ${m.key.slice(0, 4)}`,
            name,
            side,
            series: seriesKey(side, name),
            amount,
            bought: m.amt,
            sold: m.sold,
          });
        }
      }
    }
    // Buys before sells, so the ranked order runs outward from the axis on both sides: the
    // heaviest holding sits against the baseline going up and going down alike.
    const order = [
      ...series.map((name) => seriesKey("buy", name)),
      ...series.map((name) => seriesKey("sell", name)),
    ];
    return { segments, series, order };
  }, [txs, months, picked]);

  /**
   * The one holding the reader has singled out, if any.
   *
   * A stack answers "what did I deploy in March"; it is bad at "how did *this* holding go
   * across the year", because a segment's height is only readable against a baseline that
   * moves under it. Isolating drops the holding to the floor in every month, which is the
   * only way to compare its own months to each other.
   *
   * It is the page's filter, except for "Other": that is several holdings, which the filter
   * can't name, so isolating it stays inside this chart.
   */
  const [other, setOther] = React.useState(false);
  // A holding picked from the filter replaces it, so clearing that one later shows them all.
  if (other && picked !== null) setOther(false);
  const only = picked ?? (other && plan.series.includes(OTHER) ? OTHER : null);

  const [width, measure] = usePanelWidth(INITIAL_PANEL_WIDTH);
  const [band, watchLegend] = useLegendBand();

  const shown = React.useMemo(
    () => (only === null ? plan.segments : plan.segments.filter((s) => s.name === only)),
    [plan.segments, only],
  );
  // The stacking order is spelled out rather than inferred: biggest at the base of every
  // column, so the heaviest holding is the one the eye measures against the axis.
  const order = React.useMemo(
    () => (only === null ? plan.order : [seriesKey("buy", only), seriesKey("sell", only)]),
    [plan.order, only],
  );
  // One stack over both sides. The default `diverging` offset is what splits them: positive
  // amounts accumulate up from zero and negative ones down from it, so the sells need no
  // second baseline of their own.
  const stacked = React.useMemo(
    () => stackRowsY(shown, { x: "month", y: "amount", z: "series", order }),
    [shown, order],
  );
  // Split again to paint, because `rect` takes one constant `fillOpacity` for the whole
  // mark. That constant is the point: sells come back a shade lighter, so the half of the
  // column below the axis reads as returned money at a glance and not as another deployment.
  const bought = React.useMemo(() => stacked.filter((s) => s.side === "buy"), [stacked]);
  const sold = React.useMemo(() => stacked.filter((s) => s.side === "sell"), [stacked]);
  const hasSells = sold.length > 0;

  const monthKeys = React.useMemo(() => months.map((m) => m.key), [months]);
  /** Each holding's place in the colour domain — the tooltip's row order. */
  const rank = React.useMemo(
    () => new Map(plan.series.map((name, i) => [name, i])),
    [plan.series],
  );

  const definition = React.useMemo(
    () =>
      defineChart({
        marks: [
          // Underlay, so the hovered month lights up behind its column rather than washing
          // over it. `inset` is negative to widen the band back past the bar's own padding,
          // which makes the cursor read as "this month" and not "this bar".
          crosshair({
            x: { band: { fill: "var(--muted)", fillOpacity: 1, inset: -5, radius: 4 } },
            y: false,
          }),
          // The baseline, drawn only when there is something under it. Zero is already a grid
          // rung, but once a column hangs below it the line stops being one tick among
          // several and becomes the thing the whole chart is read against.
          ...(hasSells
            ? [ruleY([0], { stroke: "var(--foreground)", strokeOpacity: 0.28, strokeWidth: 1 })]
            : []),
          rect(bought, {
            x: "x",
            y1: "y1",
            y2: "y2",
            // The *side-qualified* holding is the series, and saying so is what makes a
            // column's segments one thing each: grouped focus collects one point per series
            // at the hovered month, so without `z` every segment would look like the same
            // series and the tooltip would collapse to a single row. `color` is the bare
            // name, so a holding's buy and its sell are painted the same hue.
            z: "z",
            color: "name",
            key: (s) => `${s.month}:${s.series}`,
            // A hairline in the panel's own colour, so two holdings that land near the same
            // hue still read as two segments where they meet.
            stroke: "var(--card)",
            strokeWidth: 1,
            inset: 0,
          }),
          rect(sold, {
            x: "x",
            y1: "y1",
            y2: "y2",
            z: "z",
            color: "name",
            key: (s) => `${s.month}:${s.series}`,
            stroke: "var(--card)",
            strokeWidth: 1,
            inset: 0,
            fillOpacity: 0.5,
          }),
        ],
        scales: {
          x: {
            // An instance, not a factory: the domain is ours — every month in the window,
            // including the ones that deployed nothing — and only a configured scale keeps its
            // own.
            scale: scaleBand<string>().domain(monthKeys).padding(0.26),
            axis: bareAxis<string>({ format: (m) => MONTHS[Number(m.slice(5, 7)) - 1] }),
          },
          // `milVND` renders zero as an em dash, which is right in a table cell reading "no
          // spend this month" and wrong on an axis, where the baseline has to name itself.
          y: {
            scale: scaleLinear,
            nice: true,
            grid: true,
            axis: bareAxis<number>({ format: (v) => (v === 0 ? "₫0" : milVND(v)) }),
          },
        },
        color: {
          // The full domain either way, so isolating a holding doesn't drop the others out of
          // the legend — the legend is how you get back.
          domain: plan.series,
          range: plan.series.map((name, i) =>
            name === OTHER ? "var(--muted-foreground)" : slotFill(i),
          ),
          /**
           * The legend is the library's: pressed states, keyboard order, layout and the
           * swatches all come with it. What stays ours is the *policy* — the change event
           * names the holding that was clicked, and we read that as "show me only this one"
           * rather than as "hide this one".
           *
           * Isolating by re-stacking only the rows we want, rather than by letting the legend
           * hide the series, is deliberate: the legend filters after the scales are resolved,
           * so a ₫2mil holding would keep being drawn against a ₫90mil axis and stay
           * invisible.
           */
          legend: interactiveColorLegend<string>({
            visible: controlledSignal<readonly string[], InteractiveColorLegendChange<string>>(
              only === null ? plan.series : [only],
              (_next, { reason }) => {
                const next = reason.value === only ? null : reason.value;
                setOther(next === OTHER);
                onPick(next === OTHER ? null : next);
              },
            ),
            // Under the plot, matching the subscription forecast — and out of the way of the
            // tooltip, which anchors to the hovered column and opens upward.
            placement: "bottom",
            itemWidth: legendItemWidth(width),
            format: (name) => name,
            ariaLabel: "Show one holding",
            itemAriaLabel: (name, { visible }) =>
              visible && only !== null ? "Show every holding" : `Show only ${name}`,
          }),
        },
        theme: CHART_THEME,
        // Isolating a holding from the legend re-stacks the columns *and* rescales the axis
        // under them, which is a lot to take in as a cut. Tweened, the segments you kept
        // visibly grow into the room the others left, so the new axis is something you
        // watched happen. Keyed on month + holding, so a segment survives a re-stack.
        svgAnimation: CHART_MOTION,
        // Hovering anywhere in a column means the whole column: a stack is only readable if
        // you can see every holding that adds up to the height at once.
        focus: "group-x",
        focusRing: false,
        tooltip: {
          use: tooltip,
          anchor: "group-center",
          placement: ["top", "right", "left", "bottom"],
          // Rows in the colour scale's order, which is the stacking order — the tooltip lists
          // a column's holdings the same way the column stacks them, with a holding's sell
          // directly under its buy. Spelled out rather than `"color-domain"`, which reads the
          // *series* key: those are side-qualified here and so aren't in the colour domain at
          // all, and the sort would quietly fall back to whatever order the points arrived
          // in.
          sort: (left, right) =>
            (rank.get(left.datum.name) ?? 0) - (rank.get(right.datum.name) ?? 0) ||
            (left.datum.side === right.datum.side ? 0 : left.datum.side === "buy" ? -1 : 1),
          content: (points) => {
            const first = points[0]?.datum;
            if (!first) return { rows: [] };
            // The month's own totals belong in the heading: they're the figures the column's
            // halves mean, and the rows beneath are what add up to them. Both are magnitudes
            // — "out" is what carries the direction, so a minus sign in front of it would say
            // the same thing twice. "in" only earns its word beside an "out"; on a month that
            // only bought, the heading is the total it always was.
            const flows: string[] = [first.full];
            if (first.bought) flows.push(`${fmtVND(first.bought)}${first.sold ? " in" : ""}`);
            if (first.sold) flows.push(`${fmtVND(first.sold)} out`);
            return {
              // Isolated, the column *is* the rows below, so quoting the month's full flow
              // would be a number the chart isn't showing — the month alone is honest.
              // A title is one string, so CSS can't mask the amounts in it and leave the month:
              // under "Hide amounts" it is the month alone.
              title: only === null && !readMasked() ? flows.join(" · ") : first.full,
              rows: points.map((point) => ({
                label: point.datum.side === "buy" ? point.datum.name : `${point.datum.name} · sold`,
                value: fmtVND(point.datum.amount),
                color: point.color,
              })),
            };
          },
        },
      }),
    [bought, sold, hasSells, monthKeys, plan.series, rank, only, onPick, width],
  );

  if (!plan.series.length || (only !== null && !plan.series.includes(only))) {
    return (
      <p className="py-10 text-center text-body-sm text-muted-foreground">
        {say("Nothing bought or sold in this range.", "A quiet chapter: nothing bought or sold in this range.")}
      </p>
    );
  }

  // Derived rather than fixed, because the legend is drawn *inside* the chart's box and takes
  // its rows out of the plot: nine chips wrap to two rows on a desktop and to five on a phone,
  // and a fixed height would hand the phone's columns whatever was left. The panel pays for
  // the legend instead. A shallower curve than the default — twelve stacked columns need more
  // height to separate their segments than a line does to show its shape.
  const metrics = legendChartMetrics(plan.series.length, width, band, (w) =>
    w < 520 ? 1.15 : w < 820 ? 1.7 : 2.4,
  );

  return (
    <div
      ref={(node) => {
        measure(node);
        watchLegend(node);
      }}
    >
      <ChipLegendStyle />
      <Chart
        definition={definition}
        height={metrics.height}
        initialWidth={INITIAL_PANEL_WIDTH}
        className={cn("w-full", CHIP_LEGEND_CLASS)}
        style={{ ...CHART_HOST_STYLE, "--legend-chip": `${metrics.chip}px` } as React.CSSProperties}
        ariaLabel="Capital in and out each month — deployed above the axis, sold below it — split by holding"
      />
    </div>
  );
}
