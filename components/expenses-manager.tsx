"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight, Gauge, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { say } from "@/components/comic/say";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type Expense } from "@/lib/types";
import { addExpense, deleteExpense, saveBudget, updateExpense } from "@/app/actions";
import {
  BUDGET_CATEGORIES, budgetFills, categoryLabel, daysLeft, monthsTo, shiftMonth, spendByCategory, spentIn,
  type Budget, type BudgetFill, type CardDue, type ExpenseRow, type ExpenseSource, type FillStatus,
} from "@/lib/expenses";
import { addMonths } from "@/lib/savings";
import { fmtMilVND, fmtVND, MONTHS } from "@/lib/format";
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
const SOURCES: Record<Exclude<ExpenseSource, "typed">, { label: string; href: string; page: string }> = {
  card: { label: "Card charge", href: "/debts", page: "Debts" },
  payment: { label: "Card payment", href: "/debts", page: "Debts" },
  subscription: { label: "Subscription", href: "/subscriptions", page: "Subscriptions" },
};

const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const percent = (part: number, whole: number) => Math.floor((part / whole) * 100);

function toastResult(res: ActionResult) {
  if (!res.ok) toast.error(res.message);
  else if (res.warning) toast.warning(res.message, { description: res.warning });
  else toast.success(res.message);
}

// ---------- recording an expense ----------

function ExpenseForm({
  action, expense, today, onDone,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  expense?: Expense;
  today: string;
  onDone: () => void;
}) {
  const [pending, startTransition] = React.useTransition();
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
      <div className="grid gap-2">
        <Label htmlFor="expense-amount">Amount (VND)</Label>
        <CurrencyInput
          id="expense-amount" name="amount" defaultValue={expense?.amount} placeholder="60.000" required
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="expense-category">Category</Label>
        <Select name="category" defaultValue={expense?.category ?? "groceries"} items={EXPENSE_CATEGORY_LABELS}>
          <SelectTrigger id="expense-category" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EXPENSE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{categoryLabel(c)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="expense-date">Date</Label>
        <Input id="expense-date" name="date" type="date" defaultValue={expense?.date ?? today} max={today} required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="expense-note">Note (optional)</Label>
        <Input id="expense-note" name="note" defaultValue={expense?.note ?? undefined} placeholder="e.g. Lunch with Minh" />
      </div>
      <p className="text-caption text-muted-foreground sm:col-span-2">
        Cash, transfers and e-wallets go here. Credit cards and subscriptions are added from
        their own pages, so don&apos;t enter those again.
      </p>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : expense ? "Update expense" : "Save"}</Button>
      </div>
    </form>
  );
}

