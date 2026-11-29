"use client";

import * as React from "react";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Tx } from "@/lib/types";
import { deleteTx, updateTx } from "@/app/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { IconTooltip } from "@/components/ui/tooltip";
import { TxForm, type InstrumentOption } from "@/components/tx-form";

export function TxRowActions({ tx, instruments }: { tx: Tx; instruments: InstrumentOption[] }) {
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  return (
    <div className="flex justify-end gap-1">
      <Dialog open={open} onOpenChange={setOpen}>
        <IconTooltip label="Edit transaction">
          <DialogTrigger
            render={<Button variant="ghost" size="icon-sm" aria-label="Edit transaction" />}
          >
            <Pencil className="size-3.5" />
          </DialogTrigger>
        </IconTooltip>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit transaction</DialogTitle>
            <DialogDescription>
              {tx.date} · {tx.instrument}
            </DialogDescription>
          </DialogHeader>
          <TxForm
            action={(fd) => updateTx(tx.id, fd)}
            instruments={instruments}
            tx={tx}
            submitLabel="Update transaction"
            onDone={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
      <IconTooltip label="Delete transaction">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete transaction"
          // On a phone, tick the row and use the bulk bar instead (see the Transactions table).
          className="max-sm:hidden"
          disabled={pending}
          onClick={() => {
            if (!confirm(`Delete ${tx.date} ${tx.instrument} (${tx.amount.toLocaleString()} VND)?`))
              return;
            startTransition(async () => {
              const res = await deleteTx(tx.id);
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
