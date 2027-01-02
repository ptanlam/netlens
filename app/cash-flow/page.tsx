import { connection } from "next/server";
import * as db from "@/lib/db";
import { flowRows, stillToBill } from "@/lib/cash-flow";
import { isComic } from "@/lib/look-server";
import { CashFlowScene } from "@/components/comic/scenes";
import { CashFlowManager } from "@/components/cash-flow-manager";

export default async function CashFlowPage() {
  await connection();
  const [input, budget] = await Promise.all([db.cashFlowInput(), db.getCashBudget()]);
  // Read once here and handed down: the app's day is Vietnam's, which the browser's may not be.
  const today = db.todayIso();
  const rows = flowRows(input, today);
  return (
    <CashFlowManager
      rows={rows} budget={budget} toBill={stillToBill(input.subscriptions, today)} today={today}
      scene={(await isComic()) && <CashFlowScene rows={rows} budget={budget} today={today} />}
    />
  );
}
