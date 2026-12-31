"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Minus, Search, TrendingDown, TrendingUp } from "lucide-react";
import { defineChart } from "@tanstack/charts";
import { pie, polar, radialArc } from "@tanstack/charts/polar";
import { Chart } from "@tanstack/charts/react";
import { tooltip } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";
import { Slam } from "@/components/comic/slam";
import { say } from "@/components/comic/say";
import type { HoldingPnlPoint, LivePayload } from "@/lib/types";
import { fmtMilVND, fmtSigned } from "@/lib/format";
import { readMasked } from "@/lib/mask";
import { sparkPaths } from "@/components/net-worth";
import { EntityAvatar } from "@/components/entity-avatar";
import { PanelHead } from "@/components/panel-head";
import { DEFAULT_RANGE_MONTHS, shiftMonths } from "@/components/date-range";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { CHART_HOST_STYLE, CHART_MOTION, CHART_THEME } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import { Amt } from "@/components/amt";
import { halftone, type Ink } from "@/components/comic/ink";
import { useLook } from "@/lib/look";

/**
 * The two portfolio panels — what you hold, split by type and listed one per row.
 *
 * They opened the dashboard for a long time. They live on Investments now, next to the
 * holdings they describe: the dashboard's job is net worth and the shape of the year, and
 * an allocation donut is a question about the portfolio, which is a page of its own.
 * Exported rather than inlined there because they are driven by `LivePayload`, so they move
 * as a price tick lands — see `usePnlHistory`.
 */

/** Fixed slot per asset type — colour follows the entity, never its rank. Exported because
 *  the Investments page tints its own rows from the same map, and two copies of it drifted
 *  the moment one of them gained a type. */
export const TYPE_COLORS: Record<string, string> = {
  Funds: "var(--chart-1)",
  Stocks: "var(--chart-2)",
  Crypto: "var(--chart-3)",
  "Real Estate": "var(--chart-4)",
  "Precious Metals": "var(--chart-5)",
};
export const typeColor = (t: string) => TYPE_COLORS[t] ?? "var(--chart-5)";

/** The same slots as printed ink, for the comic-book ring. */
const TYPE_INKS: Record<string, Ink> = {
  Funds: "funds",
  Stocks: "stocks",
  Crypto: "crypto",
  "Real Estate": "land",
  "Precious Metals": "metal",
};

/** Sentinel for the Holdings filter's "no filter" option — Base UI's Select needs a real
 *  value, and "" is indistinguishable from a cleared selection. */
const ALL_TYPES = "__all__";
/** The fewest rows per page in the Holdings panel — what it shows when nothing stretches it
 *  (a phone, where it sits alone in its row). Beside Allocation it fits as many as its
 *  height holds; see `useRowsThatFit`. */
const HOLDINGS_MIN_ROWS = 4;

/** One holdings row, in px, until a real row has been measured. */
const HOLDINGS_ROW_PX = 61;

/** The list's `min-height`: the fewest rows, each its border and padding (25px) plus a name
 *  line and a type line. Built from the type scale's own line heights, which shrink on a
 *  phone — a fixed px figure was too short on a tablet and cut the last row off. */
const HOLDINGS_MIN_HEIGHT = `calc(${HOLDINGS_MIN_ROWS} * (25px + var(--text-body-sm--line-height) + var(--text-caption--line-height)))`;

/**
 * How many holdings rows fit in the list box, never fewer than `HOLDINGS_MIN_ROWS`.
 *
 * The box is `flex-1` in a card stretched to the height of Allocation beside it, and its rows
 * are drawn absolutely inside it, so they never add to the height they're measured against —
 * a page that grew the card would grow the row, which would fit another row, and so on. The
 * row height is read off a rendered row (the first has no top border, so the tallest wins),
 * falling back to `HOLDINGS_ROW_PX` while none is drawn.
 */
