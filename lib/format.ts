/** VND formatting shared by server and client. */

import type { TermUnit } from "./types";

const TERM_SUFFIX: Record<TermUnit, string> = { day: "d", week: "wk", month: "mo", year: "yr" };

/** A deposit's term, short: "15mo", "30d", "2wk", "1yr". */
export function fmtTerm(n: number, unit: TermUnit = "month"): string {
  return `${n}${TERM_SUFFIX[unit]}`;
}

export function fmtVND(v: number): string {
  const neg = v < 0;
  const s = Math.abs(Math.round(v)).toLocaleString("de-DE");
  return `${neg ? "-" : ""}₫${s}`;
}

const CCY_SYMBOL: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", JPY: "¥" };

/** A whole amount in some other currency — "$100.000". Grouped with dots like every other
 *  figure in the app: the reader is Vietnamese, and switching separators per currency would
 *  make two numbers on one line disagree about what a dot means. */
export function fmtCcy(v: number, ccy: string): string {
  const s = Math.abs(Math.round(v)).toLocaleString("de-DE");
  const sign = v < 0 ? "-" : "";
  const sym = CCY_SYMBOL[ccy];
  return sym ? `${sign}${sym}${s}` : `${sign}${s} ${ccy}`;
}

/** Group a run of digits with dots, as VND is written: "1000000" → "1.000.000".
 *  Non-digits are dropped and leading zeros collapsed, so it's safe to feed raw input. */
export function groupDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** A holding's unit count. Never interpolate `quantity` straight into a template: it's a
 *  running total in doubles, so a value that should read 1264,35 can carry representation
 *  noise out to 17 significant digits. Trailing zeros are dropped, so whole share counts
 *  still read "2.000" rather than "2.000,00000000". */
export function fmtUnits(v: number): string {
  return v.toLocaleString("de-DE", { maximumFractionDigits: 8 });
}

/** Where the short forms step up a unit. Just below 1e9 and 1e6 on purpose: anything from
 *  999.5mil rounds to "1000mil" (a chart tick of 999,999,999.99 included), which should
 *  read "1bil"; likewise "1000k" should read "1mil". */
export const BIL_FROM = 999.5e6;
export const MIL_FROM = 999.5e3;

/** Axis-style short form: 40mil = 40 million VND, 1.2bil = 1.2 billion. */
export function fmtMil(v: number): string {
  if (v === 0) return "0";
  if (Math.abs(v) >= BIL_FROM) return `${+(v / 1e9).toFixed(1)}bil`;
  return `${Math.round(v / 1e6)}mil`;
}

/** Short VND for bars, legends and dense rows: ₫1.2bil, ₫372mil, ₫22mil. `fmtMil` above is
 *  the bare-axis form; this one carries the sign and the currency, which a legend needs and
 *  an axis tick does not. */
export function fmtMilVND(v: number): string {
  const abs = Math.abs(v);
  if (abs >= BIL_FROM) return `${v < 0 ? "−" : ""}₫${+(abs / 1e9).toFixed(1)}bil`;
  if (abs >= MIL_FROM) return `${v < 0 ? "−" : ""}₫${Math.round(abs / 1e6)}mil`;
  return `${v < 0 ? "−" : ""}₫${Math.round(abs / 1e3)}k`;
}

/** A signed VND figure in full, for a move rather than a balance: always +₫… or −₫…, never
 *  an unsigned one you have to read the colour of to interpret. */
export function fmtSigned(v: number): string {
  return `${v < 0 ? "−" : "+"}₫${Math.abs(Math.round(v)).toLocaleString("de-DE")}`;
}

export const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** "2026-05-06" → "May 6, 2026". Sliced, not parsed, so no timezone can move the day. */
export function fmtDay(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`;
}
