"use client";

import * as React from "react";
import { say } from "@/components/comic/say";
import type { ColumnDef } from "@/components/data-table";
import { Menu } from "@animate-ui/react/primitives/base-ui/menu";
import { Archive, ArchiveRestore, ArrowDownUp, Pencil, Plus, Target, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { INTEREST_TYPES, TERM_UNITS, type InterestType, type Saving, type TermUnit, type SavingMovement, type FundOption } from "@/lib/types";
import {
  addSaving, addSavingMovement, archiveSaving, archiveSavings, deleteSaving, deleteSavingMovement, deleteSavings,
  earmarkSavings, updateSaving,
} from "@/app/actions";
import { cn } from "@/lib/utils";
import { fmtTerm, fmtVND } from "@/lib/format";
import { currentValue, isMatured, maturityDate, maturityValue, netPrincipal, summarize, termFor } from "@/lib/savings";
import { ValueOverTime, buildDailySeries } from "@/components/value-over-time";
import { EntityAvatar } from "@/components/entity-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { SummaryCards } from "@/components/stat-card";
import { PageHeader } from "@/components/page-header";
import { GoalBar } from "@/components/goal-strip";
import { Amt } from "@/components/amt";
import { BulkButton, DataTable, MENU_ITEM, MENU_POPUP, useBulkAction, type RowSelection } from "@/components/data-table";
import { AddRecurringDialog } from "@/components/add-recurring-dialog";
import { depositOptions } from "@/lib/recurring";

type ActionResult = { ok: boolean; message: string };

export type { FundOption } from "@/lib/types";

/** The "no goal" option. Base UI's Select needs a real value, and "" round-trips through
 *  FormData as null (`num("")` → null), which is exactly what an un-earmarked deposit is. */
const NO_GOAL = "";

/** The Savings page's "Add recurring" offers what feeds a deposit, not what buys a holding. */
const SAVINGS_RULE_KINDS = ["deposit", "topup"] as const;

/** Without `items`, the closed select showed the raw value ("simple") rather than this. */
const INTEREST_LABELS: Record<InterestType, string> = {
  simple: "Simple (paid at maturity)",
  compound: "Compound (monthly)",
};

const TERM_UNIT_LABELS: Record<TermUnit, string> = { day: "Days", week: "Weeks", month: "Months", year: "Years" };

function SavingForm({
  action,
  saving,
  funds,
  all,
  onDone,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  saving?: Saving;
  /** Sinking-fund goals a deposit can be earmarked for. */
  funds: FundOption[];
  /** Every deposit, for the "Rolled over from" picker. */
  all: Saving[];
  onDone?: () => void;
}) {
  const [pending, startTransition] = React.useTransition();
  const [goalId, setGoalId] = React.useState(String(saving?.goal_id ?? NO_GOAL));
  const [autoRollover, setAutoRollover] = React.useState(saving?.auto_rollover === 1);
  const today = new Date().toLocaleDateString("sv-SE");
  // The term, its unit and the start decide the maturity date, and picking a maturity date
  // writes the term back (`termFor`), so all four stay controlled. Only the term and unit are
  // posted: the date is derived, and storing it as well would be two answers to one question.
  const [term, setTerm] = React.useState(saving ? String(saving.term_months) : "");
  const [unit, setUnit] = React.useState<TermUnit>(saving?.term_unit ?? "month");
  const [start, setStart] = React.useState(saving?.start_date ?? today);
  const termN = Number(term);
  const maturity = start && Number.isInteger(termN) && termN > 0
    ? maturityDate({ start_date: start, term_months: termN, term_unit: unit })
    : "";
  const pickMaturity = (date: string) => {
    const t = date && start ? termFor(start, date, unit) : null;
    if (!t) return void (date && toast.error("The maturity date has to be after the deposit date."));
    setTerm(String(t.term));
    setUnit(t.unit);
  };
  // "" is "new money", for the same FormData reason as NO_GOAL.
  const [rolledFrom, setRolledFrom] = React.useState(String(saving?.rolled_from ?? ""));
  // Matured deposits not already rolled into another one (this deposit's own source stays).
  const taken = new Set(all.filter((d) => d.id !== saving?.id).map((d) => d.rolled_from));
  const sources = all.filter((d) => d.id !== saving?.id && !taken.has(d.id) && isMatured(d));
  const sourceLabel = (d: Saving) => `${d.bank ?? "Term deposit"} · ${fmtVND(d.principal)} · matured ${maturityDate(d)}`;
  const rolledLabel = sources.find((d) => String(d.id) === rolledFrom);
  const formRef = React.useRef<HTMLFormElement>(null);
  const goalLabel = funds.find((f) => String(f.id) === goalId)?.name ?? "Not earmarked";

  return (
    <form
      ref={formRef}
      action={(fd) =>
        startTransition(async () => {
          const res = await action(fd);
          if (res.ok) {
            toast.success(res.message);
            if (!saving) {
              formRef.current?.reset();
              setTerm("");
              setUnit("month");
              setStart(today);
            }
            onDone?.();
          } else toast.error(res.message);
        })
      }
      className="grid gap-4 sm:grid-cols-2"
    >
      <div className="grid gap-2">
        <Label htmlFor="s-bank">Bank / label (optional)</Label>
        <Input id="s-bank" name="bank" defaultValue={saving?.bank ?? undefined} placeholder="e.g. Techcombank" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="s-principal">Principal (VND)</Label>
        <CurrencyInput id="s-principal" name="principal" defaultValue={saving?.principal} placeholder="100.000.000" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="s-rate">Interest rate (% / year)</Label>
        <Input id="s-rate" name="rate" type="number" min="0" step="0.01" defaultValue={saving?.rate} placeholder="6.5" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="s-term">Term</Label>
        <div className="flex gap-2">
          <Input
            id="s-term" name="term_months" type="number" min="1" step="1" placeholder="12" required
            value={term} onChange={(e) => setTerm(e.target.value)}
          />
          <Select
            name="term_unit" value={unit} items={TERM_UNIT_LABELS}
            onValueChange={(v) => v != null && setUnit(v as TermUnit)}
          >
            <SelectTrigger aria-label="Term unit" className="w-32 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TERM_UNITS.map((u) => (
                <SelectItem key={u} value={u}>
                  {TERM_UNIT_LABELS[u]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid content-start gap-2">
        <Label htmlFor="s-start">Deposit date</Label>
        <Input id="s-start" name="start_date" type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
      </div>
      <div className="grid content-start gap-2">
        <Label htmlFor="s-maturity">Maturity date</Label>
        {/* No name: it's derived from the term, and sets the term when you pick a date. */}
        <Input
          id="s-maturity" type="date" min={start || undefined}
          value={maturity} onChange={(e) => pickMaturity(e.target.value)}
        />
        <p className="text-caption text-muted-foreground">
          Pick it instead of a term and the term follows — in months when it lands on one,
          otherwise in days.
        </p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="s-interest">Interest type</Label>
        <Select name="interest_type" defaultValue={saving?.interest_type ?? "simple"} items={INTEREST_LABELS}>
          <SelectTrigger id="s-interest" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {INTEREST_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{INTEREST_LABELS[t]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {funds.length > 0 && (
        <div className="grid gap-2">
          <Label htmlFor="s-goal">Earmark for (optional)</Label>
          <Select name="goal_id" value={goalId} onValueChange={(v) => setGoalId(v ?? NO_GOAL)}>
            <SelectTrigger id="s-goal" className="w-full">
              <SelectValue>{goalLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_GOAL}>Not earmarked</SelectItem>
              {funds.map((f) => (
                <SelectItem key={f.id} value={String(f.id)}>
                  {f.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {sources.length > 0 && (
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="s-rolled">Rolled over from (optional)</Label>
          <Select name="rolled_from" value={rolledFrom} onValueChange={(v) => setRolledFrom(String(v ?? ""))}>
            <SelectTrigger id="s-rolled" className="w-full">
              <SelectValue>{rolledLabel ? sourceLabel(rolledLabel) : "New money"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">New money</SelectItem>
              {sources.map((d) => (
                <SelectItem key={d.id} value={String(d.id)}>
                  {sourceLabel(d)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {rolledLabel && (
            <p className="text-caption text-muted-foreground">
              That deposit is archived as of this one&apos;s start date, and only what you add on
              top of its payout counts toward your streak.
            </p>
          )}
        </div>
      )}
      <div className="grid gap-1 sm:col-span-2">
        <label className="flex items-center gap-2 text-body-sm">
          <Checkbox checked={autoRollover} onCheckedChange={setAutoRollover} />
          Roll over at maturity
        </label>
        <input type="hidden" name="auto_rollover" value={autoRollover ? "on" : ""} />
        {autoRollover && (
          <p className="text-caption text-muted-foreground">
            On the day it matures, principal and interest go into a new deposit on these same
            terms, and this one is archived. Edit the new one if the bank&apos;s rate changed.
          </p>
        )}
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="s-note">Note (optional)</Label>
        <Input id="s-note" name="note" defaultValue={saving?.note ?? undefined} />
      </div>
      {funds.length > 0 && (
        <p className="text-caption text-muted-foreground sm:col-span-2">
          An earmarked deposit still counts once — here, under Savings. It also fills the
          fund it&apos;s tied to, and is left out of net-worth goals, since it&apos;s
          already spoken for.
        </p>
      )}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : saving ? "Update deposit" : "Add deposit"}
        </Button>
      </div>
    </form>
  );
}

function AddDepositDialog({ funds, all }: { funds: FundOption[]; all: Saving[] }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <Plus className="size-3.5" />
        New deposit
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New deposit</DialogTitle>
        </DialogHeader>
        <SavingForm action={addSaving} funds={funds} all={all} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Top-ups and withdrawals on one deposit: the form, and the history under it. */
function MovementsDialog({ saving, held }: { saving: Saving; held: number }) {
  const [pending, startTransition] = React.useTransition();
  const [kind, setKind] = React.useState<"withdraw" | "topup">("withdraw");
  const formRef = React.useRef<HTMLFormElement>(null);
  const today = new Date().toLocaleDateString("sv-SE");
  const history = [...saving.movements].reverse();
  const label = saving.bank ?? "Term deposit";

  const run = (fn: () => Promise<ActionResult>, after?: () => void) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(res.message);
        after?.();
      } else toast.error(res.message);
    });

  return (
    <Dialog>
      <IconTooltip label="Withdraw or top up">
        <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Withdraw or top up" />}>
          <ArrowDownUp className="size-3.5" />
        </DialogTrigger>
      </IconTooltip>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Withdraw or top up — {label}</DialogTitle>
          <DialogDescription>
            Holds <Amt>{fmtVND(Math.round(held))}</Amt>{" "}today. Money you take out stops earning the
            day it leaves; a top-up earns the deposit&apos;s rate from the day it lands.
          </DialogDescription>
        </DialogHeader>

        <form
          ref={formRef}
          action={(fd) => run(() => addSavingMovement(saving.id, fd), () => formRef.current?.reset())}
          className="grid gap-3 sm:grid-cols-2"
        >
          <input type="hidden" name="kind" value={kind} />
          <div className="flex gap-0.5 justify-self-start rounded-full bg-pane p-1 sm:col-span-2">
            {(["withdraw", "topup"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-body-sm font-semibold transition-colors",
                  kind === k ? "bg-card text-foreground shadow-[0_1px_3px_rgb(14_15_12/0.14)] dark:bg-pane-2" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {k === "withdraw" ? "Withdraw" : "Top up"}
              </button>
            ))}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`m-date-${saving.id}`}>Date</Label>
            <Input id={`m-date-${saving.id}`} name="date" type="date" defaultValue={today} min={saving.start_date} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`m-amount-${saving.id}`}>Amount (VND)</Label>
            <CurrencyInput id={`m-amount-${saving.id}`} name="amount" placeholder="5.000.000" required />
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor={`m-note-${saving.id}`}>Note (optional)</Label>
            <Input id={`m-note-${saving.id}`} name="note" />
          </div>
          <Button type="submit" disabled={pending} className="sm:col-span-2">
            {pending ? "Saving…" : kind === "withdraw" ? "Record withdrawal" : "Record top-up"}
          </Button>
        </form>

        {history.length > 0 && (
          <div className="mt-2">
            <div className="mb-1 text-caption text-muted-foreground">History</div>
            {history.map((m) => (
              <MovementRow key={m.id} movement={m} pending={pending} onDelete={() => run(() => deleteSavingMovement(m.id))} />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MovementRow({ movement, pending, onDelete }: { movement: SavingMovement; pending: boolean; onDelete: () => void }) {
  const out = movement.amount < 0;
  return (
    <div className="flex items-center gap-3 border-b py-1.5 text-body-sm last:border-0">
      <span className="tabular-nums text-muted-foreground">{movement.date}</span>
      <span data-amount className={cn("font-mono font-semibold tabular-nums", out ? "text-destructive" : "text-accent-brand")}>
        {out ? "−" : "+"}{fmtVND(Math.abs(movement.amount))}
      </span>
      <span className="flex-1 truncate text-muted-foreground">{movement.note}</span>
      <IconTooltip label={out ? "Delete withdrawal" : "Delete top-up"}>
        <Button variant="ghost" size="icon-sm" aria-label="Delete movement" disabled={pending} onClick={onDelete}>
          <Trash2 className="size-3.5 text-destructive" />
        </Button>
      </IconTooltip>
    </div>
  );
}

/** The day an archived deposit stopped counting. */
function endOf(d: Saving): Date {
  return new Date(`${d.archived_date}T00:00:00Z`);
}

type SavingRow = {
  saving: Saving;
  archived: boolean;
  matured: boolean;
  cur: number;
  net: number;
  interest: number;
  matVal: number;
  /** Share of the term gone by, 0–1. */
  elapsed: number;
  daysLeft: number;
};

function SavingActions({ row, funds, all }: { row: SavingRow; funds: FundOption[]; all: Saving[] }) {
  const [editOpen, setEditOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const { saving, archived, matured, cur } = row;

  return (
    // Icon buttons carry their own air, so they take half the cell's padding back.
    <div className="-mx-2 flex justify-end">
      {!archived && <MovementsDialog saving={saving} held={cur} />}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <IconTooltip label="Edit deposit">
          <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Edit deposit" />}>
            <Pencil className="size-3.5" />
          </DialogTrigger>
        </IconTooltip>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit deposit</DialogTitle>
          </DialogHeader>
          <SavingForm action={(fd) => updateSaving(saving.id, fd)} saving={saving} funds={funds} all={all} onDone={() => setEditOpen(false)} />
        </DialogContent>
      </Dialog>
      <IconTooltip label={archived ? "Restore deposit" : matured ? "Archive — matured and withdrawn" : "Archive deposit"}>
        <Button
          variant={matured && !archived ? "outline" : "ghost"}
          size="icon-sm"
          aria-label={archived ? "Restore deposit" : "Archive deposit"}
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const res = await archiveSaving(saving.id, !archived);
              if (res.ok) toast.success(res.message);
              else toast.error(res.message);
            })
          }
        >
          {archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
        </Button>
      </IconTooltip>
      <IconTooltip label="Delete deposit">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete deposit"
          disabled={pending}
          onClick={() => {
            if (!confirm(`Delete the ${fmtVND(saving.principal)} deposit${saving.bank ? ` at ${saving.bank}` : ""}?`)) return;
            startTransition(async () => {
              const res = await deleteSaving(saving.id);
              if (res.ok) toast.success(res.message);
              else toast.error(res.message);
            });
          }}
        >
          <Trash2 className="size-3.5 text-destructive" />
        </Button>
      </IconTooltip>
    </div>
  );
}

function DepositCell({ row }: { row: SavingRow }) {
  const { saving, archived, matured } = row;
  const label = saving.bank ?? "Term deposit";
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <EntityAvatar name={label} color="var(--chart-4)" size="sm" className="max-sm:hidden" />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {/* The name keeps its width; the badges beside it are what get clipped. */}
          <span className="max-w-full shrink-0 truncate font-semibold">{label}</span>
          <span className="flex min-w-0 gap-1 overflow-hidden max-sm:hidden">
            {!archived && matured && <Badge variant="warning">Matured</Badge>}
            {saving.rolled_from != null && <Badge variant="tag">Rollover</Badge>}
            {!archived && saving.auto_rollover === 1 && <Badge variant="tag">Auto-renews</Badge>}
            {/* A recurring rule with no rate opens its deposits at 0% for you to fill in. */}
            {!archived && saving.rate === 0 && <Badge variant="warning">Rate not set</Badge>}
          </span>
        </div>
        <div className="truncate text-caption text-muted-foreground tabular-nums">
          {saving.rate}% · {fmtTerm(saving.term_months, saving.term_unit)}
          {archived ? ` · opened ${saving.start_date}` : (
            <>
              {/* On a phone Matures gives way, so its gist rides here. */}
              {/* Only where the column is wide enough to show the whole date. */}
              <span className="max-[1800px]:hidden"> · opened {saving.start_date}</span>
              <span className="sm:hidden"> · {matured ? "matured" : `matures ${maturityDate(saving)}`}</span>
            </>
          )}
        </div>
        {/* The Value column is what a phone keeps; this is how much of it is interest. */}
        <div className="truncate text-caption text-accent-brand sm:hidden">
          <Amt>{row.interest >= 0 ? "+" : ""}{fmtVND(row.interest)}</Amt> interest
        </div>
      </div>
    </div>
  );
}

/** The fund a deposit is set aside for — its own column, so it sorts and reads at a glance. */
function earmarkColumn(funds: FundOption[]): ColumnDef<SavingRow> {
  return {
    id: "earmark",
    header: "Earmark",
    accessorFn: (r) => funds.find((f) => f.id === r.saving.goal_id)?.name ?? "",
    size: 116,
    meta: { phone: false },
    cell: ({ getValue }) => {
      const name = getValue() as string;
      return name ? <span className="truncate">{name}</span> : <span className="text-muted-foreground">—</span>;
    },
  };
}

/** Deposits still at the bank: one line each, sortable, and selectable for bulk actions.
 *  With the checkbox column the widths add up to 1082px, what a 1440px screen has beside the
 *  open sidebar. Widen one and the row's buttons slide off the right edge there. */
function activeColumns(funds: FundOption[], all: Saving[]): ColumnDef<SavingRow>[] {
  return [
    {
      id: "bank",
      header: "Deposit",
      accessorFn: (r) => r.saving.bank ?? "Term deposit",
      size: 185,
      meta: { phone: 158 },
      cell: ({ row }) => <DepositCell row={row.original} />,
    },
    earmarkColumn(funds),
    {
      id: "matures",
      header: "Matures",
      accessorFn: (r) => maturityDate(r.saving),
      size: 140,
      meta: { phone: false },
      cell: ({ row }) => {
        const { saving, matured, elapsed, daysLeft } = row.original;
        return (
          <div className="grid gap-1">
            <span className="tabular-nums">{maturityDate(saving)}</span>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <GoalBar progress={elapsed} muted={matured} />
              </div>
              <span className="text-caption text-muted-foreground tabular-nums">
                {matured ? "done" : `${daysLeft}d left`}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      id: "principal",
      header: "Principal",
      accessorFn: (r) => r.net,
      size: 146,
      meta: { align: "right", phone: false },
      cell: ({ row }) => <span data-amount className="font-mono tabular-nums">{fmtVND(row.original.net)}</span>,
    },
    {
      id: "interest",
      header: "Interest",
      accessorFn: (r) => r.interest,
      size: 130,
      meta: { align: "right", phone: false },
      cell: ({ row }) => (
        <span data-amount className={cn("font-mono tabular-nums", row.original.interest >= 0 ? "text-accent-brand" : "text-destructive")}>
          {row.original.interest >= 0 ? "+" : ""}{fmtVND(row.original.interest)}
        </span>
      ),
    },
    {
      id: "value",
      header: "Value",
      accessorFn: (r) => r.cur,
      size: 177,
      meta: { align: "right", phone: 120 },
      cell: ({ row }) => (
        <div>
          <div data-amount className="font-mono font-semibold tabular-nums">{fmtVND(row.original.cur)}</div>
          {!row.original.matured && (
            <div className="truncate text-caption text-muted-foreground max-sm:hidden">
              <Amt>{fmtVND(row.original.matVal)}</Amt> at maturity
            </div>
          )}
        </div>
      ),
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      size: 144,
      cell: ({ row }) => <SavingActions row={row.original} funds={funds} all={all} />,
    },
  ];
}

function confirmDelete(rows: SavingRow[]): boolean {
  const total = rows.reduce((a, r) => a + r.saving.principal, 0);
  return confirm(
    rows.length === 1
      ? `Delete the ${fmtVND(total)} deposit${rows[0].saving.bank ? ` at ${rows[0].saving.bank}` : ""}?`
      : `Delete ${rows.length} deposits (${fmtVND(total)} principal) and their top-ups and withdrawals? This can't be undone — archive them instead to keep their history.`,
  );
}

function ActiveBulkActions({ rows, clear, funds }: { rows: SavingRow[]; clear: () => void; funds: FundOption[] }) {
  const { pending, run } = useBulkAction(clear);
  const ids = rows.map((r) => r.saving.id);
  const earmarked = rows.some((r) => r.saving.goal_id != null);
  return (
    <>
      {(funds.length > 0 || earmarked) && (
        <Menu.Root>
          <Menu.Trigger render={<BulkButton icon={Target} label="Earmark" disabled={pending} />} />
          <Menu.Portal>
            <Menu.Positioner sideOffset={4} align="end" className="isolate z-50">
              <Menu.Popup className={MENU_POPUP}>
                {funds.map((f) => (
                  <Menu.Item key={f.id} className={MENU_ITEM} onClick={() => run(() => earmarkSavings(ids, f.id))}>
                    For {f.name}
                  </Menu.Item>
                ))}
                {earmarked && (
                  <>
                    {funds.length > 0 && <Menu.Separator className="-mx-1 my-1 h-px bg-border" />}
                    <Menu.Item className={MENU_ITEM} onClick={() => run(() => earmarkSavings(ids, null))}>
                      Not earmarked
                    </Menu.Item>
                  </>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
      <BulkButton icon={Archive} label="Archive" disabled={pending} onClick={() => run(() => archiveSavings(ids, true))} />
      <BulkButton
        icon={Trash2}
        label="Delete"
        variant="destructive"
        disabled={pending}
        onClick={() => confirmDelete(rows) && run(() => deleteSavings(ids))}
      />
    </>
  );
}

function ArchivedBulkActions({ rows, clear }: { rows: SavingRow[]; clear: () => void }) {
  const { pending, run } = useBulkAction(clear);
  const ids = rows.map((r) => r.saving.id);
  return (
    <>
      <BulkButton icon={ArchiveRestore} label="Restore" disabled={pending} onClick={() => run(() => archiveSavings(ids, false))} />
      <BulkButton
        icon={Trash2}
        label="Delete"
        variant="destructive"
        disabled={pending}
        onClick={() => confirmDelete(rows) && run(() => deleteSavings(ids))}
      />
    </>
  );
}

const rowId = (r: SavingRow) => String(r.saving.id);

/** Archived deposits are history, so a table: one line each, sortable, newest out first. */
function archivedColumns(funds: FundOption[], all: Saving[]): ColumnDef<SavingRow>[] {
  return [
    {
      id: "bank",
      header: "Deposit",
      accessorFn: (r) => r.saving.bank ?? "Term deposit",
      size: 220,
      cell: ({ row }) => {
        const d = row.original.saving;
        return (
          <div>
            <div className="font-semibold">{d.bank ?? "Term deposit"}</div>
            <div className="text-caption text-muted-foreground tabular-nums">
              {d.rate}% · {fmtTerm(d.term_months, d.term_unit)} · opened {d.start_date}
            </div>
          </div>
        );
      },
    },
    earmarkColumn(funds),
    {
      id: "archived",
      header: "Closed",
      accessorFn: (r) => r.saving.archived_date,
      size: 145,
      cell: ({ row }) => <span className="tabular-nums">{row.original.saving.archived_date}</span>,
    },
    {
      id: "principal",
      header: "Principal",
      accessorFn: (r) => r.net,
      size: 155,
      meta: { align: "right" },
      cell: ({ row }) => <span data-amount className="font-mono tabular-nums">{fmtVND(row.original.net)}</span>,
    },
    {
      id: "interest",
      header: "Interest",
      accessorFn: (r) => r.interest,
      size: 145,
      meta: { align: "right" },
      cell: ({ row }) => (
        <span data-amount className="font-mono tabular-nums text-muted-foreground">
          {row.original.interest >= 0 ? "+" : ""}{fmtVND(row.original.interest)}
        </span>
      ),
    },
    {
      id: "value",
      header: "Payout",
      accessorFn: (r) => r.cur,
      size: 140,
      meta: { align: "right" },
      cell: ({ row }) => <span data-amount className="font-mono font-semibold tabular-nums">{fmtVND(row.original.cur)}</span>,
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      size: 110,
      cell: ({ row }) => <SavingActions row={row.original} funds={funds} all={all} />,
    },
  ];
}


export function SavingsManager({
  savings,
  funds,
  nowMs,
  scene,
}: {
  savings: Saving[];
  funds: FundOption[];
  /** Fixed by the server — deposits accrue by the second, so a client-read clock made the
   *  hydrated figures differ from the server's by a rounding step. Same as Debts. */
  nowMs: number;
  /** The comic-book look's opening panel (`components/comic/scenes.tsx`); absent in the classic one. */
  scene?: React.ReactNode;
}) {
  const now = React.useMemo(() => new Date(nowMs), [nowMs]);
  const open = savings.filter((d) => d.archived_date == null);
  // The tiles are what's at the bank now; the chart keeps an archived deposit until the
  // day you took it out.
  const s = summarize(open, now);
  const rows = React.useMemo<SavingRow[]>(
    () =>
      savings.map((saving) => {
        const archived = saving.archived_date != null;
        // An archived deposit is worth what it was the day you took it out.
        const at = archived ? endOf(saving) : now;
        const cur = currentValue(saving, at);
        const net = netPrincipal(saving, at);
        const startMs = Date.parse(saving.start_date + "T00:00:00Z");
        const endMs = Date.parse(maturityDate(saving) + "T00:00:00Z");
        const elapsed = Math.min(1, Math.max(0, (at.getTime() - startMs) / Math.max(1, endMs - startMs)));
        return {
          saving,
          archived,
          matured: isMatured(saving, now),
          cur,
          net,
          interest: cur - net,
          matVal: maturityValue(saving),
          elapsed,
          daysLeft: Math.max(0, Math.ceil((endMs - now.getTime()) / 86_400_000)),
        };
      }),
    [savings, now],
  );
  const active = rows.filter((r) => !r.archived);
  const inactive = rows.filter((r) => r.archived);
  // "all", "none" (not earmarked), or a fund's id.
  const [earmark, setEarmark] = React.useState("all");
  const shown = earmark === "all" ? active
    : active.filter((r) => (earmark === "none" ? r.saving.goal_id == null : String(r.saving.goal_id) === earmark));
  const deposits = React.useMemo(() => depositOptions(savings), [savings]);
  const activeCols = React.useMemo(() => activeColumns(funds, savings), [funds, savings]);
  const archivedCols = React.useMemo(() => archivedColumns(funds, savings), [funds, savings]);
  const activeSelection = React.useMemo<RowSelection<SavingRow>>(
    () => ({
      getRowId: rowId,
      noun: "deposit",
      actions: (picked, clear) => <ActiveBulkActions rows={picked} clear={clear} funds={funds} />,
    }),
    [funds],
  );
  const archivedSelection = React.useMemo<RowSelection<SavingRow>>(
    () => ({
      getRowId: rowId,
      noun: "deposit",
      actions: (picked, clear) => <ArchivedBulkActions rows={picked} clear={clear} />,
    }),
    [],
  );
  // Out from the day it's archived: a rollover opens the new deposit that same day, so counting
  // the old one too would show the money twice.
  const isOut = (d: Saving, at: Date) => d.archived_date != null && at >= endOf(d);
  // Baseline is what you'd put in and not taken out by then, so the band is interest, and
  // every top-up and withdrawal shows as a step on the day it happened.
  const series = buildDailySeries(
    savings,
    (d, at) => (isOut(d, at) ? 0 : currentValue(d, at)),
    (d, at) => {
      if (isOut(d, at)) return { base: 0, interest: 0 };
      const base = netPrincipal(d, at);
      return { base, interest: currentValue(d, at) - base };
    },
    nowMs,
  );

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <PageHeader
        title="Savings"
        actions={
          <>
            <AddRecurringDialog instruments={[]} deposits={deposits} funds={funds} kinds={SAVINGS_RULE_KINDS} />
            <AddDepositDialog funds={funds} all={savings} />
          </>
        }
      >
        {say(
          <>Term deposits — principal, annual rate, and term. Value accrues to maturity (simple pays at maturity; compound accrues monthly).</>,
          <>This is where money goes to train. Every term deposit has its principal, its annual rate and its term, and it grows until it matures. Simple interest pays out at the end. Compound interest builds every month.</>,
        )}
      </PageHeader>

      {scene}

      <SummaryCards
        stats={[
          { label: "Total principal", value: fmtVND(s.principal) },
          { label: "Current est. value", value: fmtVND(s.currentValue) },
          {
            label: "Est. interest earned",
            value: `${s.interest >= 0 ? "+" : ""}${fmtVND(s.interest)}`,
            tone: s.interest >= 0 ? "gain" : "loss",
          },
        ]}
      />

      {series.length > 1 && (
        <ValueOverTime
          title="Savings value over time"
          subtitle={say(
          "Estimated total as deposits accrue interest toward maturity",
          "Watch it grow: the estimated total as your deposits earn interest on the way to maturity.",
        )}
          series={series}
          stroke="var(--chart-positive)"
          areaFill="rgb(var(--positive-rgb) / 0.13)"
          bandFill="rgb(var(--positive-rgb) / 0.38)"
          tipLabel="Value"
          baseLabel="Principal"
          bandLabel="Interest"
          emptyMessage={say("No deposit history yet.", "No growth rings yet. They start with your first deposit.")}
        />
      )}

      <div className="overflow-hidden card-surface panel-body">
        {funds.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            <span className="text-caption text-muted-foreground">Filter</span>
            <Select
              value={earmark}
              onValueChange={(v) => setEarmark(String(v ?? "all"))}
              items={{ all: "All deposits", none: "Not earmarked", ...Object.fromEntries(funds.map((f) => [String(f.id), f.name])) }}
            >
              <SelectTrigger size="sm" aria-label="Earmark">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All deposits</SelectItem>
                <SelectItem value="none">Not earmarked</SelectItem>
                {funds.map((f) => <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <DataTable
          columns={activeCols}
          data={shown}
          initialSorting={[{ id: "matures", desc: false }]}
          emptyMessage={earmark !== "all" ? say("No deposits match this filter.", "No deposits answer to that filter.")
            : inactive.length > 0 ? say("Nothing at the bank — every deposit is archived.", "The vault is empty: every deposit is archived.") : say("No deposits yet.", "The vault is empty. Add your first deposit.")}
          pageSize={10}
          storageKey="savings"
          selection={activeSelection}
        />
      </div>

      {inactive.length > 0 && (
        <details className="overflow-hidden card-surface">
          <summary className="cursor-pointer list-none px-[18px] py-3.5 text-body-sm font-semibold">
            Archived · {inactive.length} deposit{inactive.length > 1 ? "s" : ""} ·{" "}
            <span className="font-normal text-muted-foreground">withdrawn, no longer counted in net worth</span>
          </summary>
          <div className="border-t border-divider-soft panel-body">
            <DataTable
              columns={archivedCols}
              data={inactive}
              initialSorting={[{ id: "archived", desc: true }]}
              emptyMessage=""
              pageSize={10}
              storageKey="savings-archived"
              selection={archivedSelection}
            />
          </div>
        </details>
      )}
    </div>
  );
}