function useRowsThatFit(box: React.RefObject<HTMLDivElement | null>) {
  const [rows, setRows] = React.useState(HOLDINGS_MIN_ROWS);
  React.useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const kids = Array.from(el.querySelectorAll<HTMLElement>("[data-holding-row]"));
      const rowPx = kids.reduce((m, k) => Math.max(m, k.offsetHeight), 0) || HOLDINGS_ROW_PX;
      setRows(Math.max(HOLDINGS_MIN_ROWS, Math.floor(el.clientHeight / rowPx)));
    };
    // The observer reports the box's size once on `observe`, so this also takes the first
    // measurement — no synchronous setState in the effect body.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [box]);
  return rows;
}

/** Holdings a slice's hover card names before it summarises the tail into one line. */
const SLICE_TIP_ROWS = 6;

/** Which way a change reads once shown to one decimal: a move that prints as "0.0%" is
 *  flat, not a gain — it used to get the green up-arrow. */
type Direction = "up" | "down" | "flat";
const direction = (pct: number): Direction =>
  Math.abs(pct) < 0.05 ? "flat" : pct < 0 ? "down" : "up";
const TREND_TONE: Record<Direction, string> = {
  up: "text-accent-brand",
  down: "text-destructive",
  flat: "text-muted-foreground",
};

/** The direction mark beside a gain or loss — the same Lucide pair as the net-worth badge.
 *  These were the `↗`/`↘` characters, which iOS draws as colour emoji in blue boxes. */
function Trend({ dir }: { dir: Direction }) {
  const Icon = dir === "up" ? TrendingUp : dir === "down" ? TrendingDown : Minus;
  return <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />;
}

