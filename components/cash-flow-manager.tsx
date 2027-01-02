"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight, Gauge, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { say } from "@/components/comic/say";
import { CASH_CATEGORY_LABELS, EXPENSE_CATEGORIES, INCOME_CATEGORIES, type CashEntry } from "@/lib/types";
import { addCashEntry, deleteCashEntry, saveCashBudget, updateCashEntry } from "@/app/actions";
import {
  BUDGET_CATEGORIES, budgetFills, categoryLabel, daysLeft, monthFlow, monthsTo, shiftMonth, spendByCategory,
  type Budget, type BudgetFill, type FillStatus, type FlowRow, type FlowSource, type MonthFlow,
} from "@/lib/cash-flow";
import { fmtMilVND, fmtSigned, fmtVND, MONTHS } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Amt } from "@/components/amt";
import { DataTable, type ColumnDef } from "@/components/data-table";
import { EntityAvatar } from "@/components/entity-avatar";
import { PageHeader } from "@/components/page-header";
import { PanelHead } from "@/components/panel-head";
import { SummaryCards } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { IconTooltip } from "@/components/ui/tooltip";

type ActionResult = { ok: boolean; message: string; warning?: string | null };

/** Where a line that wasn't typed here came from, and the page that can change it. */
const SOURCES: Record<Exclude<FlowSource, "entry">, { label: string; href: string; page: string }> = {
  card: { label: "Card charge", href: "/debts", page: "Debts" },
  subscription: { label: "Subscription", href: "/subscriptions", page: "Subscriptions" },
  loan: { label: "Loan repayment", href: "/debts", page: "Debts" },
};

const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const percent = (part: number, whole: number) => Math.floor((part / whole) * 100);

function toastResult(res: ActionResult) {
  if (!res.ok) toast.error(res.message);
  else if (res.warning) toast.warning(res.message, { description: res.warning });
  else toast.success(res.message);
}

// ---------- recording money ----------

function EntryForm({
  action, entry, today, onDone,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  entry?: CashEntry;
  today: string;
  onDone: () => void;
}) {
  const [pending, startTransition] = React.useTransition();
  const [direction, setDirection] = React.useState<"out" | "in">(entry && entry.amount > 0 ? "in" : "out");
  const [category, setCategory] = React.useState(entry?.category ?? "groceries");
  const categories: readonly string[] = direction === "in" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  return (
    <form
      action={(fd) =>
        startTransition(async () => {
          const res = await action(fd);
          toastResult(res);
          if (res.ok) onDone();
        })
      }
      className="grid gap-4 sm:grid-cols-2"
    >
      <input type="hidden" name="direction" value={direction} />
      <div className="flex gap-0.5 justify-self-start rounded-full bg-pane p-1 sm:col-span-2">
        {(["out", "in"] as const).map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={direction === d}
            onClick={() => {
              if (d === direction) return;
              setDirection(d);
              setCategory(d === "in" ? "salary" : "groceries");
            }}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-body-sm font-semibold transition-colors",
              direction === d ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {d === "out" ? "Money out" : "Money in"}
          </button>
        ))}
      </div>
      <div className="grid gap-2">
        <Label htmlFor="cash-amount">Amount (VND)</Label>
        <CurrencyInput
          id="cash-amount" name="amount" defaultValue={entry ? Math.abs(entry.amount) : undefined}
          placeholder={direction === "in" ? "25.000.000" : "60.000"} required
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="cash-category">Category</Label>
        <Select name="category" value={category} items={CASH_CATEGORY_LABELS} onValueChange={(v) => v != null && setCategory(v as string)}>
          <SelectTrigger id="cash-category" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {categories.map((c) => <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="cash-date">Date</Label>
        <Input id="cash-date" name="date" type="date" defaultValue={entry?.date ?? today} max={today} required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="cash-note">Note (optional)</Label>
        <Input id="cash-note" name="note" defaultValue={entry?.note ?? undefined} placeholder={direction === "in" ? "e.g. October pay" : "e.g. Lunch with Minh"} />
      </div>
      {direction === "out" && (
        <p className="text-caption text-muted-foreground sm:col-span-2">
          Cash, transfers and e-wallets go here. Card charges, subscriptions and loan repayments
          are added from their own pages, so don&apos;t enter those again.
        </p>
      )}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : entry ? "Update entry" : "Save"}</Button>
      </div>
    </form>
  );
}

