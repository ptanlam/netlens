"use client";

import * as React from "react";
import { say } from "@/components/comic/say";

/** One digit. It keeps the entrance it was mounted with, so a figure that has landed doesn't
 *  play again when its neighbours change. */
function Digit({ char, order }: { char: string; order: number | null }) {
  const [mounted] = React.useState(order);
  return (
    <span
      className="comic-digit"
      data-char={char}
      data-new={mounted === null || undefined}
      style={{ "--order": mounted ?? 0 } as React.CSSProperties}
    >
      {char}
    </span>
  );
}

function Digits({ text }: { text: string }) {
  // Digits mounted after the figure has landed are changes: they pop at once, in place,
  // instead of waiting their turn.
  const [landed, setLanded] = React.useState(false);
  // A figure below the fold saves its entrance for when it's scrolled to.
  const [waiting, setWaiting] = React.useState(false);
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    if (!ref.current) return;
    let id: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(([e]) => {
      setWaiting(!e.isIntersecting);
      if (!e.isIntersecting) return;
      io.disconnect();
      id = setTimeout(() => setLanded(true), 1200);
    });
    io.observe(ref.current);
    return () => {
      io.disconnect();
      clearTimeout(id);
    };
  }, []);
  const chars = [...text];
  return (
    <>
      <span className="sr-only">{text}</span>
      <span ref={ref} aria-hidden data-waiting={waiting || undefined} className="comic-digits">
        {/* Keyed from the right, so gaining a digit doesn't replay the ones after it. */}
        {chars.map((c, i) => <Digit key={`${chars.length - i}${c}`} char={c} order={landed ? null : i} />)}
      </span>
    </>
  );
}

/**
 * A headline figure. In the comic-book look it's inked in bright colour and its digits slam
 * onto the page one by one; after that only the digits that change move. The classic look
 * gets the plain text. The motion and colour are `.comic-digit` in `app/comic.css`.
 */
export function Slam({ children }: { children: React.ReactNode }) {
  return typeof children === "string" ? say(children, <Digits text={children} />) : children;
}
