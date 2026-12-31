"use client";

import * as React from "react";
import { barX, cell, colorLegend, defineChart, ruleX, text } from "@tanstack/charts";
import { controlledSignal } from "@tanstack/charts/interaction/signal";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import {
  keyedSelection, whenSelected, type KeyedSelectionChange,
} from "@tanstack/charts/selection";
import { tooltip } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";
import { scaleThreshold } from "d3-scale";
import { Slam } from "@/components/comic/slam";
import { say } from "@/components/comic/say";
import type { HoldingPnlPoint, PnlDayStatus, PnlPoint } from "@/lib/types";
import { BIL_FROM, fmtMil, fmtVND, MONTHS } from "@/lib/format";
import { PanelHead } from "@/components/panel-head";
import { bareAxis, CHART_HOST_STYLE, CHART_MOTION, CHART_THEME } from "@/components/ui/chart";
import { halftone } from "@/components/comic/ink";
import { PnlCalendarGrid } from "@/components/comic/pnl-calendar-grid";
import { useLook } from "@/lib/look";
import { cn } from "@/lib/utils";
import { MASKED_FIGURE, useMasked } from "@/lib/mask";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** The year grid's four columns, three rows of them. Twelve cells across would leave each
 *  month too narrow for the figure it exists to show. */
const YEAR_COLS = ["q1", "q2", "q3", "q4"];

/** Mark id for the figure printed under a day, so a media query can reach it. */
const FIGURE_MARK = "pnl-cell-figure";

/**
 * The gap between two squares, as a share of the step, and the inset each square takes off
 * its own band.
 *
 * The two stack — the band leaves a gutter and the mark shrinks inside what's left — so the
 * visible gap is the sum, which is why both come down together. Keep `paddingOuter` at half
 * of `CELL_PADDING` wherever this is used on the x scale: that ratio is what puts a band's
 * centre on an equal division of the plot, and so what keeps the weekday header lined up
 * with the columns it names.
 */
const CELL_PADDING = 0.045;
const CELL_INSET = 1;

/** The marks a click lands on — the tracked days, which are the only ones `selection.key`
 *  answers for. Named so the host can put a pointer cursor on exactly those and leave the
 *  blank squares reading as inert, which they are. */
const DAY_MARK: Record<PnlDayStatus | "none", string> = {
  complete: "pnl-day-complete",
  partial: "pnl-day-partial",
  live: "pnl-day-live",
  none: "pnl-day-blank",
};

/** The vertical budget per row, per view. A day carries two short lines; a month of the year
 *  carries the same two but there are only twelve of them, so they can afford the room.
 *  Slightly more than the square ends up being — `padding` on the band scale spends the
 *  difference on the gaps between squares. */
const CELL_PX = { month: 55, year: 79 } as const;

/** What the chart lays out below the grid — the colour key — and so what the host has to be
 *  taller than the rows themselves. The same in both views now that neither prints an x
 *  axis: the weekday names sit above the grid, outside the chart. */
const CHROME_PX = { month: 65, year: 65 } as const;

/**
 * The weekday header, in the app's own markup rather than the chart's.
 *
 * The library places a cartesian axis below the plot and offers no way to move it, which for
 * a calendar is the one position that doesn't work — the names label the columns you are
 * about to read, not the ones you have just read. Seven equal columns land on the same
 * centres the band scale does: the plot spans the full host width (the y axis is off), so
 * band `i` is centred at `(i + 0.5) / 7` of it, which is exactly what a centred 7-track grid
 * gives.
 */
function WeekdayHead() {
  return (
    <div className="grid grid-cols-7 pb-1.5">
      {WEEKDAYS.map((d) => (
        <div key={d} className="text-center font-mono text-caption text-muted-foreground">
          {d}
        </div>
      ))}
    </div>
  );
}

/** A cell's outline carries its settlement state: the two unfinished ones ring themselves in
 *  their own colour, and a settled one has no outline at all. Wise is flat, so the fill
 *  alone is the square; a ring only appears when it has something to say. This was a
 *  corner dot, which the SVG scene has no way to place inside a band. */
const STATUS_RING: Record<PnlDayStatus | "none", { stroke: string; strokeWidth: number }> = {
  live: { stroke: "var(--accent-brand)", strokeWidth: 1.5 },
  partial: { stroke: "var(--warning)", strokeWidth: 1.5 },
  complete: { stroke: "transparent", strokeWidth: 0 },
  none: { stroke: "transparent", strokeWidth: 0 },
};

/**
 * The diverging ramp, as six steps rather than a continuous alpha.
 *
 * A threshold scale is what makes the key under the grid possible: the library renders a
 * stepped legend straight off the scale's own boundaries, which a computed `rgb(… / α)` per
 * cell could never describe. Six steps is also about as many tints as the eye can tell apart
 * on a 48px square, so nothing is lost by naming them.
 *
 * Bare RGB triples, so the alpha is ours to set and the hue still flips with the theme.
 */
