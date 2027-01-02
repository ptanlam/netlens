"use client";

import * as React from "react";
import { say } from "@/components/comic/say";
import type { ColumnDef } from "@/components/data-table";
import { CheckCheck, Pencil, Plus, RotateCcw, TriangleAlert, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  DEBT_KINDS, INTEREST_TYPES, type CardCharge, type Debt, type DebtKind, type DebtPayment,
} from "@/lib/types";
import {
  addDebt, addDebtPayment, archiveDebt, deleteDebt, deleteDebtPayment, deleteDebts, settleDebts,
  updateDebt, updateDebtPayment,
} from "@/app/actions";
import { cn } from "@/lib/utils";
import { fmtVND } from "@/lib/format";
import {
  chargedSince, debtOwed, isInstallment, isMatured, lastInstallment, isRevolving, maturityDate, maturityValue, paidOff, paidThisMonth,
} from "@/lib/savings";
import { CardUsage } from "@/components/card-usage";
import { ValueOverTime, buildDailySeries } from "@/components/value-over-time";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { BulkButton, DataTable, useBulkAction, type RowSelection } from "@/components/data-table";
import { SummaryCards } from "@/components/stat-card";
import { PageHeader } from "@/components/page-header";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Amt } from "@/components/amt";

/** `warning`: a monthly budget on the Expenses page that a card payment filled. */
type ActionResult = { ok: boolean; message: string; warning?: string | null };

const KIND_LABEL: Record<DebtKind, string> = {
  fixed: "Fixed term (interest on the original amount)",
  flexible: "Flexible (interest on the remaining balance)",
  credit: "Credit card (equal monthly payments)",
};

interface DebtRow {
  debt: Debt;
  payments: DebtPayment[];
  /** Card charges (credit cards only; empty for a loan). */
  charges: CardCharge[];
  /** What's still outstanding — always 0 once settled. `debtOwed` on a `fixed` loan keeps
   *  accruing toward maturity however much you've repaid, so without this a debt you'd
   *  closed would climb back out of zero the next day. Settling it is what says stop. */
  owed: number;
  paid: number;
  /** The principal, plus the charges on a card that has no period. */
  borrowed: number;
  maturityMs: number;
  isCredit: boolean;
  settled: boolean;
  paidThisMonth: boolean;
}

