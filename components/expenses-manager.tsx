"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Gauge, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { say } from "@/components/comic/say";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type Expense } from "@/lib/types";
import { addDebtPayment, addExpense, deleteExpense, saveBudget, updateExpense } from "@/app/actions";
import {
  BUDGET_CATEGORIES, budgetFills, categoryLabel, daysLeft, monthsTo, shiftMonth, spendByCategory, spentIn, stamp,
  type Budget, type BudgetFill, type ExpenseRow, type ExpenseSource, type FillStatus,
} from "@/lib/expenses";
import { addMonths } from "@/lib/savings";
import { fmtMilVND, fmtVND, MONTHS } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Amt } from "@/components/amt";
import { DataTable, type ColumnDef } from "@/components/data-table";
import { PhotoField, PhotoThumb } from "@/components/expense-photo";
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
  payment: { label: "Debt payment", href: "/debts", page: "Debts" },
  subscription: { label: "Bill or subscription", href: "/subscriptions", page: "Bills & subscriptions" },
};

const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const percent = (part: number, whole: number) => Math.floor((part / whole) * 100);

function toastResult(res: ActionResult) {
  if (!res.ok) toast.error(res.message);
  else if (res.warning) toast.warning(res.message, { description: res.warning });
  else toast.success(res.message);
}

// ---------- recording an expense ----------

/** The date and time on a clock in Vietnam, the app's calendar, wherever the browser is. */
function vietnamNow(): { date: string; time: string } {
  const [date, time] = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).split(" ");
  return { date, time: time.slice(0, 5) };
}

function ExpenseForm({
  action, expense, today, onDone,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  expense?: Expense;
  today: string;
  onDone: () => void;
}) {
  const [pending, startTransition] = React.useTransition();
  // The form mounts when its dialog opens, so this is the moment you started writing it down.
  const [now] = React.useState(vietnamNow);
  return (
    <form
      // Not `action`: React empties a form after its action runs, so an error would wipe what you typed.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(async () => {
          const res = await action(fd);
          toastResult(res);
          if (res.ok) onDone();
        });
      }}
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
        <Input id="expense-date" name="date" type="date" defaultValue={expense?.date ?? now.date} max={now.date > today ? now.date : today} required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="expense-time">Time (optional)</Label>
        <Input id="expense-time" name="time" type="time" defaultValue={expense ? expense.time ?? "" : now.time} />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="expense-note">Note (optional)</Label>
        <Input id="expense-note" name="note" defaultValue={expense?.note ?? undefined} placeholder="e.g. Lunch with Minh" />
      </div>
      <PhotoField expense={expense} />
      <p className="text-caption text-muted-foreground sm:col-span-2">
        Cash, transfers and e-wallets go here. Debt payments, bills and subscriptions are added from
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

/** Records a debt's bill as paid without a trip to the Debts page: today for this month's, and on
 *  its own due date for one from an earlier month, which is the month it belongs to. */
