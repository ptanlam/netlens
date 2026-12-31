"use client";

import * as React from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, ArrowRight, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Collapsible } from "@animate-ui/react/primitives/base-ui/collapsible";
import { say } from "@/components/comic/say";
import type { FundOption, Instrument, LivePayload } from "@/lib/types";
import { deleteHolding, setHoldingArchived } from "@/app/actions";
import { fmtUnits, fmtVND } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { AddHoldingDialog, AdjustQuantityDialog, EditHoldingDialog } from "@/components/add-holding-dialog";
import { AddTxDialog } from "@/components/add-tx-dialog";
import { type InstrumentOption } from "@/components/tx-form";
import { SummaryCards, type Stat } from "@/components/stat-card";
import { AllocationCard, HoldingsListCard, typeColor } from "@/components/portfolio-panels";
import { usePnlHistory } from "@/components/use-pnl-history";
import { PageHeader } from "@/components/page-header";
import { EntityAvatar } from "@/components/entity-avatar";
import { instrumentLogo } from "@/lib/logos";
import { cn } from "@/lib/utils";
import { estateHref, predictionDelta, type PredictedHolding } from "@/lib/realestate";
import { Amt } from "@/components/amt";

export interface HoldingView {
  inst: Instrument;
  value: number;
  cost: number;
  pnl: number;
  live: boolean;
}

function DeleteHoldingButton({ name }: { name: string }) {
  const [pending, startTransition] = React.useTransition();
  return (
    <IconTooltip label="Delete holding">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Delete holding"
        disabled={pending}
        onClick={() => {
          if (!confirm(`Delete the holding "${name}"? Only works if it has no transactions or rules.`)) return;
          startTransition(async () => {
            const res = await deleteHolding(name);
            if (res.ok) toast.success(res.message);
            else toast.error(res.message);
          });
        }}
      >
        <Trash2 className="size-3.5 text-destructive" />
      </Button>
    </IconTooltip>
  );
}

function ArchiveHoldingButton({ name, archived }: { name: string; archived: boolean }) {
  const [pending, startTransition] = React.useTransition();
  return (
    <IconTooltip label={archived ? "Restore to active holdings" : "Archive — hides it, keeps its history"}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={archived ? "Restore holding" : "Archive holding"}
        disabled={pending}
        onClick={() => {
          startTransition(async () => {
            const res = await setHoldingArchived(name, !archived);
            if (res.ok) toast.success(res.message);
            else toast.error(res.message);
          });
        }}
      >
        {archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5 text-muted-foreground" />}
      </Button>
    </IconTooltip>
  );
}

/** Shown on a holding you've sold out of but not yet filed away. Archiving is what stops
 *  it being quoted on every tick and backfilled every twelve hours (`isDormant` in
 *  lib/db.ts) — zero units already keep it off the dashboard, so nothing else says so. */
function SoldOutPrompt({ name }: { name: string }) {
  const [pending, startTransition] = React.useTransition();
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-pane-sunk px-3 py-2 text-caption text-muted-foreground">
      <span>Sold out — no units left. Its transactions and P&amp;L history are kept either way.</span>
      <button
        type="button"
        className="font-semibold text-accent-brand hover:underline disabled:opacity-60"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const res = await setHoldingArchived(name, true);
            if (res.ok) toast.success(res.message);
            else toast.error(res.message);
          })
        }
      >
        {pending ? "Archiving…" : "Archive it"}
      </button>
    </div>
  );
}

