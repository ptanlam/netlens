import * as React from "react";
import { Amt } from "@/components/amt";
import {
  CaptainOink, Compounder, Swipe, TerraPlot, TheDrip, TheLoan, Ticker,
} from "@/components/comic/cast";
import { budgetFills, categoryLabel, spentIn, type Budget, type ExpenseRow } from "@/lib/expenses";
import { fmtDay, fmtVND } from "@/lib/format";
import { monthYear, type GoalView } from "@/lib/goals";
import type { ForecastPoint } from "@/lib/forecast";
import { hasPrediction, type EstateRow } from "@/lib/realestate";
import { currentValue, isMatured, maturityDate, summarize } from "@/lib/savings";
import { daysUntil, nextRenewal, summarize as summarizeSubs } from "@/lib/subscriptions";
import { txKind, type Saving, type Subscription, type Tx } from "@/lib/types";
import type { Villains } from "@/lib/villains";

/**
 * The comic-book look's opening panel on each page but the dashboard: whoever looks after
 * that page, saying one or two things from its own figures. A page builds its scene on the
 * server and hands it to its view as `scene`, so the views never ask which look is on.
 *
 * What a character says has to be true of the rows below it, and never says buy or sell.
 */

type Tint = "cyan" | "green" | "yellow" | "violet" | "pink";

function Scene({ caption, tint, children }: { caption: string; tint: Tint; children: React.ReactNode }) {
  return (
    <section className="@container comic-frame comic-dots p-4 sm:p-5" style={{ backgroundColor: `var(--comic-${tint})` }}>
      <h2 className="comic-caption inline-block">{caption}</h2>
      <div className="mt-4 flex flex-col gap-5 @4xl:flex-row @4xl:gap-7">{children}</div>
    </section>
  );
}

function Speaker({ name, art, children }: { name: string; art: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-5 @xl:gap-7">
      <div className="flex w-[92px] shrink-0 flex-col items-center gap-1.5 text-center @xl:w-[148px] [&_svg]:h-auto">
        {art}
        <span className="comic-lettering text-body-lg leading-none">{name}</span>
      </div>
      <p data-tail="left" className="comic-speech max-w-[62ch] min-w-0 text-body text-pretty">{children}</p>
    </div>
  );
}

const vnd = (v: number) => <Amt className="font-semibold whitespace-nowrap">{fmtVND(v)}</Amt>;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const when = (days: number) => (days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);
const pct = (v: number) => `${Math.abs(v).toFixed(1)}%`;

export function InvestmentsScene({ holdings }: { holdings: { name: string; cost: number; pnl: number }[] }) {
  const cost = holdings.reduce((a, h) => a + h.cost, 0);
  const pnl = holdings.reduce((a, h) => a + h.pnl, 0);
  const ranked = holdings
    .filter((h) => h.cost > 0)
    .map((h) => ({ name: h.name, pct: (h.pnl / h.cost) * 100 }))
    .sort((a, b) => b.pct - a.pct);
  const best = ranked[0];
  const worst = ranked.at(-1);
  return (
    <Scene caption="High above the market..." tint="cyan">
      <Speaker name="Ticker" art={<Ticker width={148} up={pnl >= 0} />}>
        {cost <= 0 ? (
          "Nothing to watch yet. Add a holding and I’ll keep an eye on it."
        ) : (
          <>
            You’re {pnl >= 0 ? "up" : "down"} {vnd(Math.abs(pnl))} on what you put in, or {pct((pnl / cost) * 100)}.
            {best && best.pct > 0 && <> {best.name} is flying highest, up {pct(best.pct)}.</>}
            {worst && worst.pct < 0 && <> {worst.name} is lowest, down {pct(worst.pct)}.</>}
          </>
        )}
      </Speaker>
    </Scene>
  );
}

export function TransactionsScene({ txs, today }: { txs: Tx[]; today: string }) {
  const month = today.slice(0, 7);
  const mine = txs.filter((t) => t.date.startsWith(month) && t.date <= today);
  const buys = mine.filter((t) => txKind(t) === "buy");
  const dividends = mine.filter((t) => txKind(t) === "dividend");
  return (
    <Scene caption="From the captain’s log..." tint="yellow">
      <Speaker name="Captain Oink" art={<CaptainOink width={148} />}>
        {buys.length ? (
          <>You’ve put {vnd(buys.reduce((a, t) => a + t.amount, 0))} to work this month, in {count(buys.length, "buy")}.</>
        ) : (
          "No buys in the log this month."
        )}
        {dividends.length > 0 && <> Dividends brought in {vnd(-dividends.reduce((a, t) => a + t.amount, 0))}.</>}
      </Speaker>
    </Scene>
  );
}