function AddExpenseDialog({ today }: { today: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <Plus className="size-3.5" />
        Add expense
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Add expense</DialogTitle></DialogHeader>
        <ExpenseForm action={addExpense} today={today} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ExpenseActions({ expense, today }: { expense: Expense; today: string }) {
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const remove = () => {
    if (!confirm(`Delete this ${fmtVND(expense.amount)} expense?`)) return;
    startTransition(async () => {
      const res = await deleteExpense(expense.id);
      toastResult(res);
      if (res.ok) setOpen(false);
    });
  };
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <IconTooltip label="Edit expense">
          <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Edit expense" />}>
            <Pencil className="size-3.5" />
          </DialogTrigger>
        </IconTooltip>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader><DialogTitle>Edit expense</DialogTitle></DialogHeader>
          <ExpenseForm action={(fd) => updateExpense(expense.id, fd)} expense={expense} today={today} onDone={() => setOpen(false)} />
          {/* A phone's row has no room for a second button, so deleting lives in here. */}
          <Button variant="ghost" className="justify-self-start text-destructive sm:hidden" disabled={pending} onClick={remove}>
            <Trash2 className="size-3.5" />
            Delete expense
          </Button>
        </DialogContent>
      </Dialog>
      <IconTooltip label="Delete expense">
        <Button
          variant="ghost" size="icon-sm" aria-label="Delete expense" disabled={pending}
          className="max-sm:hidden" onClick={remove}
        >
          <Trash2 className="size-3.5 text-destructive" />
        </Button>
      </IconTooltip>
    </>
  );
}

// ---------- the budget ----------

function BudgetDialog({ budget, rows, month }: { budget: Budget; rows: ExpenseRow[]; month: string }) {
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
              const res = await saveBudget(fd);
              toastResult(res);
              if (res.ok) setOpen(false);
            })
          }
          className="grid gap-4"
        >
          {field("total", "Everything (VND)", budget.total, spentIn(rows, before), "15.000.000")}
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
  fills, budget, rows, month, toBill, cards, today,
}: {
  fills: BudgetFill[];
  budget: Budget;
  rows: ExpenseRow[];
  month: string;
  toBill: number;
  cards: CardDue[];
  today: string;
}) {
  const open = month === today.slice(0, 7);
  const total = fills.find((f) => f.category == null);
  const categories = fills.filter((f) => f.category != null);
  // What's coming, by the category it will land in.
  const coming: Record<string, number> = open
    ? { card: cards.reduce((a, c) => a + c.adds, 0), subscriptions: toBill }
    : {};
  const ahead = Object.values(coming).reduce((a, v) => a + v, 0);
  const free = total ? total.limit - total.spent - ahead : 0;
  const days = daysLeft(today);
  return (
    <div className="card-surface panel-body">
      <PanelHead
        title={`Budget · ${monthName(month)}`}
        info={say(
          "Counts everything you spent this month: what you typed here, card charges, card payments and subscriptions. A payment only counts for what it pays beyond the purchases recorded on that card, so nothing counts twice. Loan repayments don't count. A bar turns amber at 80% and red when it's full. The paler part is subscriptions and card payments still to come this month. Changing a limit re-judges past months too.",
          "How full is the piggy bank’s plate? It counts everything you spent this month: what you typed here, card charges, card payments and subscriptions. A payment only counts for what it pays beyond the purchases recorded on that card, so nothing counts twice. Loan repayments don’t count. A bar turns amber at 80% and red when it’s full. The paler part is subscriptions and card payments still to come this month. Changing a limit re-judges past months too.",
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
              {free > 0 && <>{ahead > 0 ? "After what’s still to come (the paler part), that" : "That"} leaves about <Amt>{fmtVND(Math.floor(free / days))}</Amt> a day for {days === 1 ? "today" : `the ${days} days left, today included`}.</>}
              {free <= 0 && ahead > 0 && (
                <span className="font-semibold text-destructive">
                  {free === 0 ? "What’s still to come uses up the rest of your budget." : <>What’s still to come would put you <Amt>{fmtVND(-free)}</Amt> over your budget.</>}
                </span>
              )}
            </p>
          )}
        </div>
      )}
      {open && (cards.length > 0 || toBill > 0) && (
        <div className="mt-5 border-t border-divider-soft pt-4">
          <div className="text-body-sm font-semibold">Still to pay this month</div>
          <ul className="mt-2 flex flex-col gap-2">
            {cards.map((c) => (
              <li key={c.id} className="flex items-baseline justify-between gap-4 text-body-sm">
                <div className="min-w-0">
                  <Link href="/debts" className="underline-offset-4 hover:underline">{c.name}</Link>
                  <div className="text-caption text-muted-foreground">
                    {c.planned ? "Monthly card payment." : "The card’s whole balance. Set a monthly payment on it if you pay less."}
                    {c.adds < c.due && <> <Amt>{fmtVND(c.due - c.adds)}</Amt> of it is purchases already counted.</>}
                  </div>
                </div>
                <Amt className="shrink-0 font-mono font-semibold tabular-nums">{fmtVND(c.due)}</Amt>
              </li>
            ))}
            {toBill > 0 && (
              <li className="flex items-baseline justify-between gap-4 text-body-sm">
                <Link href="/subscriptions" className="underline-offset-4 hover:underline">Subscriptions</Link>
                <Amt className="shrink-0 font-mono font-semibold tabular-nums">{fmtVND(toBill)}</Amt>
              </li>
            )}
          </ul>
        </div>
      )}
      {categories.length > 0 && (
        <ul className={cn("mt-5 grid gap-x-10 gap-y-4 sm:grid-cols-2", (total || (open && (cards.length > 0 || toBill > 0))) && "border-t border-divider-soft pt-5")}>
          {categories.map((f) => (
            <li key={f.category} className="grid min-w-0 gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-body-sm">
                <span className="font-semibold">{categoryLabel(f.category!)}</span>
                <span className={cn("text-caption font-semibold", FILL_TEXT[f.status])}>{leftText(f)}</span>
              </div>
              <FillBar fill={f} ahead={coming[f.category!]} label={`${categoryLabel(f.category!)} budget`} />
              <div className="text-caption text-muted-foreground">
                <Amt>{fmtVND(f.spent)}</Amt> of <Amt>{fmtVND(f.limit)}</Amt> · {percent(f.spent, f.limit)}%
                {coming[f.category!] > 0 && <> · <Amt>{fmtVND(coming[f.category!])}</Amt> still to come</>}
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

/** What was spent in each of six months. Each column is a button that opens its month. */
function MonthBars({ months, selected, onPick }: { months: { month: string; spent: number }[]; selected: string; onPick: (m: string) => void }) {
  const max = Math.max(1, ...months.map((m) => m.spent));
  return (
    <div className="card-surface panel-body">
      <PanelHead title="Spent per month" />
      <div className="mt-5 flex h-52 gap-1.5">
        {months.map((m) => (
          <button
            key={m.month}
            type="button"
            aria-pressed={m.month === selected}
            aria-label={`${monthName(m.month)}: ${fmtVND(m.spent)} spent`}
            onClick={() => onPick(m.month)}
            className="flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-1.5 rounded-xl px-0.5 py-2 transition-colors hover:bg-pane aria-pressed:bg-pane"
          >
            <span className="flex min-h-0 w-full flex-1 items-end justify-center">
              <span
                className="w-full max-w-10 rounded-t-md bg-(--chart-ink)"
                style={{ height: `${m.spent ? Math.max(3, (m.spent / max) * 100) : 0}%` }}
              />
            </span>
            <span className={cn("text-caption", m.month === selected ? "font-semibold" : "text-muted-foreground")}>
              {MONTHS[Number(m.month.slice(5, 7)) - 1]}
            </span>
            <span data-amount className="max-w-full overflow-hidden text-caption whitespace-nowrap text-muted-foreground tabular-nums">
              {m.spent ? fmtMilVND(m.spent) : "—"}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function WhereItWent({ rows, month }: { rows: ExpenseRow[]; month: string }) {
  const spend = spendByCategory(rows, month);
  const total = spend.reduce((a, c) => a + c.total, 0);
  const last = new Map(spendByCategory(rows, shiftMonth(month, -1)).map((c) => [c.category, c.total]));
  return (
    <div className="card-surface panel-body">
      <PanelHead title="Where it went" />
      {spend.length === 0 ? (
        <p className="mt-4 text-body-sm text-muted-foreground">
          {say("Nothing spent this month.", "Not a coin out the door this month.")}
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

function makeColumns(today: string): ColumnDef<ExpenseRow>[] {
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
            <EntityAvatar name={name} />
            <div className="min-w-0">
              <div className="font-semibold break-words whitespace-normal">{name}</div>
              <div className="text-caption whitespace-normal text-muted-foreground">
                <span className="max-sm:hidden">
                  {r.source === "typed" ? "Typed here" : SOURCES[r.source].label}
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
        <div>
          <span data-amount className={cn("font-mono font-semibold tabular-nums", r.amount === 0 && "text-muted-foreground")}>
            {fmtVND(r.amount)}
          </span>
          {/* Said on the row, since a payment that adds nothing otherwise reads as a bug. */}
          {r.paid != null && r.paid > r.amount && (
            <div className="text-caption whitespace-normal text-muted-foreground">
              of <Amt>{fmtVND(r.paid)}</Amt> paid, the rest already counted
            </div>
          )}
        </div>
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
              to the next expense when this one is deleted. */}
          {r.source === "typed" ? <ExpenseActions key={r.key} expense={r.expense!} today={today} /> : (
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
 * What you spend, a month at a time, against your budget. The sums are `lib/expenses.ts`,
 * which also says what counts. `rows` is every line to date; the month is picked here.
 */
export function ExpensesManager({
  rows, budget, toBill, cards, today, scene,
}: {
  /** Newest first. */
  rows: ExpenseRow[];
  budget: Budget;
  /** Subscriptions still to bill this month. */
  toBill: number;
  /** Card bills still to pay this month. */
  cards: CardDue[];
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
  const spent = spentIn(rows, month);
  const top = spendByCategory(rows, month)[0];
  // A month that's still running is averaged over the days it has had.
  const days = month === now ? Number(today.slice(8)) : Number(addMonths(`${month}-31`, 0).slice(8));
  const fills = React.useMemo(() => budgetFills(budget, rows, month), [budget, rows, month]);
  const before = monthName(shiftMonth(month, -1));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Expenses" actions={<AddExpenseDialog today={today} />}>
        {say(
          <>What you spend, and how much of your budget is left. Credit cards and subscriptions are counted for you. Loan repayments, investments and deposits aren&apos;t expenses, so they stay out. Nothing here changes your net worth.</>,
          <>Every coin out the door, and how much of your budget is left! Credit cards and subscriptions are counted for you. Loan repayments, investments and deposits aren’t expenses, so they stay out. Nothing here changes your net worth.</>,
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

      <BudgetPanel fills={fills} budget={budget} rows={rows} month={month} toBill={toBill} cards={cards} today={today} />

      <SummaryCards
        stats={[
          { label: "Spent", value: fmtVND(spent), sub: `${fmtVND(spentIn(rows, shiftMonth(month, -1)))} in ${before}`, subAmount: true },
          { label: "Per day", value: fmtVND(spent / days), sub: `Over ${days} day${days === 1 ? "" : "s"}` },
          {
            label: "Biggest category",
            value: top ? categoryLabel(top.category) : "—",
            unmask: true,
            sub: top ? fmtVND(top.total) : "Nothing spent yet",
            subAmount: !!top,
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
          storageKey="expenses"
        />
      </div>
    </div>
  );
}
