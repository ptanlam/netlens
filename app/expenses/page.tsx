import { connection } from "next/server";
import * as db from "@/lib/db";
import { cardPaymentsDue, expenseRows, stillToBill } from "@/lib/expenses";
import { isComic } from "@/lib/look-server";
import { ExpensesScene } from "@/components/comic/scenes";
import { ExpensesManager } from "@/components/expenses-manager";

export default async function ExpensesPage() {
  await connection();
  const [input, budget] = await Promise.all([db.expenseInput(), db.getBudget()]);
  // Read once here and handed down: the app's day is Vietnam's, which the browser's may not be.
  const today = db.todayIso();
  const rows = expenseRows(input, today);
  return (
    <ExpensesManager
      rows={rows} budget={budget} toBill={stillToBill(input.subscriptions, today)} toPay={cardPaymentsDue(input, today)} today={today}
      scene={(await isComic()) && <ExpensesScene rows={rows} budget={budget} today={today} />}
    />
  );
}
