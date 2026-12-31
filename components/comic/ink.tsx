"use client";

import { lineY, ruleY } from "@tanstack/charts";
import { decorative } from "@tanstack/charts/mark/decorative";
import type { ChartCurve } from "@tanstack/charts";
import { BURST } from "@/components/comic/burst";

/**
 * How a chart is drawn in the comic-book look: flat colour, printed halftone, and a line
 * with a heavy ink outline that ends in a burst on the latest figure.
 *
 * Only paint. Each chart keeps its own data, scales, focus and tooltip, and every mark here is
 * `decorative`, so pointing at the chart still finds the marks the classic look has.
 */

/** The inks. Two of them change at night, so they live in `app/comic.css`. */
const INK = {
  value: "var(--comic-value)",
  gold: "var(--comic-gold)",
  gain: "#9fe870",
  loss: "#ff6a5e",
  violet: "#b69cff",
  funds: "var(--chart-1)",
  stocks: "var(--chart-2)",
  crypto: "var(--chart-3)",
  land: "var(--chart-4)",
  metal: "var(--chart-5)",
} as const;
export type Ink = keyof typeof INK;

/** Where the ground under a line isn't simply a tint of it: at night a yellow line stands on violet. */
const GROUND: Partial<Record<string, string>> = { value: "var(--comic-ground)" };

/** A flat colour with ink dots over it: a gain, a loss, a slice. */
export const halftone = (ink: Ink) => `url(#comic-ht-${ink})`;
/** The pale version, for the ground under a line. */
export const wash = (ink: Ink) => `url(#comic-wash-${ink})`;

/** The same two as CSS, for a legend swatch: an SVG pattern can't fill a `<span>`. */
export const swatch = (ink: Ink, pale = false): React.CSSProperties => ({
  background: pale ? `color-mix(in srgb, ${INK[ink]} 20%, var(--card))` : INK[ink],
  boxShadow: "0 0 0 2px var(--comic-line)",
});

/** The patterns and markers the charts point at. Once per page, from the root layout. */
export function InkDefs() {
  return (
    <svg aria-hidden width={0} height={0} className="absolute">
      <defs>
        {Object.entries(INK).map(([name, color]) => (
          <g key={name}>
            <pattern id={`comic-ht-${name}`} width={8} height={8} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width={8} height={8} style={{ fill: color }} />
              <circle cx={4} cy={4} r={1.7} fill="#0e0f0c" fillOpacity={0.3} />
            </pattern>
            <pattern id={`comic-wash-${name}`} width={8} height={8} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width={8} height={8} style={{ fill: `color-mix(in srgb, ${GROUND[name] ?? color} 20%, var(--card))` }} />
              <circle cx={4} cy={4} r={1.8} style={{ fill: `color-mix(in srgb, ${GROUND[name] ?? color} 55%, var(--card))` }} />
            </pattern>
          </g>
        ))}
        <marker id="comic-burst" viewBox="0 0 200 120" refX={100} refY={60} markerWidth={42} markerHeight={34} markerUnits="userSpaceOnUse" preserveAspectRatio="none" overflow="visible">
          <path d={`M${BURST}z`} fill="#ffd11a" stroke="#0e0f0c" strokeWidth={3} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </marker>
        <marker id="comic-stop" viewBox="-8 -8 16 16" markerWidth={16} markerHeight={16} markerUnits="userSpaceOnUse">
          <circle r={5} style={{ fill: "var(--card)", stroke: "var(--comic-line)" }} strokeWidth={3} />
        </marker>
      </defs>
    </svg>
  );
}

/** The most points a line can have and still get a dot on each. */
const STOPS_MAX = 16;

/**
 * One inked line: the outline, then the colour. `dashed` is for the figure a line is measured
 * against, and comes out as a row of pills. A solid line ends in a burst.
 */
export function inkLine<T extends { at: Date }>(
  rows: T[],
  y: (row: T) => number | null | undefined,
  ink: Ink,
  { dashed = false, curve }: { dashed?: boolean; curve?: ChartCurve } = {},
) {
  const line = { x: (r: T) => r.at, y, curve, strokeDasharray: dashed ? "11 11" : undefined };
  const kind = dashed ? "dash" : rows.length <= STOPS_MAX ? "stops" : "line";
  return [
    decorative(lineY(rows, { ...line, id: `ink-under-${kind}-${ink}`, stroke: "var(--comic-line)", strokeWidth: dashed ? 7 : 9 })),
    decorative(lineY(rows, { ...line, id: `ink-over-${kind}-${ink}`, stroke: INK[ink], strokeWidth: dashed ? 3 : 4 })),
  ];
}

/** The ground every line stands on. */
export const inkBase = () => decorative(ruleY([0], { id: "ink-base", stroke: "var(--comic-line)", strokeOpacity: 1, strokeWidth: 3 }));
