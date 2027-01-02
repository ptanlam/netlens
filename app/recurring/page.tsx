import { connection } from "next/server";
import { say } from "@/components/comic/say";
import * as db from "@/lib/db";
import { isComic } from "@/lib/look-server";
import { RecurringScene } from "@/components/comic/scenes";
import { PageHeader } from "@/components/page-header";
import { SummaryCards } from "@/components/stat-card";
import { fmtVND } from "@/lib/format";
import { AddRecurringDialog } from "@/components/add-recurring-dialog";
import { IncomePanel } from "@/components/income-plan";
import { RecurringManager } from "@/components/recurring-manager";
import type { InstrumentOption } from "@/components/tx-form";
import { depositOpen, depositOptions, ruleTarget } from "@/lib/recurring";
import { RULE_KINDS } from "@/lib/types";

export default async function RecurringPage() {
  await connection();
  // First, so a top-up rule whose deposit has matured shows as paused on this very load.
  await db.materializeRecurring();
  const [rules, instruments, savings, goals, income] = await Promise.all([
    db.listRecurring(), db.listInstruments(), db.listSavings(true), db.listGoals(), db.getIncomePlan(),
  ]);
  // Sinking funds an "open a deposit" rule can earmark for — the Savings page's list.
  const funds = goals.filter((g) => g.metric === "fund").map((g) => ({ id: g.id, name: g.name }));
  const deposits = depositOptions(savings);
  const today = db.todayIso();
  // Same as /transactions: a new rule against an archived holding is almost always a mistake.
  const options: InstrumentOption[] = instruments
    .filter((i) => i.archived !== 1)
    .map((i) => ({ name: i.name, asset_type: i.asset_type }));
  const views = rules
    .map((rule) => {
      let nextDue = rule.active ? db.ruleNextDue(rule) : null;
      // A top-up rule's next run must land while its deposit can still take it.
      if (rule.kind === "topup") {
        const d = deposits.find((x) => x.id === rule.saving_id);
        if (!depositOpen(d, today) || (nextDue && nextDue >= d!.matures)) nextDue = null;
      }
      return { rule, nextDue, target: ruleTarget(rule, deposits) };
    })
    // Investments first, then savings, each by name — the order the form offers them in.
    .sort((a, b) =>
      RULE_KINDS.indexOf(a.rule.kind) - RULE_KINDS.indexOf(b.rule.kind) || a.target.localeCompare(b.target));

  const active = views.filter((v) => v.rule.active);
  const perMonth = active.reduce((a, v) => a + db.ruleMonthly(v.rule), 0);
  // Every rule due on the soonest date, since two rules often share a weekday.
  const next = active.map((v) => v.nextDue).filter((d) => d != null).sort()[0] ?? null;
  const dueNext = active.filter((v) => v.nextDue === next);
  const daysToNext = next && Math.round((Date.parse(next) - Date.parse(db.todayIso())) / 86_400_000);
  const funded = new Set(active.filter((v) => v.rule.kind === "buy").map((v) => v.rule.instrument)).size;

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <PageHeader
        title="Recurring"
        actions={<AddRecurringDialog instruments={options} deposits={deposits} funds={funds} kinds={RULE_KINDS} />}
      >
        {say(
          <>Fixed amounts invested into a holding or put into savings on a schedule. Due runs are booked automatically, and missed dates are backfilled.</>,
          <>Set it once and it never sleeps. Each rule puts a fixed amount into a holding or your savings, right on schedule. Due runs book themselves, and missed dates are filled in.</>,
        )}
      </PageHeader>
      {(await isComic()) && (
        <RecurringScene
          active={active.length}
          perMonth={perMonth}
          next={next && daysToNext != null ? { targets: dueNext.map((v) => v.target), days: Number(daysToNext) } : null}
        />
      )}
      <SummaryCards
        stats={[
          {
            label: "Active rules",
            value: String(active.length),
            unmask: true,
            sub: views.length > active.length ? `${views.length - active.length} paused` : "None paused",
          },
          {
            label: "Monthly equivalent",
            value: fmtVND(Math.round(perMonth)),
            sub: `≈ ${fmtVND(Math.round(perMonth * 12))} a year`,
            subAmount: true,
          },
          {
            label: "Next run",
            value: next ?? "—",
            unmask: true,
            sub: next
              ? `${daysToNext === 0 ? "Today" : daysToNext === 1 ? "Tomorrow" : `In ${daysToNext} days`} · ${dueNext.map((v) => v.target).join(", ")}`
              : "Nothing scheduled",
          },
          {
            label: "Holdings funded",
            value: String(funded),
            unmask: true,
            sub: `of ${options.length} active holding${options.length === 1 ? "" : "s"}`,
          },
        ]}
      />
      <IncomePanel plan={income} />
      <div className="card-surface panel-body">
        <RecurringManager rules={views} instruments={options} deposits={deposits} funds={funds} kinds={RULE_KINDS} />
      </div>
    </div>
  );
}
