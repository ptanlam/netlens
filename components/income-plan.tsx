"use client";

import * as React from "react";
import Link from "next/link";
import { Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { saveIncome } from "@/app/actions";
import type { IncomePlan } from "@/lib/income";
import { fmtVND } from "@/lib/format";
import { cn } from "@/lib/utils";
import { say } from "@/components/comic/say";
import { Amt } from "@/components/amt";
import { PanelHead } from "@/components/panel-head";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

function IncomeDialog({ income }: { income: number | null }) {
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        {income == null ? <Plus className="size-3.5" /> : <Pencil className="size-3.5" />}
        {income == null ? "Add your income" : "Edit income"}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Monthly income</DialogTitle>
          <DialogDescription>
            What you take home in a month. If it varies, enter an amount you can count on. Leave it blank to remove it.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            startTransition(async () => {
              const res = await saveIncome(fd);
              if (!res.ok) return void toast.error(res.message);
              toast.success(res.message);
              setOpen(false);
            });
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="income">Income a month (VND)</Label>
            <CurrencyInput id="income" name="income" defaultValue={income ?? undefined} placeholder="40.000.000" />
          </div>
          <div><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Your monthly income, where it's already going, and what's left for another rule. */
export function IncomePanel({ plan }: { plan: IncomePlan }) {
  const { income, left, spendingFrom: from } = plan;
  const parts = [
    {
      label: "Spending", href: "/expenses", amount: plan.spending, color: "bg-(--chart-5)",
      hint: from === "budget" ? "Your monthly budget, with bills, subscriptions and debts marked as an expense"
        : from === 0 ? "This month so far. Set a budget on Expenses for a steadier figure"
          : `Your average over the last ${from === 1 ? "full month" : `${from} full months`}. Set a budget on Expenses to use that instead`,
    },
    { label: "Other debt payments", href: "/debts", amount: plan.debts, color: "bg-(--chart-4)", hint: "Monthly payments on debts not marked as an expense" },
    { label: "Investing rules", amount: plan.investing, color: "bg-(--chart-1)", hint: "Active rules that buy a holding" },
    { label: "Savings rules", amount: plan.saving, color: "bg-(--chart-2)", hint: "Active rules that open or top up a deposit" },
  ].filter((p) => p.amount > 0 || p.label === "Spending");
  const planned = parts.reduce((a, p) => a + p.amount, 0);
  const over = left != null && left < 0;
  return (
    <div className="card-surface panel-body">
      <PanelHead
        title="Where your income goes"
        info="A plan for a normal month. It doesn't change your net worth, goals or streak."
        actions={<IncomeDialog income={income} />}
      />
      {income == null ? (
        <p className="mt-4 max-w-[62ch] text-body-sm text-muted-foreground">
          {say(
            <>Your spending and rules come to about <Amt>{fmtVND(planned)}</Amt> a month. Add your income to see what&rsquo;s left for your rules.</>,
            <>Your spending and rules march off with about <Amt>{fmtVND(planned)}</Amt> a month. Add your income to see what’s left for your rules!</>,
          )}
        </p>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className={cn("text-body-sm", over ? "text-destructive" : "text-muted-foreground")}>
              <Amt className={cn("font-mono text-body-lg font-semibold tracking-[-0.02em] tabular-nums sm:text-display-xs", !over && "text-foreground")}>
                {fmtVND(Math.abs(left!))}
              </Amt>
              {" "}{over ? "more than you earn" : "left to assign"}
            </div>
            <div className="text-body-sm text-muted-foreground">of <Amt>{fmtVND(income)}</Amt> a month</div>
          </div>
          {/* Out of the income, or out of the plan once that's bigger, so every part keeps its share. */}
          <div aria-hidden className="mt-3 flex h-5 w-full overflow-hidden rounded-full bg-secondary">
            {parts.map((p) => (
              <div key={p.label} className={cn("h-full shrink-0", p.color)} style={{ width: `${(p.amount / Math.max(income, planned)) * 100}%` }} />
            ))}
          </div>
          {over && (
            <p className="mt-2.5 text-caption font-semibold text-destructive">
              Your spending and rules come to more than your income. Pause or lower a rule, or trim the budget.
            </p>
          )}
        </>
      )}
      <ul className="mt-5 grid gap-x-10 gap-y-3 border-t border-divider-soft pt-5 sm:grid-cols-2">
        {parts.map((p) => (
          <li key={p.label} className="flex items-baseline gap-2.5 text-body-sm">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", p.color)} />
            <div className="min-w-0 flex-1">
              {p.href ? <Link href={p.href} className="underline-offset-4 hover:underline">{p.label}</Link> : p.label}
              <div className="text-caption text-muted-foreground">{p.hint}</div>
            </div>
            <Amt className="shrink-0 font-mono font-semibold tabular-nums">{fmtVND(p.amount)}</Amt>
          </li>
        ))}
      </ul>
    </div>
  );
}
