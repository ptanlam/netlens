"use client";

import * as React from "react";
import Link from "next/link";
import { Amt } from "@/components/amt";
import { CaptainOink, Compounder, Jar, Swipe, TerraPlot, TheDrip, TheLoan, Ticker } from "@/components/comic/cast";
import { Skyline } from "@/components/comic/skyline";
import { FxNote } from "@/components/goal-strip";
import { ACTIONS } from "@/components/quick-actions";
import type { Stat } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { fmtVND } from "@/lib/format";
import { STATUS_LABELS, type GoalView } from "@/lib/goals";
import type { LivePayload } from "@/lib/types";
import type { Villains } from "@/lib/villains";
import { cn } from "@/lib/utils";

/**
 * The dashboard in the "Comic book" look (`lib/look.ts`): the same figures as the classic
 * one, told by the cast. Panels that already do their job (streak, portfolio chart, P&L
 * calendar, market summary) are the classic components, restyled by `app/comic.css`.
 */
export function ComicDashboard({
  skyline,
  kpis,
  goals,
  portfolio,
  villains,
  monthlyBar,
  marketUp,
  marketSummary,
  streak,
  portfolioChart,
  calendar,
}: {
  skyline: React.ComponentProps<typeof Skyline>;
  kpis: Stat[];
  goals: GoalView[];
  portfolio: LivePayload["portfolio"];
  villains: Villains | null;
  /** Your monthly commitment, the yardstick for what subscriptions cost; null with none. */
  monthlyBar: number | null;
  marketUp: boolean;
  marketSummary: React.ReactNode;
  streak: React.ReactNode;
  portfolioChart: React.ReactNode;
  calendar: React.ReactNode;
}) {
  // On a phone the issue opens on net worth, the news and the goals; the button under them
  // unfolds everything else, below it. A wide screen always shows the lot, in page order.
  const [unfolded, setUnfolded] = React.useState(false);
  const rest = cn("@max-2xl:order-2", !unfolded && "@max-2xl:hidden");

  return (
    <div className="@container"><div className="flex flex-col gap-3">
      <Skyline {...skyline} />

      <Strip className={rest}>
        {kpis.map((s, i) => (
          <Panel key={s.label} cut={i === 0 ? "start" : i === kpis.length - 1 ? "end" : "mid"} tint={(["cyan", "green", "yellow"] as const)[i % 3]}>
            <span className="comic-caption self-start">{s.label}</span>
            <div>
              <div
                data-amount={!s.unmask || undefined}
                className={cn("text-display-xs font-black whitespace-nowrap", s.tone === "gain" && "text-accent-brand", s.tone === "loss" && "text-destructive")}
              >
                {s.value}
              </div>
              <div data-amount={s.subAmount || undefined} className="text-body">{s.sub}</div>
            </div>
          </Panel>
        ))}
      </Strip>

      <Strip>
        <Panel cut="start" tint="cyan" className="@4xl:flex-[2.4]">
          <span className="comic-caption self-start">Meanwhile, Ticker is back from the market...</span>
          <div className="flex flex-col gap-5 @2xl:flex-row @2xl:items-center @4xl:pr-4">
            <Ticker width={168} up={marketUp} />
            <div className="comic-speech min-w-0 flex-1">{marketSummary}</div>
          </div>
        </Panel>
        <Panel cut="end" tint="yellow">
          <nav aria-label="Quick actions" className="grid flex-1 grid-cols-4 content-center gap-2.5 @4xl:grid-cols-2 @4xl:gap-3">
            {ACTIONS.map(({ href, label, icon: Icon }, i) => (
              <Link
                key={label}
                href={href}
                className="comic-key comic-lettering flex min-h-20 flex-col items-center justify-center gap-1.5 text-body @2xl:text-body-lg @4xl:min-h-24"
                style={{ background: ["#9fe870", "#7bd9ff", "#ffc091", "#fff"][i] }}
              >
                <Icon className="size-7" strokeWidth={3} />
                {label}
              </Link>
            ))}
          </nav>
        </Panel>
      </Strip>

      <div className="contents @4xl:grid @4xl:grid-cols-[1.35fr_1fr] @4xl:gap-3">
        <div className={cn("grid min-w-0", rest)}>{streak}</div>
        <Goals goals={goals} />
      </div>

      <Button
        size="lg"
        aria-expanded={unfolded}
        onClick={() => setUnfolded(!unfolded)}
        className="order-1 mb-1 @2xl:hidden"
      >
        {unfolded ? "Fold it away" : "Turn the page"}
      </Button>

      <Strip className={rest}>
        {villains && <VillainWatch villains={villains} monthlyBar={monthlyBar} />}
        <Land portfolio={portfolio} />
      </Strip>

      <div className={rest}>{portfolioChart}</div>
      <div className={rest}>{calendar}</div>
    </div></div>
  );
}

