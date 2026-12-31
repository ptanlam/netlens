"use client";

import * as React from "react";
import Link from "next/link";
import { Amt } from "@/components/amt";
import { BURST } from "@/components/comic/burst";
import { CaptainOink } from "@/components/comic/cast";
import type { NetWorthDay } from "@/components/net-worth-chart";
import { fmtDay, fmtVND } from "@/lib/format";
import { cn } from "@/lib/utils";

const H = 300;
const LOW = 44;
const HIGH = 165;
const BUILDINGS = 36;

const RANGES = [
  { label: "3M", days: 91 },
  { label: "6M", days: 182 },
  { label: "1Y", days: 365 },
  { label: "All", days: Infinity },
] as const;

/** At most `BUILDINGS` days of the window, evenly spread, always ending on the newest. */
function sample(points: NetWorthDay[], days: number): NetWorthDay[] {
  const last = points.at(-1);
  if (!last) return [];
  const from = Number.isFinite(days)
    ? new Date(Date.parse(`${last.date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
    : "";
  const inside = points.filter((p) => p.date >= from);
  const n = Math.min(BUILDINGS, inside.length);
  return Array.from({ length: n }, (_, i) => inside[n === 1 ? inside.length - 1 : Math.round((i * (inside.length - 1)) / (n - 1))]);
}

/** The buildings as SVG paths over a 1000-wide box, one per day, as tall as that day's figure. */
function draw(values: number[], at: number) {
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  const w = 1000 / values.length;
  const heights = values.map((v) => LOW + ((v - lo) / span) * (HIGH - LOW));
  const paths = { even: "", odd: "", here: "", lit: "" };
  heights.forEach((t, i) => {
    const x = i * w;
    const y = H - t;
    const block = `M${x.toFixed(1)} ${H + 6}V${y.toFixed(1)}H${(x + w).toFixed(1)}V${H + 6}z`;
    paths[i === at ? "here" : i % 2 ? "odd" : "even"] += block;
    for (let k = 0; k * 17 < t - 26; k++)
      for (const c of [0, 1])
        if ((i * 5 + k * 3 + c * 7) % 4 > 0) {
          const pane = (w * 0.18).toFixed(1);
          paths.lit += `M${(x + w * (c ? 0.6 : 0.24)).toFixed(1)} ${(y + 12 + k * 17).toFixed(1)}h${pane}v8h-${pane}z`;
        }
  });
  return { ...paths, heights };
}

/**
 * Net worth, as the comic's opening panel: the figure in lettering, and its history as a
 * city, one building per sampled day. Move across it (or drag the slider) and Captain Oink
 * flies to that day, whose own figure and parts replace today's. This stands in for both the
 * net-worth panel and the "Net worth over time" chart, and draws the same points as the chart.
 *
 * The panel keeps one height, so the page below never moves: what only today has (or only a
 * loaded history has) turns `invisible` rather than leaving.
 */
export function Skyline({
  points,
  parts: todayParts,
  net,
  todayDelta,
  todayFrom,
  landDelta,
  loading,
  message,
}: {
  points: NetWorthDay[];
  parts: { label: string; value: number }[];
  net: number;
  todayDelta: number | null;
  /** Set when the move covers more than a day: the date it's measured from. */
  todayFrom: string | null;
  /** What land at its estimate would add; 0 for none. */
  landDelta: number;
  /** The history is on its way, so its room is kept. */
  loading: boolean;
  /** In place of the city while there's no history to draw. */
  message: string | null;
}) {
  const [range, setRange] = React.useState<(typeof RANGES)[number]["label"]>("1Y");
  // Null is "today", so a price tick or a new day never leaves you on a stale building.
  const [picked, setPicked] = React.useState<number | null>(null);

  const days = React.useMemo(() => sample(points, RANGES.find((r) => r.label === range)!.days), [points, range]);
  const last = days.length - 1;
  const at = picked === null ? last : Math.min(picked, last);
  const city = React.useMemo(() => (days.length > 1 ? draw(days.map((d) => d.v), at) : null), [days, at]);

  const isToday = at === last;
  const day = days[at];
  const shown = isToday || !day ? net : day.v;
  // Every day lists the same parts and sizes its figure for the longest one.
  const labels = [todayParts, ...points.map((p) => p.parts)].reduce((a, b) => (b.length > a.length ? b : a)).map((p) => p.label);
  const dayParts = isToday || !day ? todayParts : day.parts;
  const parts = labels.map((label) => ({ label, value: dayParts.find((p) => p.label === label)?.value ?? 0 }));
  const chars = React.useMemo(() => Math.max(...[net, ...points.map((p) => p.v)].map((v) => fmtVND(v).length)), [net, points]);
  const fell = isToday ? (todayDelta ?? 0) < 0 : at > 0 && day.v < days[at - 1].v;
  // Clear of the buildings under him, not just his own.
  const altitude = city ? Math.max(...city.heights.slice(Math.max(0, at - 3), at + 4)) + 10 : LOW;

  const pick = (i: number) => setPicked(i >= last ? null : Math.max(0, i));
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    pick(Math.floor(((e.clientX - box.left) / box.width) * days.length));
  };

  return (
    <section aria-label="Net worth" className="@container comic-frame overflow-hidden">
      <div className="comic-rays relative">
        <div className="relative flex flex-wrap items-start justify-between gap-3 p-4 sm:px-7 sm:pt-5">
          <h2 className="comic-caption bg-white whitespace-nowrap @max-[340px]:text-body-sm!">
            Net worth. {isToday || !day ? "Today" : fmtDay(day.date)}
          </h2>
          {(city || loading) && (
            <div className={cn("flex gap-1.5", !city && "invisible")} role="group" aria-label="How far back">
              {RANGES.map((r) => (
                <button
                  key={r.label}
                  type="button"
                  aria-pressed={r.label === range}
                  onClick={() => {
                    setRange(r.label);
                    setPicked(null);
                  }}
                  className="comic-lettering h-10 min-w-11 border-[3px] border-(--comic-ink) bg-white px-2 text-body-lg text-(--comic-ink) aria-pressed:bg-(--comic-red)"
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative px-5 pt-1 pb-2 sm:px-8">
          <div data-amount className="comic-figure" style={{ "--chars": chars } as React.CSSProperties}>
            {fmtVND(shown)}
          </div>
        </div>
        {landDelta !== 0 && (
          <div className={cn("relative px-4 pt-2 sm:px-7", !isToday && "invisible")}>
            <Link href="/real-estate" className="comic-caption inline-block bg-white underline-offset-2 hover:underline">
              Predicted <Amt className="font-semibold">{fmtVND(net + landDelta)}</Amt> with land at its estimate
            </Link>
          </div>
        )}

        {city ? (
          <div
            onPointerMove={scrub}
            onPointerDown={scrub}
            // Passing over the city isn't choosing a day: back to today when the mouse goes,
            // or when a finger turns out to be scrolling the page. The slider's pick stays.
            onPointerLeave={(e) => e.pointerType === "mouse" && setPicked(null)}
            onPointerCancel={() => setPicked(null)}
            className="relative touch-pan-y"
            style={{ height: H }}
          >
            <svg aria-hidden viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
              <path d={`M0 ${H - 100}h60v-50h50v30h70v-70h44v50h80v-30h50v60h70v-90h50v50h90v-70h60v50h70v-80h50v60h80v-60h60v40h70v-30h76V${H}H0z`} fill="var(--comic-far)" />
              <g stroke="var(--comic-ink)" strokeWidth={3}>
                <path d={city.even} fill="var(--comic-block)" vectorEffect="non-scaling-stroke" />
                <path d={city.odd} fill="var(--comic-block-2)" vectorEffect="non-scaling-stroke" />
                <path d={city.here} fill="#9fe870" vectorEffect="non-scaling-stroke" />
              </g>
              <path d={city.lit} fill="var(--comic-window)" />
            </svg>
            {isToday && todayDelta != null && todayDelta !== 0 && (
              <div className="absolute top-2 left-[4%] hidden @3xl:block">
                <Burst className="h-36 w-80 -rotate-6" fill={fell ? "var(--comic-red)" : "#fff"}>
                  <span data-amount className="text-display-xs font-black">
                    {fell ? "−" : "+"}{fmtVND(Math.abs(todayDelta))}
                  </span>
                  <span className="comic-lettering text-body-lg">
                    {todayFrom ? `since ${fmtDay(todayFrom).replace(/, \d+$/, "")}` : "today!"}
                  </span>
                </Burst>
              </div>
            )}
            <div
              className="pointer-events-none absolute w-max -translate-x-[56%] transition-[left,bottom] duration-150 ease-out motion-reduce:transition-none"
              style={{ left: `clamp(112px, ${((at + 0.5) / days.length) * 100}%, calc(100% - 92px))`, bottom: altitude }}
            >
              <div className="comic-fly">
                <CaptainOink width={196} worried={fell} />
              </div>
            </div>
          </div>
        ) : (
          <div className="relative grid place-items-center gap-3 p-6 text-center" style={{ minHeight: H }}>
            <CaptainOink width={196} worried={fell} />
            {message && <p className="comic-caption bg-white">{message}</p>}
          </div>
        )}
      </div>

      <div className="border-t-4 border-(--comic-line) bg-card px-4 pt-1 pb-5 sm:px-6">
        {(city || loading) && (
          <div className={cn(!city && "invisible")}>
            <input
              type="range"
              min={0}
              max={Math.max(0, last)}
              value={Math.max(0, at)}
              onChange={(e) => pick(Number(e.target.value))}
              aria-label="Fly to a day"
              aria-valuetext={isToday || !day ? "Today" : fmtDay(day.date)}
              className="comic-slider"
            />
            <div className="flex justify-between gap-3 text-body-sm">
              <span>{day ? fmtDay(days[0].date) : "\u00a0"}</span>
              <span>{day && fmtDay(days[last].date)}</span>
            </div>
          </div>
        )}
        {/* The burst needs the wide sky, so a narrow panel says the move here. */}
        {(loading || (todayDelta != null && todayDelta !== 0)) && (
          <p className={cn("mt-3 text-body font-semibold @3xl:hidden", (loading || !isToday) && "invisible", fell ? "text-destructive" : "text-accent-brand")}>
            <Amt>{fell ? "−" : "+"}{fmtVND(Math.abs(todayDelta ?? 0))}</Amt>{" "}
            {todayFrom ? `since ${fmtDay(todayFrom)}` : "today"}
          </p>
        )}
        <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,138px),1fr))] gap-2.5 @3xl:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
          <div className="comic-caption col-span-full grid place-items-center text-center @3xl:col-span-1">
            {isToday || !day ? "It’s made of..." : "It was made of..."}
          </div>
          {parts.map((p) => (
            <div key={p.label} className="border-[3px] border-(--comic-line) px-2 py-1.5 @md:px-3">
              <div className="text-body-sm">{p.label}</div>
              <div data-amount className="text-body font-bold whitespace-nowrap">{fmtVND(p.value)}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** An action burst with its words in the middle. */
export function Burst({ children, className, fill }: { children: React.ReactNode; className?: string; fill: string }) {
  return (
    <div className={cn("comic-burst relative grid shrink-0 place-items-center text-(--comic-ink)", className)}>
      <svg aria-hidden viewBox="0 0 200 120" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        <path d={`M${BURST}z`} fill={fill} stroke="var(--comic-ink)" strokeWidth={4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="relative flex flex-col items-center leading-tight">{children}</div>
    </div>
  );
}
