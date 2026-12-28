"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { savePersona } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { answered, NOTES_MAX, PERSONA_STEPS, type Persona } from "@/lib/persona";
import { cn } from "@/lib/utils";

const NOTES = PERSONA_STEPS.length;

/**
 * Settings → AI summary: the onboarding list that builds your persona. One step is open at a
 * time; picking an answer saves it and opens the next blank one. A finished step shows its
 * answer and opens again on a click, so the same list is how you change your mind later.
 */
export function PersonaSteps({ persona: saved }: { persona: Persona }) {
  const [persona, setPersona] = React.useState(saved);
  const [notes, setNotes] = React.useState(saved.notes ?? "");
  const [pending, startTransition] = React.useTransition();
  const nextBlank = (p: Persona) => PERSONA_STEPS.findIndex((s) => !p[s.key]);
  const [open, setOpen] = React.useState<number | null>(() => {
    const i = nextBlank(saved);
    return i < 0 ? null : i;
  });
  const done = answered(persona);

  const save = (next: Persona, thenOpen: number | null) =>
    startTransition(async () => {
      const res = await savePersona(next);
      if (!res.ok) return void toast.error(res.message);
      setPersona(next);
      setOpen(thenOpen);
      if (thenOpen === null) toast.success(res.message);
    });

  const pick = (key: string, answer: string) => {
    const next = { ...persona, [key]: answer };
    const blank = nextBlank(next);
    // The optional note is offered once, right after the last question is first answered.
    save(next, blank >= 0 ? blank : done < PERSONA_STEPS.length ? NOTES : null);
  };

  const row = (i: number, title: string, answer: string | undefined, body: React.ReactNode) => (
    <li key={title} className="border-t border-divider first:border-t-0">
      <button
        type="button"
        aria-expanded={open === i}
        onClick={() => setOpen(open === i ? null : i)}
        className="flex w-full items-center gap-3 py-3 text-left outline-none focus-visible:underline"
      >
        <span
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full text-caption font-semibold",
            answer ? "bg-primary text-primary-foreground" : "bg-pane text-muted-foreground",
          )}
        >
          {answer ? <Check className="size-3.5" aria-label="Done" /> : i + 1}
        </span>
        <span className="min-w-0">
          <span className="block text-body-sm font-semibold">{title}</span>
          {answer && open !== i && <span className="block truncate text-caption text-muted-foreground">{answer}</span>}
        </span>
      </button>
      {open === i && <div className="pb-4 pl-9">{body}</div>}
    </li>
  );

  return (
    <div className="card-surface panel-body">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <div className="text-body-lg font-semibold tracking-[-0.01em]">Your persona</div>
        <div className="text-caption text-muted-foreground tabular-nums">{done} of {PERSONA_STEPS.length} answered</div>
      </div>
      <div className="mt-1 max-w-[760px] text-body-sm text-muted-foreground">
        The market summary on the dashboard ends with one next step, fitted to these answers.
        Each is saved as you pick it, and you can change any of them later.
      </div>

      <ol className="mt-4 max-w-[620px]">
        {PERSONA_STEPS.map((s, i) =>
          row(i, s.title, persona[s.key], (
            <>
              <div id={`persona-${s.key}`} className="text-body-sm">{s.question}</div>
              <div role="group" aria-labelledby={`persona-${s.key}`} className="mt-3 grid gap-2">
                {s.options.map((o) => (
                  <button
                    key={o}
                    type="button"
                    aria-pressed={persona[s.key] === o}
                    disabled={pending}
                    onClick={() => pick(s.key, o)}
                    className={cn(
                      "rounded-lg border px-3.5 py-2.5 text-left text-body-sm transition-colors disabled:opacity-60",
                      persona[s.key] === o ? "border-foreground bg-pane-sunk font-semibold" : "border-divider hover:border-foreground/50",
                    )}
                  >
                    {o}
                  </button>
                ))}
              </div>
            </>
          )),
        )}
        {row(NOTES, "Anything else (optional)", persona.notes, (
          <>
            <label htmlFor="persona-notes" className="text-body-sm">
              Anything the questions missed, such as a plan, a rule you follow or something you avoid.
            </label>
            <textarea
              id="persona-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              maxLength={NOTES_MAX}
              className="mt-3 w-full rounded-lg border border-field-border bg-card px-3.5 py-2 text-field outline-none hover:border-foreground focus-visible:border-foreground focus-visible:ring-1 focus-visible:ring-foreground"
            />
            <Button type="button" size="sm" className="mt-2" disabled={pending} onClick={() => save({ ...persona, notes: notes.trim() }, null)}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </>
        ))}
      </ol>

      <div className="mt-4 max-w-[620px] text-caption text-muted-foreground">
        Each summary sends these answers to an open-weight model on Cloudflare Workers AI, with
        your market-priced holdings (names, values and moves), recent transactions, asset-type
        percentages and monthly commitment. Cloudflare doesn&apos;t keep them or train on them.
      </div>
    </div>
  );
}
