// Self-check for lib/market-summary.ts, lib/news.ts and lib/persona.ts: `node scripts/check-market-summary.mjs`.
import assert from "node:assert/strict";
import { DEFAULT_SUMMARY_SCHEDULE, movesSince, needsClose, parseReply, parseSummarySchedule, splitAmounts, splitLabel, summaryDue, takeRefs } from "../lib/market-summary.ts";
import { parseFeed, pickNews } from "../lib/news.ts";
import { answered, cleanPersona, personaFacts } from "../lib/persona.ts";

// By default, due from 15:30 in Vietnam (08:30 UTC), once, and an hour after a failed attempt.
const at = (hhmm) => Date.parse(`2026-12-28T${hhmm}:00Z`);
const due = (hhmm, written = null, tried = null) => summaryDue(at(hhmm), "2026-12-28", DEFAULT_SUMMARY_SCHEDULE, written, tried);
assert.equal(due("08:29"), false);
assert.equal(due("08:30"), true);
assert.equal(due("08:31", "2026-12-28T03:00:00.000Z"), true, "one written this morning doesn't count");
assert.equal(due("08:31", "2026-12-28T08:30:30.000Z"), false);
assert.equal(due("09:00", null, "2026-12-28T08:30:00.000Z"), false);
assert.equal(due("09:30", null, "2026-12-28T08:30:00.000Z"), true);
assert.equal(due("08:30", null, "2026-12-28T08:10:00.000Z"), true, "a try under an earlier schedule doesn't hold it back");

// Any time and days: 07:00 in Vietnam is midnight UTC. The 27th is a Sunday.
const dueOn = (day, utc, days, time = "07:00") => summaryDue(Date.parse(utc), day, { days, time }, null, null);
assert.equal(dueOn("2026-12-28", "2026-12-27T23:59:00Z", "trading"), false);
assert.equal(dueOn("2026-12-28", "2026-12-28T00:00:00Z", "trading"), true);
assert.equal(dueOn("2026-12-27", "2026-12-27T00:00:00Z", "trading"), false);
assert.equal(dueOn("2026-12-27", "2026-12-27T00:00:00Z", "daily"), true);
assert.equal(dueOn("2026-12-28", "2026-12-28T00:00:00Z", "off"), false);
assert.deepEqual(["07:00", "14:45"].map((time) => needsClose({ days: "trading", time })), [false, true]);
assert.equal(needsClose({ days: "daily", time: "15:30" }), false);
assert.deepEqual(parseSummarySchedule({ days: "daily", time: "23:59", x: 1 }), { days: "daily", time: "23:59" });
for (const bad of [null, {}, { days: "daily", time: "" }, { days: "daily", time: "24:00" }, { days: "weekly", time: "07:00" }])
  assert.equal(parseSummarySchedule(bad), null);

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

// Cited story ids come out of the text, each once, whichever brackets the model used.
assert.deepEqual(takeRefs("VN-Index fell 2% [3, 7]. Gold rose [3] 【12†L1】."), { text: "VN-Index fell 2%. Gold rose.", refs: [3, 7, 12] });
assert.deepEqual(takeRefs("Up [about 2%]."), { text: "Up [about 2%].", refs: [] });

// A feed's stories: CDATA, escaped HTML and two-digit years read; no link or no date, no story.
const feed = parseFeed(`<rss><item><title><![CDATA[FPT &amp; MBB t&#259;ng]]></title><link>https://a.vn/1</link>
  <description>&lt;img src='x'/&gt;Tăng &lt;b&gt;2%&lt;/b&gt;</description><pubDate>Mon, 28 Dec 26 09:22:03 +0700</pubDate></item>
  <item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Mon, 28 Dec 2026 00:16 GMT</pubDate></item>
  <item><title>No date</title><link>https://a.vn/2</link></item></rss>`);
assert.deepEqual(feed, [{ title: "FPT & MBB tăng", url: "https://a.vn/1", summary: "Tăng 2%", at: "2026-12-28T02:22:03.000Z" }]);

// Only the window's stories, the ones naming a held ticker (as a whole word) first.
const story = (title, hour) => ({ title, summary: "", at: `2026-12-28T${hour}:00:00.000Z` });
assert.deepEqual(
  pickNews([story("old", "01"), story("SSIX up", "05"), story("SSI up", "03"), story("later", "09")],
    Date.parse("2026-12-28T02:00:00Z"), Date.parse("2026-12-28T08:00:00Z"), ["SSI"]).map((i) => i.title),
  ["SSI up", "SSIX up"]);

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
