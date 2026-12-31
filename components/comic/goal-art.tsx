import { CaptainOink, Compounder, Jar, TerraPlot, TheLoan, Ticker } from "@/components/comic/cast";
import type { GoalView } from "@/lib/goals";

/** Who stands for a goal, by what it tracks, posed by how far along it is. */
export function GoalArt({ goal, proj }: GoalView) {
  switch (goal.metric) {
    case "savings":
      return <Compounder width={92} rings={2 + Math.round(proj.progress * 4)} />;
    case "debts":
      // By area, so a loan 60% repaid is a villain 60% smaller.
      return <TheLoan width={92 * Math.sqrt(Math.max(0.15, 1 - proj.progress))} worried={proj.progress >= 0.75} />;
    case "investments":
      return <Ticker width={80} up={proj.status !== "behind"} />;
    case "net_worth":
      return <CaptainOink width={96} worried={proj.status === "behind"} />;
    case "fund":
      return goal.down_payment_pct != null ? <TerraPlot width={76} awake /> : <Jar width={54} progress={proj.progress} />;
  }
}
