"use client";

import { POW } from "@/components/comic/burst";
import type { PnlDayStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

/** What the grid needs of a square. `PnlCalendar`'s own cells carry it all. */
interface Square {
  date: string;
  label: string;
  full: string;
  delta: number;
  tracked: boolean;
  status?: PnlDayStatus;
  col: string;
}

/** The largest round figure at or under `v`, so the caption can name the bar for a burst. */
function roundDown(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, v)));
  return [7.5, 5, 4, 3, 2.5, 2, 1.5, 1].map((m) => m * p).find((m) => m <= v) ?? p;
}

/** One unit for the whole grid, named once in the caption, so a square holds bare digits. */
function unitOf(max: number) {
  if (max >= 1e10) return { size: 1e9, name: "billion" };
  if (max >= 1e6) return { size: 1e6, name: "million" };
  return { size: 1e3, name: "thousand" };
}

function figure(delta: number, size: number): string {
  const v = Math.abs(delta) / size;
  // A small move keeps enough digits to never read as "0.0".
  const digits = v >= 100 ? v.toFixed(0) : v >= 0.05 ? v.toFixed(1) : v >= 0.005 ? v.toFixed(2) : "0";
  return `${delta < 0 ? "−" : "+"}${digits}`;
}

/** The P&L calendar as a page of comic panels: one inked square a day (or a month), with an
 *  action burst round the big moves. */
export function PnlCalendarGrid({
  cells,
  columns,
  selected,
  onSelect,
}: {
  cells: Square[];
  /** The column keys in order, headed by their names in month view. */
  columns: { keys: string[]; heads: boolean };
  selected: string | null;
  onSelect: (date: string) => void;
}) {
  const year = !columns.heads;
  const max = Math.max(1, ...cells.filter((c) => c.tracked).map((c) => Math.abs(c.delta)));
  const bar = roundDown(max / 2);
  const unit = unitOf(max);
  const lead = cells.length ? columns.keys.indexOf(cells[0].col) : 0;
  const has = (s: PnlDayStatus) => cells.some((c) => c.tracked && c.status === s);

  return (
    <div>
      <div className={cn("grid gap-1 sm:gap-[7px]", year ? "grid-cols-4" : "grid-cols-7")}>
        {columns.heads && columns.keys.map((k) => <span key={k} className="text-center text-body-sm">{k}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} />)}
        {cells.map((c) => {
          const up = c.delta >= 0;
          const big = c.tracked && Math.abs(c.delta) >= bar;
          return (
            <button
              key={c.date}
              type="button"
              disabled={!c.tracked}
              aria-pressed={c.date === selected}
              aria-label={c.tracked ? c.full : `${c.full}, no move`}
              onClick={() => onSelect(c.date)}
              data-big={big || undefined}
              data-dir={c.tracked ? (up ? "up" : "down") : undefined}
              className={cn("comic-day relative grid place-items-center", year ? "h-16 sm:h-[92px]" : "h-[50px] sm:h-[78px]")}
            >
              <span className="absolute top-0 left-1 z-[1] text-caption sm:left-1.5 sm:text-body-sm">{c.label}</span>
              {c.tracked && (c.status === "live" || c.status === "partial") && (
                <span className="comic-status absolute top-1 right-1 sm:top-1.5 sm:right-1.5" data-status={c.status} />
              )}
              {c.tracked && (
                <span className="relative grid h-full w-full max-w-[116px] place-items-center max-sm:pt-4 sm:h-[58px] sm:max-lg:h-[48px] sm:max-lg:self-end sm:max-lg:pb-0.5">
                  {big && (
                    <svg aria-hidden viewBox="0 0 200 120" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible max-sm:hidden">
                      <path d={`M${POW}z`} fill={up ? "#ffd11a" : "#ff6a5e"} stroke="var(--comic-ink)" strokeWidth={4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </svg>
                  )}
                  <span data-amount className="comic-day-figure relative">{figure(c.delta, unit.size)}</span>
                </span>
              )}
              {!c.tracked && year && <span aria-hidden>—</span>}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-body-sm">
        <span>
          <span className="capitalize">{unit.name}</span>s of ₫ a {year ? "month" : "day"}.{" "}
          <span className="max-sm:hidden">A burst marks</span>
          <span className="sm:hidden">A bright square marks</span> a move of{" "}
          <span data-amount>{+(bar / unit.size).toFixed(2)} {unit.name}</span> or more.
        </span>
        {has("live") && <span className="flex items-center gap-1.5"><span className="comic-status" data-status="live" /> In progress</span>}
        {has("partial") && <span className="flex items-center gap-1.5"><span className="comic-status" data-status="partial" /> Partial</span>}
      </div>
    </div>
  );
}
