import { connection } from "next/server";
import * as db from "@/lib/db";
import { PersonaSteps } from "@/components/persona-steps";
import { SummaryScheduleSettings } from "@/components/summary-schedule-settings";

export default async function AiSummaryPage() {
  await connection();
  const [schedule, persona] = await Promise.all([db.getSummarySchedule(), db.getPersona()]);
  return (
    <div className="grid gap-4 sm:gap-6">
      <SummaryScheduleSettings schedule={schedule} />
      <PersonaSteps persona={persona} />
    </div>
  );
}
