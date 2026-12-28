/**
 * The market summary's pure half: how your holdings moved since the last session, when the daily one is
 * due, and how the model's reply is read. Safe to import from a client component. The database
 * reads and the model call are in `market-summary-run.ts`.
 * Self-check: `node scripts/check-market-summary.mjs`.
 */
import type { HoldingPnlPoint } from "./types";

export interface MarketSummary {
  /** When it was written, ISO with the Z. */
  at: string;
  /** The session whose close everything is measured from (YYYY-MM-DD). */
  since: string;
  /** The market-priced holdings' move over that window. `pct` is null with nothing to divide by. */
  pnl: number;
  pct: number | null;
  /** The first line is the headline, the rest one market each, opening with its name. */
  lines: string[];
  /** The one suggested next step. Null when the reply didn't carry one. */
  next: string | null;
  sources: { url: string; title: string }[];
}

export interface HoldingMove {
  name: string;
  type: string;
  value: number;
  pnl: number;
  pct: number | null;
}

/** When the summary is written by itself: "trading" = days the stock market is open. */
export const SUMMARY_DAYS = ["trading", "daily", "off"] as const;
export interface SummarySchedule {
  days: (typeof SUMMARY_DAYS)[number];
  /** HH:MM in Vietnam. Kept while off, so turning it back on restores it. */
  time: string;
}

/** 15:30: HOSE's closing auction ends at 14:45, and this leaves the delayed quotes time to catch up. */
export const DEFAULT_SUMMARY_SCHEDULE: SummarySchedule = { days: "trading", time: "15:30" };

/** A schedule from the form or `meta`, or null when it isn't one. */
export function parseSummarySchedule(v: unknown): SummarySchedule | null {
  const { days, time } = (v ?? {}) as Partial<Record<keyof SummarySchedule, unknown>>;
  const known = SUMMARY_DAYS.find((d) => d === days);
  return known && typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? { days: known, time } : null;
}

/** When HOSE's closing auction ends. */
const HOSE_CLOSE = "14:45";

/** Whether to wait for a stock close dated today, which is what skips holidays. Before the
 *  market closes there may be none yet, so an earlier time only skips weekends. */
export const needsClose = (s: SummarySchedule) => s.days === "trading" && s.time >= HOSE_CLOSE;

/** An instant on a day in Vietnam. No daylight saving there, so the offset is fixed. */
const instant = (day: string, time: string) => Date.parse(`${day}T${time}:00+07:00`);

/** From when news counts: HOSE's close on the session everything is measured from. */
export const sessionClose = (date: string) => instant(date, HOSE_CLOSE);

const RETRY_MS = 3600 * 1000;

/**
 * Whether the scheduled summary should be written now: from its time until midnight, unless one
 * was already written since that time. A failed attempt waits an hour, since each one uses the
 * daily allowance. Whether today has a stock close yet (`needsClose`) is the caller's to check,
 * because that takes another query.
 */
export function summaryDue(now: number, today: string, schedule: SummarySchedule, writtenAt: string | null, triedAt: string | null): boolean {
  if (schedule.days === "off") return false;
  if (schedule.days === "trading" && [0, 6].includes(new Date(today).getUTCDay())) return false;
  const from = instant(today, schedule.time);
  if (now < from) return false;
  if (writtenAt && Date.parse(writtenAt) >= from) return false;
  // An attempt from before that time belongs to an earlier schedule, so it holds nothing back.
  const tried = triedAt ? Date.parse(triedAt) : 0;
  return tried < from || now - tried >= RETRY_MS;
}

const percent = (pnl: number, base: number) => (base > 0 ? Math.round((pnl / base) * 10000) / 100 : null);

/**
 * Each holding's move after `since`, summed from the daily breakdown, so money you added or
 * took out isn't read as a gain or a loss. A holding's base is the larger of what it was worth
 * at that close and what it's worth now less the move: the second covers one bought since.
 */
export function movesSince(points: HoldingPnlPoint[], since: string): { moves: HoldingMove[]; pnl: number; pct: number | null } {
  const before = new Map((points.findLast((p) => p.date <= since)?.holdings ?? []).map((h) => [h.name, h]));
  const now = new Map((points.at(-1)?.holdings ?? []).map((h) => [h.name, h]));
  const pnl = new Map<string, number>();
  const types = new Map<string, string>();
  for (const p of points)
    for (const h of p.holdings) {
      if (p.date <= since) continue;
      types.set(h.name, h.type);
      pnl.set(h.name, (pnl.get(h.name) ?? 0) + h.pnl);
    }
  let base = 0;
  const moves = [...pnl].map(([name, move]) => {
    const value = now.get(name)?.value ?? 0;
    const b = Math.max(before.get(name)?.value ?? 0, value - move);
    base += b;
    return { name, type: types.get(name)!, value, pnl: move, pct: percent(move, b) };
  });
  moves.sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl));
  const total = moves.reduce((a, m) => a + m.pnl, 0);
  return { moves, pnl: total, pct: percent(total, base) };
}

/** Takes the story ids the model cites ("[3]", "[3, 7]", or its habitual "【3】") out of its
 *  reply, and lists each once in the order cited. */
export function takeRefs(text: string): { text: string; refs: number[] } {
  const refs = new Set<number>();
  const clean = text.replace(/[ \t]*[[【](\d+(?:\s*,\s*\d+)*)(?:†[^\]】]*)?[\]】]/g, (_, ids: string) => {
    for (const id of ids.split(",")) refs.add(Number(id));
    return "";
  });
  return { text: clean, refs: [...refs] };
}

/** The model's plain-text reply as lines, with the "Next step:" one taken out. Markdown it adds
 *  anyway (bullets, bold, headings) is dropped, since the card draws its own. */
export function parseReply(text: string): { lines: string[]; next: string | null } {
  const lines = text
    .split("\n")
    .map((l) => l.replaceAll("**", "").replace(/^\s*(?:[-*•]|#+)\s+/, "").trim())
    .filter(Boolean);
  const i = lines.findIndex((l) => /^next step:/i.test(l));
  if (i < 0) return { lines, next: null };
  return { lines: lines.slice(0, i), next: lines.slice(i).join(" ").replace(/^next step:\s*/i, "") || null };
}

/** "Crypto: Bitcoin fell…" as its label and the rest; no label when the line doesn't open with one. */
export function splitLabel(line: string): [label: string | null, rest: string] {
  const m = /^([\p{L}][\p{L} &/-]{1,28}):\s+(.+)$/u.exec(line);
  return m ? [m[1], m[2]] : [null, line];
}

/** Splits prose around its ₫ figures: odd items are the amounts, for "Hide amounts". */
export function splitAmounts(line: string): string[] {
  return line.split(/([+−-]?₫\s?\d+(?:[.,]\d+)*(?:\s?(?:mil|bil|k|m|bn|million|billion)\b)?)/i);
}
