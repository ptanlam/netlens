"use client";

import * as React from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { summarizeMarket } from "@/app/actions";
import { Amt } from "@/components/amt";
import { PanelHead } from "@/components/panel-head";
import { Button } from "@/components/ui/button";
import { fmtSigned, MONTHS } from "@/lib/format";
import { splitAmounts, splitLabel, type MarketSummary } from "@/lib/market-summary";
import { cn } from "@/lib/utils";

/** "2026-12-25" → "25 Dec". */
const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** The app's timezone, not the browser's, so the server and the client render the same text. */
const writtenAt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

/** A line of the note, its ₫ figures wrapped so "Hide amounts" covers them too. */
function Prose({ children }: { children: string }) {
  return splitAmounts(children).map((part, i) => (i % 2 ? <Amt key={i}>{part}</Amt> : part));
}

/** The market news since the last trading session, written by AI after each close. */
export function MarketSummaryCard({ summary, personaComplete }: { summary: MarketSummary | null; personaComplete: boolean }) {
  const [pending, startTransition] = React.useTransition();
  const run = () =>
    startTransition(async () => {
      const res = await summarizeMarket();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    });

  const [headline, ...points] = summary?.lines ?? [];

  return (
    <section className="ai-surface panel-body" aria-busy={pending}>
      <PanelHead
        title={
          <>
            <span aria-hidden className="ai-gradient mr-2 inline-grid size-7 place-items-center rounded-full align-middle text-primary-foreground">
              <Sparkles className="size-4" />
            </span>
            {summary ? `Market news since ${day(summary.since)}` : "Market news"}
          </>
        }
        info="Written by an open-weight AI model from news headlines, read against your holdings, after each trading day's close. It can be wrong: check the sources."
        actions={
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={run}>
            {pending ? "Writing…" : summary ? "Rewrite" : "Summarize"}
          </Button>
        }
      />

      {summary ? (
        <>
          <p className="mt-3 max-w-[860px] text-body font-semibold"><Prose>{headline}</Prose></p>
          <ul className="mt-2 max-w-[860px] list-disc space-y-1.5 pl-5 text-body-sm">
            {points.map((p, i) => {
              const [label, rest] = splitLabel(p);
              return (
                <li key={i}>
                  {label && <span className="font-semibold">{label}: </span>}
                  <Prose>{rest}</Prose>
                </li>
              );
            })}
          </ul>

          {summary.pct != null && (
            <div className="mt-3 flex flex-wrap items-baseline gap-x-2 text-body-sm">
              <span className="text-muted-foreground">Your market-priced holdings:</span>
              <span data-amount className={cn("font-semibold tabular-nums", summary.pnl >= 0 ? "text-accent-brand" : "text-destructive")}>
                {fmtSigned(summary.pnl)}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {summary.pct >= 0 ? "+" : "−"}{Math.abs(summary.pct).toFixed(2)}%
              </span>
            </div>
          )}

          {summary.next && (
            <div className="mt-4 max-w-[860px] rounded-xl bg-pane px-4 py-3 text-body-sm">
              <div className="font-semibold">Next step</div>
              <p className="mt-0.5"><Prose>{summary.next}</Prose></p>
              {!personaComplete && (
                <p className="mt-1 text-caption text-muted-foreground">
                  <Link href="/settings/ai-summary" className="underline hover:text-foreground">Answer a few questions</Link>{" "}
                  to have this fitted to you.
                </p>
              )}
            </div>
          )}

          {summary.sources.length > 0 && (
            <details className="mt-4 max-w-[860px] text-caption text-muted-foreground">
              <summary className="w-fit cursor-pointer hover:text-foreground">Sources ({summary.sources.length})</summary>
              <ul className="mt-1.5 space-y-1">
                {summary.sources.map((s) => (
                  <li key={s.url} className="truncate">
                    <a href={s.url} target="_blank" rel="noreferrer" className="underline hover:text-foreground">{s.title}</a>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="mt-2 text-caption text-muted-foreground">
            Written by AI on {writtenAt.format(new Date(summary.at))}. Not financial advice.
          </p>
        </>
      ) : (
        <p className="mt-3 max-w-[760px] text-body-sm text-muted-foreground">
          AI writes this after each trading day&apos;s close: the news on stocks, bonds,
          crypto and gold, what it did to your holdings, and one next step. Press Summarize to have one now.{" "}
          <Link href="/settings/ai-summary" className="underline hover:text-foreground">
            {personaComplete ? "Review your persona" : "Answer a few questions first"}
          </Link>{" "}
          so the next step fits you.
        </p>
      )}
    </section>
  );
}
