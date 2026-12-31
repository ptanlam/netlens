import { cookies } from "next/headers";
import { LOOK_COOKIE, parseLook } from "./look";

/** Whether this request wants the comic-book look. For server components: the pages that draw
 *  something extra for it. Restyling needs none of this, `app/comic.css` does it alone. */
export async function isComic(): Promise<boolean> {
  return parseLook((await cookies()).get(LOOK_COOKIE)?.value) === "comic";
}