function AddEntryDialog({ today }: { today: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <Plus className="size-3.5" />
        Record money
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Record money in or out</DialogTitle></DialogHeader>
        <EntryForm action={addCashEntry} today={today} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function EntryActions({ entry, today }: { entry: CashEntry; today: string }) {
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const remove = () => {
    if (!confirm(`Delete this ${fmtVND(Math.abs(entry.amount))} entry?`)) return;
    startTransition(async () => {
      const res = await deleteCashEntry(entry.id);
      toastResult(res);
      if (res.ok) setOpen(false);
    });
  };
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <IconTooltip label="Edit entry">
          <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Edit entry" />}>
            <Pencil className="size-3.5" />
          </DialogTrigger>
        </IconTooltip>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader><DialogTitle>Edit entry</DialogTitle></DialogHeader>
          <EntryForm action={(fd) => updateCashEntry(entry.id, fd)} entry={entry} today={today} onDone={() => setOpen(false)} />
          {/* A phone's row has no room for a second button, so deleting lives in here. */}
          <Button variant="ghost" className="justify-self-start text-destructive sm:hidden" disabled={pending} onClick={remove}>
            <Trash2 className="size-3.5" />
            Delete entry
          </Button>
        </DialogContent>
      </Dialog>
      <IconTooltip label="Delete entry">
        <Button
          variant="ghost" size="icon-sm" aria-label="Delete entry" disabled={pending}
          className="max-sm:hidden" onClick={remove}
        >
          <Trash2 className="size-3.5 text-destructive" />
        </Button>
      </IconTooltip>
    </>
  );
}

// ---------- the budget ----------

function BudgetDialog({ budget, rows, month }: { budget: Budget; rows: FlowRow[]; month: string }) {
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const before = shiftMonth(month, -1);
  const last = new Map(spendByCategory(rows, before).map((c) => [c.category, c.total]));
  const field = (name: string, label: string, value: number | null | undefined, spent: number, placeholder: string) => (
    <div key={name} className="grid gap-2">
      <Label htmlFor={`budget-${name}`}>{label}</Label>
      <CurrencyInput id={`budget-${name}`} name={name} defaultValue={value} placeholder={placeholder} />
      <span className="text-caption text-muted-foreground">
        {spent > 0 ? <><Amt>{fmtVND(spent)}</Amt> spent in {monthName(before)}</> : `Nothing spent in ${monthName(before)}`}
      </span>
    </div>
  );
  const isSet = budget.total != null || Object.keys(budget.categories).length > 0;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <Gauge className="size-3.5" />
        {isSet ? "Edit budget" : "Set a budget"}
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Monthly budget</DialogTitle>
          <DialogDescription>
            The most you want to spend in a month, the same every month. Leave a field blank for no limit.
          </DialogDescription>
        </DialogHeader>
        <form
          action={(fd) =>
            startTransition(async () => {
              const res = await saveCashBudget(fd);
              toastResult(res);
              if (res.ok) setOpen(false);
            })
          }
          className="grid gap-4"
        >
          {field("total", "Everything (VND)", budget.total, monthFlow(rows, before).out, "15.000.000")}
          <div className="grid max-h-[40vh] gap-4 overflow-y-auto border-t border-divider-soft pt-4 pr-1 pb-1 sm:grid-cols-2">
            {BUDGET_CATEGORIES.map((c) => field(`limit-${c}`, categoryLabel(c), budget.categories[c], last.get(c) ?? 0, "No limit"))}
          </div>
          <div><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save budget"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const FILL: Record<FillStatus, string> = { ok: "bg-accent-brand", near: "bg-warning", full: "bg-destructive" };
const FILL_TEXT: Record<FillStatus, string> = { ok: "text-muted-foreground", near: "text-warning", full: "text-destructive" };

/** A track that fills with what you've spent. `ahead` is money already committed this month,
 *  drawn paler after it. The fill stops at the end; the words say how far over it went. */
function FillBar({ fill, ahead = 0, big, label }: { fill: BudgetFill; ahead?: number; big?: boolean; label: string }) {
  const share = Math.min(1, fill.spent / fill.limit);
  return (
    <div
      role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)} aria-valuetext={`${percent(fill.spent, fill.limit)}% used`}
      className={cn("flex w-full overflow-hidden rounded-full bg-secondary", big ? "h-5" : "h-2")}
    >
      <div className={cn("h-full shrink-0 transition-[width] duration-500", FILL[fill.status])} style={{ width: `${share * 100}%` }} />
      {ahead > 0 && (
        <div
          className={cn("h-full shrink-0 opacity-35", FILL[fill.status])}
          style={{ width: `${Math.min(1 - share, ahead / fill.limit) * 100}%` }}
        />
      )}
    </div>
  );
}