function DebtForm({
  action,
  debt,
  borrowed,
  onDone,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  debt?: Debt;
  /** What was borrowed, when that's more than `principal` (an older card with charges on it). */
  borrowed?: number;
  onDone?: () => void;
}) {
  const [pending, startTransition] = React.useTransition();
  const [kind, setKind] = React.useState<DebtKind>(debt?.kind ?? "fixed");
  const credit = kind === "credit";
  // Null until you choose: a card's payments are usually spending, a loan's usually aren't.
  const [marked, setMarked] = React.useState<boolean | null>(debt ? debt.is_expense === 1 : null);
  const isExpense = marked ?? credit;
  const formRef = React.useRef<HTMLFormElement>(null);
  const today = new Date().toLocaleDateString("sv-SE");

  return (
    <form
      ref={formRef}
      // Not `action`: React empties a form after its action runs, so an error would wipe what you typed.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(async () => {
          const res = await action(fd);
          if (res.ok) {
            toast.success(res.message);
            if (!debt) {
              formRef.current?.reset();
              setKind("fixed");
              setMarked(null);
            }
            onDone?.();
          } else toast.error(res.message);
        });
      }}
      className="grid gap-4 sm:grid-cols-2"
    >
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="d-kind">Debt type</Label>
        <Select name="kind" items={KIND_LABEL} value={kind} onValueChange={(v) => v != null && setKind(v as DebtKind)}>
          <SelectTrigger id="d-kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DEBT_KINDS.map((k) => (
              <SelectItem key={k} value={k}>{KIND_LABEL[k]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="d-lender">Lender / label (optional)</Label>
        <Input id="d-lender" name="lender" defaultValue={debt?.lender ?? undefined} placeholder="e.g. Visa credit card" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="d-principal">Amount borrowed (VND)</Label>
        <CurrencyInput
          id="d-principal"
          name="principal"
          defaultValue={borrowed ?? debt?.principal}
          placeholder="20.000.000"
          required
        />
      </div>
      {credit ? (
        <div className="grid gap-2">
          <Label htmlFor="d-monthly">Monthly payment (VND)</Label>
          <CurrencyInput
            id="d-monthly"
            name="monthly_payment"
            defaultValue={debt?.monthly_payment ?? undefined}
            placeholder="1.800.000"
            required
          />
        </div>
      ) : (
        <div className="grid gap-2">
          <Label htmlFor="d-rate">Interest rate (% / year)</Label>
          <Input id="d-rate" name="rate" type="number" min="0" step="0.01" defaultValue={debt?.rate} placeholder="10" required />
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="d-term">{credit ? "Period (months)" : "Term (months)"}</Label>
        <Input
          id="d-term"
          name="term_months"
          type="number"
          min="1"
          step="1"
          defaultValue={debt?.term_months || undefined}
          placeholder={credit ? "12" : "24"}
          required
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="d-start">{credit ? "First payment" : "Start date"}</Label>
        <Input id="d-start" name="start_date" type="date" defaultValue={debt?.start_date ?? today} required />
      </div>
      {!credit && (
        <div className="grid gap-2">
          <Label htmlFor="d-interest">Interest method</Label>
          <Select name="interest_type" defaultValue={debt?.interest_type ?? "compound"}>
            <SelectTrigger id="d-interest" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INTEREST_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {t === "simple" ? "Simple" : "Compound (monthly)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="grid gap-1 sm:col-span-2">
        <label className="flex items-center gap-2 text-body-sm font-semibold">
          <Checkbox checked={isExpense} onCheckedChange={setMarked} />
          Count payments as an expense
        </label>
        <p className="text-caption text-muted-foreground">
          What you pay on this debt then fills your budget on the Expenses page{credit && ", in place of purchases recorded on the card"}.
        </p>
        <input type="hidden" name="is_expense" value={isExpense ? "on" : ""} />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="d-note">Note (optional)</Label>
        <Input id="d-note" name="note" defaultValue={debt?.note ?? undefined} />
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : debt ? "Update debt" : "Add debt"}
        </Button>
      </div>
    </form>
  );
}

function AddDebtDialog() {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <Plus className="size-3.5" />
        Add debt
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add debt</DialogTitle>
        </DialogHeader>
        <DebtForm action={addDebt} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function EditDebtDialog({ debt, borrowed }: { debt: Debt; borrowed: number }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <IconTooltip label="Edit debt">
        <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Edit debt" />}>
          <Pencil className="size-3.5" />
        </DialogTrigger>
      </IconTooltip>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit debt</DialogTitle>
        </DialogHeader>
        <DebtForm action={(fd) => updateDebt(debt.id, fd)} debt={debt} borrowed={borrowed} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PaymentRow({ payment }: { payment: DebtPayment }) {
  const [editing, setEditing] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const run = (fn: () => Promise<ActionResult>, after?: () => void) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        if (res.warning) toast.warning(res.message, { description: res.warning });
        else toast.success(res.message);
        after?.();
      } else toast.error(res.message);
    });

  if (editing) {
    return (
      <form
        action={(fd) => run(() => updateDebtPayment(payment.id, fd), () => setEditing(false))}
        className="flex flex-wrap items-center gap-2 border-b py-1.5 last:border-0"
      >
        <Input name="date" type="date" defaultValue={payment.date} className="h-8 w-[9.5rem]" required />
        <CurrencyInput name="amount" defaultValue={payment.amount} className="h-8 w-32" required />
        <Input name="note" defaultValue={payment.note ?? ""} placeholder="Note" className="h-8 min-w-24 flex-1" />
        <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
      </form>
    );
  }

  return (
    <div className="flex items-center gap-3 border-b py-1.5 text-body-sm last:border-0">
      <span className="tabular-nums text-muted-foreground">{payment.date}</span>
      <span data-amount className="font-mono font-semibold tabular-nums text-accent-brand">
        −{fmtVND(payment.amount)}
      </span>
      <span className="min-w-0 flex-1 text-muted-foreground">{payment.note}</span>
      <IconTooltip label="Edit payment">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Edit payment"
          disabled={pending}
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-3.5" />
        </Button>
      </IconTooltip>
      <IconTooltip label="Delete payment">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete payment"
          disabled={pending}
          onClick={() => run(() => deleteDebtPayment(payment.id))}
        >
          <Trash2 className="size-3.5 text-destructive" />
        </Button>
      </IconTooltip>
    </div>
  );
}

function PaymentDialog({
  debt,
  payments,
  owed,
}: {
  debt: Debt;
  payments: DebtPayment[];
  /** Outstanding balance, computed once by the page against its fixed clock. Recomputing
   *  it here from `new Date()` would read a hair further into the interest than the row
   *  beside it — and "pay it all off" has to mean the figure you were shown. */
  owed: number;
}) {
  const [pending, startTransition] = React.useTransition();
  const formRef = React.useRef<HTMLFormElement>(null);
  const today = new Date().toLocaleDateString("sv-SE");
  // Filling the amount field means replacing state that `CurrencyInput` owns, and it has
  // no controlled mode — so the fill is a remount with a new starting value. `seq` is why
  // a second click works: keyed on the amount alone, clicking "pay it all off", typing
  // something else and clicking again would leave what you typed sitting there.
  const [fill, setFill] = React.useState<{ seq: number; amount: number } | null>(null);

  const totalPaid = payments.reduce((a, p) => a + p.amount, 0);
  // What it takes to be *free* of the debt — which for a `fixed` loan is not the balance
  // on screen. Its interest accrues on the original principal all the way to maturity no
  // matter when you pay, so clearing today's figure leaves the rest of the term's interest
  // still to come, and the balance climbs again tomorrow. The payoff is the full term
  // value less what you've already handed over. Flexible and credit balances are already
  // the real thing: pay them and they stay at zero.
  const payoffTotal = debt.kind === "fixed" ? maturityValue(debt) : owed;
  const payoff = Math.max(0, Math.round(debt.kind === "fixed" ? payoffTotal - totalPaid : payoffTotal));
  const history = [...payments].sort((a, b) => (a.date < b.date ? 1 : -1));

  const run = (fn: () => Promise<ActionResult>, after?: () => void) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        if (res.warning) toast.warning(res.message, { description: res.warning });
        else toast.success(res.message);
        after?.();
      } else toast.error(res.message);
    });

  return (
    <Dialog>
      <IconTooltip label="Record payment">
        <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Record payment" />}>
          <Wallet className="size-3.5" />
        </DialogTrigger>
      </IconTooltip>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Payments — {debt.lender ?? "Loan"}</DialogTitle>
          <DialogDescription>
            Currently owed <Amt>{fmtVND(owed)}</Amt> · paid so far <Amt>{fmtVND(totalPaid)}</Amt>
            {debt.kind === "credit" && debt.monthly_payment ? (
              <> · monthly <Amt>{fmtVND(debt.monthly_payment)}</Amt></>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <form
          ref={formRef}
          action={(fd) =>
            run(() => addDebtPayment(debt.id, fd), () => {
              setFill(null); // otherwise the next payment opens pre-filled with the old payoff
              formRef.current?.reset();
            })
          }
          className="grid gap-3 sm:grid-cols-2"
        >
          <div className="grid gap-2">
            <Label htmlFor={`p-date-${debt.id}`}>Date</Label>
            <Input id={`p-date-${debt.id}`} name="date" type="date" defaultValue={today} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`p-amount-${debt.id}`}>Amount paid (VND)</Label>
            <CurrencyInput
              key={fill?.seq ?? "typed"}
              id={`p-amount-${debt.id}`}
              name="amount"
              defaultValue={
                fill?.amount ??
                (debt.kind === "credit" ? debt.monthly_payment ?? undefined : undefined)
              }
              placeholder="5.000.000"
              required
            />
            {/* Under the field, not beside the label — sharing that row wrapped "Amount
                paid (VND)" onto two lines at every width the dialog is ever shown at. */}
            {payoff > 0 && (
              <button
                type="button"
                className="justify-self-start text-caption font-semibold text-accent-brand hover:underline"
                title={
                  debt.kind === "fixed"
                    ? "The full term's value, less what you've paid. A fixed loan charges its interest to maturity whether you clear it early or not, so paying only the balance shown leaves the rest still to come."
                    : "Clears the outstanding balance in full."
                }
                onClick={() => setFill((f) => ({ seq: (f?.seq ?? 0) + 1, amount: payoff }))}
              >
                Pay it all off — {fmtVND(payoff)}
              </button>
            )}
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor={`p-note-${debt.id}`}>Note (optional)</Label>
            <Input id={`p-note-${debt.id}`} name="note" />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Record payment"}
            </Button>
          </div>
        </form>

        <Separator />

        <div className="max-h-64 overflow-y-auto">
          {history.length === 0 ? (
            <p className="text-body-sm text-muted-foreground">No payments recorded yet.</p>
          ) : (
            history.map((p) => <PaymentRow key={p.id} payment={p} />)
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDebtButton({ debt }: { debt: Debt }) {
  const [pending, startTransition] = React.useTransition();
  return (
    <IconTooltip label="Delete debt">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Delete debt"
        disabled={pending}
        onClick={() => {
          if (!confirm(`Delete the ${fmtVND(debt.principal)} debt${debt.lender ? ` (${debt.lender})` : ""}? Its payments${debt.kind === "credit" ? " and charges" : ""} are removed too.`))
            return;
          startTransition(async () => {
            const res = await deleteDebt(debt.id);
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

function typeBadge(d: Debt) {
  // Kind is a tag; "Settled" and "Due" are states the loan has reached, so they take the pill.
  if (d.archived === 1) return <Badge variant="accent">Settled</Badge>;
  if (isMatured(d)) return <Badge variant="secondary">Due</Badge>;
  if (d.kind === "credit") return <Badge variant="tag">Credit</Badge>;
  return <Badge variant="tag">{d.kind === "flexible" ? "Flexible" : "Fixed"}</Badge>;
}

/** Close a paid-off debt, or reopen one. Prominent the moment there's nothing left to pay:
 *  that's when you want it, and it's the only thing that stops a `fixed` loan quietly
 *  accruing its way back out of zero. */
function SettleDebtButton({ debt, cleared }: { debt: Debt; cleared: boolean }) {
  const [pending, startTransition] = React.useTransition();
  const settled = debt.archived === 1;
  return (
    <IconTooltip label={settled ? "Reopen debt" : cleared ? "Mark settled — nothing left to pay" : "Mark settled"}>
      <Button
        variant={cleared && !settled ? "outline" : "ghost"}
        size="icon-sm"
        aria-label={settled ? "Reopen debt" : "Mark settled"}
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const res = await archiveDebt(debt.id, !settled);
            if (res.ok) toast.success(res.message);
            else toast.error(res.message);
          })
        }
      >
        {settled ? <RotateCcw className="size-3.5" /> : <CheckCheck className={cn("size-3.5", cleared && "text-accent-brand")} />}
      </Button>
    </IconTooltip>
  );
}

const columns: ColumnDef<DebtRow>[] = [
  {
    id: "debt",
    header: "Debt",
    enableSorting: false,
    size: 160,
    meta: { phone: 150 },
    cell: ({ row }) => {
      const d = row.original.debt;
      return (
        <div>
          <div className="whitespace-normal font-semibold">{d.lender ?? "Loan"}</div>
          <div className="whitespace-normal text-caption text-muted-foreground">
            <Amt>{fmtVND(d.principal)}</Amt> · {isRevolving(d) ? `since ${d.start_date}` : `${d.term_months}mo`}
            {isInstallment(d) && <> · <Amt>{fmtVND(d.monthly_payment ?? 0)}</Amt>/mo</>}
            {d.is_expense === 1 && " · expense"}
            {/* The Rate column gives way on a phone; the list is sorted by it, so it stays. */}
            <span className="sm:hidden"> · {d.rate}%</span>
          </div>
        </div>
      );
    },
  },
  {
    id: "rate",
    header: "Rate",
    accessorFn: (r) => r.debt.rate,
    size: 88,
    meta: { align: "right", phone: false },
    cell: ({ row }) => <span className="font-mono tabular-nums">{row.original.debt.rate}%</span>,
  },
  {
    id: "kind",
    header: "Type",
    enableSorting: false,
    size: 114,
    meta: { phone: false },
    cell: ({ row }) => typeBadge(row.original.debt),
  },
  {
    id: "due",
    header: "Due date",
    accessorFn: (r) => r.maturityMs,
    size: 126,
    meta: { phone: false },
    cell: ({ row }) =>
      isRevolving(row.original.debt) ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span className="tabular-nums">{isInstallment(row.original.debt) ? lastInstallment(row.original.debt) : maturityDate(row.original.debt)}</span>
      ),
  },
  {
    id: "owed",
    header: "Owed",
    accessorFn: (r) => r.owed,
    size: 140,
    meta: { align: "right", phone: 130 },
    cell: ({ row }) => (
      // Nothing outstanding isn't a liability, so it loses the red.
      <span data-amount className={cn(
        "font-mono font-semibold tabular-nums",
        row.original.owed > 0 ? "text-destructive" : "text-muted-foreground",
      )}>
        {fmtVND(row.original.owed)}
      </span>
    ),
  },
  {
    id: "paid",
    header: "Paid",
    accessorFn: (r) => r.paid,
    size: 140,
    meta: { align: "right", phone: false },
    cell: ({ row }) => (
      <span data-amount={row.original.paid ? true : undefined} className="font-mono tabular-nums text-muted-foreground">
        {row.original.paid ? fmtVND(row.original.paid) : "—"}
      </span>
    ),
  },
  {
    id: "note",
    header: "Note",
    enableSorting: false,
    // Narrow, so a note wraps. A longer word than the column breaks instead of being cut.
    size: 120,
    meta: { phone: false },
    cell: ({ row }) => (
      <span className="block text-body-sm wrap-anywhere whitespace-normal text-muted-foreground">
        {row.original.debt.note}
      </span>
    ),
  },
  {
    id: "actions",
    header: "",
    enableSorting: false,
    size: 150,
    cell: ({ row }) => (
      <div className="flex justify-end gap-1">
        <PaymentDialog
          debt={row.original.debt}
          payments={row.original.payments}
          owed={row.original.owed}
        />
        <SettleDebtButton
          debt={row.original.debt}
          cleared={row.original.owed === 0 && row.original.paid > 0}
        />
        <EditDebtDialog debt={row.original.debt} borrowed={row.original.borrowed} />
        <DeleteDebtButton debt={row.original.debt} />
      </div>
    ),
  },
];

function confirmDeleteDebts(rows: DebtRow[]): boolean {
  if (rows.length === 1) {
    const d = rows[0].debt;
    return confirm(`Delete the ${fmtVND(d.principal)} debt${d.lender ? ` (${d.lender})` : ""}? Its payments${d.kind === "credit" ? " and charges" : ""} are removed too.`);
  }
  const payments = rows.reduce((a, r) => a + r.payments.length + r.charges.length, 0);
  return confirm(
    `Delete ${rows.length} debts${payments ? ` and their ${payments} payment${payments === 1 ? "" : "s"} and charge${payments === 1 ? "" : "s"}` : ""}? ` +
      "This can't be undone — mark them settled instead to keep the history.",
  );
}

/** The bar over either table: settle or reopen (whichever the table's rows can do), and delete. */
function DebtBulkActions({ rows, clear, settled }: { rows: DebtRow[]; clear: () => void; settled: boolean }) {
  const { pending, run } = useBulkAction(clear);
  const ids = rows.map((r) => r.debt.id);
  return (
    <>
      <BulkButton
        icon={settled ? RotateCcw : CheckCheck}
        label={settled ? "Reopen" : "Mark settled"}
        disabled={pending}
        onClick={() => run(() => settleDebts(ids, !settled))}
      />
      <BulkButton
        icon={Trash2}
        label="Delete"
        variant="destructive"
        disabled={pending}
        onClick={() => confirmDeleteDebts(rows) && run(() => deleteDebts(ids))}
      />
    </>
  );
}

const debtRowId = (r: DebtRow) => String(r.debt.id);

const ACTIVE_SELECTION: RowSelection<DebtRow> = {
  getRowId: debtRowId,
  noun: "debt",
  actions: (rows, clear) => <DebtBulkActions rows={rows} clear={clear} settled={false} />,
};

const SETTLED_SELECTION: RowSelection<DebtRow> = {
  getRowId: debtRowId,
  noun: "debt",
  actions: (rows, clear) => <DebtBulkActions rows={rows} clear={clear} settled />,
};

/** What's been borrowed on a debt by `atMs`. Charges add to it only on a card with no period. */
function borrowedBy(debt: Debt, charges: CardCharge[], atMs: number): number {
  return debt.principal + (isInstallment(debt) ? 0 : chargedSince(charges, debt.start_date, atMs));
}

export function DebtsManager({
  debts,
  payments,
  charges,
  today,
  nowMs,
  scene,
}: {
  debts: Debt[];
  payments: DebtPayment[];
  charges: CardCharge[];
  /** The books' day (`db.todayIso()`), for statement cycles. */
  today: string;
  /** The instant every figure on this page is computed against, fixed by the server.
   *  Debt interest accrues by the second, so letting the client read its own clock made
   *  hydration disagree with the server render by a rounding step — a real React hydration
   *  error on every load. See the note on `buildDailySeries`. */
  nowMs: number;
  /** The comic-book look's opening panel (`components/comic/scenes.tsx`); absent in the classic one. */
  scene?: React.ReactNode;
}) {
  const now = React.useMemo(() => new Date(nowMs), [nowMs]);
  const byDebt = React.useMemo(() => {
    const m = new Map<number, DebtPayment[]>();
    for (const p of payments) {
      const list = m.get(p.debt_id) ?? [];
      list.push(p);
      m.set(p.debt_id, list);
    }
    return m;
  }, [payments]);
  const chargesBy = React.useMemo(() => {
    const m = new Map<number, CardCharge[]>();
    for (const c of charges) {
      const list = m.get(c.debt_id) ?? [];
      list.push(c);
      m.set(c.debt_id, list);
    }
    return m;
  }, [charges]);

  const rows = React.useMemo<DebtRow[]>(
    () =>
      debts.map((debt) => {
        const pmts = byDebt.get(debt.id) ?? [];
        const chs = debt.kind === "credit" ? chargesBy.get(debt.id) ?? [] : [];
        const settled = debt.archived === 1;
        return {
          debt,
          payments: pmts,
          charges: chs,
          owed: settled ? 0 : debtOwed(debt, pmts, now, chs),
          paid: pmts.reduce((a, p) => a + p.amount, 0),
          borrowed: borrowedBy(debt, chs, nowMs),
          maturityMs: isRevolving(debt)
            ? Number.POSITIVE_INFINITY
            : Date.parse(maturityDate(debt) + "T00:00:00Z"),
          isCredit: debt.kind === "credit",
          settled,
          paidThisMonth: paidThisMonth(pmts, now),
        };
      }),
    [debts, byDebt, chargesBy, now, nowMs],
  );

  const active = rows.filter((r) => !r.settled);
  const settled = rows.filter((r) => r.settled);

  // Totals stay over every debt, settled included. A settled one owes 0, so it can't move
  // "Currently owed" — but its repayments are still money you paid, and the interest it
  // cost you (`paid − principal`, what the third tile sums) is the whole point of keeping it.
  const owedSum = rows.reduce((a, r) => a + r.owed, 0);
  const paidSum = rows.reduce((a, r) => a + r.paid, 0);
  // Per debt, what you owe plus what came off the balance, less what you borrowed. A card's
  // charges are money borrowed, the same as a loan's principal; otherwise every purchase would
  // read as interest. `paidOff` rather than `paid`, because a card's repayments from before its
  // balance date were already in that balance. Never below 0: settling a debt without recording
  // every repayment leaves a gap in the records, not interest you were given back.
  const interest = rows.reduce((a, r) => {
    return a + Math.max(0, r.owed + paidOff(r.debt, r.payments, now) - r.borrowed);
  }, 0);
  // `owed > 0` is the fix for a nag that never stopped: the check only ever asked whether
  // you'd paid *this month*, so a card you cleared last year was flagged every month after.
  const dueThisMonth = active.filter((r) => r.isCredit && r.owed > 0 && !r.paidThisMonth && r.debt.start_date.slice(0, 7) <= today.slice(0, 7));

  // Baseline is the interest-free balance — what you borrowed, less what you've repaid by
  // that date — so the band above it is the interest still sitting in the balance. Lifetime
  // interest (`owed + paid - principal`, the figure the summary tile quotes) is higher once
  // repayments have carried some of it back out, so it is tracked separately.
  //
  // A settled debt keeps its history and ends on the day you settled it. It can't simply be
  // handed to `debtOwed` like a live one: on a `fixed` loan the balance accrues toward
  // maturity however much you've repaid, so a closed loan left to its own maths climbs back
  // out of zero for the rest of the chart. Past its end date it is worth nothing — which is
  // both true and what makes the years before it safe to draw. A debt settled before
  // `settled_date` existed, with no repayment to date it from, has no known end and is left
  // out, exactly as every settled debt used to be.
  const charted = rows
    .map((r) => ({
      debt: r.debt,
      endMs: !r.settled
        ? Number.POSITIVE_INFINITY
        : Date.parse((r.debt.settled_date ?? r.payments.at(-1)?.date ?? "") + "T00:00:00Z"),
    }))
    .filter((c) => !Number.isNaN(c.endMs));
  const endOf = new Map(charted.map((c) => [c.debt.id, c.endMs]));
  const isOver = (debt: Debt, at: Date) => at.getTime() > (endOf.get(debt.id) ?? Number.POSITIVE_INFINITY);

  const chargesOf = (debt: Debt) => (debt.kind === "credit" ? chargesBy.get(debt.id) ?? [] : []);
  // Only for charges already recorded: a card paid in installments doesn't need any.
  const cards = active.filter((r) => r.charges.length > 0);

  const series = buildDailySeries(
    charted.map((c) => c.debt),
    (debt, at) => (isOver(debt, at) ? 0 : debtOwed(debt, byDebt.get(debt.id) ?? [], at, chargesOf(debt))),
    (debt, at) => {
      if (isOver(debt, at)) return { base: 0, interest: 0 };
      const pmts = byDebt.get(debt.id) ?? [];
      const paid = paidOff(debt, pmts, at);
      const borrowed = borrowedBy(debt, chargesOf(debt), at.getTime());
      return {
        base: Math.max(0, borrowed - paid),
        interest: debtOwed(debt, pmts, at, chargesOf(debt)) + paid - borrowed,
      };
    },
    nowMs,
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Debts" actions={<AddDebtDialog />}>
        {say(
          <>
            Loans and credit cards. <span className="italic">Fixed</span> charges interest on the original
            amount, <span className="italic">Flexible</span> on what&rsquo;s left,
            and <span className="italic">Credit card</span> is paid off in equal monthly payments. Record a
            repayment with the wallet button.
          </>,
          <>
            Know your enemies. <strong>Fixed</strong> loans charge interest on everything you borrowed,{" "}
            <strong>Flexible</strong> ones on what’s left, and a <strong>Credit card</strong> is beaten in equal
            monthly payments. Fight back with the wallet button to record a repayment.
          </>,
        )}
      </PageHeader>

      {scene}

      {dueThisMonth.length > 0 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-warning-border bg-warning-bg px-5 py-4">
          <TriangleAlert className="mt-0.5 size-4 text-warning" />
          <div>
            <div className="text-body-sm font-semibold">
              {dueThisMonth.length} credit payment{dueThisMonth.length > 1 ? "s" : ""} due this month
            </div>
            <div className="mt-0.5 text-caption text-muted-foreground">
              Record this month&apos;s payment for {dueThisMonth.map((r) => r.debt.lender ?? "a credit account").join(", ")}
              {" "}to avoid a late mark on your credit score.
            </div>
          </div>
        </div>
      )}

      {/* "Total paid" is the one neutral figure here — it's progress, not a liability, so
          it stays unwashed between the two red tiles. */}
      <SummaryCards
        stats={[
          { label: "Currently owed", value: fmtVND(owedSum), tone: "loss" },
          { label: "Total paid", value: fmtVND(paidSum) },
          { label: "Est. interest accrued", value: `+${fmtVND(interest)}`, tone: "loss" },
        ]}
      />

      {cards.length > 0 && (
        <CardUsage
          cards={cards.map((r) => ({ debt: r.debt, owed: r.owed, charges: r.charges }))}
          today={today}
        />
      )}

      {series.length > 1 && (
        <ValueOverTime
          title="Debt owed over time"
          subtitle={say(
          "Outstanding balance as interest accrues and payments post",
          "The battle so far: what you still owe, as interest creeps up and your payments hit back.",
        )}
          series={series}
          stroke="var(--chart-negative)"
          areaFill="rgb(var(--negative-rgb) / 0.13)"
          bandFill="rgb(var(--negative-rgb) / 0.38)"
          tipLabel="Owed"
          baseLabel="Remaining principal"
          bandLabel="Interest"
          emptyMessage={say("No debt history yet.", "No battles on record yet.")}
        />
      )}

      {/* "Add debt" moved up to the page header — the design keeps one create button per
          view, beside the title. */}
      <p className="text-caption text-muted-foreground">
        {say("Sorted by interest rate — tackle the highest-rate debts first.", "Biggest villains on top: sorted by interest rate, so tackle the highest first.")}
      </p>

      <div className="overflow-hidden card-surface panel-body">
        <DataTable
          columns={columns}
          data={active}
          initialSorting={[{ id: "rate", desc: true }]}
          emptyMessage={settled.length > 0 ? say("Nothing outstanding — every debt is settled.", "Victory! Every debt is settled.") : say("No debts yet.", "Not a villain in sight: no debts yet.")}
          pageSize={10}
          storageKey="debts"
          selection={ACTIVE_SELECTION}
        />
      </div>

      {/* Settled debts keep their repayment history, which is the reason to close one
          rather than delete it. Sorted by what you paid, and folded away by default. */}
      {settled.length > 0 && (
        <details className="overflow-hidden card-surface">
          <summary className="cursor-pointer list-none px-[18px] py-3.5 text-body-sm font-semibold">
            Settled · {settled.length} debt{settled.length > 1 ? "s" : ""} ·{" "}
            <span className="font-normal text-muted-foreground">
              <Amt>{fmtVND(settled.reduce((a, r) => a + r.paid, 0))}</Amt> repaid
            </span>
          </summary>
          <div className="border-t border-divider-soft panel-body">
            <DataTable
              columns={columns}
              data={settled}
              initialSorting={[{ id: "paid", desc: true }]}
              emptyMessage=""
              pageSize={10}
              storageKey="debts-settled"
              selection={SETTLED_SELECTION}
            />
          </div>
        </details>
      )}
    </div>
  );
}