const RAMP = [
  "rgb(var(--negative-rgb) / 0.45)",
  "rgb(var(--negative-rgb) / 0.30)",
  "rgb(var(--negative-rgb) / 0.15)",
  "rgb(var(--positive-rgb) / 0.15)",
  "rgb(var(--positive-rgb) / 0.30)",
  "rgb(var(--positive-rgb) / 0.45)",
];

/** Compact signed VND for tight calendar cells: +2.4mil / -830k. */
function fmtCompact(v: number): string {
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  const abs = Math.abs(v);
  if (abs >= BIL_FROM) return `${sign}${(abs / 1e9).toFixed(abs >= 1e10 ? 0 : 1)}bil`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}mil`;
  if (abs >= 1e3) return `${sign}${Math.round(abs / 1e3)}k`;
  return `${sign}${abs}`;
}

function fmtSigned(v: number): string {
  return `${v < 0 ? "−" : "+"}${fmtVND(Math.abs(v))}`;
}

/** The ramp's boundaries, for the legend under the grid. `fmtMil` renders 0 as an em dash,
 *  which is right in a table cell and wrong on the one label that anchors the whole scale. */
function fmtBoundary(v: number): string {
  if (v === 0) return "0";
  return `${v < 0 ? "−" : "+"}${fmtMil(Math.abs(v))}`;
}

/** A holding name has to fit the axis gutter; the tooltip carries the full one. */
function shortName(name: string): string {
  return name.length > 17 ? `${name.slice(0, 16)}…` : name;
}

/** Key for the settlement rings, shown under the calendar grid. Not the chart's own
 *  legend: that one belongs to the colour scale, and a chart has exactly one of those. */
function StatusKey() {
  const item = "flex items-center gap-1.5 font-mono text-caption text-muted-foreground";
  const swatch = "size-2.5 rounded-[3px] border-[1.5px]";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1">
      <span className={item}><span className={cn(swatch, "border-accent-brand")} /> In-progress</span>
      <span className={item}><span className={cn(swatch, "border-warning")} /> Partial</span>
      <span className={item}><span className={cn(swatch, "border-divider")} /> Settled</span>
    </div>
  );
}

/** Pixels between the widest bar's end and the value column. */
const LABEL_GAP = 10;

/** Shortest bar a non-zero move may draw, in the same units — see `ContribChart`. */
const MIN_BAR = 0.015;

/**
 * Per-holding breakdown: one diverging bar per holding, growing out from a shared centre
 * axis — losses left, gains right. The sign is then legible from the shape alone, before
 * you read a single digit, and the holding that actually moved the period is the longest
 * bar rather than just another row in a list. The period is a day in month view and a whole
 * month in year view; the rows are summed accordingly before they get here.
 *
 * The bar's length is a share of the period's largest move **in either direction**, which is
 * why the x scale is a plain [-1, 1] and the axis is hidden. One scale for both halves, so a
 * bar's length always means the same amount of money: each side used to be normalised to its
 * own largest move, which drew a ₫118k loss exactly as long as a ₫4M gain and made the day's
 * one bad holding look like its biggest event. The money itself is printed at the end of
 * every row, in a column just past where the widest bar can reach.
 *
 * Every holding that moved is listed — a portfolio has few enough positions that the whole
 * period fits, and a bar chart you have to page through can't be compared at a glance.
 * Mount with a `key` on the selection so the bars re-draw when you pick another.
 */
function ContribChart({ rows }: { rows: { name: string; pnl: number }[] }) {
  const masked = useMasked();
  const comic = useLook() === "comic";
  const data = React.useMemo(() => {
    const max = Math.max(1, ...rows.map((r) => Math.abs(r.pnl)));
    return rows.map((r) => {
      const share = r.pnl / max;
      return {
        ...r,
        // A holding that moved always gets a bar you can see. Rounding a real ₫25k move to
        // nothing beside a ₫4M one would read as "didn't move", which is a different claim
        // — and the figure at the end of the row is there for the exact amount anyway.
        share: r.pnl === 0 ? 0 : Math.sign(share) * Math.max(Math.abs(share), MIN_BAR),
      };
    });
  }, [rows]);

  const definition = React.useMemo(
    () =>
      defineChart({
        marks: [
          ruleX([0], { stroke: "var(--input)", strokeWidth: 1 }),
          barX(data, {
            x1: 0,
            x2: "share",
            y: "name",
            fill: comic
              ? (r) => halftone(r.pnl < 0 ? "loss" : "gain")
              : (r) => (r.pnl < 0 ? "var(--chart-negative)" : "var(--accent-brand)"),
            radius: 3,
            maxThickness: comic ? 20 : 14,
          }),
          // The figure starts a pixel gap past x = 1, where the widest bar ends, so the money
          // reads down one column however long the bars are. It is offset in pixels rather
          // than placed in a gutter of the domain because a gutter scales with the card and
          // the text doesn't: on a narrow card the widest bar ran under its own figure. The
          // automatic right margin is measured from these labels, so it always fits them.
          decorative(
            text(data, {
              // "Hide amounts" swaps in a stand-in, which `app/globals.css` blurs by this id.
              id: "pnl-bar-figure",
              x: () => 1,
              y: "name",
              text: (r) => (masked ? MASKED_FIGURE : fmtSigned(r.pnl)),
              anchor: "start",
              dx: LABEL_GAP,
              fontSize: 14,
              fontWeight: 600,
              fill: (r) => (r.pnl < 0 ? "var(--chart-negative)" : "var(--accent-brand)"),
            }),
          ),
        ],
        // An instance, not a factory: the domain is the encoding here, not something to be
        // inferred from the shares that happen to be on screen.
        scales: {
          x: { scale: scaleLinear([-1.04, 1], [0, 1]), axis: false },
          y: {
            scale: scaleBand<string>().domain(data.map((r) => r.name)).padding(0.34),
            // Every row is a holding, and a bar with no name is useless, so the rows keep their
            // labels at the row pitch rather than the page-wide 16px gap meant for dates.
            axis: bareAxis<string>({ format: shortName, minGap: 2 }),
          },
        },
        theme: CHART_THEME,
        focusRing: false,
        // Picking a different day rewrites this panel, and the bars that survive the change
        // are the point of it: a holding that moved on both days slides to its new length
        // rather than being redrawn at it. Keyed on the holding name, which `barX` infers
        // from `y` — the bars are one per holding, so identity is the name.
        svgAnimation: CHART_MOTION,
        tooltip: {
          use: tooltip,
          portal,
          placement: ["top", "bottom"],
          offset: 10,
          content: (points) => {
            const r = points[0]?.datum;
            if (!r) return { rows: [] };
            return {
              title: r.name,
              rows: [
                {
                  label: "P&L",
                  value: fmtSigned(r.pnl),
                  color: r.pnl < 0 ? "var(--chart-negative)" : "var(--accent-brand)",
                },
              ],
            };
          },
        },
      }),
    [data, masked, comic],
  );

  return (
    <Chart
      definition={definition}
      height={Math.max(48, data.length * (comic ? 32 : 26))}
      initialWidth={620}
      className="w-full"
      style={CHART_HOST_STYLE}
      ariaLabel="Per-holding profit and loss for the selected period"
    />
  );
}

/**
 * One square of the calendar, in either view.
 *
 * `date` is a `YYYY-MM-DD` in month view and a `YYYY-MM` in year view, and deliberately
 * fills the same slot in both: selection, the period total and the colour ramp all work off
 * that one field, so none of them has to know which view is on screen. `col`/`row` are the
 * two band values that place the square.
 */
interface GridCell {
  date: string;
  /** The number or month name printed in the square. */
  label: string;
  /** The period spelled out, for the tooltip's heading. */
  full: string;
  delta: number;
  tracked: boolean;
  status?: PnlDayStatus;
  col: string;
  row: string;
}

const mondayIndex = (d: Date) => (d.getDay() + 6) % 7;

const pad2 = (n: number) => String(n).padStart(2, "0");

export function PnlCalendar({
  series,
  holdings,
  error,
}: {
  series: PnlPoint[] | null;
  holdings: HoldingPnlPoint[] | null;
  error: string | null;
}) {
  const byDate = React.useMemo(() => {
    const map = new Map<string, { delta: number; point: PnlPoint }>();
    if (!series) return map;
    let prev = 0;
    for (const p of series) {
      map.set(p.date, { delta: p.pnl - prev, point: p });
      prev = p.pnl;
    }
    return map;
  }, [series]);

  const holdingsByDate = React.useMemo(() => {
    const map = new Map<string, HoldingPnlPoint["holdings"]>();
    if (holdings) for (const h of holdings) map.set(h.date, h.holdings);
    return map;
  }, [holdings]);

  const bounds = React.useMemo(() => {
    if (!series || !series.length) return null;
    return { min: series[0].date.slice(0, 7), max: series[series.length - 1].date.slice(0, 7) };
  }, [series]);

  const comic = useLook() === "comic";
  const [view, setView] = React.useState<"month" | "year">("month");
  const masked = useMasked();
  const [month, setMonth] = React.useState<string | null>(null);
  const active = month ?? bounds?.max ?? null;
  const [year, mon] = active
    ? [Number(active.slice(0, 4)), Number(active.slice(5, 7))]
    : [0, 0];

  // A full ISO date, not a day-of-month: the year view has to be able to name a period
  // outside the active month.
  const [selected, setSelected] = React.useState<string | null>(null);

  /** The month grid is one month, always. It used to open the previous month beside it at
   *  xl, but the calendar now lives in the dashboard's analysis column rather than across
   *  the full page — two grids there are each too narrow to read a day in. The Year view is
   *  the one that exists for comparing months. */
  const monthGrid = React.useMemo<GridCell[]>(() => {
    if (!active) return [];
    const lead = mondayIndex(new Date(year, mon - 1, 1));
    const days = new Date(year, mon, 0).getDate();
    return Array.from({ length: days }, (_unused, i) => {
      const date = `${active}-${pad2(i + 1)}`;
      const hit = byDate.get(date);
      const delta = hit?.delta ?? 0;
      const slot = lead + i;
      return {
        date,
        label: String(i + 1),
        full: `${WEEKDAYS[slot % 7]}, ${i + 1} ${MONTH_NAMES[mon - 1]} ${year}`,
        delta,
        tracked: byDate.has(date) && delta !== 0,
        status: hit?.point.status,
        col: WEEKDAYS[slot % 7],
        row: `w${Math.floor(slot / 7)}`,
      };
    });
  }, [active, year, mon, byDate]);

  /**
   * The active year as twelve buckets, each summing its days.
   *
   * It used to be a day-per-cell contribution heatmap, 53 weeks across. A year of days is
   * too many marks to compare: at that size a cell fits no number, so the colour was the
   * only datum and reading "how did March go" meant squinting at a column. A month is the
   * unit you actually think in, and twelve cells are big enough to print the figure.
   *
   * A month counts as tracked if any day in it moved, so one that nets to zero is still
   * a month with data you can select — not an empty slot.
   */
  const yearGrid = React.useMemo<GridCell[]>(() => {
    if (!active) return [];
    const out: GridCell[] = MONTHS.map((label, i) => ({
      date: `${year}-${pad2(i + 1)}`,
      label,
      full: `${MONTH_NAMES[i]} ${year}`,
      delta: 0,
      tracked: false,
      col: YEAR_COLS[i % 4],
      row: `r${Math.floor(i / 4)}`,
    }));
    for (const [date, hit] of byDate) {
      if (Number(date.slice(0, 4)) !== year) continue;
      const b = out[Number(date.slice(5, 7)) - 1];
      if (!b || hit.delta === 0) continue;
      b.delta += hit.delta;
      b.tracked = true;
      // The month wears the least-settled status any of its days has: a month holding
      // today's in-progress figure is itself still moving. A month of settled days reads
      // "complete", so the key under the grid describes both views.
      if (hit.point.status === "live") b.status = "live";
      else if (hit.point.status === "partial" && b.status !== "live") b.status = "partial";
      else if (hit.point.status === "complete" && !b.status) b.status = "complete";
    }
    return out;
  }, [active, year, byDate]);

  // The two views share everything downstream — only the set of squares differs, and both
  // kinds carry the `date`/`delta`/`tracked` the rest of this component reads.
  const cells = React.useMemo(
    () => (view === "year" ? yearGrid : monthGrid),
    [view, yearGrid, monthGrid],
  );

  /** The rows the grid actually needs. A month starting on a Sunday runs to six. */
  const rowKeys = React.useMemo(
    () => [...new Set(cells.map((c) => c.row))],
    [cells],
  );

  const maxAbs = React.useMemo(() => {
    let m = 0;
    for (const c of cells) if (c.tracked) m = Math.max(m, Math.abs(c.delta));
    return m || 1;
  }, [cells]);

  /** The move, scaled against the biggest one on screen. In year view that is the biggest
   *  *month*, so a year of ordinary months uses the whole ramp instead of cowering under one
   *  outlier day. A configured instance rather than a factory, because the boundaries are
   *  the encoding — an inferred domain would re-scale itself to whichever cells survived. */
  const ramp = React.useMemo(
    () =>
      scaleThreshold<number, string>()
        .domain([-maxAbs / 2, -maxAbs / 6, 0, maxAbs / 6, maxAbs / 2])
        .range(RAMP),
    [maxAbs],
  );

  const periodTotal = React.useMemo(
    () => cells.reduce((a, c) => (c.tracked ? a + c.delta : a), 0),
    [cells],
  );

  // Default selection: the latest tracked square in whatever period is on screen — the most
  // recent day in month view, the most recent month in year view.
  const latestTracked = React.useMemo(() => {
    for (let i = cells.length - 1; i >= 0; i--) if (cells[i].tracked) return cells[i].date;
    return null;
  }, [cells]);
  const selKey = (selected && cells.some((c) => c.date === selected) ? selected : null) ?? latestTracked;
  const selCell = selKey ? cells.find((c) => c.date === selKey) ?? null : null;
  const selHas = !!selCell?.tracked;

  /**
   * The breakdown under the grid follows the grid's unit: one day's per-holding move in
   * month view, the same holdings summed across the month in year view. A holding that
   * gained and gave it all back nets to zero and drops out — the bars are there to name
   * what moved the period, and that one didn't.
   */
  const detailRows = React.useMemo(() => {
    if (!selKey) return [];
    if (view === "year") {
      const sums = new Map<string, number>();
      for (const h of holdings ?? []) {
        if (!h.date.startsWith(selKey)) continue;
        for (const r of h.holdings) sums.set(r.name, (sums.get(r.name) ?? 0) + r.pnl);
      }
      return [...sums]
        .filter(([, pnl]) => pnl !== 0)
        .map(([name, pnl]) => ({ name, pnl }))
        .sort((a, b) => b.pnl - a.pnl);
    }
    return (holdingsByDate.get(selKey) ?? [])
      .filter((h) => h.pnl !== 0)
      .slice()
      .sort((a, b) => b.pnl - a.pnl);
  }, [selKey, view, holdings, holdingsByDate]);

  /** One mark per settlement state, because a rect paints one stroke for the whole mark —
   *  the fill still comes from the shared ramp, so the four are one heatmap. */
  const bands = React.useMemo(
    () => ({
      blank: cells.filter((c) => !c.tracked),
      settled: cells.filter((c) => c.tracked && c.status !== "live" && c.status !== "partial"),
      partial: cells.filter((c) => c.tracked && c.status === "partial"),
      live: cells.filter((c) => c.tracked && c.status === "live"),
    }),
    [cells],
  );

  const definition = React.useMemo(() => {
    // The chart owns the click and the Enter key; this only says which square is selected
    // and takes the answer back. An untracked square has no key, so clicking it is a no-op
    // rather than a selection you then have to undo.
    const selection = keyedSelection({
      selected: controlledSignal<string | null, KeyedSelectionChange<GridCell, string>>(
        selKey,
        (next) => setSelected(next),
      ),
      key: (c: GridCell) => (c.tracked ? c.date : null),
    });

    const square = (data: GridCell[], state: PnlDayStatus | "none", fill?: string) =>
      cell(data, {
        id: DAY_MARK[state],
        x: "col",
        y: "row",
        color: "delta",
        key: "date",
        fill,
        stroke: STATUS_RING[state].stroke,
        strokeWidth: STATUS_RING[state].strokeWidth,
        radius: 10,
        inset: CELL_INSET,
        // Mark states resolve only while something is focused, which is exactly the hover
        // (and keyboard) highlight — a square lifts under the cursor without a second
        // piece of React state tracking which one it is.
        states: [
          {
            when: { focus: "primary" },
            // Half ink as a colour: a rect's state style takes no strokeOpacity.
            style: { stroke: "color-mix(in srgb, var(--foreground) 50%, transparent)", strokeWidth: 1.5 },
          },
        ],
      });

    const isYear = view === "year";

    return defineChart({
      marks: [
        square(bands.blank, "none", "var(--muted)"),
        square(bands.settled, "complete"),
        square(bands.partial, "partial"),
        square(bands.live, "live"),
        // Drawn over the fills rather than styled into them: a selection outlives the
        // pointer, and only a mark of its own can say so after the focus has gone.
        // A solid ink tile, the way an active pill is ink everywhere else in Wise. It used to
        // be a 2px ink ring, which read as a fourth status outline beside In-progress and
        // Partial, so a click barely registered. The status ring is kept on top of the ink,
        // so selecting a partial day doesn't hide that it is partial.
        // One mark per band because a cell's stroke is a constant, not a per-datum value.
        ...(["complete", "partial", "live"] as const).map((state) =>
          whenSelected(
            cell(bands[state === "complete" ? "settled" : state], {
              x: "col",
              y: "row",
              key: "date",
              fill: "var(--foreground)",
              stroke: STATUS_RING[state].stroke,
              strokeWidth: STATUS_RING[state].strokeWidth,
              radius: 10,
              inset: CELL_INSET,
            }),
            selection,
          ),
        ),
        decorative(
          text(cells, {
            x: "col",
            y: "row",
            text: "label",
            dy: isYear ? -12 : -9,
            fontSize: isYear ? 14 : 12,
            fontWeight: 600,
            // On the selected (ink) tile the text takes the tooltip's inverse palette, which
            // is tuned to be read against `--foreground` in both themes.
            fill: (c) =>
              c.date === selKey
                ? "var(--tooltip-neutral)"
                : c.tracked
                  ? "var(--muted-foreground)"
                  : "var(--faint)",
          }),
        ),
        decorative(
          text(cells, {
            // Named, so the `sm` rule on the host can drop this one row of labels: a phone
            // gives a day ~38px and the figure needs more than that. The mark id is what
            // the renderer stamps on the group as `data-ts-key`.
            id: FIGURE_MARK,
            x: "col",
            y: "row",
            // An untracked month says so rather than sitting blank — twelve squares have
            // the room, and a year with a gap in it should look deliberate. A month of
            // days does not: 31 em dashes read as noise.
            // "Hide amounts" swaps in a stand-in, which `app/globals.css` blurs by this id.
            text: (c) => (c.tracked ? (masked ? MASKED_FIGURE : fmtCompact(c.delta)) : isYear ? "—" : ""),
            dy: isYear ? 13 : 10,
            fontSize: isYear ? 14 : 12,
            fontWeight: 600,
            fill: (c) =>
              !c.tracked
                ? "var(--faint)"
                : c.date === selKey
                  ? c.delta >= 0
                    ? "var(--tooltip-positive)"
                    : "var(--tooltip-negative)"
                  : c.delta >= 0
                    ? "var(--positive-strong)"
                    : "var(--negative-strong)",
          }),
        ),
      ],
      scales: {
        x: {
          // An instance, not a factory: the domain is the calendar's own shape, and only a
          // configured scale keeps a column a month never landed on.
          // Outer padding is deliberately half the inner, which is the one ratio that puts a
          // band's centre on an equal division of the plot: the step is
          // `range / (n - inner + 2·outer)`, so it comes to `range / n` exactly when
          // `2·outer = inner`, and the columns then land where a plain 7-track grid would put
          // them. That is what lets the hand-rolled weekday header above sit on the same
          // centres. `padding(0.11)` — setting both — drifts the end columns by ~4px.
          scale: scaleBand<string>()
            .domain(isYear ? YEAR_COLS : WEEKDAYS)
            .paddingInner(CELL_PADDING)
            .paddingOuter(CELL_PADDING / 2),
          // No printed axis in either view. The year grid's four columns are arbitrary slots
          // and never had one; the weekday names are a *header*, and the library's cartesian
          // axis only renders below the plot. A calendar you read weekday-first with "Mon" set
          // underneath the last row is the wrong shape, so that one row stays hand-rolled —
          // see `<WeekdayHead>`.
          axis: false,
        },
        y: {
          scale: scaleBand<string>().domain(rowKeys).padding(CELL_PADDING),
          axis: false,
        },
      },
      color: {
        scale: ramp,
        // The library reads the ramp's own boundaries off the scale and draws the swatches
        // and their labels; all that is ours is the wording of the numbers.
        legend: colorLegend({ format: masked ? () => "000" : fmtBoundary, width: 260, placement: "bottom" }),
      },
      theme: CHART_THEME,
      // Zero on the sides, so the plot spans the host exactly and the hand-rolled weekday
      // header above it lands on the same seven centres the band scale does. The library
      // otherwise reserves a few pixels for an axis label to overhang into, which nothing
      // here needs now that neither axis prints.
      margin: { top: 2, left: 0, right: 0 },
      focusRing: false,
      // No `svgAnimation` on the grid, deliberately — it would be inert here and reading as
      // if the calendar animates when it doesn't is worse than the plain truth. A square is
      // keyed on its date, so no square survives a step to another month; the squares
      // themselves never move, because the grid is the same seven columns whatever is in
      // it; and the one thing that *does* change on a price tick is the fill, which is a
      // `var(--…)` and so has nothing to interpolate between. Measured: a month step and a
      // month/year switch both land in one frame. The bar panel below is the animated half
      // of this card.
      selection,
      // No tooltip on the grid. Every square already prints its own figure, so a card
      // following the pointer repeated what was under it — and on a grid you read by
      // sweeping across, a panel that opens on every cell is in the way of the sweep. The
      // detail belongs to the block below, which a click fills in and which stays put.
      tooltip: false,
    });
  }, [bands, cells, rowKeys, ramp, selKey, view, masked]);

  /** What a square is, for every bit of copy under the grid. */
  const unit = view === "year" ? "month" : "day";

  /** Step the period: a month in month view, a whole year in year view. */
  function shift(delta: number) {
    if (!active) return;
    const d = view === "year"
      ? new Date(year + delta, mon - 1, 1)
      : new Date(year, mon - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
    setSelected(null);
  }

  const canPrev = !!bounds && !!active && (view === "year"
    ? year > Number(bounds.min.slice(0, 4))
    : active > bounds.min);
  const canNext = !!bounds && !!active && (view === "year"
    ? year < Number(bounds.max.slice(0, 4))
    : active < bounds.max);

  /**
   * Whether the grid is already showing today, and so whether "Today" has anywhere to go.
   *
   * "Today" here is the newest period the series covers, not the wall clock. The last point
   * in the series *is* today's row everywhere else in the app — it's the one the dashboard
   * reads for "Today's move", and the one this panel rings as `live` — so following the data
   * is both the honest reading and the one that can't offer a jump to a month the calendar
   * has no squares for. It also keeps this deterministic: no clock means nothing to differ
   * between the Worker's UTC and the reader's timezone.
   *
   * Year view compares years, because that's all the year grid is keyed on — a jump from
   * March to August of the same year would redraw nothing.
   */
  const atToday = !!bounds && !!active && (view === "year"
    ? year === Number(bounds.max.slice(0, 4))
    : active === bounds.max);

  /** The month you're on carries across both ways: a month picked in the year view is the
   *  one the month view opens on, and back in the year view that month is the selected
   *  square, not the latest one. A day isn't a month, so a picked day doesn't carry over. */
  function switchView(next: "month" | "year") {
    if (next === view) return;
    if (next === "month" && selected) setMonth(selected.slice(0, 7));
    setSelected(next === "year" ? month : null);
    setView(next);
  }

  /** Clearing the override rather than setting today's key, so the panel goes back to
   *  tracking the end of the series — a tick that lands a new month still lands you on it. */
  function goToday() {
    setMonth(null);
    setSelected(null);
  }

  return (
    <div className="@container card-surface panel-body">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5">
          <PanelHead
            title="P&amp;L calendar"
            info={say(
          "Change in unrealized P&L — by day in month view, by month in year view. Select a cell for the per-holding breakdown.",
          "Every square is a day in the story, or a month in year view, with the change in your unrealized P&L. Pick one to see which holdings did it.",
        )}
          />
          {active && (
            // Wrapping, and a tighter gap below `sm`: four controls plus the native month
            // picker come to ~300px, which is more than a 360px phone leaves this row once
            // the panel's padding is off it. The gap alone doesn't buy enough, so the wrap
            // is the backstop — it only ever engages under ~370px, and Today is the last
            // child, so it is the one that drops.
            <div className="flex flex-wrap items-center gap-x-2 gap-y-2 sm:gap-x-3">
              <button
                type="button"
                onClick={() => shift(-1)}
                disabled={!canPrev}
                aria-label={view === "year" ? "Previous year" : "Previous month"}
                className="size-8 rounded-full bg-pane text-body text-foreground transition-colors hover:bg-pane-2 disabled:opacity-40"
              >
                ‹
              </button>
              {view === "year" ? (
                <span className="rounded-full bg-pane px-3.5 py-1.5 text-center text-body-sm font-semibold tabular-nums">
                  {year}
                </span>
              ) : (
                <input
                  type="month"
                  value={active}
                  min={bounds?.min}
                  max={bounds?.max}
                  aria-label={`${MONTH_NAMES[mon - 1]} ${year} — pick a month`}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setMonth(e.target.value);
                    setSelected(null);
                  }}
                  className="h-8 rounded-full bg-pane px-3.5 text-center text-body-sm font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              )}
              <button
                type="button"
                onClick={() => shift(1)}
                disabled={!canNext}
                aria-label={view === "year" ? "Next year" : "Next month"}
                className="size-8 rounded-full bg-pane text-body text-foreground transition-colors hover:bg-pane-2 disabled:opacity-40"
              >
                ›
              </button>
              {/* Disabled rather than hidden when there's nowhere to go, so the row keeps its
                  width — and it sits next to a `›` that is disabled on exactly the same
                  reading, which is what makes a greyed Today on first load read as "you are
                  already here" rather than as a broken control. */}
              <button
                type="button"
                onClick={goToday}
                disabled={atToday}
                aria-label={view === "year" ? "Go to the current year" : "Go to the current month"}
                className="h-8 rounded-full border border-foreground bg-card px-3.5 text-body-sm font-semibold text-foreground transition-colors hover:bg-pane disabled:border-transparent disabled:bg-pane disabled:text-muted-foreground disabled:opacity-60"
              >
                Today
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-4">
          {active && (
            <div className="flex gap-0.5 rounded-full bg-pane p-1">
              {(["month", "year"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => switchView(v)}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-body-sm font-semibold capitalize transition-colors",
                    view === v ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {v}
                </button>
              ))}
            </div>
          )}
          {active && (
            <div className="text-right">
              <div className="text-caption text-muted-foreground">
                {view === "year" ? "Year P&L" : "Month P&L"}
              </div>
              {/* A fixed slot (up to "−₫1.234.567.890"), so stepping months doesn't shove the
                  Month/Year toggle beside it back and forth as the figure's length changes. */}
              <div data-amount className={cn("mt-1 min-w-[15ch] font-mono text-body font-semibold tabular-nums", periodTotal < 0 ? "text-destructive" : "text-accent-brand")}>
                <Slam>{fmtSigned(periodTotal)}</Slam>
              </div>
            </div>
          )}
        </div>
      </div>

      {error ? (
        <p className="py-10 text-center text-body-sm text-muted-foreground">Couldn&apos;t load P&amp;L history: {error}</p>
      ) : !series ? (
        <p className="py-10 text-center text-body-sm text-muted-foreground">Loading…</p>
      ) : !active ? (
        <p className="py-10 text-center text-body-sm text-muted-foreground">No P&amp;L history yet — add transactions to see daily moves.</p>
      ) : (
        // Full width at the foot of the dashboard, so on a wide panel the per-holding
        // breakdown moves beside the calendar rather than under it. Stacked, a calendar
        // stretched to 1100px was all empty cell with the breakdown a screen further down.
        <div className={comic ? undefined : "@5xl:grid @5xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] @5xl:gap-8"}>
          {comic ? (
            <PnlCalendarGrid
              cells={cells}
              columns={view === "year" ? { keys: YEAR_COLS, heads: false } : { keys: WEEKDAYS, heads: true }}
              selected={selKey}
              onSelect={setSelected}
            />
          ) : (
          <div className="min-w-0">
          {view !== "year" && <WeekdayHead />}
          <Chart
            definition={definition}
            height={
              rowKeys.length * (view === "year" ? CELL_PX.year : CELL_PX.month) +
              (view === "year" ? CHROME_PX.year : CHROME_PX.month)
            }
            initialWidth={620}
            className={cn(
              "w-full",
              // A tracked day answers a click, so it says so under the pointer. The blank
              // squares deliberately don't: `selection.key` returns null for them and the
              // click is a no-op, which an arrow is the honest cursor for. One class per
              // state, spelled out rather than built from `DAY_MARK`, because Tailwind only
              // sees class names it can read literally.
              "[&_[data-ts-key=pnl-day-complete]]:cursor-pointer",
              "[&_[data-ts-key=pnl-day-partial]]:cursor-pointer",
              "[&_[data-ts-key=pnl-day-live]]:cursor-pointer",
              // Twelve month squares are wide enough for their figure at any width; 31 day
              // squares are not, and on a phone the date alone is what fits — the block
              // below answers for the number once you tap a day.
              view !== "year" && "max-sm:[&_[data-ts-key=pnl-cell-figure]]:hidden",
            )}
            // The figures are the panel's point, and every figure in this app is mono.
            style={{ ...CHART_HOST_STYLE, fontFamily: "var(--font-mono), monospace" }}
            ariaLabel={
              view === "year"
                ? `Profit and loss by month for ${year}`
                : `Profit and loss by day for ${MONTH_NAMES[mon - 1]} ${year}`
            }
          />
          <StatusKey />
          </div>
          )}

          <div className={cn("mt-[22px] min-w-0 border-t border-divider pt-[22px]", !comic && "@5xl:mt-0 @5xl:border-t-0 @5xl:border-l @5xl:pt-0 @5xl:pl-8")}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-caption text-muted-foreground">
                  Selected {unit} · per holding
                </div>
                <div className="mt-1.5 text-body-lg font-semibold tracking-[-0.01em]">
                  {selHas && selCell
                    ? view === "year"
                      ? selCell.full
                      : `${MONTHS[Number(selCell.date.slice(5, 7)) - 1]} ${Number(selCell.date.slice(8, 10))}, ${selCell.date.slice(0, 4)}`
                    : `No ${unit} selected`}
                </div>
              </div>
              {selHas && (
                <div data-amount className={cn("font-mono text-body-lg tracking-[-0.01em] tabular-nums", selCell!.delta < 0 ? "text-destructive" : "text-accent-brand")}>
                  <Slam>{fmtSigned(selCell!.delta)}</Slam>
                </div>
              )}
            </div>
            {!selHas ? (
              <p className="py-2 text-body-sm text-faint">
                Select a {unit} with activity to see the per-holding breakdown.
              </p>
            ) : detailRows.length === 0 ? (
              <p className="py-2 text-body-sm text-faint">No per-holding breakdown for this {unit}.</p>
            ) : (
              <ContribChart key={selKey} rows={detailRows} />
            )}
            {/* One expression rather than prose around `{unit}`: interpolating mid-sentence
                splits this into two JSX text nodes, and the split eats the space that opens
                the second one — "any dayin the calendar". */}
            <div className="mt-4 text-caption text-faint">
              {say(
                `Click any ${unit} in the calendar to inspect its per-holding P&L · gains right, losses left`,
                `Whodunnit? Click any ${unit} to see each holding’s P&L. Gains go right, losses go left.`,
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