function MarkPaid({ row, today }: { row: ExpenseRow; today: string }) {
  const [pending, startTransition] = React.useTransition();
  const date = row.date.slice(0, 7) < today.slice(0, 7) ? row.date : today;
  const pay = () => {
    if (!confirm(`Record a ${fmtVND(row.amount)} payment to ${row.label} on ${date}?`)) return;
    startTransition(async () => {
      const fd = new FormData();
      fd.set("amount", String(row.amount));
      fd.set("date", date);
      toastResult(await addDebtPayment(row.debtId!, fd));
    });
  };
  return (
    <IconTooltip label="Mark as paid">
      <Button variant="ghost" size="icon-sm" aria-label={`Mark ${row.label} as paid`} disabled={pending} onClick={pay}>
        <Check className="size-3.5" />
      </Button>
    </IconTooltip>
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

/** A track that fills with what the month costs. `unpaid` is the part of it still to be paid,
 *  drawn paler at the end. The fill stops at the limit; the words say how far over it went. */
function FillBar({ fill, unpaid = 0, big, label }: { fill: BudgetFill; unpaid?: number; big?: boolean; label: string }) {
  const share = Math.min(1, fill.spent / fill.limit);
  const paid = Math.min(1, (fill.spent - unpaid) / fill.limit);
  return (
    <div
      role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)} aria-valuetext={`${percent(fill.spent, fill.limit)}% used`}
      className={cn("flex w-full overflow-hidden rounded-full bg-secondary", big ? "h-5" : "h-2")}
    >
      <div className={cn("h-full shrink-0 transition-[width] duration-500", FILL[fill.status])} style={{ width: `${paid * 100}%` }} />
      {share > paid && (
        <div
          className={cn("h-full shrink-0 opacity-35", FILL[fill.status])}
          style={{ width: `${(share - paid) * 100}%` }}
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
  fills, budget, rows, month, today,
}: {
  fills: BudgetFill[];
  budget: Budget;
  rows: ExpenseRow[];
  month: string;
  today: string;
}) {
  const open = month === today.slice(0, 7);
  const total = fills.find((f) => f.category == null);
  const categories = fills.filter((f) => f.category != null);
  const due = rows.filter((r) => r.unpaid && r.date.startsWith(month));
  const bills = new Map(spendByCategory(due).map((c) => [c.category, c.total]));
  const unpaid = spentIn(due);
  const free = total ? total.limit - total.spent : 0;
  const days = daysLeft(today);
  return (
    <div className="card-surface panel-body">
      <PanelHead
        title={`Budget · ${monthName(month)}`}
        info={say(
          "Counts everything you spent this month: what you typed here, bills and subscriptions, and payments on the debts you marked as an expense. A bar turns amber at 80% and red when it's full. Bills, subscriptions and debt payments count from the 1st, and the paler part is what's still to be paid. Changing a limit re-judges past months too.",
          "How full is the piggy bank’s plate? It counts everything you spent this month: what you typed here, bills and subscriptions, and payments on the debts you marked as an expense. A bar turns amber at 80% and red when it’s full. Bills, subscriptions and debt payments count from the 1st, and the paler part is what's still to be paid. Changing a limit re-judges past months too.",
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
          <div className="mt-3"><FillBar fill={total} unpaid={unpaid} big label="Monthly budget" /></div>
          {(unpaid > 0 || (open && free > 0)) && (
            <p className="mt-2.5 text-caption text-muted-foreground">
              {unpaid > 0 && <><Amt>{fmtVND(unpaid)}</Amt> of it isn&rsquo;t paid yet (the paler part). </>}
              {open && free > 0 && <>You have about <Amt>{fmtVND(Math.floor(free / days))}</Amt> a day left to spend for {days === 1 ? "today" : `the next ${days} days, today included`}.</>}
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
              <FillBar fill={f} unpaid={bills.get(f.category!)} label={`${categoryLabel(f.category!)} budget`} />
              <div className="text-caption text-muted-foreground">
                <Amt>{fmtVND(f.spent)}</Amt> of <Amt>{fmtVND(f.limit)}</Amt> · {percent(f.spent, f.limit)}%
                {bills.has(f.category!) && <> · <Amt>{fmtVND(bills.get(f.category!)!)}</Amt> not paid yet</>}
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

/** What each of six months cost, its bills counted from the 1st and the unpaid ones drawn paler.
 *  Each column is a button that opens its month. */
function MonthBars({ months, selected, onPick }: { months: ReturnType<typeof monthsTo>; selected: string | null; onPick: (m: string) => void }) {
  const max = Math.max(1, ...months.map((m) => m.spent));
  return (
    <div className="card-surface panel-body">
      <PanelHead
        title="Spent per month"
        info="Bills, subscriptions and debt payments count from the 1st of their month. The paler part isn't paid yet."
      />
      <div className="mt-5 flex h-52 gap-1.5">
        {months.map((m) => (
          <button
            key={m.month}
            type="button"
            aria-pressed={m.month === selected}
            aria-label={`${monthName(m.month)}: ${fmtVND(m.spent)}${m.unpaid ? `, ${fmtVND(m.unpaid)} of it not paid yet` : ""}`}
            onClick={() => onPick(m.month)}
            className="flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-1.5 rounded-xl px-0.5 py-2 transition-colors hover:bg-pane aria-pressed:bg-pane"
          >
            <span className="flex min-h-0 w-full flex-1 items-end justify-center">
              <span
                className="flex w-full max-w-10 flex-col overflow-hidden rounded-t-md"
                style={{ height: `${m.spent ? Math.max(3, (m.spent / max) * 100) : 0}%` }}
              >
                {m.unpaid > 0 && <span className="shrink-0 bg-(--chart-ink) opacity-35" style={{ height: `${(m.unpaid / m.spent) * 100}%` }} />}
                <span className="flex-1 bg-(--chart-ink)" />
              </span>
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

/** `before` is the month before, to compare with; null when the period isn't a single month. */
function WhereItWent({ rows, before }: { rows: ExpenseRow[]; before: ExpenseRow[] | null }) {
  const spend = spendByCategory(rows);
  const total = spend.reduce((a, c) => a + c.total, 0);
  const last = new Map(spendByCategory(before ?? []).map((c) => [c.category, c.total]));
  return (
    <div className="card-surface panel-body">
      <PanelHead title="Where it went" />
      {spend.length === 0 ? (
        <p className="mt-4 text-body-sm text-muted-foreground">
          {say("Nothing spent in this period.", "Not a coin out the door in these days.")}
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
              {before && <div className="text-caption text-muted-foreground">
                {last.has(c.category) ? <><Amt>{fmtVND(last.get(c.category)!)}</Amt> the month before</> : "Nothing the month before"}
              </div>}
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
            {r.expense?.photo_at ? <PhotoThumb key={r.key} expense={r.expense} name={name} /> : <EntityAvatar name={name} />}
            <div className="min-w-0">
              <div className="font-semibold break-words whitespace-normal">{name}</div>
              <div className="text-caption whitespace-normal text-muted-foreground">
                <span className="max-sm:hidden">
                  {r.source === "typed" ? "Typed here" : SOURCES[r.source].label}
                </span>
                {/* A phone drops the category and date columns, so both move in here, a line each:
                    the column is too narrow to share one. */}
                {r.label && <div className="sm:hidden">{categoryLabel(r.category)}</div>}
                <div className="whitespace-nowrap sm:hidden">
                  {Number(r.date.slice(8))} {MONTHS[Number(r.date.slice(5, 7)) - 1]}{r.time && `, ${r.time}`}
                </div>
                {r.unpaid && (
                  <span className="whitespace-nowrap text-warning max-sm:block">
                    <span className="max-sm:hidden"> · </span>Not {r.source === "payment" ? "paid" : "billed"} yet
                  </span>
                )}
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
      accessorFn: stamp,
      size: 160,
      meta: { phone: false },
      cell: ({ row: { original: r } }) => (
        <span className="tabular-nums">{r.date}{r.time && <span className="text-muted-foreground"> {r.time}</span>}</span>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      accessorFn: (r) => r.amount,
      size: 170,
      meta: { align: "right", phone: 122 },
      cell: ({ row: { original: r } }) => (
        <span data-amount className={cn("font-mono font-semibold tabular-nums", r.unpaid && "text-muted-foreground")}>
          {fmtVND(r.amount)}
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
              to the next expense when this one is deleted. */}
          {r.unpaid && r.debtId != null && <MarkPaid key={r.key} row={r} today={today} />}
          {r.source === "typed" ? <ExpenseActions key={r.key} expense={r.expense!} today={today} /> : (
            <IconTooltip label={`Change it on ${SOURCES[r.source].page}`}>
              <Button
                // A phone's row has room for one button, and paying the bill is the one you'd want.
                className={r.debtId != null ? "max-sm:hidden" : undefined}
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

// ---------- the period ----------

/** Inclusive days. */
interface Period { from: string; to: string }

const monthEnd = (m: string) => addMonths(`${m}-31`, 0);
const wholeMonth = (m: string): Period => ({ from: `${m}-01`, to: monthEnd(m) });
/** The month a period is exactly, or null when it's anything else. */
const asMonth = (p: Period) => {
  const m = p.from.slice(0, 7);
  return p.from === `${m}-01` && p.to === monthEnd(m) ? m : null;
};
const daysIn = (from: string, to: string) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1);

/** Which days the page is about: a month or a quick range from the list, or any two dates. */
function PeriodFilter({ value, onChange, now, oldest }: { value: Period; onChange: (p: Period) => void; now: string; oldest: string }) {
  const options: { id: string; label: string; period: Period }[] = [
    { id: "this", label: "This month", period: wholeMonth(now) },
    { id: "last", label: "Last month", period: wholeMonth(shiftMonth(now, -1)) },
    { id: "3m", label: "Last 3 months", period: { from: `${shiftMonth(now, -2)}-01`, to: monthEnd(now) } },
    { id: "year", label: `All of ${now.slice(0, 4)}`, period: { from: `${now.slice(0, 4)}-01-01`, to: monthEnd(now) } },
    { id: "all", label: "All time", period: { from: `${oldest}-01`, to: monthEnd(now) } },
  ];
  for (let m = shiftMonth(now, -2); m >= oldest; m = shiftMonth(m, -1)) options.push({ id: m, label: monthName(m), period: wholeMonth(m) });
  const active = options.find((o) => o.period.from === value.from && o.period.to === value.to);
  const labels = { ...Object.fromEntries(options.map((o) => [o.id, o.label])), custom: "Custom dates" };
  const date = (label: string, key: keyof Period) => (
    <Input
      type="date" aria-label={label} value={value[key]} className="w-auto min-w-0 flex-1 sm:flex-none"
      onChange={(e) => {
        const day = e.currentTarget.value;
        if (!day) return;
        // Moving one end past the other takes that one along, so the range is never backwards.
        onChange(key === "from" ? { from: day, to: day > value.to ? day : value.to } : { from: day < value.from ? day : value.from, to: day });
      }}
    />
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={active?.id ?? "custom"} items={labels}
        onValueChange={(id) => {
          const o = options.find((x) => x.id === id);
          if (o) onChange(o.period);
        }}
      >
        <SelectTrigger aria-label="Period" className="w-full sm:w-44"><SelectValue /></SelectTrigger>
        <SelectContent>
          {!active && <SelectItem value="custom">{labels.custom}</SelectItem>}
          {options.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
        {date("From", "from")}
        <span className="text-muted-foreground">–</span>
        {date("To", "to")}
      </div>
    </div>
  );
}

/**
 * What you spend over a period (this month, until you pick another), and how full the budget is.
 * The sums are `lib/expenses.ts`, which also says what counts. The budget is a monthly one, so its
 * panel follows a period that's a single month, and is about this month otherwise.
 */
export function ExpensesManager({
  rows, budget, today, scene,
}: {
  /** Newest first, this month's unpaid bills included. */
  rows: ExpenseRow[];
  budget: Budget;
  today: string;
  /** The comic-book look's opening panel; absent in the classic one. */
  scene?: React.ReactNode;
}) {
  const now = today.slice(0, 7);
  const [period, setPeriod] = React.useState<Period>(() => wholeMonth(now));
  const picked = asMonth(period);
  const month = picked ?? now;
  const oldest = rows.at(-1)?.date.slice(0, 7) ?? now;

  const columns = React.useMemo(() => makeColumns(today), [today]);
  const mine = React.useMemo(() => rows.filter((r) => r.date >= period.from && r.date <= period.to), [rows, period]);
  // The bars stay put while you look through recent months, and follow you further back.
  const months = React.useMemo(
    () => monthsTo(rows, month > shiftMonth(now, -6) ? now : month),
    [rows, month, now],
  );
  const spent = spentIn(mine);
  const unpaid = spentIn(mine.filter((r) => r.unpaid));
  const top = spendByCategory(mine)[0];
  // Bills land in lumps on their own days, so a daily average only means something without them,
  // and only over the days there have been.
  const first = `${oldest}-01`;
  const days = daysIn(period.from > first ? period.from : first, period.to < today ? period.to : today);
  const everyday = spentIn(mine.filter((r) => r.source === "typed" || r.source === "card"));
  const fills = React.useMemo(() => budgetFills(budget, rows, month), [budget, rows, month]);
  const before = shiftMonth(month, -1);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Expenses" actions={<AddExpenseDialog today={today} />}>
        {say(
          <>What you spend, and how much of your budget is left. Bills and subscriptions are counted for you, and so are payments on any debt you marked as an expense. Investments and deposits stay out. Nothing here changes your net worth.</>,
          <>Every coin out the door, and how much of your budget is left! Bills and subscriptions are counted for you, and so are payments on any debt you marked as an expense. Investments and deposits stay out. Nothing here changes your net worth.</>,
        )}
      </PageHeader>

      {scene}

      {/* Always about the month you can still do something about, whichever one you're viewing. */}
      <BudgetAlert fills={month === now ? fills : budgetFills(budget, rows, now)} />

      <PeriodFilter value={period} onChange={setPeriod} now={now} oldest={oldest} />

      <BudgetPanel fills={fills} budget={budget} rows={rows} month={month} today={today} />

      <SummaryCards
        stats={[
          {
            label: "Spent",
            value: fmtVND(spent),
            sub: unpaid > 0 ? `${fmtVND(unpaid)} not paid yet`
              : picked ? `${fmtVND(spentIn(rows, before))} in ${monthName(before)}`
                : `${mine.length} expense${mine.length === 1 ? "" : "s"}`,
            subAmount: unpaid > 0 || picked != null,
          },
          { label: "Everyday spending per day", value: fmtVND(everyday / days), sub: `Without bills, over ${days} day${days === 1 ? "" : "s"}` },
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
        <MonthBars months={months} selected={picked} onPick={(m) => setPeriod(wholeMonth(m))} />
        <WhereItWent rows={mine} before={picked ? rows.filter((r) => r.date.startsWith(before)) : null} />
      </div>

      <div className="overflow-hidden card-surface panel-body">
        <DataTable
          columns={columns}
          data={mine}
          initialSorting={[{ id: "date", desc: true }]}
          pageSize={20}
          emptyMessage={say("Nothing recorded in this period.", "The ledger is blank for these days.")}
          storageKey="expenses"
        />
      </div>
    </div>
  );
}