/** A row of panels whose edges slant into each other once there's room for them side by side. */
const Strip = ({ className, children }: { className?: string; children: React.ReactNode }) => (
  <div className={cn("flex flex-col gap-3 @4xl:flex-row @4xl:gap-0", className)}>{children}</div>
);

function Panel({
  cut,
  tint,
  className,
  children,
}: {
  /** Where the panel sits in its strip: which of its sides slant. */
  cut: "start" | "mid" | "end";
  tint: "cyan" | "green" | "yellow" | "violet";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section data-cut={cut} className={cn("comic-panel min-w-0 flex-1", className)}>
      <div className="comic-panel-in comic-dots flex h-full flex-col gap-3" style={{ backgroundColor: `var(--comic-${tint})` }}>
        {children}
      </div>
    </section>
  );
}

function GoalArt({ goal, proj }: GoalView) {
  switch (goal.metric) {
    case "savings":
      return <Compounder width={92} rings={2 + Math.round(proj.progress * 4)} />;
    case "debts":
      // By area, so a loan 60% repaid is a villain 60% smaller.
      return <TheLoan width={92 * Math.sqrt(Math.max(0.15, 1 - proj.progress))} worried={proj.progress >= 0.75} />;
    case "investments":
      return <Ticker width={80} up={proj.status !== "behind"} />;
    case "net_worth":
      return <CaptainOink width={96} worried={proj.status === "behind"} />;
    case "fund":
      return goal.down_payment_pct != null ? <TerraPlot width={76} awake /> : <Jar width={54} progress={proj.progress} />;
  }
}

