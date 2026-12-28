import { connection } from "next/server";
import * as db from "@/lib/db";
import { PersonaSteps } from "@/components/persona-steps";

export default async function AiSummaryPage() {
  await connection();
  return <PersonaSteps persona={await db.getPersona()} />;
}
