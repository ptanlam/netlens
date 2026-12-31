"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { say } from "@/components/comic/say";
import { summarizeMarket } from "@/app/actions";
import { Amt } from "@/components/amt";
import { fetchStatus, usePriceStatus } from "@/components/live-prices";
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

/** The market news since the last trading session, written by AI on your schedule. */
export function MarketSummaryCard({ summary, personaComplete }: { summary: MarketSummary | null; personaComplete: boolean }) {
  const [pending, setPending] = React.useState(false);
  // Not in a transition: one held open for the whole run would hold back every link you click.
  const run = async () => {
    setPending(true);
    try {
      const res = await summarizeMarket();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch {
      toast.error("Lost the connection. If it was still being written, it may not finish.");
    } finally {
      setPending(false);
      void fetchStatus();
    }
  };

  // Being written for the account: by this tab before you left the page, another device or the cron.
  const router = useRouter();
  const writing = usePriceStatus()?.summaryWriting ?? false;
  const busy = pending || writing;
  React.useEffect(() => void fetchStatus(), []);
  const wasWriting = React.useRef(false);
  React.useEffect(() => {
    if (wasWriting.current && !writing) router.refresh(); // done: show it
    wasWriting.current = writing;
    if (!writing) return;
    const id = setInterval(() => {
      if (!document.hidden) void fetchStatus();
    }, 5000);
    return () => clearInterval(id);
  }, [writing, router]);

  const [headline, ...points] = summary?.lines ?? [];

  return (
    <section className="ai-surface panel-body" aria-busy={busy}>
      <PanelHead
        title={
          <>
            <span aria-hidden className="ai-gradient mr-2 inline-grid size-7 place-items-center rounded-full align-middle text-primary-foreground">
              <Sparkles className="size-4" />
            </span>
            {summary ? `Market news since ${day(summary.since)}` : "Market news"}
          </>
        }
        info={say(
          "Written by an open-weight AI model from news headlines, read against your holdings, at the time set in Settings. It can be wrong: check the sources.",
          "Ticker’s notes come from an open-weight AI model. It reads the news headlines against your holdings, at the time set in Settings. Even Ticker can be wrong, so check the sources.",
        )}
        actions={
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={run}>
            {busy ? "Writing…" : summary ? "Rewrite" : "Summarize"}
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
          {say(
            "AI writes this at the time set in Settings: the news on stocks, bonds, crypto and gold, what it did to your holdings, and one next step. Press Summarize to have one now.",
            "Ticker’s warming up. At the time set in Settings, AI writes the news on stocks, bonds, crypto and gold, what it did to your holdings, and one next step. Can’t wait? Press Summarize to have one now.",
          )}{" "}
          <Link href="/settings/ai-summary" className="underline hover:text-foreground">
            {personaComplete ? "Review your persona" : "Answer a few questions first"}
          </Link>{" "}
          so the next step fits you.
        </p>
      )}
    </section>
  );
}
