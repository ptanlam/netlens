// Self-check for lib/market-summary.ts and lib/persona.ts: `node scripts/check-market-summary.mjs`.
import assert from "node:assert/strict";
import { movesSince, parseReply, splitAmounts, splitLabel, summaryDue } from "../lib/market-summary.ts";
import { answered, cleanPersona, personaFacts } from "../lib/persona.ts";

// Due from 15:30 in Vietnam (08:30 UTC), once, and an hour after a failed attempt.
const at = (hhmm) => Date.parse(`2026-12-28T${hhmm}:00Z`);
const due = (hhmm, written = null, tried = null) => summaryDue(at(hhmm), "2026-12-28", written, tried);
assert.equal(due("08:29"), false);
assert.equal(due("08:30"), true);
assert.equal(due("08:31", "2026-12-28T03:00:00.000Z"), true, "one written this morning doesn't count");
assert.equal(due("08:31", "2026-12-28T08:30:30.000Z"), false);
assert.equal(due("09:00", null, "2026-12-28T08:30:00.000Z"), false);
assert.equal(due("09:30", null, "2026-12-28T08:30:00.000Z"), true);

// Moves are summed over the window; money added or taken out isn't a gain, nor part of the base.
const h = (name, value, pnl) => ({ name, type: "Stocks", value, pnl });
const { moves, pnl, pct } = movesSince([
  { date: "2026-12-24", holdings: [h("FPT", 90, 5)] },
  { date: "2026-12-25", holdings: [h("FPT", 100, 10), h("SOLD", 50, 0)] },
  { date: "2026-12-27", holdings: [h("FPT", 105, 5)] },
  { date: "2026-12-28", holdings: [h("FPT", 110, 5), h("NEW", 210, 10), h("SOLD", 0, -5)] },
], "2026-12-25");
assert.deepEqual(moves.map((m) => [m.name, m.pnl, m.pct]), [["FPT", 10, 10], ["NEW", 10, 5], ["SOLD", -5, -10]]);
assert.equal(pnl, 15);
assert.equal(pct, 4.29); // 15 on 100 + 200 + 50
assert.deepEqual(movesSince([], "2026-12-25"), { moves: [], pnl: 0, pct: null });

// The reply: headline, points, and the next step taken out, whatever Markdown came with it.
assert.deepEqual(parseReply("**Up on banks**\n\n- MBB rose 2%.\n• FPT was flat.\n**Next step:** Do nothing."),
  { lines: ["Up on banks", "MBB rose 2%.", "FPT was flat."], next: "Do nothing." });
assert.deepEqual(parseReply("Quiet day"), { lines: ["Quiet day"], next: null });

// A market's name is set apart; an ordinary line, or one with a time in it, is left whole.
assert.deepEqual(splitLabel("Bonds and rates: The Fed held."), ["Bonds and rates", "The Fed held."]);
assert.deepEqual(splitLabel("Trading ended at 14:45 as usual."), [null, "Trading ended at 14:45 as usual."]);

// Odd items are the amounts, and nothing of the line is lost.
const line = "Add ₫5.000.000, then −₫1.2bil more.";
assert.deepEqual(splitAmounts(line).filter((_, i) => i % 2), ["₫5.000.000", "−₫1.2bil"]);
assert.equal(splitAmounts(line).join(""), line);

// Only a step's own answers are kept, and a blank persona sends nothing.
const p = cleanPersona({ drop: "Buy more", horizon: "whenever", hack: "x", notes: "  no leverage " });
assert.deepEqual(p, { drop: "Buy more", notes: "no leverage" });
assert.equal(answered(p), 1);
assert.equal(personaFacts(cleanPersona(null)), null);
console.log("market summary ok");
