"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * `iso` shifted by whole months, clamped to the target month's last day.
 *
 * The clamp matters at month ends: plain date arithmetic turns "31 March, minus one month"
 * into 3 March, because 31 February rolls forward — so a 1M range would quietly reach three
 * days further back than it claims.
 */
export function shiftMonths(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const first = new Date(y, m - 1 + delta, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const dt = new Date(first.getFullYear(), first.getMonth(), Math.min(d, last));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/** What the 1Y preset reaches back. */
export const DEFAULT_RANGE_MONTHS = 12;

/** 1 January of `iso`'s year — where the YTD preset starts. */
export function yearStart(iso: string): string {
  return `${iso.slice(0, 4)}-01-01`;
}

/**
 * The window a panel opens on: the year to date, or all of it when the data starts later
 * than 1 January. Shared rather than seeded per panel — the three callers each had their own
 * idea of the default and had already drifted apart (two on YTD, one on All).
 *
 * YTD rather than the last twelve months because it's the window the year's own figures
 * (this year's P&L, the streak, the goals) are already read against.
 *
 * Clamped to the first data point: on a series that starts this year the window is the whole
 * of it, and `DateRange` still lights the YTD pill for it, since that is the window you asked
 * for — it just happens to hold all the data there is. Empty in, empty out — the dashboard's series is fetched after mount, and there is no
 * window to compute before it arrives.
 */
export function defaultWindow(min: string, max: string): { from: string; to: string } {
  const anchor = max || min;
  if (!anchor) return { from: min, to: max };
  const ytd = yearStart(anchor);
  return { from: ytd > min ? ytd : min, to: max };
}

/**
 * The date-window control every "over time" panel wears: five presets, then the two dates
 * spelled out so a window that isn't one of them can still be dialled in.
 *
 * One component rather than a copy per panel — it was hand-rolled three times over and the
 * copies had already drifted (different pill tracks, and only some of them anchoring the
 * presets to the newest data rather than to today).
 *
 * `max` is the anchor: presets count back from the newest point the caller actually has, so
 * on a series that stops last week "1M" still frames a month of data instead of a month
 * that's mostly empty. A preset reads as active only when `to` is still parked on it.
 */
export function DateRange({
  from,
  to,
  min,
  max,
  onChange,
  className,
}: {
  from: string;
  to: string;
  /** Oldest selectable date — what "All" reaches back to. */
  min: string;
  /** Newest selectable date; the anchor every preset counts back from. */
  max: string;
  onChange: (from: string, to: string) => void;
  className?: string;
}) {
  const anchor = max || min;
  // Each preset is clamped to `min`, the same way `defaultWindow` clamps YTD: a preset that
  // reaches back past the first data point shows exactly what "All" shows.
  const presets = React.useMemo(
    () =>
      [
        { label: "1M", from: shiftMonths(anchor, -1) },
        { label: "3M", from: shiftMonths(anchor, -3) },
        // YTD sits before 1Y despite reaching back further in December: the row is ordered
        // the way every finance chart orders it, not by the span each happens to cover today.
        { label: "YTD", from: yearStart(anchor) },
        { label: "1Y", from: shiftMonths(anchor, -DEFAULT_RANGE_MONTHS) },
        { label: "All", from: min },
      ].map((p) => ({ ...p, from: min && p.from < min ? min : p.from })),
    [anchor, min],
  );

  // Clamping means several presets can describe the same window — on a series that starts
  // this year, YTD, 1Y and All all do. Exactly one pill reads as active: the one you clicked,
  // while the window is still on it; otherwise YTD, the window every panel opens on
  // (`defaultWindow`), when it matches; otherwise the first that does.
  const [picked, setPicked] = React.useState<string | null>(null);
  const matches = presets.filter((p) => from === p.from && to === max).map((p) => p.label);
  const active =
    picked && matches.includes(picked) ? picked : matches.includes("YTD") ? "YTD" : (matches[0] ?? null);

  // Fixed height, not padding: a date field derives a different intrinsic height from the
  // same padding as the pills it sits beside.
  const field =
    "h-10 rounded-full bg-pane px-3.5 text-body-sm font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      <div className="flex gap-0.5 rounded-full bg-pane p-1">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            className={cn(
              "cursor-pointer rounded-full border-0 px-3.5 py-1.5 text-body-sm font-semibold transition-colors",
              p.label === active
                ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => { setPicked(p.label); onChange(p.from, max); }}
          >
            {p.label}
          </button>
        ))}
      </div>
      {/* Each field bounds the other, so the window can't be inverted; and an empty value —
          what you get mid-edit, or from the picker's clear button — is ignored rather than
          collapsing the range to nothing while you type. */}
      <div className="flex items-center gap-1.5">
        <input
          type="date"
          value={from}
          min={min}
          max={to}
          aria-label="From date"
          onChange={(e) => { if (e.target.value) onChange(e.target.value, to); }}
          className={field}
        />
        <span className="text-faint">–</span>
        <input
          type="date"
          value={to}
          min={from}
          max={max}
          aria-label="To date"
          onChange={(e) => { if (e.target.value) onChange(from, e.target.value); }}
          className={field}
        />
      </div>
    </div>
  );
}
