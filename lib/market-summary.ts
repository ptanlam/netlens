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

/** 15:30 in Vietnam: HOSE's closing auction ends at 14:45, and this leaves the delayed quotes
 *  time to catch up. No daylight saving there, so the offset is fixed. */
const closeOf = (today: string) => Date.parse(`${today}T15:30:00+07:00`);

/** From when news counts: HOSE's close on the session everything is measured from. */
export const sessionClose = (date: string) => Date.parse(`${date}T14:45:00+07:00`);

const RETRY_MS = 3600 * 1000;

/**
 * Whether the daily summary should be written now: after the close, unless one was already
 * written since. A failed attempt waits an hour, since each one uses the daily allowance. Whether the
 * market traded today is the caller's to check, because that takes another query.
 */
export function summaryDue(now: number, today: string, writtenAt: string | null, triedAt: string | null): boolean {
  const close = closeOf(today);
  if (now < close) return false;
  if (writtenAt && Date.parse(writtenAt) >= close) return false;
  return !triedAt || now - Date.parse(triedAt) >= RETRY_MS;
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