export function RecurringScene({ active, perMonth, next }: {
  active: number;
  perMonth: number;
  /** What runs soonest, and in how many days. */
  next: { targets: string[]; days: number } | null;
}) {
  return (
    <Scene caption="Slow, steady, unstoppable..." tint="green">
      <Speaker name="The Compounder" art={<Compounder width={140} rings={Math.min(6, 2 + active)} />}>
        {active === 0 ? (
          "No rules running. Give me one and I’ll never miss a day."
        ) : (
          <>
            {count(active, "rule")} on patrol, moving about {vnd(Math.round(perMonth))} a month.
            {next && <> Next out {when(next.days)}: {next.targets.join(", ")}.</>}
          </>
        )}
      </Speaker>
    </Scene>
  );
}

export function SavingsScene({ savings, nowMs }: { savings: Saving[]; nowMs: number }) {
  const at = new Date(nowMs);
  const open = savings.filter((s) => !s.archived_date);
  const matured = open.filter((s) => isMatured(s, at));
  const next = open
    .filter((s) => !isMatured(s, at))
    .map((s) => ({ s, on: maturityDate(s) }))
    .sort((a, b) => a.on.localeCompare(b.on))[0];
  const start = next ? Date.parse(next.s.start_date) : 0;
  const along = next ? Math.min(1, Math.max(0, (nowMs - start) / (Date.parse(next.on) - start || 1))) : 1;
  return (
    <Scene caption="Every ring is time well spent..." tint="green">
      <Speaker name="The Compounder" art={<Compounder width={140} rings={open.length ? 2 + Math.round(along * 4) : 2} />}>
        {open.length === 0 ? (
          "No deposits yet. Give me one and some time."
        ) : (
          <>
            Your deposits have earned {vnd(Math.round(summarize(open, at).interest))} so far.
            {matured.length > 0 && (
              <> {matured.length === 1 ? `${matured[0].bank || "One deposit"} has` : `${matured.length} deposits have`} matured, worth{" "}
                {vnd(Math.round(matured.reduce((a, s) => a + currentValue(s, at), 0)))}.</>
            )}
            {next && <> {next.s.bank || "The next one"} is {Math.floor(along * 100)}% of the way there, and matures on {fmtDay(next.on)}.</>}
          </>
        )}
      </Speaker>
    </Scene>
  );
}

export function DebtsScene({ villains: { loan, card } }: { villains: Villains }) {
  if (!loan && !card)
    return (
      <Scene caption="All quiet in the city..." tint="violet">
        <Speaker name="Captain Oink" art={<CaptainOink width={148} />}>No open debts. Not a villain in sight.</Speaker>
      </Scene>
    );
  const left = loan && loan.borrowed > 0 ? Math.min(1, loan.owed / loan.borrowed) : 0;
  const share = card?.share ?? null;
  return (
    <Scene caption="Villains in town..." tint="violet">
      {loan && (
        <Speaker name="The Loan" art={<TheLoan width={136 * Math.sqrt(Math.max(0.15, left))} worried={left <= 0.25} />}>
          {vnd(loan.owed)} still to go.{" "}
          {loan.owed > loan.borrowed
            ? "And the interest keeps me growing."
            : left > 0.995 ? "You haven’t made a dent in me yet."
              : `You’ve paid off ${Math.round((1 - left) * 100)}% of me${left <= 0.25 ? ". I don’t feel so good." : " already. Hmph."}`}
        </Speaker>
      )}
      {card && (
        <Speaker name="Swipe" art={<Swipe width={112 + 36 * Math.min(1, share ?? 0)} red={(share ?? 0) >= 0.9} />}>
          {card.owed <= 0 ? (
            "My pockets are empty. Nothing owed on your cards."
          ) : (
            <>
              I’m carrying {vnd(card.owed)}
              {share != null && <>, {Math.round(share * 100)}% of your {vnd(card.limit)} limit</>}.
              {(share ?? 0) >= 0.9 && " Not much room left!"}
            </>
          )}
        </Speaker>
      )}
    </Scene>
  );
}

export function SubscriptionsScene({ subscriptions, today }: { subscriptions: Subscription[]; today: string }) {
  const { active, monthly, yearly } = summarizeSubs(subscriptions, today);
  const next = subscriptions
    .flatMap((s) => {
      const on = nextRenewal(s, today);
      return on ? [{ s, on }] : [];
    })
    .sort((a, b) => a.on.localeCompare(b.on))[0];
  return (
    <Scene caption="Drip... drip... drip..." tint="cyan">
      <Speaker name="The Drip" art={<TheDrip width={128} flow={active ? "drip" : "off"} />}>
        {active === 0 ? (
          "Zzz... Nobody’s left a tap running."
        ) : (
          <>
            Only {vnd(Math.round(monthly))} a month. That’s {vnd(Math.round(yearly))} a year, but who’s counting?
            {next && <> Next drop {when(daysUntil(next.on, today))}: {next.s.name}, {vnd(next.s.amount)}.</>}
          </>
        )}
      </Speaker>
    </Scene>
  );
}

