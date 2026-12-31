import * as React from "react";

/**
 * One text in two voices: the app's plain one, and the narrator's for the comic-book look.
 *
 * Both are in the page and `app/comic.css` shows one, so the words follow the look with no
 * flash of the other on load, from server and client components alike.
 *
 * The narrator's version keeps every fact, rule and warning of the plain one: change them
 * together.
 */
export const say = (plain: React.ReactNode, comic: React.ReactNode) => (
  <>
    <span className="say-plain">{plain}</span>
    <span className="say-comic">{comic}</span>
  </>
);
