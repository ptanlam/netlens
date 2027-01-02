"use client";

import * as React from "react";
import { CreditCard, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { say } from "@/components/comic/say";
import {
  CARD_CATEGORIES, CARD_CATEGORY_LABELS, type CardCategory, type CardCharge, type Debt,
} from "@/lib/types";
import { addCardCharge, deleteCardCharges, updateCardCharge } from "@/app/actions";
import {
  HIGH_UTILIZATION, byCategory, cycleBefore, cycleLabel, cycleRange, inCycle, spendByCycle,
  statementDay, utilization,
} from "@/lib/cards";
import { fmtMilVND, fmtVND } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Amt } from "@/components/amt";
import { PanelHead } from "@/components/panel-head";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";

/** `warning`: a monthly budget on the Cash flow page that this filled. */
type ActionResult = { ok: boolean; message: string; warning?: string | null };

const catLabel = (c: string) => CARD_CATEGORY_LABELS[c as CardCategory] ?? c;

function CategorySelect({ id, defaultValue, className }: { id?: string; defaultValue?: string; className?: string }) {
  return (
    <Select name="category" defaultValue={defaultValue ?? "other"} items={CARD_CATEGORY_LABELS}>
      <SelectTrigger id={id} className={cn("w-full", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {CARD_CATEGORIES.map((c) => (
          <SelectItem key={c} value={c}>{CARD_CATEGORY_LABELS[c]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useRun() {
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
  return { pending, run };
}

function ChargeRow({ charge, before }: { charge: CardCharge; before: boolean }) {
  const [editing, setEditing] = React.useState(false);
  const { pending, run } = useRun();

  if (editing) {
    return (
      <form
        action={(fd) => run(() => updateCardCharge(charge.id, fd), () => setEditing(false))}
        className="grid grid-cols-2 gap-2 border-b py-2 last:border-0"
      >
        <Input name="date" type="date" defaultValue={charge.date} className="h-8" required />
        <CurrencyInput name="amount" defaultValue={charge.amount} className="h-8" required />
        <CategorySelect defaultValue={charge.category} className="h-8" />
        <Input name="note" defaultValue={charge.note ?? ""} placeholder="Note" className="h-8" />
        <div className="col-span-2 flex gap-2">
          <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex items-center gap-3 border-b py-1.5 text-body-sm last:border-0">
      <span className="shrink-0 tabular-nums text-muted-foreground">{charge.date}</span>
      <span data-amount className="shrink-0 font-mono font-semibold tabular-nums">
        {fmtVND(charge.amount)}
      </span>
      <span className="min-w-0 flex-1 text-muted-foreground">
        {catLabel(charge.category)}
        {charge.note ? ` · ${charge.note}` : ""}
        {before ? " · in opening balance" : ""}
      </span>
      <IconTooltip label="Edit charge">
        <Button variant="ghost" size="icon-sm" aria-label="Edit charge" disabled={pending} onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
        </Button>
      </IconTooltip>
      <IconTooltip label="Delete charge">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete charge"
          disabled={pending}
          onClick={() => run(() => deleteCardCharges([charge.id]))}
        >
          <Trash2 className="size-3.5 text-destructive" />
        </Button>
      </IconTooltip>
    </div>
  );
}

/** Record what you spent on a card, and see what you've recorded. Opened from the card's
 *  line in the Card usage panel rather than the debts table: the table has no room for a
 *  fifth row button, and on a phone it shows no row buttons at all. */
export function ChargesDialog({
  debt,
  charges,
  owed,
  today,
}: {
  debt: Debt;
  charges: CardCharge[];
  owed: number;
  today: string;
}) {
  const formRef = React.useRef<HTMLFormElement>(null);
  const { pending, run } = useRun();
  const history = [...charges].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  const cycle = cycleBefore(today, debt.statement_day, 0);
  const thisCycle = inCycle(charges, cycle).reduce((a, c) => a + c.amount, 0);
  const name = debt.lender ?? "Credit card";

  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" size="sm" aria-label={`Add a charge to ${name}`} />}>
        <CreditCard className="size-3.5" />
        Add charge
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Charges · {name}</DialogTitle>
          <DialogDescription>
            Owed <Amt>{fmtVND(owed)}</Amt> · spent <Amt>{fmtVND(thisCycle)}</Amt> this{" "}
            {statementDay(debt.statement_day) == null ? "month" : "statement"} ({cycleRange(cycle)})
          </DialogDescription>
        </DialogHeader>

        <form
          ref={formRef}
          action={(fd) => run(() => addCardCharge(debt.id, fd), () => formRef.current?.reset())}
          className="grid gap-3 sm:grid-cols-2"
        >
          <div className="grid gap-2">
            <Label htmlFor={`c-date-${debt.id}`}>Date</Label>
            <Input id={`c-date-${debt.id}`} name="date" type="date" defaultValue={today} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`c-amount-${debt.id}`}>Amount (VND)</Label>
            <CurrencyInput id={`c-amount-${debt.id}`} name="amount" placeholder="250.000" required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`c-cat-${debt.id}`}>Category</Label>
            <CategorySelect id={`c-cat-${debt.id}`} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`c-note-${debt.id}`}>Note (optional)</Label>
            <Input id={`c-note-${debt.id}`} name="note" placeholder="e.g. Shopee" />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Record charge"}
            </Button>
          </div>
        </form>

        <Separator />

        <div className="max-h-64 overflow-y-auto">
          {history.length === 0 ? (
            <p className="text-body-sm text-muted-foreground">
              {say("No charges recorded yet.", "Swipe hasn’t struck yet: no charges recorded.")} A refund is a payment: record it with the wallet button.
            </p>
          ) : (
            history.map((c) => <ChargeRow key={c.id} charge={c} before={c.date < debt.start_date} />)
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface UsageCard {
  debt: Debt;
  owed: number;
  charges: CardCharge[];
}

/** A sage track with the balance in it. Over the usual 30% it turns amber, and at the
 *  limit red. A card can be over its limit, so the fill is capped and the % isn't. */
function UtilizationBar({ share }: { share: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
      <div
        className={cn(
          "h-full rounded-full",
          share >= 0.9 ? "bg-destructive" : share > HIGH_UTILIZATION ? "bg-warning" : "bg-accent-brand",
        )}
        style={{ width: `${Math.min(100, Math.round(share * 100))}%` }}
      />
    </div>
  );
}

function CardLine({ card, today }: { card: UsageCard; today: string }) {
  const { debt, owed, charges } = card;
  const day = debt.statement_day;
  const now = cycleBefore(today, day, 0);
  const last = cycleBefore(today, day, 1);
  const spentNow = inCycle(charges, now).reduce((a, c) => a + c.amount, 0);
  const spentLast = inCycle(charges, last).reduce((a, c) => a + c.amount, 0);
  const share = utilization(owed, debt.credit_limit);
  const sd = statementDay(day);
  const period = sd == null ? "month" : "statement";

  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center lg:gap-6">
      <div className="col-span-2 min-w-0 lg:col-span-1">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 text-body font-semibold">{debt.lender ?? "Credit card"}</div>
          <div className="lg:hidden">
            <ChargesDialog debt={debt} charges={charges} owed={owed} today={today} />
          </div>
        </div>
        <div className="mt-1 text-caption text-muted-foreground">
          {share != null ? (
            <>
              <Amt>{fmtVND(owed)}</Amt> of <Amt>{fmtVND(debt.credit_limit!)}</Amt> ·{" "}
              <span className={cn("font-semibold", share > HIGH_UTILIZATION && "text-warning", share >= 0.9 && "text-destructive")}>
                {Math.round(share * 100)}% used
              </span>
            </>
          ) : (
            <>
              <Amt>{fmtVND(owed)}</Amt> owed · no limit set
            </>
          )}
        </div>
        {share != null && (
          <div className="mt-2">
            <UtilizationBar share={share} />
          </div>
        )}
      </div>
      <div>
        <div className="text-caption text-muted-foreground">This {period} · {cycleRange(now, false)}</div>
        <div data-amount className="font-mono text-body font-semibold tabular-nums">{fmtVND(spentNow)}</div>
      </div>
      <div>
        <div className="text-caption text-muted-foreground">
          Last {period}{sd != null ? ` · closed ${cycleLabel(last, day)}` : ""}
        </div>
        <div data-amount className="font-mono text-body tabular-nums text-muted-foreground">{fmtVND(spentLast)}</div>
      </div>
      <div className="hidden lg:block">
        <ChargesDialog debt={debt} charges={charges} owed={owed} today={today} />
      </div>
    </div>
  );
}

/** Six calendar months of spending, every card together. Plain columns with the figure
 *  printed on top, so a phone reads it without a hover. */
function MonthlySpend({ months }: { months: ReturnType<typeof spendByCycle> }) {
  const max = Math.max(1, ...months.map((m) => m.total));
  return (
    <div>
      <div className="text-body-sm font-semibold">Spent per month</div>
      <div className="mt-3 flex h-36 items-end gap-2" role="list" aria-label="Card spending for each of the last six months">
        {months.map((m, i) => {
          const open = i === months.length - 1;
          return (
            <div key={m.end} role="listitem" className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <span data-amount className="truncate text-caption tabular-nums text-muted-foreground">
                {m.total ? fmtMilVND(m.total) : "—"}
              </span>
              <div
                className={cn("w-full max-w-10 rounded-t-md bg-(--chart-ink)", open && "opacity-45")}
                style={{ height: `${Math.max(m.total ? 4 : 0, (m.total / max) * 100)}%` }}
                title={`${cycleRange(m)}: ${fmtVND(m.total)}${open ? " so far" : ""}`}
              />
              <span className="text-caption text-muted-foreground">{cycleLabel(m, null)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Categories({ charges, label }: { charges: CardCharge[]; label: string }) {
  const rows = byCategory(charges);
  const total = rows.reduce((a, r) => a + r.total, 0);
  return (
    <div>
      <div className="text-body-sm font-semibold">{label}</div>
      {rows.length === 0 ? (
        <p className="mt-3 text-body-sm text-muted-foreground">{say("Nothing charged yet this month.", "Swipe’s been quiet: nothing charged yet this month.")}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2.5">
          {rows.slice(0, 6).map((r) => (
            <li key={r.category} className="grid gap-1">
              <div className="flex items-baseline justify-between gap-3 text-body-sm">
                <span className="truncate">{catLabel(r.category)}</span>
                <span className="shrink-0 text-muted-foreground">
                  <Amt className="font-mono tabular-nums text-foreground">{fmtVND(r.total)}</Amt>
                  {" "}· {Math.round((r.total / total) * 100)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-(--chart-ink)" style={{ width: `${(r.total / total) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * How your credit cards are being used: each card's balance against its limit and what
 * you spent this statement against the last, then six months of spending and this month's
 * categories across every card. All of it is counted from `card_charges`; see `lib/cards.ts`.
 */
export function CardUsage({ cards, today }: { cards: UsageCard[]; today: string }) {
  const all = React.useMemo(() => cards.flatMap((c) => c.charges), [cards]);
  const months = React.useMemo(() => spendByCycle(all, null, today, 6), [all, today]);
  const thisMonth = inCycle(all, months[months.length - 1]);

  return (
    <div className="card-surface panel-body">
      <PanelHead
        title="Card usage"
        info={say(
          "Counted from the charges you record with Add charge. A charge on or after the card's balance date adds to what you owe. An earlier one is already in that balance, so it only shows up here. Utilisation is the balance over the limit, and keeping it under 30% is the usual advice.",
          "What Swipe has been up to, counted from the charges you record with Add charge. A charge on or after the card’s balance date adds to what you owe. An earlier one is already in that balance, so it only shows up here. Utilisation is the balance over the limit, and the usual advice is to keep it under 30%.",
        )}
      />
      <div className="mt-5 divide-y divide-divider-soft">
        {cards.map((c) => <CardLine key={c.debt.id} card={c} today={today} />)}
      </div>
      {all.length === 0 ? (
        <p className="mt-5 text-body-sm text-muted-foreground">
          Record a purchase with Add charge to see where the money goes.
        </p>
      ) : (
        <div className="mt-6 grid gap-6 border-t border-divider-soft pt-5 lg:grid-cols-2 lg:gap-10">
          <MonthlySpend months={months} />
          <Categories charges={thisMonth} label="This month by category" />
        </div>
      )}
    </div>
  );
}