function leftText(f: BudgetFill) {
  const left = f.limit - f.spent;
  return left > 0 ? <><Amt>{fmtVND(left)}</Amt> left</> : left === 0 ? "Full" : <>Full · <Amt>{fmtVND(-left)}</Amt> over</>;
}

function BudgetPanel({
  fills, budget, rows, month, toBill, today,
}: {
  fills: BudgetFill[];
  budget: Budget;
  rows: FlowRow[];
  month: string;
  toBill: number;
  today: string;
}) {
  const open = month === today.slice(0, 7);
  const total = fills.find((f) => f.category == null);
  const categories = fills.filter((f) => f.category != null);
  const ahead = open ? toBill : 0;
  const free = total ? total.limit - total.spent - ahead : 0;
  const days = daysLeft(today);

  return (
    <div className="card-surface panel-body">
      <PanelHead
        title={`Budget · ${monthName(month)}`}
        info={say(
          "Counts everything that went out this month: what you typed here, card charges, subscriptions and loan repayments. A bar turns amber at 80% and red when it's full. The paler part is subscriptions still to bill this month. Changing a limit re-judges past months too.",
          "How full is the piggy bank’s plate? It counts everything that went out this month: what you typed here, card charges, subscriptions and loan repayments. A bar turns amber at 80% and red when it’s full. The paler part is subscriptions still to bill this month. Changing a limit re-judges past months too.",
        )}
        actions={<BudgetDialog budget={budget} rows={rows} month={today.slice(0, 7)} />}
      />
      {fills.length === 0 && (
        <p className="mt-4 max-w-[62ch] text-body-sm text-muted-foreground">
          {say(
            "Set how much you want to spend in a month, and a bar here fills up as you spend it. You can add limits for single categories too.",
            "No limits yet! Set how much you want to spend in a month, and a bar here fills up as you spend it. You can add limits for single categories too.",
          )}
        </p>
      )}
      {total && (
        <div className="mt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className="text-body-sm text-muted-foreground">
              <Amt className="font-mono text-body-lg font-semibold tracking-[-0.02em] text-foreground tabular-nums sm:text-display-xs">{fmtVND(total.spent)}</Amt>
              {" "}of <Amt className="whitespace-nowrap">{fmtVND(total.limit)}</Amt>
            </div>
            <div className={cn("text-body-sm font-semibold", FILL_TEXT[total.status])}>
              {percent(total.spent, total.limit)}% · {leftText(total)}
            </div>
          </div>
          <div className="mt-3"><FillBar fill={total} ahead={ahead} big label="Monthly budget" /></div>
          {open && (
            <p className="mt-2.5 text-caption text-muted-foreground">
              {ahead > 0 && <><Amt>{fmtVND(ahead)}</Amt> of subscriptions still to come this month. </>}
              {free > 0 && <>That leaves about <Amt>{fmtVND(Math.floor(free / days))}</Amt> a day for {days === 1 ? "today" : `the ${days} days left, today included`}.</>}
              {free <= 0 && total.spent < total.limit && <>Those use up the rest of your budget.</>}
            </p>
          )}
        </div>
      )}
      {categories.length > 0 && (
        <ul className={cn("mt-5 grid gap-x-10 gap-y-4 sm:grid-cols-2", total && "border-t border-divider-soft pt-5")}>
          {categories.map((f) => (
            <li key={f.category} className="grid min-w-0 gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-body-sm">
                <span className="font-semibold">{categoryLabel(f.category!)}</span>
                <span className={cn("text-caption font-semibold", FILL_TEXT[f.status])}>{leftText(f)}</span>
              </div>
              <FillBar fill={f} label={`${categoryLabel(f.category!)} budget`} />
              <div className="text-caption text-muted-foreground">
                <Amt>{fmtVND(f.spent)}</Amt> of <Amt>{fmtVND(f.limit)}</Amt> · {percent(f.spent, f.limit)}%
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What's full or filling up this month, above everything else on the page. */
function BudgetAlert({ fills }: { fills: BudgetFill[] }) {
  const hot = fills.filter((f) => f.status !== "ok");
  if (!hot.length) return null;
  const full = hot.some((f) => f.status === "full");
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-5 py-4",
        full ? "border-destructive/40 bg-[color-mix(in_srgb,var(--destructive)_10%,var(--card))]" : "border-warning-border bg-warning-bg",
      )}
    >
      <TriangleAlert className={cn("mt-0.5 size-4 shrink-0", full ? "text-destructive" : "text-warning")} />
      <div>
        <div className="text-body-sm font-semibold">{full ? "A budget is full this month" : "A budget is nearly full this month"}</div>
        <ul className="mt-0.5 text-caption text-muted-foreground">
          {hot.map((f) => (
            <li key={f.category ?? "total"}>
              {f.category == null ? "Everything" : categoryLabel(f.category)}: {percent(f.spent, f.limit)}% used · {leftText(f)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ---------- the month ----------

/** In and out side by side for six months. Each pair is a button that opens its month. */
function MonthBars({ months, selected, onPick }: { months: MonthFlow[]; selected: string; onPick: (m: string) => void }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.in, m.out]));
  const bar = (v: number, color: string) => (
    <div className={cn("w-full max-w-5 rounded-t-md", color)} style={{ height: `${v ? Math.max(3, (v / max) * 100) : 0}%` }} />
  );
  return (
    <div className="card-surface panel-body">
      <PanelHead
        title="In and out, by month"
        actions={
          <div className="flex gap-3 text-caption text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-chart-positive" />In</span>
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-(--chart-ink)" />Out</span>
          </div>
        }
      />
      <div className="mt-5 flex h-52 gap-1.5">
        {months.map((m) => (
          <button
            key={m.month}
            type="button"
            aria-pressed={m.month === selected}
            aria-label={`${monthName(m.month)}: ${fmtVND(m.in)} in, ${fmtVND(m.out)} out`}
            onClick={() => onPick(m.month)}
            className="flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-1.5 rounded-xl px-0.5 py-2 transition-colors hover:bg-pane aria-pressed:bg-pane"
          >
            <span className="flex min-h-0 w-full flex-1 items-end justify-center gap-1">
              {bar(m.in, "bg-chart-positive")}
              {bar(m.out, "bg-(--chart-ink)")}
            </span>
            <span className={cn("text-caption", m.month === selected ? "font-semibold" : "text-muted-foreground")}>
              {MONTHS[Number(m.month.slice(5, 7)) - 1]}
            </span>
            <span data-amount className={cn("max-w-full overflow-hidden text-caption whitespace-nowrap tabular-nums", m.left < 0 ? "text-destructive" : "text-muted-foreground")}>
              {m.in || m.out ? fmtMilVND(m.left) : "—"}
            </span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-caption text-muted-foreground">The figure under each month is what was left over.</p>
    </div>
  );
}

function WhereItWent({ rows, month }: { rows: FlowRow[]; month: string }) {
  const spend = spendByCategory(rows, month);
  const total = spend.reduce((a, c) => a + c.total, 0);
  const last = new Map(spendByCategory(rows, shiftMonth(month, -1)).map((c) => [c.category, c.total]));
  return (
    <div className="card-surface panel-body">
      <PanelHead title="Where it went" />
      {spend.length === 0 ? (
        <p className="mt-4 text-body-sm text-muted-foreground">
          {say("Nothing went out this month.", "Not a coin out the door this month.")}
        </p>
      ) : (
        <ul className="mt-5 flex flex-col gap-3">
          {spend.map((c) => (
            <li key={c.category} className="grid gap-1">
              <div className="flex items-baseline justify-between gap-3 text-body-sm">
                <span>{categoryLabel(c.category)}</span>
                <span className="shrink-0 text-muted-foreground">
                  <Amt className="font-mono text-foreground tabular-nums">{fmtVND(c.total)}</Amt> · {Math.round((c.total / total) * 100)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-(--chart-ink)" style={{ width: `${(c.total / total) * 100}%` }} />
              </div>
              <div className="text-caption text-muted-foreground">
                {last.has(c.category) ? <><Amt>{fmtVND(last.get(c.category)!)}</Amt> the month before</> : "Nothing the month before"}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function makeColumns(today: string): ColumnDef<FlowRow>[] {
  return [
    {
      id: "what",
      header: "What",
      accessorFn: (r) => r.label ?? categoryLabel(r.category),
      size: 300,
      meta: { phone: 134 },
      cell: ({ row: { original: r } }) => {
        const name = r.label ?? categoryLabel(r.category);
        return (
          <div className="flex items-center gap-2.5">
            <EntityAvatar name={name} color={r.amount > 0 ? "var(--chart-positive)" : undefined} />
            <div className="min-w-0">
              <div className="font-semibold break-words whitespace-normal">{name}</div>
              <div className="text-caption whitespace-normal text-muted-foreground">
                <span className="max-sm:hidden">
                  {r.source === "entry" ? (r.amount > 0 ? "Money in" : "Money out") : SOURCES[r.source].label}
                </span>
                {/* A phone drops the category and date columns, so both move in here. */}
                <span className="sm:hidden">
                  {r.label && `${categoryLabel(r.category)} · `}
                  <span className="whitespace-nowrap">{Number(r.date.slice(8))} {MONTHS[Number(r.date.slice(5, 7)) - 1]}</span>
                </span>
              </div>
            </div>
          </div>
        );
      },
    },
    {
      id: "category",
      header: "Category",
      accessorFn: (r) => categoryLabel(r.category),
      size: 210,
      meta: { phone: false },
      cell: ({ row }) => <Badge variant="tag">{categoryLabel(row.original.category)}</Badge>,
    },
    {
      id: "date",
      header: "Date",
      accessorFn: (r) => r.date,
      size: 130,
      meta: { phone: false },
      cell: ({ row }) => <span className="tabular-nums">{row.original.date}</span>,
    },
    {
      id: "amount",
      header: "Amount",
      accessorFn: (r) => r.amount,
      size: 170,
      meta: { align: "right", phone: 122 },
      cell: ({ row: { original: r } }) => (
        <span data-amount className={cn("font-mono font-semibold tabular-nums", r.amount > 0 && "text-accent-brand")}>
          {fmtSigned(r.amount)}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      size: 96,
      meta: { phone: 52 },
      cell: ({ row: { original: r } }) => (
        <div className="flex justify-end gap-1">
          {/* Keyed: table rows are reused by position, so an open dialog would otherwise move on
              to the next entry when this one is deleted. */}
          {r.source === "entry" ? <EntryActions key={r.key} entry={r.entry!} today={today} /> : (
            <IconTooltip label={`Change it on ${SOURCES[r.source].page}`}>
              <Button
                variant="ghost" size="icon-sm" nativeButton={false} aria-label={`Open ${SOURCES[r.source].page}`}
                render={<Link href={SOURCES[r.source].href} />}
              >
                <ArrowUpRight className="size-3.5" />
              </Button>
            </IconTooltip>
          )}
        </div>
      ),
    },
  ];
}

/**
 * Money in and out: a month at a time, against your budget. The sums are `lib/cash-flow.ts`,
 * which also says what counts. `rows` is every line to date; the month is picked here.
 */
export function CashFlowManager({
  rows, budget, toBill, today, scene,
}: {
  /** Newest first. */
  rows: FlowRow[];
  budget: Budget;
  /** Subscriptions still to bill this month. */
  toBill: number;
  today: string;
  /** The comic-book look's opening panel; absent in the classic one. */
  scene?: React.ReactNode;
}) {
  const now = today.slice(0, 7);
  const [month, setMonth] = React.useState(now);
  const oldest = rows.at(-1)?.date.slice(0, 7) ?? now;

  const columns = React.useMemo(() => makeColumns(today), [today]);
  const mine = React.useMemo(() => rows.filter((r) => r.date.startsWith(month)), [rows, month]);
  // The bars stay put while you step through recent months, and follow you further back.
  const months = React.useMemo(
    () => monthsTo(rows, month > shiftMonth(now, -6) ? now : month),
    [rows, month, now],
  );
  const flow = monthFlow(rows, month);
  const last = monthFlow(rows, shiftMonth(month, -1));
  const fills = React.useMemo(() => budgetFills(budget, rows, month), [budget, rows, month]);
  const before = monthName(shiftMonth(month, -1));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Cash flow" actions={<AddEntryDialog today={today} />}>
        {say(
          <>What comes in, what goes out, and how much of your budget is left. Card charges, subscriptions and loan repayments are counted for you. Investments and deposits aren&apos;t spending, so they stay out. Nothing here changes your net worth.</>,
          <>Every coin in, every coin out, and how full your budget is! Card charges, subscriptions and loan repayments are counted for you. Investments and deposits aren’t spending, so they stay out. Nothing here changes your net worth.</>,
        )}
      </PageHeader>

      {scene}

      {/* Always about the month you can still do something about, whichever one you're viewing. */}
      <BudgetAlert fills={month === now ? fills : budgetFills(budget, rows, now)} />

      <div className="flex items-center gap-1.5">
        <Button variant="outline" size="icon-sm" aria-label="Previous month" disabled={month <= oldest} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft className="size-4" />
        </Button>
        <span aria-live="polite" className="min-w-24 text-center text-body font-semibold">{monthName(month)}</span>
        <Button variant="outline" size="icon-sm" aria-label="Next month" disabled={month >= now} onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronRight className="size-4" />
        </Button>
        {month !== now && <Button variant="ghost" size="sm" onClick={() => setMonth(now)}>This month</Button>}
      </div>

      <BudgetPanel fills={fills} budget={budget} rows={rows} month={month} toBill={toBill} today={today} />

      <SummaryCards
        stats={[
          { label: "Money in", value: fmtVND(flow.in), sub: `${fmtVND(last.in)} in ${before}`, subAmount: true },
          { label: "Money out", value: fmtVND(flow.out), sub: `${fmtVND(last.out)} in ${before}`, subAmount: true },
          {
            label: "Left over",
            value: fmtVND(flow.left),
            sub: flow.in > 0 ? (flow.left >= 0 ? `${percent(flow.left, flow.in)}% of what came in` : "Spent more than came in") : "No money in recorded",
            tone: flow.in > 0 ? (flow.left >= 0 ? "gain" : "loss") : undefined,
          },
        ]}
      />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <MonthBars months={months} selected={month} onPick={setMonth} />
        <WhereItWent rows={rows} month={month} />
      </div>

      <div className="overflow-hidden card-surface panel-body">
        <DataTable
          columns={columns}
          data={mine}
          initialSorting={[{ id: "date", desc: true }]}
          pageSize={20}
          emptyMessage={say("Nothing recorded this month.", "The ledger is blank this month.")}
          storageKey="cash-flow"
        />
      </div>
    </div>
  );
}
