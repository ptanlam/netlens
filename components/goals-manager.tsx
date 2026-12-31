"use client";

import * as React from "react";
import Link from "next/link";
import {
  Archive, ArchiveRestore, ArrowRight, ChevronDown, ChevronUp, Minus, Pencil, Plus, ShoppingCart, Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { say } from "@/components/comic/say";
import {
  GOAL_METRICS, GOAL_METRIC_LABELS, TARGET_CURRENCIES,
  type Goal, type GoalContribution, type GoalMetric, type Saving, type TargetCurrency,
} from "@/lib/types";
import { currentValue, maturityDate } from "@/lib/savings";
import {
  addGoal, addGoalContribution, archiveGoal, deleteGoal, deleteGoalContribution,
  moveGoal, spendGoalFund, updateGoal,
} from "@/app/actions";
import { fmtTerm, fmtUnits, fmtVND } from "@/lib/format";
import { monthYear, shortfall, verdict, type GoalView, type Scenario } from "@/lib/goals";
import { FxNote, GoalBar, GoalMetricTag, GoalStatusChip } from "@/components/goal-strip";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Amt } from "@/components/amt";

type ActionResult = { ok: boolean; message: string };

/** A fund's card shows its recent movements, not its whole history. */
const VISIBLE_CONTRIBUTIONS = 5;

/** Where each pace figure came from, said plainly — the projection is never a black box. */
const PACE_SOURCE_NOTE: Record<string, string> = {
  goal: "your monthly plan",
  actual: "your 6-month average",
  rules: "your deposit rules",
  schedule: "the repayment schedule",
  none: "nothing yet",
};

/** One forecast line: the pace and when it gets you there. */
function ScenarioLine({ label, s, none }: { label: string; s: Scenario; none: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <span>{label}</span>
      <span className="font-mono tabular-nums">
        {s.pace > 0 ? (
          <>
            <Amt>{fmtVND(s.pace)}/mo</Amt>
            {" → "}
            <span className="text-foreground">{s.projectedDate ? monthYear(s.projectedDate) : "never"}</span>
          </>
        ) : none}
      </span>
    </div>
  );
}

