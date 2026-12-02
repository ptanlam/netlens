"use client";

import * as React from "react";
import { Repeat } from "lucide-react";
import { addRule } from "@/app/actions";
import type { FundOption, RuleKind } from "@/lib/types";
import type { DepositOption } from "@/lib/recurring";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { RuleForm } from "@/components/recurring-manager";
import { type InstrumentOption } from "@/components/tx-form";

/** Top-level "Add recurring" — pick what it feeds and a schedule in one dialog. `kinds`
 *  narrows it to the page it's on: Transactions offers buys, Savings offers deposits. */
export function AddRecurringDialog({
  instruments,
  deposits,
  funds,
  kinds = ["buy"],
}: {
  instruments: InstrumentOption[];
  deposits?: DepositOption[];
  funds?: FundOption[];
  kinds?: readonly RuleKind[];
}) {
  const [open, setOpen] = React.useState(false);
  const buys = kinds.includes("buy");
  const saves = kinds.some((k) => k !== "buy");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <Repeat className="size-3.5" />
        Add recurring
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add recurring rule</DialogTitle>
          <DialogDescription>
            {buys && saves
              ? "Invest into a holding, top up a deposit, or open a new deposit on a schedule."
              : saves
                ? "Top up a deposit, or open a new one, on a schedule."
                : "Auto-invest a fixed amount (or, for gold, a fixed weight) into a holding on a schedule."}{" "}
            Due runs are booked automatically, and missed dates are backfilled.
          </DialogDescription>
        </DialogHeader>
        <RuleForm
          action={addRule}
          instruments={instruments}
          deposits={deposits}
          funds={funds}
          kinds={kinds}
          onDone={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