export function ExpensesScene({ rows, budget, today }: { rows: ExpenseRow[]; budget: Budget; today: string }) {
  const month = today.slice(0, 7);
  const spent = spentIn(rows, month);
  const unpaid = spentIn(rows.filter((r) => r.unpaid), month);
  const fills = budgetFills(budget, rows, month);
  const total = fills.find((f) => f.category == null);
  const full = fills.filter((f) => f.category != null && f.status === "full");
  return (
    <Scene caption="Follow the money..." tint="yellow">
      <Speaker name="Captain Oink" art={<CaptainOink width={148} worried={fills.some((f) => f.status === "full")} />}>
        {spent === 0 ? (
          "Nothing spent this month. Write something down and I’ll keep count."
        ) : (
          <>
            This month comes to {vnd(spent)}{unpaid > 0 && <>, with {vnd(unpaid)} of it still to pay</>}.
            {total && (total.spent > total.limit
              ? <> That’s {vnd(total.spent - total.limit)} over your budget!</>
              : <> That leaves {vnd(total.limit - total.spent)} of your budget.</>)}
            {full.length > 0 && <> Full to the brim: {full.map((f) => categoryLabel(f.category!)).join(", ")}.</>}
          </>
        )}
      </Speaker>
    </Scene>
  );
}

export function GoalsScene({ goals }: { goals: GoalView[] }) {
  const open = goals.filter((g) => g.goal.archived === 0);
  const hit = open.filter((g) => g.proj.status === "hit").length;
  const onTrack = open.filter((g) => g.proj.status === "on_track").length;
  const behind = open.filter((g) => g.proj.status === "behind").length;
  const next = open
    .flatMap(({ goal, proj }) => (proj.status !== "hit" && proj.projectedDate ? [{ name: goal.name, on: proj.projectedDate }] : []))
    .sort((a, b) => a.on.localeCompare(b.on))[0];
  const tally = [
    hit && `${hit} reached`, onTrack && `${onTrack} on track`, behind && `${behind} behind`,
  ].filter(Boolean).join(", ");
  return (
    <Scene caption="At mission control..." tint="pink">
      <Speaker name="Captain Oink" art={<CaptainOink width={148} worried={behind > onTrack + hit} />}>
        {open.length === 0 ? (
          "No missions yet. Every hero needs one."
        ) : (
          <>
            {count(open.length, "mission")} on the board{tally && `: ${tally}`}.
            {next && <> At today’s pace, {next.name} lands first, in {monthYear(next.on)}.</>}
          </>
        )}
      </Speaker>
    </Scene>
  );
}

export function ForecastScene({ points }: { points: ForecastPoint[] }) {
  const now = points[0];
  const year = points.find((p) => p.i === 12);
  if (!now || !year) return null;
  const change = Math.round(year.net - now.net);
  return (
    <Scene caption="One year from now..." tint="yellow">
      <Speaker name="Captain Oink" art={<CaptainOink width={148} worried={change < 0} />}>
        {change === 0 ? (
          "Nothing’s on the move yet, so a year from now looks just like today."
        ) : (
          <>
            Keep this pace and we’ll be at {vnd(Math.round(year.net))} by {monthYear(year.date)},{" "}
            {vnd(Math.abs(change))} {change < 0 ? "lower" : "higher"} than today. That’s with investments standing still.
          </>
        )}
      </Speaker>
    </Scene>
  );
}

export function RealEstateScene({ rows }: { rows: EstateRow[] }) {
  const booked = rows.reduce((a, r) => a + r.booked, 0);
  const priced = rows.flatMap((r) => (r.valuation && hasPrediction(r.valuation) ? [{ booked: r.booked, mid: r.valuation.mid }] : []));
  const diff = Math.round(priced.reduce((a, r) => a + r.mid - r.booked, 0));
  return (
    <Scene caption="Down to earth..." tint="green">
      <Speaker name="Terra Plot" art={<TerraPlot width={128} awake={rows.length > 0} />}>
        {rows.length === 0 ? (
          "Zzz... Wake me when you own some land."
        ) : (
          <>
            I’m watching {count(rows.length, "plot")}, booked at {vnd(booked)}.{" "}
            {priced.length === 0
              ? "Add some comparable plots and I’ll tell you what the neighbours say."
              : diff === 0
                ? "The neighbours agree with that."
                : <>Going by the neighbours, that’s {vnd(Math.abs(diff))} too {diff > 0 ? "low" : "high"}.</>}
          </>
        )}
      </Speaker>
    </Scene>
  );
}
