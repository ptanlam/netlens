import * as db from "@/lib/db";

/** An expense's photo, as an image. Linked as `?v=<photo_at>`, so like a holding's logo
 *  (`app/api/logo/[name]`) a URL only ever means one image and can be cached for good. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const data = await db.getExpensePhoto(Number((await params).id));
  const m = data?.match(/^data:(image\/jpeg);base64,(.+)$/);
  if (!m) return new Response("Not found", { status: 404 });
  return new Response(Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)), {
    headers: { "Content-Type": m[1], "Cache-Control": "private, max-age=31536000, immutable" },
  });
}
