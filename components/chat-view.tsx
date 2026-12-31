"use client";

import * as React from "react";
import { askChat } from "@/app/actions";
import { say } from "@/components/comic/say";
import { Amt } from "@/components/amt";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { MESSAGE_MAX, splitFigures, type ChatMessage } from "@/lib/chat";
import { cn } from "@/lib/utils";

const EXAMPLES = ["What is my net worth made of?", "Which deposit matures next?", "Am I on track for my goals?"];

// The conversation lives in this tab until a reload: at module scope, so an answer still lands
// if you look at another page meanwhile. Same tiny-store shape as `lib/mask.ts`.
interface Chat {
  messages: ChatMessage[];
  busy: boolean;
  error: string | null;
}
const EMPTY: Chat = { messages: [], busy: false, error: null };
let chat = EMPTY;
const listeners = new Set<() => void>();
const set = (next: Partial<Chat>) => {
  chat = { ...chat, ...next };
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Text with its figures wrapped so "Hide amounts" covers them. */
function Prose({ children }: { children: string }) {
  return splitFigures(children).map((part, i) => (i % 2 ? <Amt key={i} className="whitespace-nowrap">{part}</Amt> : part));
}

export function ChatView({ scene }: { scene?: React.ReactNode }) {
  const { messages, busy, error } = React.useSyncExternalStore(subscribe, () => chat, () => EMPTY);
  const [draft, setDraft] = React.useState("");
  const end = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (messages.length) end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, busy]);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || chat.busy) return;
    const before = chat.messages;
    const asked: ChatMessage[] = [...before, { role: "user", text }];
    set({ messages: asked, busy: true, error: null });
    setDraft("");
    const res = await askChat(asked).catch(() => ({ ok: false as const, message: "Lost the connection. Try again." }));
    if (res.ok) return set({ messages: [...asked, res.reply], busy: false });
    // Back in the box, so a failed question is one press from being asked again.
    set({ messages: before, busy: false, error: res.message });
    setDraft((d) => d || text);
  };

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <PageHeader
        title="Chat"
        actions={messages.length > 0 && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => set(EMPTY)}>New chat</Button>
        )}
      >
        {say(
          "Ask about your own money. Answers come from the figures in the app, and nothing here changes them.",
          "Put your question to the captain. The answers come from the figures in the app, and nothing here changes them.",
        )}
      </PageHeader>
      {messages.length === 0 && scene}

      <section className="card-surface panel-body flex flex-col gap-4" aria-busy={busy}>
        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Example questions">
            {EXAMPLES.map((q) => (
              <Button key={q} type="button" size="sm" variant="outline" className="h-auto min-h-8 py-1.5 text-left whitespace-normal" onClick={() => ask(q)}>
                {q}
              </Button>
            ))}
          </div>
        )}

        <div role="log" aria-label="Conversation" className={cn("flex flex-col gap-3", messages.length === 0 && "sr-only")}>
          {messages.map((m, i) => (
            <div
              key={i}
              className={cn(
                "max-w-[min(100%,46rem)] rounded-2xl px-4 py-3 text-body-sm break-words whitespace-pre-wrap",
                m.role === "user" ? "ml-auto bg-brand-soft" : "mr-auto bg-pane",
              )}
            >
              <span className="sr-only">{m.role === "user" ? "You: " : "Netlens: "}</span>
              <Prose>{m.text}</Prose>
              {m.stray && m.stray.length > 0 && (
                <p className="mt-2 text-caption font-semibold text-warning">
                  Not one of the app’s own figures, so check before relying on it: <Prose>{m.stray.join(", ")}</Prose>
                </p>
              )}
            </div>
          ))}
          {busy && <p className="text-body-sm text-muted-foreground">Looking through your figures…</p>}
        </div>

        {error && <p role="alert" className="text-body-sm text-destructive">{error}</p>}

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
        >
          <textarea
            aria-label="Your question"
            placeholder="Ask about your money"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // An Enter that ends a Vietnamese input method's word isn't a send.
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void ask(draft);
            }}
            rows={2}
            maxLength={MESSAGE_MAX}
            className="min-w-0 flex-1 rounded-lg border border-field-border bg-card px-3.5 py-2 text-field outline-none hover:border-foreground focus-visible:border-foreground focus-visible:ring-1 focus-visible:ring-foreground"
          />
          <Button type="submit" disabled={busy || !draft.trim()}>Ask</Button>
        </form>
        <div ref={end} className="scroll-mb-24 text-caption text-muted-foreground">
          Written by AI, so it can be wrong. Not financial advice. Each question goes to an open-weight model on
          Cloudflare Workers AI with the last few messages and a copy of your figures: net worth, every holding (ones
          you value by hand too), deposits, debts, card spending, subscriptions, goals and your latest 30 investment
          transactions. Notes aren’t sent. Cloudflare doesn’t keep any of it or train on it, and Netlens doesn’t save
          the chat: it’s gone when you reload. Questions share the market summary’s free daily allowance.
        </div>
      </section>
    </div>
  );
}
