/** The app's look: the classic Wise design, or "Comic book".
 *
 *  Separate from light and dark, which `next-themes` owns: comic book is printed in colour
 *  by day and goes to a violet night. Device-local like the theme, but kept in a cookie rather
 *  than localStorage, because the dashboard draws different panels for it: the server has
 *  to know, or every load would paint the classic page first. The restyling is CSS keyed
 *  off `data-look` on <html> (`app/comic.css`).
 */

import * as React from "react";

export type Look = "classic" | "comic";

export const LOOK_COOKIE = "pf.look";

export const parseLook = (v: string | undefined): Look => (v === "comic" ? "comic" : "classic");

const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Restyles this page at once. Follow it with `router.refresh()`, which brings the panels
 *  the server draws for the new look. */
export function setLook(next: Look) {
  document.cookie = `${LOOK_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  const d = document.documentElement;
  if (next === "comic") d.dataset.look = next;
  else delete d.dataset.look;
  for (const cb of listeners) cb();
}

/** For the pickers. The server and the first client pass see "classic", as with the theme. */
export function useLook(): Look {
  return React.useSyncExternalStore(
    subscribe,
    () => parseLook(document.documentElement.dataset.look),
    () => "classic",
  );
}
