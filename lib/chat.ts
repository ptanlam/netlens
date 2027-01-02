/**
 * The chat's pure half: the figures the model answers from, what a message may hold, and how
 * its reply is checked. Safe to import from a client component. The database reads and the
 * model call are in `chat-run.ts`. Self-check: `node scripts/check-chat.mjs`.
 */
import { byCategory, cycleRange, spendByCycle, utilization } from "./cards";
import { fmtCcy, fmtSigned, fmtTerm, fmtUnits, fmtVND } from "./format";
import { fundCashAt, project, STATUS_LABELS, verdict, type GoalWorld } from "./goals";
import { netOf } from "./net-worth";
import { currentValue, debtOwed, isInstallment, isMatured, lastInstallment, isRevolving, maturityDate, maturityValue, netPrincipal, summarize } from "./savings";
import { monthlyCost, nextRenewal, spentToDate, summarize as summarizeSubs } from "./subscriptions";
import {
  BILLING_CYCLE_UNITS, CARD_CATEGORY_LABELS, GOAL_METRIC_LABELS, METAL_UNIT, METALS, TX_KIND_LABEL, txKind,
  type CardCategory, type CardCharge, type Debt, type Goal, type HoldingPnlPoint, type Instrument, type LivePayload,
  type PnlPoint, type Saving, type Subscription, type Tx,
} from "./types";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  /** Figures in a reply that aren't among the ones the app sent (`strayFigures`). */
  stray?: string[];
}

/** Longest question. */
export const MESSAGE_MAX = 1000;
/** How much of the conversation goes with a question: each one uses the daily allowance. */
const HISTORY_MAX = 10;
const REPLY_MAX = 4000;

/** The conversation as it may be sent, or null when it doesn't end in a question: it comes from a client. */
export function cleanChat(input: unknown): ChatMessage[] | null {
  if (!Array.isArray(input)) return null;
  const out: ChatMessage[] = [];
  for (const m of input.slice(-HISTORY_MAX) as (Partial<ChatMessage> | null)[]) {
    if (typeof m?.text !== "string" || (m.role !== "user" && m.role !== "assistant")) return null;
    const text = m.text.trim().slice(0, m.role === "user" ? MESSAGE_MAX : REPLY_MAX);
    if (text) out.push({ role: m.role, text });
  }
  return out.at(-1)?.role === "user" ? out : null;
}