function Goals({ goals }: { goals: GoalView[] }) {
  return (
    <section className="comic-frame comic-dots flex flex-col gap-4 p-5" style={{ backgroundColor: "var(--comic-pink)" }}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="comic-lettering text-display-xs">Goals</h2>
        <Link href="/goals" className="text-body underline underline-offset-4">
          {goals.length ? "Manage" : "Set one"}
        </Link>
      </div>
      {goals.length === 0 && <p className="text-body">No goals yet. Every hero needs a mission.</p>}
      <div className="flex flex-1 flex-col justify-around gap-4">
        {goals.map(({ goal, proj }) => {
          const pct = Math.round(proj.progress * 100);
          return (
            <Link key={goal.id} href="/goals" className="group flex items-center gap-3">
              <span className="flex w-24 shrink-0 justify-center"><GoalArt goal={goal} proj={proj} /></span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="comic-lettering min-w-0 truncate text-body-lg group-hover:underline">{goal.name}</span>
                  <span className="text-body-sm">{pct}%, {STATUS_LABELS[proj.status].toLowerCase()}</span>
                </span>
                <span className="block h-5 border-[3px] border-(--comic-line) bg-card">
                  <span
                    className="comic-hatch block h-full"
                    style={{ width: `${pct}%`, backgroundColor: goal.metric === "debts" ? "var(--comic-red)" : proj.status === "behind" ? "#ffd11a" : "#9fe870" }}
                  />
                </span>
                <span className="block text-body-sm">
                  {goal.metric === "debts" ? (
                    <><Amt>{fmtVND(proj.current)}</Amt> left{proj.target > 0 && <>, aiming for <Amt>{fmtVND(proj.target)}</Amt></>}</>
                  ) : (
                    <><Amt>{fmtVND(proj.current)}</Amt> of <Amt>{fmtVND(proj.target)}</Amt></>
                  )}
                </span>
                {proj.fx && <FxNote fx={proj.fx} />}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function VillainWatch({ villains: { loan, card, subs }, monthlyBar }: { villains: Villains; monthlyBar: number | null }) {
  const left = loan && loan.borrowed > 0 ? Math.min(1, loan.owed / loan.borrowed) : 0;
  const share = card?.share ?? null;
  // A year of plans costing a month of your commitment is where the tap starts to run.
  const heavy = monthlyBar != null && monthlyBar > 0 && subs.yearly >= monthlyBar;
  return (
    <Panel cut="start" tint="violet" className="@4xl:flex-[2.6]">
      <h2 className="comic-lettering text-display-xs">Villain watch</h2>
      <div className="grid flex-1 grid-cols-1 items-end gap-x-5 gap-y-6 @xl:grid-cols-[repeat(auto-fit,minmax(170px,1fr))] @4xl:pr-6">
        {loan && (
          <Villain
            href="/debts"
            art={<TheLoan width={150 * Math.sqrt(Math.max(0.15, left))} worried={left <= 0.25} />}
            name="The Loan"
            amount={loan.owed}
          >
            {/* Interest can leave more owed than borrowed, and that isn't "0% repaid". */}
            {loan.owed > loan.borrowed
              ? "Still growing with interest."
              : left > 0.995 ? "Nothing repaid yet, so he’s full size." : `${Math.round((1 - left) * 100)}% repaid, so he’s that much smaller.`}
          </Villain>
        )}
        {card && (
          <Villain
            href="/debts"
            art={<Swipe width={128 + 40 * Math.min(1, share ?? 0)} red={(share ?? 0) >= 0.9} />}
            name="Swipe"
            amount={card.owed}
          >
            {share == null ? "On your credit cards." : <>{Math.round(share * 100)}% of your <Amt>{fmtVND(card.limit)}</Amt> limit.</>}
          </Villain>
        )}
        <Villain
          href="/subscriptions"
          art={<TheDrip width={132} flow={subs.active === 0 ? "off" : heavy ? "stream" : "drip"} />}
          name="The Drip"
          amount={subs.active ? subs.monthly : null}
          unit="/month"
        >
          {subs.active === 0 ? (
            "Shut off. No subscriptions running."
          ) : (
            <>
              {subs.active} subscription{subs.active > 1 && "s"}, <Amt>{fmtVND(subs.yearly)}</Amt> a year
              {heavy && ". That’s more than a month of your commitment"}.
            </>
          )}
        </Villain>
      </div>
    </Panel>
  );
}

function Villain({ href, art, name, amount, unit, children }: {
  href: string;
  art: React.ReactNode;
  name: string;
  amount: number | null;
  unit?: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className="group grid h-full grid-cols-[116px_1fr] grid-rows-[1fr_auto_auto_1fr] items-center gap-x-4 @xl:flex @xl:flex-col @xl:items-start">
      <span className="row-span-4 flex items-end justify-center @xl:h-32 @xl:justify-start [&_svg]:h-auto">{art}</span>
      <span className="comic-lettering self-end @xl:mt-2 @xl:self-auto text-body-lg group-hover:underline">{name}</span>
      {amount != null && (
        <span className="text-body font-bold whitespace-nowrap"><Amt>{fmtVND(amount)}</Amt>{unit}</span>
      )}
      <span className="self-start text-body-sm text-pretty">{children}</span>
    </Link>
  );
}

function Land({ portfolio }: { portfolio: LivePayload["portfolio"] }) {
  const plots = portfolio.filter((p) => p.type === "Real Estate");
  return (
    <Panel cut="end" tint="yellow">
      <div className="flex flex-1 flex-col items-center justify-between gap-2 text-center">
        <TerraPlot width={136} awake={plots.length > 0} />
        <div>
          <h2 className="comic-lettering text-body-lg">{plots.length ? "Terra Plot is on watch" : "Terra Plot is napping"}</h2>
          <p className="text-body-sm">
            {plots.length ? (
              <>{plots.length} plot{plots.length > 1 && "s"}, booked at <Amt>{fmtVND(plots.reduce((a, p) => a + p.value, 0))}</Amt></>
            ) : (
              "No land to look after yet."
            )}
          </p>
        </div>
        <Button variant="outline" nativeButton={false} render={<Link href={plots.length ? "/real-estate" : "/investments"} />}>
          {plots.length ? "Visit the land" : "Add a plot"}
        </Button>
      </div>
    </Panel>
  );
}