/** Thickness of the allocation ring, in the donut's own pixels. */
const RING = 26;
/** The donut is a fixed square — a ring reads by its shape, not by its width. */
const SIZE = 172;
/** The comic-book ring is bigger and bolder, to stand up to its outline. */
const COMIC = { ring: 46, size: 224 };
export function AllocationCard({ payload }: { payload: LivePayload }) {
  const total = payload.allocation.reduce((a, x) => a + x.value, 0) || 1;
  const rows = React.useMemo(() => {
    const sum = payload.allocation.reduce((a, x) => a + x.value, 0) || 1;
    // Each type's P&L against what it cost, summed from its holdings — the same figure the
    // Holdings groups below head each type with, as a percentage.
    const money = new Map<string, { pnl: number; cost: number }>();
    for (const p of payload.portfolio) {
      const m = money.get(p.type) ?? { pnl: 0, cost: 0 };
      m.pnl += p.pnl;
      m.cost += p.cost;
      money.set(p.type, m);
    }
    return payload.allocation
      .slice()
      .sort((a, b) => b.value - a.value)
      .map((a) => {
        const m = money.get(a.type);
        return {
          ...a,
          pct: (a.value / sum) * 100,
          // Only against real money still in: a type you've sold more of than you put in has
          // a net cost at or below zero, and a ratio to that means nothing.
          pnlPct: m && m.cost > 0 ? (m.pnl / m.cost) * 100 : null,
          color: typeColor(a.type),
        };
      });
  }, [payload.allocation, payload.portfolio]);

  // The positions inside each slice, largest first. A slice is a sum, and the question it
  // always raises — *which* holdings is that? — is one hover away rather than a trip to the
  // Holdings panel with its own filter. Grouped once for all slices; `portfolio` already
  // arrives sorted by value, and grouping preserves that order.
  const byType = React.useMemo(() => {
    const out = new Map<string, LivePayload["portfolio"]>();
    for (const p of payload.portfolio) {
      if (p.value <= 0) continue;
      const arr = out.get(p.type);
      if (arr) arr.push(p);
      else out.set(p.type, [p]);
    }
    return out;
  }, [payload.portfolio]);

  // Which slice the centre of the donut is currently reporting on. Set by the chart's own
  // focus when you point at an arc, and by the legend when you point at a row — one piece
  // of state either way, so the two always agree about what is highlighted.
  const [active, setActive] = React.useState<string | null>(null);

  const comic = useLook() === "comic";
  const size = comic ? COMIC.size : SIZE;
  const ring = comic ? COMIC.ring : RING;

  const slice = active ? rows.find((r) => r.type === active) ?? null : null;
  const held = active ? byType.get(active) ?? [] : [];

  const definition = React.useMemo(() => {
    const slices = pie(rows, { value: (r) => r.value });
    return defineChart({
      marks: [
        polar({
          marks: [
            radialArc(slices, {
              key: (s) => s.type,
              // A ring, not a wheel: the hole is where the total lives.
              innerRadius: ({ radius }) => Math.max(0, radius - ring),
              outerRadius: ({ radius }) => radius,
              // Dimming the rest is how one slice steps forward without moving. Mixed
              // toward the card rather than given an opacity so the ring keeps one flat
              // silhouette instead of showing the panel through its quiet arcs.
              fill: (s) =>
                active && active !== s.type
                  ? `color-mix(in srgb, ${s.color} 25%, var(--card))`
                  : comic
                    ? halftone(TYPE_INKS[s.type] ?? "metal")
                    : s.color,
            }),
          ],
          scales: { angle: null, radius: null },
        }),
      ],
      // A donut has no cartesian axes to draw and no scales to draw them from.
      guides: false,
      scales: { x: null, y: null },
      theme: CHART_THEME,
      // Arcs sweep to their new angles instead of jumping, which is the whole reason a
      // price tick is worth watching here: the ring is the one panel where you can see a
      // holding gaining on another. Reconciled by `key` above, so an arc keeps its identity
      // as the order changes — without it a slice that changed rank would swap fills with
      // its neighbour mid-tween.
      svgAnimation: CHART_MOTION,
      focusRing: false,
      tooltip: {
        use: tooltip,
        // Escapes the chart box. Unportalled the card is confined to the scene rectangle —
        // 172px square here — so it would be squeezed onto the ring however it were
        // anchored. Portalled, its only boundary is the viewport.
        portal,
        // Pinned to the ring's edge rather than to the pointer. A holdings list is taller
        // than the donut is wide, so a card following the cursor would sit on top of the
        // very slice being pointed at; from the side it clears the ring entirely, and it
        // stops sliding around while you sweep a single slice.
        anchor: (_points, { plot }) => ({ x: plot.x + plot.width, y: plot.y + plot.height / 2 }),
        placement: ["right", "left"],
        offset: 14,
        content: (points) => {
          const s = points[0]?.datum;
          if (!s) return { rows: [] };
          const inside = byType.get(s.type) ?? [];
          const extra = inside.length - SLICE_TIP_ROWS;
          return {
            // Masked, the type alone: the amount in a title string is out of CSS's reach.
            title: readMasked() ? s.type : `${s.type} · ${fmtMilVND(s.value)}`,
            rows: [
              ...inside.slice(0, SLICE_TIP_ROWS).map((h) => ({
                label: h.name,
                // Share of *this slice*, not of the portfolio — the parts add to 100%.
                value: `${fmtMilVND(h.value)} · ${((h.value / (s.value || 1)) * 100).toFixed(1)}%`,
              })),
              ...(extra > 0
                ? [{ label: `+${extra} smaller holding${extra === 1 ? "" : "s"}`, value: "" }]
                : []),
            ],
          };
        },
      },
    });
  }, [rows, byType, active, comic, ring]);

  return (
    <div className="relative flex h-full flex-col card-surface panel-body">
      <PanelHead
        title="Allocation"
        info={say(
          "Current value by asset type, with its share of the portfolio and its gain or loss against cost. Hover a slice for the holdings inside it.",
          "Who’s on the team: each asset type’s current value, its share of the portfolio, and its gain or loss against cost. Hover a slice to unmask the holdings inside.",
        )}
        className="mb-5"
      />
      <div className={cn("relative mb-[22px] flex justify-center", comic && "comic-ring comic-frame comic-rays py-7")}>
        {comic && (
          // The ring's hard shadow, and the paper in its hole.
          <svg aria-hidden width={size} height={size} className="absolute overflow-visible">
            <circle cx={size / 2 + 8} cy={size / 2 + 8} r={size / 2} fill="var(--comic-ink)" />
            <circle cx={size / 2} cy={size / 2} r={size / 2 - ring} fill="var(--card)" />
          </svg>
        )}
        <Chart
          definition={definition}
          width={size}
          height={size}
          style={CHART_HOST_STYLE}
          ariaLabel="Portfolio allocation by asset type"
          onFocusChange={(point) => setActive(point?.datum.type ?? null)}
        />
        {/* The hole's contents are ordinary text, laid over the chart rather than drawn
            into it: it reports on whatever is active, including the legend's hover, and
            nothing about it is chart geometry. */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5">
          <span className="font-mono text-caption tracking-[0.08em] text-faint">
            {(slice?.type ?? "Total").toUpperCase()}
          </span>
          <span data-amount className={cn("font-mono tabular-nums", comic ? "text-body-lg font-black" : "text-body")}>
            <Slam>{fmtMilVND(slice ? slice.value : total)}</Slam>
          </span>
          {slice && (
            <span className="font-mono text-caption tabular-nums text-faint">
              {slice.pct.toFixed(1)}% · {held.length} holding{held.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-col">
        {/* Buttons, not rows: the legend is the touch way into the same highlight the arcs
            give a mouse. The holdings breakdown itself now lives in the chart's own
            tooltip, which its arrow-key navigation reaches too. */}
        {rows.map((r, i) => (
          <button
            key={r.type}
            type="button"
            className={cn(
              "flex w-full items-center justify-between gap-3 py-[9px] text-left transition-opacity",
              i < rows.length - 1 && "border-b border-divider",
              active && active !== r.type && "opacity-45",
            )}
            onMouseEnter={() => setActive(r.type)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(r.type)}
            onBlur={() => setActive(null)}
          >
            {/* Laid out like a Top holdings row beside it: what it is over its share on the
                left, what it's worth over how it has done on the right. */}
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="size-[9px] shrink-0 rounded-[2px]" style={{ background: r.color }} />
              <span className="min-w-0">
                <span className="block truncate text-body-sm">{r.type}</span>
                <span className="block font-mono text-caption tabular-nums text-faint">
                  {r.pct.toFixed(1)}% of portfolio
                </span>
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span data-amount className="block font-mono text-caption tabular-nums">{fmtMilVND(r.value)}</span>
              {r.pnlPct != null && (
                <span
                  className={cn(
                    "flex items-center justify-end gap-1 font-mono text-caption tabular-nums",
                    TREND_TONE[direction(r.pnlPct)],
                  )}
                >
                  <Trend dir={direction(r.pnlPct)} />
                  {Math.abs(r.pnlPct).toFixed(1)}%
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A pager arrow, shaped like the rail's collapse button: a bordered square that goes quiet
 *  rather than disappearing when there's nowhere to go. */
function PagerButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-8 place-items-center rounded-full bg-pane text-foreground transition-colors hover:bg-pane-2 disabled:pointer-events-none disabled:opacity-35"
    >
      {children}
    </button>
  );
}

/**
 * The design's Holdings panel: one row per position — the type-tinted mark, the name over
 * its asset type, a small value spark, and the money on the right.
 *
 * This was two panels, a bar chart of position values and a diverging bar chart of P&L.
 * They were the same ten holdings ranked two ways, and reading one against the other meant
 * matching names across half a page. A row carries both figures side by side, which is the
 * comparison you actually wanted, and it's the shape the design uses.
 */
export function HoldingsListCard({
  payload,
  holdingSeries,
}: {
  payload: LivePayload;
  holdingSeries: HoldingPnlPoint[] | null;
}) {
  const [query, setQuery] = React.useState("");
  const [type, setType] = React.useState<string>(ALL_TYPES);
  const [page, setPage] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);
  const pageSize = useRowsThatFit(listRef);

  const held = React.useMemo(
    () =>
      payload.portfolio
        .filter((p) => p.value > 0 || p.pnl !== 0)
        .slice()
        .sort((a, b) => b.value - a.value),
    [payload.portfolio],
  );

  /** Only the types actually held — a filter offering "Crypto" to someone holding none is
   *  a dead end you have to try before you learn it's empty. */
  const types = React.useMemo(
    () => Array.from(new Set(held.map((h) => h.type))).sort(),
    [held],
  );

  const rows = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return held.filter(
      (h) =>
        (type === ALL_TYPES || h.type === type) &&
        (needle === "" || h.name.toLowerCase().includes(needle)),
    );
  }, [held, query, type]);

  // Paged, at as many rows as the panel's height holds (at least four). This was a "Show
  // all 10" toggle, which grew the panel by six rows in place — and since it shares a row
  // with Allocation and sits above the P&L calendar, everything below it jumped. Paging
  // keeps the panel one size whatever you're looking at; fitting the page to that size
  // fills the space a fixed four left empty under a tall Allocation.
  //
  // The page is *clamped* rather than reset in an effect: filtering down to two holdings
  // while parked on page 3 has to land somewhere valid, and the React Compiler's
  // `set-state-in-effect` rule rightly refuses the useEffect version. The handlers below
  // still send you back to page 1 on a new search, which is the intent — this is the guard.
  //
  // A resize changes the page size under you, so the clamp covers that too: a wider window
  // fitting fewer pages lands on the last one rather than past it.
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = rows.slice(safePage * pageSize, (safePage + 1) * pageSize);

  // Per-holding P&L for the row sparks, keyed by name. Built once for all rows rather than
  // re-scanned per row — the series is one pass over every day either way.
  //
  // The last twelve months, one point per month: the running sum of each day's P&L at every
  // month's close, from zero a year ago. The same window the date-range control opens on
  // (1Y, counted from the newest day in the series) at the Monthly bucket the over-time
  // charts open on.
  //
  // P&L rather than value: value rises with every buy, so a position you kept adding to drew
  // a rising line whatever its price did. `pnl` is each day's move net of what you put in,
  // so the line climbs only on gains — and a position bought in March is flat until then.
  const sparks = React.useMemo(() => {
    const out = new Map<string, number[]>();
    if (!holdingSeries || holdingSeries.length === 0) return out;
    const since = shiftMonths(holdingSeries[holdingSeries.length - 1].date, -DEFAULT_RANGE_MONTHS);
    // Per holding: running P&L, and month → that running sum on the month's last day. The
    // series is in date order, so overwriting leaves each month on its close.
    const cum = new Map<string, number>();
    const months = new Map<string, Map<string, number>>();
    for (const day of holdingSeries) {
      if (day.date < since) continue;
      const month = day.date.slice(0, 7);
      for (const h of day.holdings) {
        const run = (cum.get(h.name) ?? 0) + h.pnl;
        cum.set(h.name, run);
        let m = months.get(h.name);
        if (!m) months.set(h.name, (m = new Map()));
        m.set(month, run);
      }
    }
    for (const [name, m] of months) out.set(name, [0, ...m.values()]);
    return out;
  }, [holdingSeries]);

  if (held.length === 0) {
    return (
      // `h-full` so it sits level with Allocation beside it — that card stretches, and a
      // pair of panels sharing a row with mismatched bottoms reads as a mistake.
      <div className="h-full card-surface panel-body">
        <PanelHead title="Top holdings" />
        <p className="py-8 text-center text-body-sm text-muted-foreground">
          {say(
            "No holdings with a value yet — set live quantities or holding values to see them here.",
            "No heavy hitters yet. Set live quantities or holding values to see them here.",
          )}
        </p>
      </div>
    );
  }

  return (
    // `flex flex-col` + `h-full`: the card takes the row's height (so it and Allocation are
    // always the same height), and the pager below is pushed to its bottom edge with
    // `mt-auto` rather than floating under a short page.
    <div className="flex h-full flex-col card-surface panel-body">
      <PanelHead
        title="Top holdings"
        info={say(
          "Every position with a value or a realised move, largest first — as many at a time as the panel has room for. The full list, grouped by asset type, is below. The spark is that holding's gain or loss over the last 12 months, month by month (buys and sells don't move it); the second figure is its total gain or loss against cost.",
          "The heavy hitters: every position with a value or a realised move, largest first, as many as the panel has room for. The full list, grouped by asset type, is below. The little line is that holding’s gain or loss over the last 12 months, month by month (buys and sells don’t move it). The second figure is its total gain or loss against cost.",
        )}
        className="mb-3"
      />

      {/* The design's control row: a search field that takes the width, and a filter beside
          it. The filter is a real <Select> over the types actually held rather than the
          design's placeholder button. */}
      <div className="mb-1 flex gap-2.5">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-pane px-3.5 focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-3.5 shrink-0 text-faint" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(0); }}
            placeholder="Search"
            aria-label="Search holdings"
            className="min-w-0 flex-1 bg-transparent text-caption outline-none placeholder:text-faint"
          />
        </label>
        <Select value={type} onValueChange={(v) => { if (v != null) { setType(v); setPage(0); } }}>
          <SelectTrigger
            aria-label="Filter by asset type"
            className="shrink-0 rounded-full border-transparent bg-pane pl-3.5 text-body-sm font-semibold hover:border-transparent hover:bg-pane-2"
          >
            <SelectValue>{type === ALL_TYPES ? "All" : type}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_TYPES}>All types</SelectItem>
            {types.map((t) => (
              <SelectItem key={t} value={t}>{t}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Takes whatever height the card has left (`flex-1`), and at least four rows' worth, so
          a last page of one — or a search that matches nothing — doesn't pull the panel's
          bottom up and shift the calendar below. The rows sit absolutely inside it so they
          can't push it taller than the space they're measured in. */}
      <div
        ref={listRef}
        className="relative flex-1"
        style={{ minHeight: HOLDINGS_MIN_HEIGHT }}
      >
        <div className="absolute inset-0 flex flex-col overflow-hidden">
          {visible.length === 0 && (
            <p className="py-6 text-center text-caption text-muted-foreground">
              No holding matches that.
            </p>
          )}
          {visible.map((h) => {
            // A percentage only means something against real money still in the position.
            const pct = h.cost > 0 ? (h.pnl / h.cost) * 100 : null;
            // Without a percentage, any nonzero P&L has a direction (zero is never drawn).
            const dir: Direction = pct != null ? direction(pct) : h.pnl < 0 ? "down" : "up";
            const spark = sparks.get(h.name) ?? [];
            const paths = sparkPaths(spark);
            // Red when the year so far is a loss — where the line ends against its zero start.
            const sparkNeg = (spark[spark.length - 1] ?? 0) < 0;
            return (
              <div key={h.name} data-holding-row className="flex items-center gap-3 border-t border-divider py-3 first:border-t-0">
                <EntityAvatar name={h.name} color={typeColor(h.type)} logo={h.logo} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body-sm font-semibold" title={h.name}>{h.name}</div>
                  <div className="truncate text-caption text-faint">{h.type}</div>
                </div>
                {paths && (
                  <svg
                    aria-hidden
                    viewBox="0 0 1000 300"
                    preserveAspectRatio="none"
                    className={cn("h-6 w-[58px] shrink-0", sparkNeg ? "text-destructive" : "text-accent-brand")}
                  >
                    <path d={paths.line} fill="none" stroke="currentColor" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
                  </svg>
                )}
                <div className="shrink-0 text-right">
                  <div data-amount className="font-mono text-caption tabular-nums">{fmtMilVND(h.value)}</div>
                  {h.pnl !== 0 && (
                    <div className={cn("flex items-center justify-end gap-1 font-mono text-caption tabular-nums", TREND_TONE[dir])}>
                      <Trend dir={dir} />
                      {pct != null ? `${Math.abs(pct).toFixed(1)}%` : <Amt>{fmtSigned(h.pnl)}</Amt>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Always drawn, even on a single page — a control that comes and goes as you type
          would resize the panel, which is the thing paging is here to stop. The arrows just
          go dead instead. */}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-divider pt-3">
        <span className="font-mono text-caption text-faint tabular-nums">
          {rows.length} holding{rows.length === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-1.5">
          <PagerButton
            label="Previous holdings"
            disabled={safePage === 0}
            onClick={() => setPage(safePage - 1)}
          >
            <ChevronLeft className="size-3.5" />
          </PagerButton>
          <span className="min-w-[38px] text-center font-mono text-caption text-muted-foreground tabular-nums">
            {safePage + 1} / {pageCount}
          </span>
          <PagerButton
            label="More holdings"
            disabled={safePage >= pageCount - 1}
            onClick={() => setPage(safePage + 1)}
          >
            <ChevronRight className="size-3.5" />
          </PagerButton>
        </div>
      </div>
    </div>
  );
}
