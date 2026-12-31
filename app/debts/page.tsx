import { connection } from "next/server";
import * as db from "@/lib/db";
import { isComic } from "@/lib/look-server";
import { DebtsScene } from "@/components/comic/scenes";
import { byDebt, villainsOf } from "@/lib/villains";
import { DebtsManager } from "@/components/debts-manager";

export default async function DebtsPage() {
  await connection();
  // Settled debts included — this is the one page with somewhere to put them. Everywhere
  // else takes the default and simply never sees a debt you've finished paying.
  const [debts, payments, charges] = await Promise.all([
    db.listDebts(true), db.listDebtPayments(), db.listCardCharges(),
  ]);

  // The heading lives in <DebtsManager>: the design seats a page's primary action beside
  // its title, and "Add debt" is a client dialog, so the two have to share a component.
  // The clock is read once, here, and handed down. Interest accrues by the second, so a
  // client component reading its own `new Date()` renders a figure a rounding step away
  // from the server's — a hydration mismatch on every load. Same pattern as GoalWorld.nowMs.
  const [today, nowMs] = [db.todayIso(), db.nowMs()];
  return (
    <DebtsManager
      debts={debts} payments={payments} charges={charges} today={today} nowMs={nowMs}
      scene={(await isComic()) && (
        <DebtsScene
          villains={villainsOf(debts.filter((d) => d.archived === 0), byDebt(payments), byDebt(charges), [], today, nowMs)}
        />
      )}
    />
  );
}
