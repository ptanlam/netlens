import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import * as db from "@/lib/db";

export const dynamic = "force-dynamic";

/** Brokers whose receipts this books. The key is the prefix of `transactions.source_ref`. */
const SOURCES: Record<string, string> = { binance: "Binance" };

/**
 * Book a crypto buy read from a broker's receipt email. Called by the Gmail Apps Script
 * (`scripts/gmail-fund-units.gs`, its Binance branch) for each "Binance Purchase Success".
 *
 * Authentication is Cloudflare Access with the same service token as /api/fund-units, on
 * this path too (docs/CLOUDFLARE.md#the-fund-units-api).
 *
 * Body: `{ source: "binance", ref, asset, time, amount, currency, quantity, instrument? }`:
 * `ref` the broker's transaction id, `asset` the ticker bought ("BTC"), `time` the ISO instant
 * of the buy, `amount` what was paid in whole ₫ (`currency` must be "VND"), `quantity` the
 * coins received. `instrument` names the holding outright; without it the ticker is looked up
 * (`db.cryptoHoldingsFor`).
 *
 * Idempotent on `ref`, so the script may send a receipt as often as it likes. A buy already
 * there for the same amount within a day — a recurring rule's run — takes the receipt's units
 * instead of being booked twice (`db.bookReceiptBuy`).
 *
 * 200 booked (or already was) · 400 a body it can't read · 404 no holding for the ticker ·
 * 409 more than one could be it. 404 and 409 are worth retrying once the holding is sorted.
 */
export async function POST(request: Request) {
  // JSON only: a cross-site form post can't send it without a CORS preflight nothing answers.
  if (!request.headers.get("content-type")?.includes("application/json"))
    return NextResponse.json({ error: "Send application/json." }, { status: 415 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const source = str(body?.source).toLowerCase();
  const ref = str(body?.ref);
  const asset = str(body?.asset).toUpperCase();
  const at = new Date(str(body?.time));
  const amount = Number(body?.amount);
  const quantity = Number(body?.quantity);
  const currency = str(body?.currency).toUpperCase() || "VND";
  if (
    !SOURCES[source] || !/^[A-Za-z0-9_-]{4,80}$/.test(ref) || !/^[A-Z0-9]{2,15}$/.test(asset) ||
    Number.isNaN(at.getTime()) || !Number.isFinite(amount) || amount <= 0 ||
    !Number.isFinite(quantity) || quantity <= 0
  )
    return NextResponse.json(
      { error: "Expected { source: \"binance\", ref, asset, time: ISO instant, amount: ₫ > 0, quantity > 0, currency?: \"VND\", instrument? }." },
      { status: 400 },
    );
  // Money here is whole ₫. A buy paid in USDT would need a rate this receipt doesn't give in ₫.
  if (currency !== "VND")
    return NextResponse.json({ error: `Paid in ${currency}: only ₫ buys are booked.` }, { status: 400 });

  const named = str(body?.instrument);
  let holding = named ? await db.getInstrument(named) : undefined;
  if (named && !holding)
    return NextResponse.json({ error: `No holding is named ${named}.` }, { status: 404 });
  if (!holding) {
    const hits = await db.cryptoHoldingsFor(asset);
    const live = hits.filter((h) => !h.archived);
    const pick = live.length ? live : hits;
    if (!pick.length)
      return NextResponse.json(
        { error: `No Crypto holding matches ${asset}. Add one on Investments, or map ${asset} in the script's CONFIG.cryptoHoldings.` },
        { status: 404 },
      );
    if (pick.length > 1)
      return NextResponse.json(
        { error: `${asset} could be ${pick.map((h) => h.name).join(", ")}. Map it in the script's CONFIG.cryptoHoldings.` },
        { status: 409 },
      );
    holding = pick[0];
  }

  // A rule's run only becomes a row when something materialises it, and the receipt can
  // land before you've opened the app; the match in `bookReceiptBuy` needs that row there.
  await db.materializeRecurring();
  const { status, tx } = await db.bookReceiptBuy({
    ref: `${source}:${ref}`,
    instrument: holding.name,
    assetType: holding.asset_type,
    date: db.dayOfInstant(at),
    amount,
    quantity,
    note: `${SOURCES[source]} ${ref}`,
  });
  if (status !== "duplicate") revalidatePath("/", "layout");

  return NextResponse.json({
    ok: true,
    status,
    transaction: { id: tx.id, instrument: tx.instrument, date: tx.date, amount: tx.amount, quantity: tx.quantity },
  });
}
