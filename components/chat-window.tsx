"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@animate-ui/react/primitives/base-ui/dialog";
import { MessageCircle, X } from "lucide-react";
import { askChat } from "@/app/actions";
import { say } from "@/components/comic/say";
import { Amt } from "@/components/amt";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { MESSAGE_MAX, splitFigures, type ChatMessage } from "@/lib/chat";
import { cn } from "@/lib/utils";

const EXAMPLES = ["What is my net worth made of?", "Which deposit matures next?", "Am I on track for my goals?"];

// The conversation lives in this tab until a reload: at module scope, so an answer still lands
// if you look at another page meanwhile. Same tiny-store shape as `lib/mask.ts`.
interface Chat {
  messages: ChatMessage[];
  /** The question being typed. */
  draft: string;
  busy: boolean;
  error: string | null;
}
const EMPTY: Chat = { messages: [], draft: "", busy: false, error: null };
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

const useChat = () => React.useSyncExternalStore(subscribe, () => chat, () => EMPTY);

/** The chat, floating in the corner of every page. Not modal, so the page behind it still scrolls
 *  and clicks while you ask about it. It sits under the dialogs (z-50) and over the header. */
export function ChatWindow() {
  const { messages, busy } = useChat();
  const input = React.useRef<HTMLTextAreaElement>(null);
  return (
    <DialogPrimitive.Root modal={false} disablePointerDismissal>
      <IconTooltip label="Chat">
        <DialogPrimitive.Trigger
          render={
            <Button
              size="icon-lg"
              aria-label="Open chat"
              className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[45] shadow-(--modal-shadow) data-popup-open:invisible"
            />
          }
        >
          <MessageCircle className="size-5" />
        </DialogPrimitive.Trigger>
      </IconTooltip>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Popup
          // On touch, focusing the box would throw the keyboard over the window as it opens.
          initialFocus={(type) => (type === "touch" ? true : input.current)}
          className="panel-surface fixed inset-x-2 top-[calc(4rem+env(safe-area-inset-top))] bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-[45] flex flex-col overflow-hidden rounded-3xl text-body-sm text-popover-foreground outline-none sm:top-auto sm:right-[max(1rem,env(safe-area-inset-right))] sm:bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:left-auto sm:h-[min(40rem,calc(100dvh-6rem))] sm:w-[25rem]"
        >
          <div className="flex items-center gap-2 border-b border-divider py-3 pr-3 pl-5">
            <DialogPrimitive.Title data-slot="dialog-title" className="mr-auto text-body-lg font-semibold">Chat</DialogPrimitive.Title>
            {messages.length > 0 && (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => set({ messages: [], error: null })}>New chat</Button>
            )}
            <DialogPrimitive.Close render={<Button variant="ghost" size="icon" aria-label="Close chat" />}>
              <X />
            </DialogPrimitive.Close>
          </div>
          <Conversation input={input} />
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Conversation({ input }: { input: React.RefObject<HTMLTextAreaElement | null> }) {
  const { messages, draft, busy, error } = useChat();
  const scroller = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = scroller.current;
    if (el && messages.length) el.scrollTop = el.scrollHeight;
  }, [messages.length, busy]);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || chat.busy) return;
    const before = chat.messages;
    const asked: ChatMessage[] = [...before, { role: "user", text }];
    set({ messages: asked, draft: "", busy: true, error: null });
    const res = await askChat(asked).catch(() => ({ ok: false as const, message: "Lost the connection. Try again." }));
    if (res.ok) return set({ messages: [...asked, res.reply], busy: false });
    // Back in the box, so a failed question is one press from being asked again.
    set({ messages: before, draft: chat.draft || text, busy: false, error: res.message });
  };

  return (
    <>
      <div ref={scroller} aria-busy={busy} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4">
        <p>
          {say(
            "Ask about your own money. Answers come from the figures in the app, and nothing here changes them.",
            "Put your question to the captain. The answers come from the figures in the app, and nothing here changes them.",
          )}
        </p>
        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Example questions">
            {EXAMPLES.map((q) => (
              <Button key={q} type="button" size="sm" variant="outline" className="h-auto min-h-8 py-1.5 text-left whitespace-normal" onClick={() => ask(q)}>
                {q}
              </Button>
            ))}
          </div>
        )}

        <p className="text-caption text-muted-foreground">
          Each question goes to an open-weight model on Cloudflare Workers AI with the last few messages and a copy of
          your figures: net worth, every holding (ones you value by hand too), deposits, debts, card spending, bills and subscriptions, goals and your latest 30 investment
          transactions. Notes aren’t sent. Cloudflare doesn’t keep any of it or train on it, and Netlens doesn’t save
          the chat: it’s gone when you reload. Questions share the market summary’s free daily allowance.
        </p>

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
      </div>

      <div className="flex flex-col gap-2 border-t border-divider px-5 pt-3 pb-4">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
        >
          <textarea
            ref={input}
            aria-label="Your question"
            placeholder="Ask about your money"
            value={draft}
            onChange={(e) => set({ draft: e.target.value })}
            onKeyDown={(e) => {
              // An Enter that ends a Vietnamese input method's word isn't a send.
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void ask(draft);
            }}
            rows={2}
            maxLength={MESSAGE_MAX}
            className="min-w-0 flex-1 resize-none rounded-lg border border-field-border bg-card px-3.5 py-2 text-field outline-none hover:border-foreground focus-visible:border-foreground focus-visible:ring-1 focus-visible:ring-foreground"
          />
          <Button type="submit" disabled={busy || !draft.trim()}>Ask</Button>
        </form>
        <p className="text-caption text-muted-foreground">Written by AI, so it can be wrong. Not financial advice.</p>
      </div>
    </>
  );
}
