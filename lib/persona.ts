/**
 * Your persona as an investor: a short list of questions (Settings → AI summary) whose answers
 * the market summary's next step is fitted to. Kept as JSON in `meta.ai_persona`, any step may
 * be blank. Safe to import from a client component.
 */
export const PERSONA_STEPS = [
  {
    key: "aim", title: "What you're investing for", question: "What is this money mainly for?",
    options: ["A home", "Retirement or financial independence", "Family or education", "Extra income now", "Growing it, no fixed plan"],
  },
  {
    key: "horizon", title: "Time horizon", question: "When will you need most of it?",
    options: ["Within 2 years", "In 2 to 5 years", "In 5 to 10 years", "More than 10 years away"],
  },
  {
    key: "age", title: "Age", question: "How old are you?",
    options: ["Under 30", "30 to 39", "40 to 49", "50 to 59", "60 or over"],
  },
  {
    key: "drop", title: "Reaction to a fall", question: "Your investments fall 20% in a month. What do you do?",
    options: ["Sell some to stop the loss", "Worry, but wait", "Carry on as planned", "Buy more"],
  },
  {
    key: "experience", title: "Experience", question: "How long have you been investing?",
    options: ["Less than a year", "1 to 3 years", "3 to 10 years", "More than 10 years"],
  },
  {
    key: "income", title: "Income", question: "How steady is your income?",
    options: ["Steady", "Goes up and down", "No regular income now"],
  },
  {
    key: "cushion", title: "Safety cushion", question: "How long could your cash and savings cover your expenses?",
    options: ["Less than 3 months", "3 to 6 months", "More than 6 months"],
  },
  {
    key: "style", title: "How hands-on", question: "How involved do you want to be?",
    options: ["Set it up and leave it", "A look once a month", "I follow it closely"],
  },
] as const;

export type PersonaKey = (typeof PERSONA_STEPS)[number]["key"];
export type Persona = Partial<Record<PersonaKey | "notes", string>>;

/** Longest note the last step takes. It's sent with every summary. */
export const NOTES_MAX = 500;

/** Only known steps with one of their own answers, plus a trimmed note: it comes from a client. */
export function cleanPersona(input: unknown): Persona {
  const raw = (input ?? {}) as Record<string, unknown>;
  const out: Persona = {};
  for (const s of PERSONA_STEPS) {
    const answer = s.options.find((o) => o === raw[s.key]);
    if (answer) out[s.key] = answer;
  }
  const notes = typeof raw.notes === "string" ? raw.notes.trim().slice(0, NOTES_MAX) : "";
  if (notes) out.notes = notes;
  return out;
}

/** How many of the questions have an answer. The note is optional and isn't counted. */
export const answered = (p: Persona) => PERSONA_STEPS.filter((s) => p[s.key]).length;

/** The answers beside their questions, as the model is sent them. Null when nothing is answered. */
export function personaFacts(p: Persona): Record<string, string> | null {
  const facts: Record<string, string> = {};
  for (const s of PERSONA_STEPS) if (p[s.key]) facts[s.question] = p[s.key]!;
  if (p.notes) facts["In their own words"] = p.notes;
  return Object.keys(facts).length ? facts : null;
}