function GoalForm({
  action,
  goal,
  current,
  onDone,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  goal?: Goal;
  /** Today's value of each metric — used to prefill a debt goal's starting balance. */
  current: Record<GoalMetric, number>;
  onDone?: () => void;
}) {
  const [pending, startTransition] = React.useTransition();
  const [metric, setMetric] = React.useState<GoalMetric>(goal?.metric ?? "net_worth");
  const [ccy, setCcy] = React.useState<TargetCurrency>(goal?.target_ccy ?? "VND");
  const [apartment, setApartment] = React.useState(goal?.down_payment_pct != null);
  const formRef = React.useRef<HTMLFormElement>(null);

  // A debt counts DOWN, so its baseline is what you owe today (bar starts empty and
  // fills as you pay it off). Everything else counts up from zero, so the bar reads as
  // the share of the target you already have.
  const baselineDefault = goal?.baseline ?? (metric === "debts" ? Math.round(current.debts) : 0);
  const isDebt = metric === "debts";
  const isFund = metric === "fund";

  return (
    <form
      ref={formRef}
      action={(fd) =>
        startTransition(async () => {
          const res = await action(fd);
          if (res.ok) {
            toast.success(res.message);
            if (!goal) formRef.current?.reset();
            onDone?.();
          } else toast.error(res.message);
        })
      }
      className="grid gap-4 sm:grid-cols-2"
    >
      <div className="grid gap-2">
        <Label htmlFor="g-name">Goal name</Label>
        <Input id="g-name" name="name" defaultValue={goal?.name} placeholder="e.g. House deposit" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="g-metric">Track</Label>
        <Select name="metric" value={metric} onValueChange={(v) => v && setMetric(v as GoalMetric)}>
          <SelectTrigger id="g-metric" className="w-full">
            {/* Base UI renders the raw value here by default ("net_worth"), so hand it the
                label instead. */}
            <SelectValue>{GOAL_METRIC_LABELS[metric]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {GOAL_METRICS.map((m) => (
              <SelectItem key={m} value={m}>
                {GOAL_METRIC_LABELS[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="g-target">
          {isDebt ? `Target balance (${ccy})` : isFund && apartment ? `Your guess, until it's priced (${ccy})` : `Target amount (${ccy})`}
        </Label>
        {/* The currency sits *on* the amount field because it changes what the number in it
            means. Pick USD and the goal stores "$100k", not the dong that happens to buy it
            today — the target then follows the rate instead of freezing. */}
        <div className="flex gap-2">
          <CurrencyInput
            // Remounted per currency: the box holds dollars or dong depending on this
            // picker, and carrying 2.600.000.000 over into a USD field would be nonsense.
            key={ccy}
            id="g-target" name="target"
            defaultValue={ccy === "VND" ? goal?.target : goal?.target_amount}
            placeholder={
              ccy === "USD" ? "100.000" : isDebt ? "0" : isFund ? "800.000.000" : "1.000.000.000"
            }
            className="flex-1"
            required
          />
          <Select name="target_ccy" value={ccy} onValueChange={(v) => v && setCcy(v as TargetCurrency)}>
            <SelectTrigger aria-label="Target currency" className="w-[92px] shrink-0">
              <SelectValue>{ccy}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {TARGET_CURRENCIES.map((c) => (
                <SelectItem key={c} value={c}>{c}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {ccy !== "VND" && (
          <p className="text-caption text-muted-foreground">
            Converted at the latest {ccy}/VND rate on every refresh, so the goal stays worth{" "}
            {ccy === "USD" ? "the dollars" : "the amount"} you asked for.
          </p>
        )}
      </div>
      {/* An apartment fund's target is a down payment on a price estimated from listings
          near where you want to buy, so the number above only stands in until it's priced. */}
      {isFund && (
        <div className="grid gap-2 sm:col-span-2">
          <label className="flex items-center gap-2 text-body-sm">
            <Checkbox checked={apartment} onCheckedChange={setApartment} />
            It&apos;s an apartment: price it from listings nearby
          </label>
          <input type="hidden" name="apartment" value={apartment ? "on" : ""} />
          {apartment && (
            <div className="grid gap-2 sm:w-1/2 sm:pr-2">
              <Label htmlFor="g-down">Down payment (%)</Label>
              <Input
                id="g-down" name="down_payment_pct" type="number" min="1" max="100" step="any"
                defaultValue={goal?.down_payment_pct ?? 30} required
              />
              <p className="text-caption text-muted-foreground">
                The target becomes this share of the estimated price. After saving, open the
                goal&apos;s estimate to say where and how big.
              </p>
            </div>
          )}
        </div>
      )}
      {/* A fund starts empty, so it has no baseline to measure from — and no rate of its
          own: interest comes from the deposits you earmark to it, each on its own terms. */}
      {!isFund && (
        <div className="grid gap-2">
          <Label htmlFor="g-baseline">{isDebt ? "Starting balance (VND)" : "Start progress from (VND)"}</Label>
          <CurrencyInput
            key={metric} // remount so the debt prefill lands when the metric changes
            id="g-baseline" name="baseline"
            defaultValue={baselineDefault}
          />
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="g-date">Target date (optional)</Label>
        <Input id="g-date" name="target_date" type="date" defaultValue={goal?.target_date ?? undefined} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="g-plan">Monthly plan (VND, optional)</Label>
        <CurrencyInput
          id="g-plan" name="monthly_plan"
          defaultValue={goal?.monthly_plan ?? undefined} placeholder="30.000.000"
        />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="g-note">Note (optional)</Label>
        <Input id="g-note" name="note" defaultValue={goal?.note ?? undefined} />
      </div>
      <p className="text-caption text-muted-foreground sm:col-span-2">
        {isFund
          ? "A sinking fund holds cash you set aside plus any savings deposits (each keeping its own rate and term) or holdings (at today's value) you earmark for it. The money counts in your net worth until you spend it, but is left out of net-worth goals — it's already spoken for. Without a monthly plan, the pace comes from what you've been putting in."
          : isDebt
            ? "Without a monthly plan, the projection follows each debt's own repayment schedule."
            : "Without a monthly plan, the projection uses your active recurring rules — and market growth is counted as zero."}
      </p>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : goal ? "Update goal" : "Add goal"}
        </Button>
      </div>
    </form>
  );
}

/** Add to a fund, or take money back out. One form, two directions — a withdrawal is just
 *  a negative row, and the server signs it from `direction`. */
function FundMoneyForm({
  goalId,
  direction,
  onDone,
}: {
  goalId: number;
  direction: "add" | "withdraw";
  onDone: () => void;
}) {
  const [pending, startTransition] = React.useTransition();
  const today = new Date().toLocaleDateString("sv-SE");

  return (
    <form
      action={(fd) =>
        startTransition(async () => {
          const res = await addGoalContribution(goalId, fd);
          if (res.ok) {
            toast.success(res.message);
            onDone();
          } else toast.error(res.message);
        })
      }
      className="grid gap-4 sm:grid-cols-2"
    >
      <input type="hidden" name="direction" value={direction} />
      <div className="grid gap-2">
        <Label htmlFor="c-amount">Amount (VND)</Label>
        <CurrencyInput id="c-amount" name="amount" placeholder="10.000.000" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="c-date">Date</Label>
        <Input id="c-date" name="date" type="date" defaultValue={today} required />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="c-note">Note (optional)</Label>
        <Input id="c-note" name="note" placeholder={direction === "add" ? "e.g. bonus" : "e.g. moved to deposit"} />
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : direction === "add" ? "Add money" : "Withdraw"}
        </Button>
      </div>
    </form>
  );
}

/** The deposits earmarked for this fund. They're managed on the Savings page — a deposit
 *  is a real deposit first and a goal's contents second. */
function LinkedDeposits({ deposits }: { deposits: Saving[] }) {
  if (deposits.length === 0) return null;
  return (
    <div className="mt-3">
      <div className="text-body-sm font-semibold text-muted-foreground">
        Deposits ({deposits.length})
      </div>
      {deposits.map((s) => (
        <div
          key={s.id}
          className="flex items-center justify-between gap-3 border-b border-divider py-1.5 last:border-b-0"
        >
          <span className="min-w-0 truncate font-mono text-caption text-muted-foreground">
            {s.bank ?? "Deposit"}
            <span className="text-faint">
              {" · "}
              {s.rate}%/yr · {fmtTerm(s.term_months, s.term_unit)} · matures {maturityDate(s)}
            </span>
          </span>
          <span data-amount className="shrink-0 font-mono text-caption text-accent-brand tabular-nums">
            {fmtVND(currentValue(s))}
          </span>
        </div>
      ))}
      <p className="pt-1.5 text-caption text-faint">
        Each keeps its own rate and term. Earmark a deposit from the{" "}
        <Link href="/savings" className="underline hover:text-foreground">
          Savings page
        </Link>
        .
      </p>
    </div>
  );
}

/** A holding earmarked for a fund, as the card shows it. */
export interface FundHolding {
  name: string;
  asset_type: string;
  quantity: number | null;
  value: number;
}

/** The holdings earmarked for this fund, managed on Investments like the deposits are on
 *  Savings. Valued at today's price and held flat — the projection assumes no growth. */
function LinkedHoldings({ holdings }: { holdings: FundHolding[] }) {
  if (holdings.length === 0) return null;
  return (
    <div className="mt-3">
      <div className="text-body-sm font-semibold text-muted-foreground">
        Holdings ({holdings.length})
      </div>
      {holdings.map((h) => (
        <div
          key={h.name}
          className="flex items-center justify-between gap-3 border-b border-divider py-1.5 last:border-b-0"
        >
          <span className="min-w-0 truncate font-mono text-caption text-muted-foreground">
            {h.name}
            <span className="text-faint">
              {" · "}
              {h.asset_type}
              {h.quantity != null && <> · <Amt>{fmtUnits(h.quantity)}</Amt> units</>}
            </span>
          </span>
          <span data-amount className="shrink-0 font-mono text-caption text-accent-brand tabular-nums">
            {fmtVND(h.value)}
          </span>
        </div>
      ))}
      <p className="pt-1.5 text-caption text-faint">
        At today&apos;s price, with no market growth assumed. Earmark a holding from the{" "}
        <Link href="/investments" className="underline hover:text-foreground">
          Investments page
        </Link>
        .
      </p>
    </div>
  );
}

/** The ledger behind a fund's balance, plus the two things you do to a pot: feed it, and
 *  eventually spend it. */
function FundPanel({
  goal,
  balance,
  contributions,
  deposits,
  holdings,
}: {
  goal: Goal;
  balance: number;
  contributions: GoalContribution[];
  deposits: Saving[];
  holdings: FundHolding[];
}) {
  const [open, setOpen] = React.useState<"add" | "withdraw" | null>(null);
  const [pending, startTransition] = React.useTransition();
  const archived = goal.archived === 1;
  // Newest first: the last thing you did is the thing you'd want to correct.
  const recent = [...contributions].reverse().slice(0, VISIBLE_CONTRIBUTIONS);
  const hidden = contributions.length - recent.length;

  const run = (fn: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    });

  const cash = contributions.reduce((a, c) => a + c.amount, 0);

  return (
    <div className="mt-3.5 border-t border-divider pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body-sm font-semibold text-muted-foreground">
          Cash set aside{" "}
          <span data-amount className="text-muted-foreground">{fmtVND(cash)}</span>
        </span>
        {!archived && (
          <div className="flex flex-wrap gap-1.5">
            <Dialog
              open={open !== null}
              onOpenChange={(v) => setOpen(v ? (open ?? "add") : null)}
            >
              <DialogTrigger
                render={<Button variant="outline" size="sm" onClick={() => setOpen("add")} />}
              >
                <Plus className="size-3.5" />
                Add money
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                  <DialogTitle>
                    {open === "withdraw" ? "Withdraw from" : "Add money to"} {goal.name}
                  </DialogTitle>
                </DialogHeader>
                <FundMoneyForm
                  goalId={goal.id}
                  direction={open === "withdraw" ? "withdraw" : "add"}
                  onDone={() => setOpen(null)}
                />
              </DialogContent>
            </Dialog>
            {cash > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setOpen("withdraw")}>
                <Minus className="size-3.5" />
                Withdraw
              </Button>
            )}
            {balance > 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => {
                  // Say exactly what happens, separately for each: the cash is spent, the
                  // deposits are only released — the bank still holds those until you
                  // actually break them.
                  const bits = [
                    cash > 0 ? `spend the ${fmtVND(cash)} in cash` : null,
                    deposits.length > 0
                      ? `release ${deposits.length} linked deposit${deposits.length === 1 ? "" : "s"} (delete ${deposits.length === 1 ? "it" : "them"} on Savings once you've withdrawn ${deposits.length === 1 ? "it" : "them"})`
                      : null,
                    holdings.length > 0
                      ? `release ${holdings.length} linked holding${holdings.length === 1 ? "" : "s"} (record the sale on Investments when you sell)`
                      : null,
                  ].filter(Boolean);
                  if (!confirm(`Bought "${goal.name}"? This will ${bits.join(" and ")}, then archive the goal.`))
                    return;
                  run(() => spendGoalFund(goal.id));
                }}
              >
                <ShoppingCart className="size-3.5" />
                Mark as bought
              </Button>
            )}
          </div>
        )}
      </div>

      {contributions.length === 0 ? (
        <p className="mt-2 text-caption text-muted-foreground">
          No cash in the pot. Add money as you set it aside, or earmark a savings deposit
          or a holding for this fund.
        </p>
      ) : (
        <div className="mt-2">
          {recent.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between gap-3 border-b border-divider py-1.5 last:border-b-0"
            >
              <span className="min-w-0 truncate font-mono text-caption text-muted-foreground">
                {c.date}
                {c.note && <span className="text-faint"> · {c.note}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <span
                  data-amount
                  className={cn(
                    "font-mono text-caption tabular-nums",
                    c.amount < 0 ? "text-destructive" : "text-accent-brand",
                  )}
                >
                  {c.amount < 0 ? "−" : "+"}
                  {fmtVND(Math.abs(c.amount))}
                </span>
                <IconTooltip label="Delete entry">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete entry"
                    disabled={pending}
                    onClick={() => run(() => deleteGoalContribution(c.id))}
                  >
                    <Trash2 className="size-3 text-destructive" />
                  </Button>
                </IconTooltip>
              </span>
            </div>
          ))}
          {hidden > 0 && (
            <p className="pt-1.5 font-mono text-caption text-faint">
              + {hidden} earlier {hidden === 1 ? "entry" : "entries"}
            </p>
          )}
        </div>
      )}

      <LinkedDeposits deposits={deposits} />
      <LinkedHoldings holdings={holdings} />
    </div>
  );
}

/** Rank controls. Reordering is silent on success — a toast per nudge would be noise when
 *  you're shuffling four goals into shape, and the list moving IS the feedback. */
function RankControls({
  goalId,
  rank,
  isFirst,
  isLast,
}: {
  goalId: number;
  rank: number;
  isFirst: boolean;
  isLast: boolean;
}) {
  const [pending, startTransition] = React.useTransition();

  const move = (direction: "up" | "down") =>
    startTransition(async () => {
      const res = await moveGoal(goalId, direction);
      if (!res.ok) toast.error(res.message);
    });

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <span
        className="grid size-6 place-items-center rounded-md bg-secondary font-mono text-caption text-muted-foreground tabular-nums"
        aria-hidden
      >
        {rank}
      </span>
      <div className="flex flex-col">
        <button
          type="button"
          aria-label={`Move up (currently ranked ${rank})`}
          disabled={pending || isFirst}
          onClick={() => move("up")}
          className="grid h-[15px] w-5 place-items-center rounded-t-[5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-25"
        >
          <ChevronUp className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`Move down (currently ranked ${rank})`}
          disabled={pending || isLast}
          onClick={() => move("down")}
          className="grid h-[15px] w-5 place-items-center rounded-b-[5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-25"
        >
          <ChevronDown className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function GoalCard({
  view,
  current,
  contributions,
  deposits,
  holdings,
  rank,
  isFirst,
  isLast,
  art,
}: {
  view: GoalView;
  current: Record<GoalMetric, number>;
  contributions: GoalContribution[];
  deposits: Saving[];
  holdings: FundHolding[];
  /** 1-based place in your ranking. Null for archived goals, which aren't ranked. */
  rank: number | null;
  isFirst: boolean;
  isLast: boolean;
  art?: React.ReactNode;
}) {
  const { goal, proj } = view;
  const [editOpen, setEditOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const archived = goal.archived === 1;
  const gap = shortfall(proj);
  const isFund = goal.metric === "fund";

  const run = (fn: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    });

  return (
    <div className={cn("card-surface panel-body", archived && "opacity-60")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 gap-3">
          {rank != null && (
            <RankControls goalId={goal.id} rank={rank} isFirst={isFirst} isLast={isLast} />
          )}
        {art && <div className="flex w-20 shrink-0 items-center justify-center max-sm:hidden [&_svg]:h-auto">{art}</div>}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body-sm font-semibold">{goal.name}</span>
            <GoalMetricTag metric={goal.metric} />
            {!archived && <GoalStatusChip status={proj.status} />}
          </div>
          <div className="mt-1 font-mono text-caption text-muted-foreground tabular-nums">
            <Amt>{fmtVND(proj.current)} / {fmtVND(proj.target)}</Amt>
            {/* Kept whole: a date broken at its hyphen read as "by 2027-06-" over "30". */}
            {goal.target_date && <> · <span className="whitespace-nowrap">by {goal.target_date}</span></>}
            {goal.note && ` · ${goal.note}`}
          </div>
          {/* A target that moves on its own has to say why, or "Behind" becomes a number
              nobody can account for. */}
          {proj.fx && <FxNote fx={proj.fx} />}
          {goal.down_payment_pct != null && (
            <Link
              href={`/goals/${goal.id}`}
              className="mt-1 inline-flex flex-wrap items-center gap-1 text-caption text-accent-brand underline-offset-2 hover:underline"
            >
              {proj.apartment ? (
                <>
                  {proj.apartment.downPct}% down on <Amt>{fmtVND(proj.apartment.price)}</Amt>, estimated
                  from {proj.apartment.used} listing{proj.apartment.used === 1 ? "" : "s"}
                </>
              ) : (
                "Not priced yet: say where the apartment is"
              )}
              <ArrowRight className="size-3" />
            </Link>
          )}
        </div>
        </div>
        <div className="flex gap-1">
          <Dialog open={editOpen} onOpenChange={setEditOpen}>
            <IconTooltip label="Edit goal">
              <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Edit goal" />}>
                <Pencil className="size-3.5" />
              </DialogTrigger>
            </IconTooltip>
            <DialogContent className="sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>Edit goal</DialogTitle>
              </DialogHeader>
              <GoalForm
                action={(fd) => updateGoal(goal.id, fd)}
                goal={goal}
                current={current}
                onDone={() => setEditOpen(false)}
              />
            </DialogContent>
          </Dialog>
          <IconTooltip label={archived ? "Restore goal" : "Archive goal"}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={archived ? "Restore goal" : "Archive goal"}
              disabled={pending}
              onClick={() => run(() => archiveGoal(goal.id, !archived))}
            >
              {archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
            </Button>
          </IconTooltip>
          <IconTooltip label="Delete goal">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Delete goal"
              disabled={pending}
              onClick={() => {
                if (!confirm(`Delete the goal "${goal.name}"?`)) return;
                run(() => deleteGoal(goal.id));
              }}
            >
              <Trash2 className="size-3.5 text-destructive" />
            </Button>
          </IconTooltip>
        </div>
      </div>

      <div className="mt-3.5 flex items-center gap-3">
        <GoalBar
          progress={proj.progress}
          muted={archived || proj.status === "stalled"}
          metric={goal.metric}
          live={!archived && proj.status === "on_track"}
        />
        <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
          {Math.round(proj.progress * 100)}%
        </span>
      </div>

      {!archived && (
        <div className="mt-3.5 grid gap-x-6 gap-y-1.5 border-t border-divider pt-3 text-caption sm:grid-cols-2">
          <div className="text-muted-foreground">
            <span className="text-foreground">{verdict(goal, proj)}</span>
            {proj.status !== "hit" && (
              <>
                {" · "}
                {proj.remaining > 0 ? <><Amt>{fmtVND(proj.remaining)}</Amt> to go</> : "target met"}
              </>
            )}
          </div>
          <div className="font-mono text-muted-foreground tabular-nums sm:text-right">
            {proj.paceSource === "schedule"
              ? "Following the repayment schedule"
              : proj.pace > 0
                ? <><Amt>{fmtVND(proj.pace)}/mo</Amt> from {PACE_SOURCE_NOTE[proj.paceSource]}</>
                : "No pace set"}
          </div>
          {proj.scenarios && (
            <div className="grid gap-0.5 text-muted-foreground sm:col-span-2">
              <ScenarioLine label="At your 6-month history" s={proj.scenarios.history} none="nothing put in yet" />
              <ScenarioLine label="At your recurring rules" s={proj.scenarios.rules} none="no rules feed it" />
            </div>
          )}
          {proj.requiredPerMonth != null && proj.requiredPerMonth > 0 && (
            <div className="text-muted-foreground sm:col-span-2">
              Needs{" "}
              <span data-amount className="font-mono text-foreground tabular-nums">
                {fmtVND(proj.requiredPerMonth)}/mo
              </span>{" "}
              {/* On a debt's own schedule this is money ON TOP of the payments already
                  planned, not a pace to replace them — so it can't be compared to `pace`. */}
              {proj.requiredIsExtra ? "on top of your scheduled payments" : ""} to land on{" "}
              {goal.target_date}
              {gap > 0 && (
                <span className="text-destructive">
                  {" — "}
                  <span data-amount className="font-mono tabular-nums">{fmtVND(gap)}/mo</span> more than your
                  current pace
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {isFund && (
        <FundPanel
          goal={goal}
          balance={proj.current}
          contributions={contributions}
          deposits={deposits}
          holdings={holdings}
        />
      )}
    </div>
  );
}

export function GoalsManager({
  goals,
  current,
  contributions,
  deposits,
  holdings,
  scene,
  art,
}: {
  goals: GoalView[];
  current: Record<GoalMetric, number>;
  /** Each fund's cash ledger, keyed by goal id. Empty for every other metric. */
  contributions: Record<number, GoalContribution[]>;
  /** Deposits earmarked to each fund, keyed by goal id. */
  deposits: Record<number, Saving[]>;
  /** Holdings earmarked to each fund, keyed by goal id. */
  holdings: Record<number, FundHolding[]>;
  /** The comic-book look's opening panel (`components/comic/scenes.tsx`); absent in the classic one. */
  scene?: React.ReactNode;
  /** Who stands for each goal in that look, keyed by goal id. */
  art?: Record<number, React.ReactNode>;
}) {
  const active = goals.filter((g) => g.goal.archived === 0);
  const archived = goals.filter((g) => g.goal.archived === 1);
  const [addOpen, setAddOpen] = React.useState(false);

  const addGoalDialog = (
    <Dialog open={addOpen} onOpenChange={setAddOpen}>
      <DialogTrigger render={<Button />}>
        <Plus className="size-3.5" />
        New goal
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New goal</DialogTitle>
        </DialogHeader>
        <GoalForm action={addGoal} current={current} onDone={() => setAddOpen(false)} />
      </DialogContent>
    </Dialog>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Goals" actions={addGoalDialog}>
        {say(
          <>A target on a figure you already track — or a sinking fund you pay into by hand. Progress is read live from your data, and the projection uses the money you put in — a goal&apos;s monthly plan if it has one, otherwise your recent pace or your savings rules — and repayment schedules, with market growth counted as zero.</>,
          <>Choose your mission: aim for a figure you already track, or fill a sinking fund by hand. Progress comes live from your data. Arrival dates use the money you put in (your monthly plan if you set one, otherwise your recent pace or your savings rules) and your repayment schedules. Market growth counts as zero, so no mission relies on luck.</>,
        )}
      </PageHeader>

      {scene}

      {active.length === 0 && (
        <p className="text-body-sm text-muted-foreground">
          {say(
            "No goals yet. Add one from the button above — a target on net worth, investments, savings or debts, or a sinking fund you pay into by hand.",
            "The mission board is empty. Add one from the button above: a target on net worth, investments, savings or debts, or a sinking fund you pay into by hand.",
          )}
        </p>
      )}
      {active.length > 1 && (
        <p className="text-caption text-muted-foreground">
          {say(
            "Ranked in your order — the arrows move a goal up or down, and the dashboard follows the same order.",
            "You give the orders. The arrows move a mission up or down, and the dashboard follows.",
          )}
        </p>
      )}
      {active.map((view, i) => (
        <GoalCard
          key={view.goal.id}
          view={view}
          current={current}
          contributions={contributions[view.goal.id] ?? []}
          deposits={deposits[view.goal.id] ?? []}
          holdings={holdings[view.goal.id] ?? []}
          rank={i + 1}
          isFirst={i === 0}
          isLast={i === active.length - 1}
          art={art?.[view.goal.id]}
        />
      ))}

      {archived.length > 0 && (
        <>
          <div className="mt-2 text-body-sm font-semibold text-muted-foreground">
            Archived
          </div>
          {archived.map((view) => (
            <GoalCard
              key={view.goal.id}
              view={view}
              current={current}
              contributions={contributions[view.goal.id] ?? []}
              deposits={deposits[view.goal.id] ?? []}
          holdings={holdings[view.goal.id] ?? []}
              rank={null}
              isFirst={false}
              isLast={false}
            />
          ))}
        </>
      )}
    </div>
  );
}