function HoldingRow({
  holding, txCount, sourceKeys, funds,
}: { holding: HoldingView; txCount: number; sourceKeys: string[]; funds: FundOption[] }) {
  const [open, setOpen] = React.useState(false);
  const { inst, value, pnl, cost, live } = holding;
  const earmarked = inst.goal_id != null ? funds.find((f) => f.id === inst.goal_id) : undefined;
  // A percentage only means something against real money put in. Once a holding is sold
  // out its net cost goes negative (you took out more than you put in), so the ratio is
  // nonsense — show just the absolute realised P&L there.
  const pnlPct = cost > 0 ? (pnl / cost) * 100 : null;
  const usesFallback = inst.price_source !== "manual" && !live;
  // Exactly zero units — sold out. Null is a different thing (units unknown: a fund
  // awaiting confirmation, or a manually-valued holding), and must not be flagged.
  const soldOut = inst.quantity === 0 && inst.archived !== 1;
  // Land has its own page — location, comps, the prediction, booked values.
  const estate = inst.asset_type === "Real Estate" ? estateHref(inst.name) : null;

  return (
    // Collapsible for the unfold animation only. The header stays a div that toggles it, not
    // a Collapsible.Trigger: it holds the Valuation link, and a link can't sit in a <button>.
    <Collapsible.Root open={open} onOpenChange={setOpen} className="border-t border-divider-soft first:border-t-0">
      <div
        onClick={() => setOpen((o) => !o)}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen((o) => !o); } }}
        className="flex cursor-pointer items-center justify-between gap-3 px-[18px] py-3.5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={cn("inline-block font-mono text-caption text-faint transition-transform", open && "rotate-90")}>▸</span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <EntityAvatar name={inst.name} color={typeColor(inst.asset_type)} logo={instrumentLogo(inst)} />
              <span className="truncate text-body-sm font-semibold">{inst.name}</span>
              {/* The group heading above already names the type; a phone has no room to repeat it. */}
              <Badge variant="tag" className="max-sm:hidden">{inst.asset_type}</Badge>
              {estate && (
                // Inside the row's own toggle, so it must not also open the row.
                <Link
                  href={estate}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-caption font-semibold text-accent-brand hover:underline"
                >
                  Valuation
                  <ArrowRight className="size-3" />
                </Link>
              )}
              {earmarked && <Badge variant="tag">For {earmarked.name}</Badge>}
              {live && !soldOut && <Badge variant="accent">live</Badge>}
              {soldOut && <Badge variant="secondary">sold out</Badge>}
              {usesFallback && (
                <Badge variant="warning" title={`No live price from ${inst.price_source} — showing the fallback value.`}>
                  fallback
                </Badge>
              )}
            </div>
            <div className="mt-1 font-mono text-caption text-faint tabular-nums">
              {inst.quantity != null && inst.last_price != null
                ? <Amt>{fmtUnits(inst.quantity)} × {inst.last_price.toLocaleString("de-DE")}</Amt>
                : "manual value"}
              {" · "}{txCount} tx{txCount === 1 ? "" : "s"}
            </div>
          </div>
        </div>
        <div className="shrink-0 text-right whitespace-nowrap">
          <div data-amount className="font-mono text-body-sm tabular-nums">{fmtVND(value)}</div>
          <div className={cn("mt-1 font-mono text-caption tabular-nums", pnl >= 0 ? "text-accent-brand" : "text-destructive")}>
            <Amt>{pnl >= 0 ? "+" : ""}{fmtVND(pnl)}</Amt>{pnlPct != null && ` (${pnl >= 0 ? "+" : ""}${pnlPct.toFixed(1)}%)`}
          </div>
        </div>
      </div>

      <Collapsible.Panel>
        <div className="border-t border-divider-soft bg-pane-sunk px-[18px] py-4 pl-[41px]">
          {soldOut && <SoldOutPrompt name={inst.name} />}
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
            <span>Source: {inst.price_source}</span>
            {inst.symbol && <span>Symbol: {inst.symbol}</span>}
            <span>Cost: <Amt>{fmtVND(cost)}</Amt></span>
            <div className="ml-auto flex items-center gap-1">
              <AdjustQuantityDialog holding={inst} />
              <EditHoldingDialog holding={inst} sources={sourceKeys} funds={funds} />
              <ArchiveHoldingButton name={inst.name} archived={inst.archived === 1} />
              <DeleteHoldingButton name={inst.name} />
            </div>
          </div>

          {/* The ledger itself lives on /transactions — this is the way through to it, with
              the filter already set. A holding's own rows used to be paged five at a time
              right here, which was a second, weaker copy of a table that page does properly
              (sorting, units, price, the lot). */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {txCount === 0 ? (
              <p className="text-body-sm text-muted-foreground">No transactions recorded.</p>
            ) : (
              <Link
                href={`/transactions?holding=${encodeURIComponent(inst.name)}`}
                className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-accent-brand hover:underline"
              >
                {txCount} transaction{txCount === 1 ? "" : "s"}
                <ArrowRight className="size-3.5" />
              </Link>
            )}
            {estate && (
              <Link
                href={estate}
                className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-accent-brand hover:underline"
              >
                Location, comps &amp; prediction
                <ArrowRight className="size-3.5" />
              </Link>
            )}
          </div>
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

type HoldingGroup = { type: string; holdings: HoldingView[]; value: number; cost: number; pnl: number };

function groupByType(holdings: HoldingView[]): HoldingGroup[] {
  const byType = new Map<string, HoldingView[]>();
  for (const h of holdings) {
    const list = byType.get(h.inst.asset_type);
    if (list) list.push(h);
    else byType.set(h.inst.asset_type, [h]);
  }
  return Array.from(byType, ([type, hs]) => {
    const value = hs.reduce((a, h) => a + h.value, 0);
    const cost = hs.reduce((a, h) => a + h.cost, 0);
    return { type, holdings: hs, value, cost, pnl: value - cost };
  }).sort((a, b) => b.value - a.value || a.type.localeCompare(b.type));
}

export function InvestmentManager({
  holdings,
  payload,
  historyStamp,
  txCountBy,
  sourceKeys,
  predictions,
  funds,
  scene,
}: {
  holdings: HoldingView[];
  /** Drives the two overview panels. Server-rendered, then replaced by each price tick's
   *  own figures so the donut moves with the header's live prices. */
  payload: LivePayload;
  /** Changes when a settled day moves, or when the day does — see `usePnlHistory`. */
  historyStamp: string;
  /** How many transactions each holding has. A count, not the rows: the rows are
   *  /transactions' job, and shipping every one of them here was most of this page's
   *  payload for a list you had to expand a holding to see. */
  txCountBy: Record<string, number>;
  sourceKeys: string[];
  /** Real Estate holdings with a predicted value. Shown as their own tile beside the actual
   *  portfolio value, which keeps counting only what you booked. */
  predictions: PredictedHolding[];
  /** Sinking funds a holding can be earmarked for. */
  funds: FundOption[];
  /** The comic-book look's opening panel (`components/comic/scenes.tsx`); absent in the classic one. */
  scene?: React.ReactNode;
}) {
  // Shared with the dashboard, so arriving here from it costs nothing: the series is
  // already in the module cache. Only the per-holding breakdown is used — the row sparks.
  const { holdings: holdingSeries, live } = usePnlHistory(historyStamp);
  const figures = live ?? payload;

  // Totals stay over every holding so archiving a sold-out one never moves a KPI — its
  // value is 0 and its realised P&L is preserved. Archived rows only leave the live list.
  const totalValue = holdings.reduce((a, h) => a + h.value, 0);
  const totalCost = holdings.reduce((a, h) => a + h.cost, 0);
  const totalPnl = totalValue - totalCost;
  const pnlPct = totalCost ? (totalPnl / totalCost) * 100 : 0;

  const active = holdings.filter((h) => h.inst.archived !== 1);
  const archived = holdings.filter((h) => h.inst.archived === 1);
  const options: InstrumentOption[] = active.map((h) => ({ name: h.inst.name, asset_type: h.inst.asset_type }));
  const groups = groupByType(active);
  const typeCount = new Set(active.map((h) => h.inst.asset_type)).size;

  const landDelta = Math.round(predictionDelta(predictions));

  const kpis: Stat[] = [
    {
      label: "Portfolio value",
      value: fmtVND(totalValue),
      // The prediction rides under the actual figure rather than taking a tile of its own:
      // it's the same total with land re-priced, and a fifth tile left Holdings alone on
      // a row.
      sub: landDelta !== 0 ? (
        <Link
          href="/real-estate"
          title={`With land at its estimate (${landDelta > 0 ? "+" : "−"}${fmtVND(Math.abs(landDelta))})`}
          className="underline-offset-2 hover:underline"
        >
          Predicted <span data-amount className="font-mono whitespace-nowrap">{fmtVND(totalValue + landDelta)}</span>
        </Link>
      ) : "Live · quantity × price",
    },
    { label: "Total invested", value: fmtVND(totalCost), sub: "Cost basis, all time" },
    {
      label: "Total P&L",
      value: `${totalPnl >= 0 ? "+" : "−"}₫${Math.abs(Math.round(totalPnl)).toLocaleString("de-DE")}`,
      tone: totalPnl >= 0 ? "gain" : "loss",
      sub: `${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}% of invested`,
    },
    { label: "Holdings", value: String(active.length), unmask: true, sub: `across ${typeCount} asset type${typeCount === 1 ? "" : "s"}` },
  ];

  return (
    <div>
      {/* The design lifts a page's actions up beside its title rather than stranding them
          in a bar under the summary tiles — price refresh stays in the header, so it isn't
          repeated here. */}
      <PageHeader
        title="Investments"
        className="mb-4"
        actions={
          <>
            <AddTxDialog instruments={options} />
            <AddHoldingDialog sources={sourceKeys} funds={funds} />
          </>
        }
      >
        {say(
          <>What you hold now, what it cost and what it&apos;s worth — grouped by asset type.</>,
          <>Meet the whole team, grouped by asset type: what you hold now, what it cost and what it’s worth.</>,
        )}
      </PageHeader>

      {scene && <div className="mb-4">{scene}</div>}

      <SummaryCards stats={kpis} />

      {/* The overview band, moved here from the dashboard. It belongs beside the holdings it
          describes: the dashboard's job is net worth and the shape of the year, and "how is
          the portfolio split" is a question about this page.
          Stacked on a phone, then side by side at equal widths; only from `xl` does the list
          take the extra measure — the allocation donut is a fixed 172px, so given more it would
          sit in the middle of an empty card. Grid rows stretch, and `h-full` inside keeps the
          pair level while their contents differ. */}
      <div className="mt-3 grid gap-3 sm:mt-4 sm:gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex min-w-0 flex-col">
          <AllocationCard payload={figures} />
        </div>
        <div className="flex min-w-0 flex-col">
          <HoldingsListCard payload={figures} holdingSeries={holdingSeries} />
        </div>
      </div>

      <div className="mt-8 mb-4">
        <h2 className="text-display-xs leading-[1.3] font-semibold tracking-[-0.02em]">Holdings</h2>
        <div className="mt-1 text-body-sm text-muted-foreground">{say("Select a holding for its price source and history", "Pick a holding to see its price source and history")}</div>
      </div>

      {active.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">
          {archived.length > 0
            ? say("No active holdings — they're all archived.", "The whole team has retired: every holding is archived.")
            : say("No holdings yet — add one to start tracking.", "Every team starts with one. Add a holding to start tracking.")}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <section key={group.type}>
              {/* On a phone the count goes (the rows below say it) and the figures stack, value
                  over P&L like the rows below, so the type's name keeps the room to be read. */}
              <div className="flex items-center justify-between gap-3 px-1 pb-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="size-[9px] shrink-0 rounded-[2px]" style={{ background: typeColor(group.type) }} />
                  <span className="truncate text-body-sm font-semibold">{group.type}</span>
                  <span className="shrink-0 text-caption text-faint max-sm:hidden">
                    {group.holdings.length} holding{group.holdings.length === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="flex shrink-0 items-baseline gap-3 font-mono whitespace-nowrap tabular-nums max-sm:flex-col max-sm:items-end max-sm:gap-0.5">
                  <span data-amount className="text-body-sm">{fmtVND(group.value)}</span>
                  <span className={cn("text-caption", group.pnl >= 0 ? "text-accent-brand" : "text-destructive")}>
                    <Amt>{group.pnl >= 0 ? "+" : ""}{fmtVND(group.pnl)}</Amt>
                    {/* Same rule as a holding's row: a percentage only against real money in. */}
                    {group.cost > 0 && ` (${group.pnl >= 0 ? "+" : ""}${((group.pnl / group.cost) * 100).toFixed(1)}%)`}
                  </span>
                </div>
              </div>
              <div className="overflow-hidden card-surface">
                {group.holdings.map((h) => (
                  <HoldingRow
                    key={h.inst.name}
                    holding={h}
                    txCount={txCountBy[h.inst.name] ?? 0}
                    sourceKeys={sourceKeys}
                    funds={funds}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {archived.length > 0 && (
        <ArchivedHoldings
          holdings={archived}
          txCountBy={txCountBy}
          sourceKeys={sourceKeys}
          funds={funds}
        />
      )}
    </div>
  );
}

/**
 * Archived holdings, tucked below the live portfolio and collapsed by default. Archiving
 * only hides a holding from the active list — its value and P&L still count in the KPIs
 * above and in net worth. Reversible any time via Restore.
 */
function ArchivedHoldings({
  holdings,
  txCountBy,
  sourceKeys,
  funds,
}: {
  holdings: HoldingView[];
  txCountBy: Record<string, number>;
  sourceKeys: string[];
  funds: FundOption[];
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} render={<section />} className="mt-8">
      <Collapsible.Trigger className="flex w-full items-center gap-2.5 px-1 pb-2.5 text-left">
        <Archive className="size-3.5 text-faint" />
        <span className="text-body-sm font-semibold text-muted-foreground">Archived</span>
        <span className="text-caption text-faint">
          {holdings.length} holding{holdings.length === 1 ? "" : "s"}
        </span>
        <span className={cn("ml-1 font-mono text-caption text-faint transition-transform", open && "rotate-90")}>▸</span>
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <div className="overflow-hidden card-surface opacity-80">
          {holdings.map((h) => (
            <HoldingRow
              key={h.inst.name}
              holding={h}
              txCount={txCountBy[h.inst.name] ?? 0}
              sourceKeys={sourceKeys}
              funds={funds}
            />
          ))}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