/** Drops the Markdown the model adds anyway: the page shows plain text. */
export const cleanReply = (text: string) =>
  text.replace(/\*\*|`/g, "").replace(/^[ \t]*#+[ \t]+/gm, "").replace(/^([ \t]*)[*•][ \t]+/gm, "$1- ").trim();

const NUM = String.raw`\d+(?:[.,]\d+)*`;
/** ₫ and $ amounts, unit counts, amounts in words ("5 million", "5 triệu") and any dot-grouped
 *  number: wider than the summary's `splitAmounts`, since a reply can be in Vietnamese. */
const FIGURE = new RegExp(
  String.raw`([+−-]?(?:[₫$]\s?${NUM}(?:\s?(?:mil|bil|k|m|bn|million|billion)(?!\p{L}))?` +
  String.raw`|${NUM}\s?(?:₫|đ|vnd|usd|mil|bil|million|billion|triệu|tỷ|tỉ|nghìn)(?!\p{L})` +
  String.raw`|${NUM}(?=\s(?:units?|shares?|${METAL_UNIT})(?!\p{L}))|\d{1,3}(?:\.\d{3})+(?:,\d+)?))`, "iu");

/** Splits text around its figures: odd items are the ones "Hide amounts" covers. */
export const splitFigures = (text: string) => text.split(FIGURE);

const digits = (s: string) => s.replace(/\D/g, "");

/** The figures in a reply that are in none of `known` (the facts and your own questions): the
 *  model worked them out, rounded them or made them up, and the page says so. */
export function strayFigures(reply: string, known: string[]): string[] {
  const seen = new Set(known.flatMap((t) => t.match(new RegExp(NUM, "g")) ?? []).map(digits));
  const isKnown = (f: string) => {
    const bare = f.replace(/đ|vnd|usd/iu, "").trim();
    // "₫1.2bil" is a rounding even when a 12 appears somewhere, so words have to match as written.
    return /\p{L}/u.test(bare) ? known.some((t) => t.includes(bare)) : seen.has(digits(bare));
  };
  return [...new Set(splitFigures(reply).filter((f, i) => i % 2 && !isKnown(f)))];
}

export interface ChatData {
  world: GoalWorld;
  live: LivePayload;
  /** Today's move, from `buildLatest`. */
  point: PnlPoint | null;
  moves: HoldingPnlPoint | null;
  instruments: Instrument[];
  savings: Saving[];
  debts: Debt[];
  charges: CardCharge[];
  subscriptions: Subscription[];
  goals: Goal[];
  /** Newest first. */
  txs: Tx[];
  boughtByMonth: Record<string, number>;
}

const RECENT_TXS = 30;
const RECENT_MONTHS = 12;

/** Every figure the model may use, worked out by the same helpers the pages use and already
 *  formatted, so it only has to copy them. Your notes are left out. */
export function chatFacts(d: ChatData): string {
  const { world: w, live } = d;
  const at = new Date(w.nowMs);
  const pct = (v: number, of: number) => (of > 0 ? `${((v / of) * 100).toFixed(1)}%` : "n/a");
  const inst = new Map(d.instruments.map((i) => [i.name, i]));
  const goalName = new Map(d.goals.map((g) => [g.id, g.name]));
  const earmark = (id: number | null | undefined) => (id != null && goalName.has(id) ? `, set aside for the goal "${goalName.get(id)}"` : "");
  const section = (title: string, lines: string[]) => `## ${title}\n${lines.length ? lines.join("\n") : "None recorded."}`;

  const saved = summarize(d.savings, at);
  const owed = d.debts.map((x) => debtOwed(x, w.paymentsByDebt[x.id] ?? [], at, w.chargesByDebt?.[x.id] ?? []));
  const parts = {
    investments: live.portfolioTotal,
    savings: saved.currentValue,
    funds: w.funds.reduce((a, f) => a + fundCashAt(w.contributions[f.id] ?? [], at), 0),
    debts: owed.reduce((a, v) => a + v, 0),
  };
  const move = new Map(d.moves?.holdings.map((h) => [h.name, h.pnl]));
  const subs = summarizeSubs(d.subscriptions, w.today);
  const past = d.txs.filter((t) => t.date <= w.today);

  return [
    `Today is ${w.today}. Prices last updated: ${live.pricesAsOf ?? "never"} UTC.`,
    section("Net worth", [
      `Net worth: ${fmtVND(netOf(parts))}`,
      `= investments ${fmtVND(parts.investments)} + savings ${fmtVND(parts.savings)} + cash set aside for goals ${fmtVND(parts.funds)} - debts ${fmtVND(parts.debts)}`,
    ]),
    section("Investments", [
      `Total value ${fmtVND(live.portfolioTotal)}, net money put in ${fmtVND(live.investedTotal)}, gain ${fmtSigned(live.pnl)} (${pct(live.pnl, live.investedTotal)})`,
      ...(d.point ? [`Today's move: ${fmtSigned(d.point.pnl)}${d.point.baseline ? `, measured since the ${d.point.baseline} close` : ""}`] : []),
      ...live.allocation.map((a) => `Type ${a.type}: ${fmtVND(a.value)}, ${pct(a.value, live.portfolioTotal)} of investments`),
    ]),
    section("Holdings, largest first", live.portfolio.map((h) => {
      const i = inst.get(h.name);
      return `- ${h.name} (${[i?.symbol, h.type].filter(Boolean).join(", ")}): value ${fmtVND(h.value)} (${pct(h.value, live.portfolioTotal)} of investments)` +
        (h.live ? `, ${fmtUnits(i!.quantity!)} ${h.type === METALS ? METAL_UNIT : "units"} at ${fmtVND(i!.last_price!)}` : ", valued by hand") +
        `, net money put in ${fmtVND(h.cost)}, gain ${fmtSigned(h.pnl)} (${pct(h.pnl, h.cost)})` +
        (move.has(h.name) ? `, today ${fmtSigned(move.get(h.name)!)}` : "") + earmark(i?.goal_id);
    })),
    section(`Bought into investments per month (sales not subtracted), last ${RECENT_MONTHS} months with a buy`,
      Object.entries(d.boughtByMonth).filter(([m]) => m <= w.today.slice(0, 7)).sort(([a], [b]) => b.localeCompare(a))
        .slice(0, RECENT_MONTHS).map(([m, v]) => `${m}: ${fmtVND(v)}`)),
    section("Savings (term deposits), by maturity date", d.savings.length ? [
      `Total value today ${fmtVND(saved.currentValue)}, put in ${fmtVND(saved.principal)}, interest so far ${fmtVND(saved.interest)}, total at maturity ${fmtVND(saved.maturityValue)}`,
      ...d.savings.toSorted((a, b) => maturityDate(a).localeCompare(maturityDate(b))).map((s) => `- ${s.bank || "Deposit"}: value today ${fmtVND(currentValue(s, at))}, put in ${fmtVND(netPrincipal(s, at))}, ${s.rate}% a year, ` +
        `opened ${s.start_date} for ${fmtTerm(s.term_months, s.term_unit)}, ${isMatured(s, at) ? "ALREADY MATURED on" : "still running, matures"} ${maturityDate(s)}, ` +
        `worth ${fmtVND(maturityValue(s))} at maturity${s.auto_rollover ? ", renews itself" : ""}${earmark(s.goal_id)}`),
    ] : []),
    section("Debts and credit cards", d.debts.length ? [
      `Total owed ${fmtVND(parts.debts)}`,
      ...d.debts.map((x, n) => {
        const used = x.kind === "credit" && !isInstallment(x) ? utilization(owed[n], x.credit_limit) : null;
        const charges = d.charges.filter((c) => c.debt_id === x.id);
        const spend = x.kind === "credit" && charges.length ? spendByCycle(charges, x.statement_day, w.today, 2) : [];
        return `- ${x.lender || "Debt"} (${x.kind === "credit" ? isInstallment(x) ? "credit card, paid in installments" : "credit card" : "loan"}): owes ${fmtVND(owed[n])}, ${x.rate}% a year` +
          (isRevolving(x) ? "" : `, borrowed ${fmtVND(x.principal)} on ${x.start_date}, due by ${isInstallment(x) ? lastInstallment(x) : maturityDate(x)}`) +
          (x.monthly_payment ? `, monthly payment ${fmtVND(x.monthly_payment)}` : "") +
          (used != null ? `, limit ${fmtVND(x.credit_limit!)} (${(used * 100).toFixed(1)}% used)` : "") +
          spend.map((c, k) => `, ${k ? "this" : "last"} statement (${cycleRange(c)}) spent ${fmtVND(c.total)}`).join("");
      }),
      ...byCategory(d.charges.filter((c) => c.date.slice(0, 7) === w.today.slice(0, 7) && c.date <= w.today))
        .map((c) => `Card spending this calendar month, ${CARD_CATEGORY_LABELS[c.category as CardCategory] ?? c.category}: ${fmtVND(c.total)}`),
    ] : []),
    section("Bills and subscriptions (not part of net worth)", d.subscriptions.length ? [
      `${subs.active} active, ${fmtVND(subs.monthly)} a month, ${fmtVND(subs.yearly)} a year`,
      ...d.subscriptions.map((s) => `- ${s.name} (${s.category}): ${fmtVND(s.amount)} per ${BILLING_CYCLE_UNITS[s.cycle]}, ` +
        `${fmtVND(monthlyCost(s))} a month, next charge ${nextRenewal(s, w.today)}, ${fmtVND(spentToDate(s, w.today))} paid since ${s.start_date}`),
    ] : []),
    section("Goals", d.goals.map((g) => {
      const p = project(g, w);
      return `- ${g.name} (${GOAL_METRIC_LABELS[g.metric]}): ${STATUS_LABELS[p.status]}. ${verdict(g, p)}. Now ${fmtVND(p.current)}, target ${fmtVND(p.target)}` +
        (p.fx ? ` (${fmtCcy(p.fx.amount, p.fx.ccy)})` : "") + `, ${(p.progress * 100).toFixed(1)}% of the way, ${fmtVND(p.remaining)} left` +
        (g.target_date ? `, deadline ${g.target_date}` : ", no deadline") +
        (p.pace > 0 ? `, pace ${fmtVND(p.pace)} a month` : "") +
        (p.requiredPerMonth != null ? `, needs ${fmtVND(p.requiredPerMonth)} a month${p.requiredIsExtra ? " on top of the repayment schedule" : ""} to make the deadline` : "");
    })),
    section(`Latest investment transactions, newest first (${Math.min(RECENT_TXS, past.length)} of ${past.length})`,
      past.slice(0, RECENT_TXS).map((t) => `${t.date} ${TX_KIND_LABEL[txKind(t)]} ${t.instrument}: ` +
        [t.amount ? fmtVND(Math.abs(t.amount)) : "", t.quantity ? `${fmtUnits(txKind(t) === "bonus" ? t.quantity : Math.abs(t.quantity))} ${t.asset_type === METALS ? METAL_UNIT : "units"}` : ""]
          .filter(Boolean).join(", "))),
  ].join("\n\n");
}
