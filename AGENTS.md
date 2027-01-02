<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Agent guide

Personal net-worth tracker: **investments, savings (term deposits), debts (loans + credit cards), subscriptions (recurring charges), expenses (against a monthly budget)**, with a dashboard. Read this first, then the deep docs in [`docs/`](docs/).

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — how the app is wired (data → actions → pages).
- [`docs/ADDING_A_FEATURE.md`](docs/ADDING_A_FEATURE.md) — copy-paste recipe for a new tracked entity (savings/debts are the templates).
- [`docs/CONVENTIONS.md`](docs/CONVENTIONS.md) — money, formatting, UI, and lint gotchas.
- [`docs/WORKFLOW.md`](docs/WORKFLOW.md) — run, verify, and visually test (headless Chrome).
- [`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md) — Workers/D1 deployment, data migration, and what the port changed.

## ⚠️ Read before touching anything

1. **This is the right app.** There are TWO similarly-named apps on this machine:
   - ✅ **This one** — Next.js 16, at the repo root (`.../_personal/investment-visualization`), port **3000**. Edit here.
   - ❌ Legacy **Flask** app at `~/Projects/personal/investment-visualization` (note: `personal`, no underscore), port **8000**. Do NOT edit unless explicitly asked.
2. **A Docker container often holds port 3000** (an old build). `pnpm dev` then falls back to **3001** and prints the URL — always test against the port it prints.
3. **Storage is Cloudflare D1, not a local SQLite file.** `pnpm dev` binds a local D1 (a Miniflare SQLite file under `.wrangler/`); production is a real D1 database. `data/investments.db` is the *old* better-sqlite3 file, kept only as the migration source. Read [`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md) before touching storage or deployment.
4. **`pnpm dev` is not the real runtime.** It still runs on Node and will accept things the Worker won't. Use `pnpm preview` (a real `wrangler dev`) before believing a change works.
5. **Use `cf`, not `wrangler`, for anything on the Cloudflare account** (migrations, queries, secrets, R2). Wrangler stays only for build, preview, deploy, `cf-typegen` and loading a `.sql` file: `cf` doesn't support OpenNext, so `wrangler.jsonc` stays too. See [`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md#which-cli-cf-except-to-build-and-deploy).

## Stack

Next.js 16 (App Router, Server Actions, Turbopack) · React 19 · **@base-ui/react** primitives wrapped in `components/ui/` (shadcn-style), themed as the **Wise design system** (`DESIGN.md`, tokens in `app/globals.css`) · Tailwind CSS v4 · @tanstack/charts · **Cloudflare D1** via `@opennextjs/cloudflare` · sonner (toasts) · next-themes.

## Architecture in 6 lines

- **`lib/db.ts`** — D1, the single source of truth. **Every function is async.** Schema lives in `migrations/`, not here. Positional `?` params only, `batch()` instead of transactions, and no query inside a loop — each one is a network round trip.
- **`lib/types.ts`** — shared types/consts, safe to import from client components (no Node deps).
- **`lib/*.ts`** — pure logic: `savings.ts` (interest maths for savings AND debts), `subscriptions.ts` (billing cycles), `pnl.ts`, `prices.ts`, `format.ts`.
- **`app/actions.ts`** — all `"use server"` mutations; each calls `revalidateAll()` after writing.
- **`app/**/page.tsx`** — server components: read from `lib/db`, render a `<Card>` + a client manager component.
- **`components/*-manager.tsx`, `*-form.tsx`** — `"use client"`; call server actions, toast, and use `<Dialog>` for add/edit.

## The feature pattern (memorize this)

Every tracked entity (transactions, holdings, recurring, **savings**, **debts**, **subscriptions**) is the same shape:

> table in a new `migrations/NNNN_*.sql` → async CRUD in `lib/db.ts` → type in `lib/types.ts` → actions in `app/actions.ts` (+ add route to `revalidateAll`) → `components/<x>-manager.tsx` → `app/<x>/page.tsx` → link in `components/nav.tsx` `LINKS` (drives desktop nav AND the mobile drawer).

Apply the migration with `pnpm db:migrate` (local). Production is handled by `pnpm run deploy`, which migrates the remote D1 between the build and the deploy — so **keep migrations additive**, since the old Worker serves the gap between the two. See [`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md#migrations-run-as-part-of-the-deploy-in-this-order).

`savings` and `debts` are near-identical templates — copy one. See `docs/ADDING_A_FEATURE.md`.

## Must-know gotchas

- **`searchParams` and `params` are Promises** in page props — `await` them (e.g. `app/transactions/page.tsx` reading `?holding=`).
- **Base UI `<Button render={<Link/>}>`** needs `nativeButton={false}` or it warns.
- **Animated primitives come from Animate UI.** Dialog, Select, Tooltip, Checkbox and Menu are imported from `@animate-ui/react/primitives/base-ui/<name>` (same API as Base UI, animated with Motion). Don't put `animate-in`/`data-starting-style` CSS animation classes on their popups, because Motion already animates them. For a slide-in panel, put `data-side` on the Dialog popup (see the mobile drawer in `nav.tsx`).
- **React Compiler lint (`react-hooks/immutability`)** forbids reassigning a captured variable inside a `.map()` in `useMemo` (e.g. `sum += x`). Use prefix sums / `reduce` instead.
- **Dividends and bonus units are transactions, told apart by shape** (`txKind` in `lib/types.ts`, no column). A cash dividend is `amount < 0` with `quantity` **0**; NULL would price it into units and read it as a sale. A stock dividend or split is `amount` 0 with positive `quantity`; any `amount` 0 row with units (old "Reconciliation" rows too) reads as a "Units adjustment". Branch on `txKind`, not on the sign of `amount`.
- **A holding's quantity only moves through a transaction.** Never write `instruments.quantity`
  from a form: the holding forms show it read-only and `addHolding`/`updateHolding` ignore one.
  A hand change (coins to a cold wallet net of the fee, a recount) is **Adjust quantity** →
  `adjustQuantity`: a units adjustment (`amount` 0, signed `quantity`) with a date and a
  **required** reason, as is any units adjustment entered as a transaction. In place, the new
  figure used to rewrite every past day and left no record of why.
- **A holding's name is its key**, stored as plain text in ten columns with no foreign key.
  Renaming goes through `renameInstrument` (`lib/db.ts`), which rewrites every column in
  `NAME_COLUMNS` plus the `meta` corporate-action rows in one batch. **A new table that stores
  a holding's name must be added to `NAME_COLUMNS`**, or a rename strands its rows.
- **Missed dividends and splits are suggested, never recorded by themselves.** Yahoo's events per VN stock sit in `meta.corp_events` (refreshed daily by the cron, `refreshCorporateEvents`); `missedActions` in `lib/corporate-actions.ts` matches them against transactions (self-check: `node scripts/check-corporate-actions.mjs`). Yahoo's dividend amounts are adjusted for later splits, which `missedActions` undoes.
- **Bulk actions come from `DataTable`'s `selection` prop** (`components/data-table.tsx`): pass a
  `getRowId` (the database id) and an `actions(rows, clear)` render, and it adds the checkbox
  column and a bar laid **over the header row** while rows are ticked (same height, so the table
  never moves). Build the bar's buttons with `BulkButton` (icon-only on a phone, where the header
  row can't hold labels). Selected rows are pale-green pills shaped like the header; the fill is on
  the cells (`TableRow`), since a `<tr>` background can't be rounded. `useBulkAction(clear)` runs one action,
  toasts it and clears the ticks on success. Savings (archive / restore / earmark / delete), Debts
  (settle / reopen / delete), Subscriptions (cancel / resume / delete) and Transactions (delete —
  `deleteTransactions` nets each holding's units back in the same batch; on a phone it is the only
  delete, the row's own icon is hidden) use it; each bulk server
  action takes an id list, sanitises it with `idList`, and writes one `batch()`. Bulk state
  changes only touch rows whose state actually changes, so an earlier settle/cancel date is kept.
- **A paused rule skips the runs it misses.** Resuming moves `last_run` up to yesterday
  (`RESUMED_LAST_RUN`), so only a run due today or later books. An active rule still backfills on load.
- **Booking due runs is guarded.** Page loads run `materializeRecurring` concurrently, so each rule's
  rows and its `last_run` go in one batch guarded by `RULE_UNCHANGED` (self-check, against the real
  migrations: `node scripts/check-db.mjs`).
- **Money is whole-VND integers** (signed: + in, − out). Format with `fmtVND` / `fmtMil` from `lib/format.ts`. Never hardcode currency.
- **Verify every change**: `npx tsc --noEmit` + `pnpm lint`, then a headless-Chrome screenshot for UI. Both must be clean. Details in `docs/WORKFLOW.md`.

## Money & interest

`lib/savings.ts` holds the shared interest maths over an `Accruing` shape (`{principal, rate, start_date, term_months, interest_type}`). Savings deposits and debts both use `currentValue` / `maturityValue` / `summarize` / `isMatured`. A debt with `term_months <= 0` is **revolving** (credit card): open-ended, never matures. An **archived** deposit (`savings.archived_date`, set when you've withdrawn it) is out of net worth, goals and the forecast because `listSavings()` hides it by default; the Savings page passes `true`, since its history still happened. **Top-ups and withdrawals** are dated rows in `saving_movements` (signed, + in / − out), attached to each `Saving` by `listSavings`/`getSaving` as `movements`. `currentValue` treats each as its own tranche at the deposit's rate up to maturity, so every caller of it values them without knowing; measure interest against `netPrincipal`, not `principal` (self-check: `node scripts/check-savings.mjs`). Deposits don't count toward the streak, which counts only investment buys. A **rollover** (`savings.rolled_from`, set from the deposit form, which archives the old deposit) counts only the principal above the old deposit's payout (`freshPrincipal`), so the same money doesn't count twice. A deposit with **auto-rollover** (`savings.auto_rollover`, migration `0027`) does that by itself: `materializeRollovers` (run by `materializeRecurring`) opens a new deposit of its whole payout (`rolloverOf`) on the same terms, rate and earmark, dated the maturity day, and archives the old one; a deposit left for several terms catches up one renewal per pass. The dashboard **Net worth = investments + savings + fund cash − debts** (`components/net-worth.tsx`).

**Net worth over time** (`lib/net-worth.ts`, drawn by `components/net-worth-chart.tsx`; self-check:
`node scripts/check-net-worth.mjs`) rebuilds that figure for every past day in the browser, from the
P&L history plus the dated rows in `GoalWorld`. Nothing is stored. The dashboard also passes it the
**closed** items (withdrawn deposits, settled debts), which count up to the day *before* they closed,
so a rollover's old and new deposit never overlap. Its last point is the panel's own figure. Holdings
with no transactions have no dates, so they're carried flat at today's value. The line is smoothed
(`ValueOverTime`'s `smooth`): it's drawn through at most 48 days of the window, always ending on
today, and every point is still that day's real figure.

**A day starts at midnight in Vietnam.** Compare a dated row with `appDayMs(at)` (`lib/savings.ts`),
never with the bare instant or the runtime's own calendar: the Worker runs in UTC, so a row dated
today would be ignored until 07:00, and the server and browser would disagree.

## Prices refresh on the server, on one clock

**A browser never fetches prices on a timer.** The cron in `custom-worker.ts` is the only
scheduled refresher; the cadence is one account-wide row in `meta` (`price_refresh_ms`,
default 5m, `Off` allowed), written by the header pill via `setPriceRefresh` and read by
`refreshScheduled()` in `lib/prices.ts`. The Cron Trigger fires every minute and that
function decides whether the minute is due — which is why the cadence is a setting rather
than a `wrangler.jsonc` edit, and why nothing below a minute is on the menu.

A **cron schedule** can replace the flat cadence (Settings → Price refresh, `meta`
`price_refresh_schedule` = `{enabled, cron}`): one 5-field line per row, read in
`APP_TIMEZONE`, and a minute is due when any line matches the tick's `scheduledTime`. The
matcher is `lib/cron.ts` (self-check: `node scripts/check-cron.mjs`). Picking an interval in
the header pill turns the schedule off; its "Cron schedule" item turns it back on.

`components/live-prices.tsx` only *watches*: it polls `GET /api/price-status` (one `meta`
read) and, when `meta.prices_refreshed_at` moves, bumps the refresh count and
`router.refresh()`es a route that draws prices. The two paths still allowed to fetch from a
browser are both deliberate acts — the header's Refresh button and the pull-to-refresh
gesture. **Don't re-add an open-time or interval fetch here**: that made every visit spend a
round of upstream API calls, and put the schedule in whichever tab happened to be open.

## Recurring rules

A rule buys a fixed amount (or, for a metal, a fixed weight) on a schedule: a fixed step
(`RECURRING_FREQS`) or a **cron expression** (`freq` = `CRON_FREQ`, `recurring_rules.cron`,
migration `0022`), the same 5-field syntax as the price schedule (`lib/cron.ts`, on the **croner** library):
names, `L` (last), `W` (nearest weekday) and `d#n` for the n-th weekday of the month (`3#2` =
2nd Wednesday; a `#` only starts a schedule comment after a space). A rule
turns into at most one transaction a day, so a cron rule runs once on each matching **day**;
minute and hour are ignored. The schedule maths is `lib/recurring.ts` (self-check:
`node scripts/check-recurring.mjs`).

**A rule can feed Savings instead** (`recurring_rules.kind`, migration `0024`, `RULE_KINDS`):
`buy` is every rule above; `topup` adds `amount` to deposit `saving_id` as a dated top-up;
`deposit` opens a new term deposit of `amount` on the rule's own terms (`bank`, `rate`, `term`,
`term_unit`, `interest_type`); a blank `rate` opens each at 0% and Savings badges it "Rate not set" until you edit it. Its `goal_id` (migration `0026`) earmarks each deposit it opens for a fund; deleting the goal or "Mark as bought" clears it. A savings rule has no holding (`instrument` '', `asset_type`
`SAVINGS_RULE_TYPE`). Each run is a **real row** in `savings` / `saving_movements`, so the streak,
goal paces, net worth and the forecast count it exactly like a deposit typed by hand — don't
special-case rules anywhere downstream. `materializeSavingsRule` (`lib/db.ts`) books a rule's due
runs in one batch, every insert guarded on `last_run` being what it read, because page loads run
`materializeRecurring` concurrently. A top-up only lands from the deposit's start to the day before
it matures (or before it's archived); a run past that pauses the rule (`active` 0) and the
Recurring page says why. Editing a rule never re-arms it. `kinds` on `RuleForm`/`AddRecurringDialog`
narrows the form to its page: Transactions offers `buy`, Savings the two savings kinds, Recurring all.

### Monthly income

Recurring also answers "can I afford these rules": **Where your income goes** (`components/income-plan.tsx`,
maths in `lib/income.ts`, self-check: `node scripts/check-income.mjs`). Only the income is stored
(`meta.monthly_income`), one figure typed once. From it come off the overall budget (with none set, the
average of up to 3 past full months), the monthly payments of debts **not** marked as an expense (a
marked one is in the budget already) and the active rules at their monthly equivalent. It's a plan:
it never touches net worth, goals or the streak, and income still isn't on Expenses. Adding, editing
or resuming a rule warns when the total passes the income (`incomeWarning` in `app/actions.ts`);
the bulk Resume doesn't, though the panel turns red.

## Credit cards

A credit card debt is **installments**: what you borrowed (`principal`), `monthly_payment`,
`term_months` and a start date, and nothing else. That's on purpose, so don't add card fields
back to the form. It owes every payment still to make (`installmentTotal` in `lib/savings.ts`)
less what's been paid. No rate is asked for: `parseDebt` works one out from the payments, as
yearly interest on the original amount, so the list can still sort by it.

**Older cards have no term** (`term_months` 0). `principal` is then the balance as of
`start_date`, raised by `card_charges` (migration `0025`) and lowered by payments from that day
on. They stay that way until edited, which asks for a period; the form opens with the charges
added in. `isInstallment` tells the two apart. **Pass the charges everywhere `debtOwed` is
called**, or an older card reads as if nothing had been spent on it.

The **Card usage** panel (`components/card-usage.tsx`, cycle maths in `lib/cards.ts`, self-check:
`node scripts/check-cards.mjs`) shows only for cards that already have charges, and is the only
place to add or edit one. `credit_limit` and `statement_day` are no longer asked for, and what
an older card holds is left alone. Charges never touch the streak, since spending isn't saving.

## Subscriptions

The page is called **Bills & subscriptions**: any fixed charge that repeats goes here, rent included
(there's no recurring kind of expense, and Recurring only moves money into holdings or savings). The
code, route and table still say `subscriptions`. A bill whose amount changes each time is typed on Expenses.

A subscription is a **rate of spend**, and the only tracked entity that deliberately stays
out of net worth — it is neither a thing you own nor a debt you owe. `amount` is one
charge in that plan's own period (a yearly plan stores the year's price); `lib/subscriptions.ts`
derives ₫/month, the next renewal, what it has cost you, and the 12-month forecast, all by
counting forward from `start_date`. Nothing about a future charge is stored.

`cancelled_date` is the whole cancellation state (NULL = still billing) — one column, not a
flag plus a date. Cancelling keeps the row and its history; deleting is for a row you added
by mistake.

## Expenses and the budget

`/expenses` shows what you spent over a period, on what, and how full the budget is. It opens on
this month; `PeriodFilter` picks another month, a quick range or any two dates. The budget is
monthly, so its panel follows a single month and shows this one otherwise.
The maths is `lib/expenses.ts` (self-check: `node scripts/check-expenses.mjs`). What's typed there
is in `cash_entries` (migration `0030`), stored negative and read back positive by `listExpenses`.
`expenseRows` adds the rest from the tables that already have it, so **nothing is entered twice**:

- **a payment on a debt marked as an expense counts in full** (`debts.is_expense`, migration `0031`, a
  tick box in the debt form: on by default for a card, off for a loan);
- a card charge counts on the day it was made, **unless its card is marked**: then the payments are
  what count. One or the other, never an offset between them. Netting payments against past
  purchases was tried, and old spending silently cancelled this month's payment;
- a subscription counts on each day it billed, cancelled plans included.

**A month counts its bills from the 1st**, paid or not, in every figure on the page: the table, the
chart, the totals and the budget, so "left" is what's really left. An unpaid one is a row with `unpaid`
(`unpaidRows`): this month's subscriptions yet to bill, and what `debtsDue` says each marked debt owes.
It's drawn paler, and paying it changes nothing but that. **Installments follow their schedule** from
the first payment (`missedInstallments`), so an earlier month you never recorded stays listed there;
"Mark as paid" dates it in its own month. Paying more than a month's installment catches up earlier
ones. A loan has no set payment, so it's listed only once its due date's month comes.

A typed expense also has an optional `time` ("HH:MM", Vietnam, now by default) and **photo** (migration
`0032`). The photo is in `expense_photos`, served by `/api/expense-photo/<id>?v=<photo_at>`, and the
browser shrinks it to under 90,000 characters first (`components/expense-photo.tsx`). Keep that limit:
D1 refuses a statement over 100 KB, and the nightly backup writes a row as one. "Hide amounts" blurs
photos (`data-photo`).

Those rows are read-only on the page and link to where they're edited. **Only expenses count**, by
choice: there's no income on this page (it tracked some briefly, and the monthly figure is on Recurring; a positive `cash_entries` row is never
read), and investments and deposits are left out. Expenses never touch net worth,
goals or the streak. A typed one can't be dated in the future.

The **budget** is one setting for every month (`meta.cash_budget`, `Budget`): a limit on
everything, and one per category if you want it. How full a limit is comes from the rows, so changing it
re-judges past months. A bar is amber from 80% (`NEARLY_FULL`) and red at 100%. Filling one is announced
once, by the save that did it (`budgetWarning` in `app/actions.ts`, used by typed expenses, card
charges and debt payments), and stays in the alert at the top of the page. A new way to record spending should go
through `expenseRows` and call `budgetWarning` too.

## Goals & sinking funds

A goal is a target on a metric (`lib/goals.ts`, `GOAL_METRICS`). Four metrics are figures the app already computes; **`fund`** is a sinking fund (a car, a wedding) and is the only one that stores state:

- **Cash** you set aside lives in `goal_contributions` (a ledger — negative rows are withdrawals). It earns nothing.
- **Interest** comes from earmarking real deposits: `savings.goal_id` ties a deposit to a fund, and each keeps its own rate and term. There's deliberately no fund-wide rate — you take whatever rate was on offer the month you had the money.
- **Counted once.** An earmarked deposit stays in the Savings line of net worth; only the un-deposited cash is the extra "Set aside" line. `db.fundsCashTotal()` is cash-only for exactly this reason.
- **A net-worth goal excludes everything earmarked** (`earmarkedAt` in `lib/goals.ts`), and a savings goal (an emergency fund) excludes earmarked deposits: the money is yours, but it's spoken for, so it can't count toward a number you mean to keep.
- **Holdings can be earmarked too** (`instruments.goal_id`, migration `0023`, set in the holding form on Investments). The whole holding fills the fund at **today's value, held flat** (0% return, like every projection), stays in Investments for net worth, and is left out of net-worth goals like the rest. Buys of it in the last 6 months feed the fund's pace (`GoalWorld.holdingBuys`). A price tick re-prices it with the total: re-project through `withLivePrices`, never by swapping `investments` alone.
- **"Mark as bought"** drains the cash and *un-earmarks* the deposits and holdings — it never deletes or sells them. The bank still holds a deposit until you break it; delete it on the Savings page then. A holding you sell is a transaction you record.

**Net-worth and investments goals pace on your history, never on your recurring rules** (`resolvePace`,
`GoalWorld.netWorthMonthly`): the trailing 6-month average of investment buys plus new deposit
principal and top-ups (rollovers count only `freshPrincipal`), leaving out anything earmarked
for a fund. A `monthly_plan` still overrides it. No history means "No pace", not a fallback to
the rules. An investments goal is the same with buys alone (`actualMonthly`, earmarked holdings
included, since they stay in Investments). A **savings goal** (an emergency fund) paces on your active, un-earmarked
"open a deposit" rules (`GoalWorld.rulePace.savings`, `paceSource` "rules"), else its 6-month
history of new un-earmarked deposits (`savingsMonthly`). Every non-debt goal also shows **both
forecasts** (`GoalProjection.scenarios`): at its 6-month history and at its recurring rules
(`rulePaces` in `lib/recurring.ts` says which rules feed which goal; top-ups never count, since
each stops at its deposit's maturity). The status still follows the one pace above.

### An apartment you haven't priced yet

A fund with `down_payment_pct` set (migration `0013`) is an apartment goal: its target is that
share of an **estimated** price, worked out per request like a foreign target is converted.

- The estimate is the land valuation's (`estimate` in `lib/realestate.ts`), with no purchase to
  anchor to. Its location and comps sit in `properties` / `property_comps` under the key
  `goal:<id>` (`goalPropertyKey`), so `/goals/<id>` is the plot page (`RealEstateDetail` with
  `goal`) and "Find listings nearby" works unchanged. Only Nhà Tốt's apartment category
  (`land_use` "apartment") is searched for it, so only flats are comps for it.
- `buildGoalWorld` fills `GoalWorld.apartments` with three reads for every apartment goal;
  `project` takes the target from there. `Goal.target` keeps the figure you typed, which
  stands in until a comp counts.
- Deleting the goal deletes its location and comps. Unticking "It's an apartment" keeps them.

### A target in another currency

A goal can be denominated in foreign money ("Race to $100k"): `goals.target_ccy` + `target_amount` (whole units) hold what you actually said, and `target` is the VND it converts to.

- **Read `GoalProjection.target`, never `Goal.target`, to display a target.** The projection converts at request time; the column is a cache, only as fresh as the last FX refresh (`syncFxTargets` re-writes it). The cache exists so a raw `SELECT` and a rate outage both still see a sane number.
- **The rate is `meta`, not an `instrument`** (`fx_usd_vnd`, `fx_fetched_at`, `fx_source`; helpers `db.fxRates` / `setFxRates`). A currency is not a holding — as an instrument the dollar would turn up in the portfolio, the allocation donut and the P&L series.
- **Vietcombank's `sell` rate**, fetched by `refreshFxRates` inside `refreshAll` (self-throttling, 30 min). A bank rather than the interbank feed because the question is what $100k *costs* you, and `sell` is both that side and the conservative one.
- A live target means a goal can slip to "Behind" on a week you saved perfectly well, so every screen showing one also shows the amount, the rate, the source and the timestamp (`FxNote`).


## Real estate (land valuation)

`/real-estate` is a table of every Real Estate holding (booked vs predicted, valued on the
server so no comps are shipped to it); each row opens `/real-estate/<name>` — the plot's
prediction, comp map, its comps, bookings and area index. On Investments, a Real Estate
holding's row links there ("Valuation"). Shared UI pieces live
in `components/real-estate-parts.tsx`; `revalidateAll` revalidates `/real-estate` as a
*layout* so every plot page refreshes. The app estimates a holding's worth from **where it is**
(`lib/realestate.ts`, schema in `migrations/0008_property_valuation.sql`). The evidence is
comps: sales you enter, or **Nhà Tốt listings** pulled in by "Find listings nearby"
(`lib/listings.ts` — Chợ Tốt's undocumented public feed, queried by lat/lng + whole-km radius,
only on that button press, never on a schedule; imports dedupe on the listing URL in `source`):

- **`properties`** places a holding (keyed by instrument name): lat/lng, area, land use,
  road access, and a radius — how far "Find listings nearby" searches, and the distance at
  which a comp's weight halves. It is **not** a cutoff.
- **`property_comps`** are comparable plots — a sale or a listing — and **each belongs to one
  plot** (`instrument`, migration `0010`). They used to be shared by every plot in reach; they
  aren't any more, because each is gathered *for* a plot and one plot's evidence turning up in
  another's estimate was a surprise. The same listing may be a comp for two plots — as two rows.
  Filter by `instrument` everywhere comps feed an estimate (`db.listComps(instrument)`).
- **`property_index`** is an optional area price series per property; only ratios between
  dates are used, to carry old comps and the purchase price forward.

The estimate is the weighted median ₫/m² of **every comp added to the plot** (only land use
must match; distance, age, road and plot size only weigh, and never to zero; asking prices lose `ASKING_DISCOUNT`), shrunk toward what you paid
(`PRIOR_WEIGHT`) while the evidence is thin. **It never moves net worth by itself**: "Book the
low end" books the low end, deliberately and conservatively. Nothing derived is stored.

- **Bookings are dated** (`property_valuations`, migration `0009`). A past day is valued at the
  latest booking on or before it (`manualAt` in `lib/pnl.ts`, used by BOTH `buildDaily` and
  `buildLatest`), so a gain lands on the day you booked it, not the purchase day. The first
  booking also writes the value it replaced, dated at the first purchase (`initial`). Undo =
  delete the row. `manual_value` is kept equal to the latest row, so nothing that reads today's
  value changed. Typing a Real Estate value on Investments books it too (`recordManualEdit`).
- **Refresh prices** (`refreshCompPrices`) re-reads each Nhà Tốt comp by its listing id
  (`checkListings`, one lookup per listing, max 40 a press, stalest first). A listing still up
  takes its current ask and area and is re-dated to today; one that's gone keeps its row and
  last ask and gets `delisted_on` (migration `0011`) — it has often sold near that ask. Only
  price, area and date change, so a land use you corrected stays corrected. A press, never
  a schedule.
- **No auto-comps.** A daily "keep the N nearest listings" refresh existed briefly and was
  removed: the evidence is what you chose to add. Its columns (`properties.auto_comps`,
  `property_comps.auto_for`, migration `0009`) are left in place, unused, to keep migrations
  additive.

## Streak

The investing streak (`lib/score.ts`, `components/streak-card.tsx`) **opens the dashboard's analysis
column**, above the portfolio chart — the deliberate order being that the chart is what the market
did to you and the streak is what you did yourself, and only one of those you can act on. It counts
consecutive **months** you cleared your own monthly commitment. Three rules, and they are the
whole design — see `plans/points-and-streaks.md` for the reasoning:

- **Nothing is stored.** No `streak` column, no points ledger, **no migration**. Every figure is
  derived from dated rows per request, so correcting an old transaction correctly rewrites the
  streak — and you never have a counter you'd protect by leaving a mistake in place.
- **Only money that moved counts**, never app usage. You enter your own data here, so rewarding
  a login or a logged row would be farmable in one keystroke and would pay you to type fiction.
- **Market movement is excluded**, exactly as `lib/goals.ts` assumes zero return. A bull market
  must not hand you a streak and a crash must not break one.

One lever: what you **bought** into investments (`transactions`, purchases only). It can't be
negative, so no month can be. Three deliberate narrowings, each with a cost:

- **Nothing coming out is subtracted.** Sales once netted off — first every sale, then only what
  went back in the same month. Each version made columns smaller than what you could see you put
  in, for reasons the card couldn't explain. The cost: selling and rebuying counts again.
- **Deposits don't count.** New deposit principal, top-ups and withdrawals used to be a second
  lever, with its own netting rules (rollovers, withdrawals against the opening month). The streak
  is now only about investing, so all of that is gone.
- **Fund cash and debt repayments are out too**: a repayment is mostly a promise being kept, and
  fund cash is money moved between your own pockets.

The bar is `commitment()`: by default your active **buy** recurring rules (`plannedMonthly("buy")`; savings rules aren't what's counted), else your goals' `monthly_plan` (debt goals left out: repayments don't count here), else none —
only things you declared on purpose. **Settings → Investing streak** (`meta.streak_commitment`,
`StreakCommitment`) can pin one of those sources or set a fixed ₫/month amount instead. That is configuration, so
"nothing is stored" still holds for the streak itself. A pinned source never falls back to another one, and the
Forecast's fallback pace reads the same setting. A trailing average of your own past would be a treadmill. **No
commitment, no streak**: the card renders an empty state, mirroring a goal's `stalled`.

A month short of the bar still counts if the trailing 3-month average clears it (`carried`) —
lumpy income is not a lapse. The current month is `open`, never `missed`, and the card shows the
**shortfall**, never a countdown: "your streak dies in 3 days" is loss aversion pointed at a
financial decision. The shortfall is the *cheaper* of clearing the bar or lifting the average.

The month breakdown is a **controlled** `<Tooltip open=…>` over a real `<button>` per column,
and it has to stay both: left to itself a tooltip opens on hover and focus, which a phone has
neither of — the columns were decoration there, carrying a popup nothing could open. Driving
`open` from the card's own state means a tap opens the same popup a pointer does, with no
second mobile-only layout to keep in step. A second tap on the same column closes it, since on
touch there is no "pointer away".

Each lever has its own colour from the fixed chart palette (`LEVER_COLOR`): ink for money invested,
as in the design's "Invested per month" bars, and Wise Green for new deposits. A column's height is
the month's total and each segment takes its share of it, so the top edge is exactly the figure the
commitment line judges. Missed months keep their hues but drop back — you still put that money
somewhere.

## Market summary

The dashboard's **"Market news since …"** card is written by an open-weight
model on Workers AI (`gpt-oss-120b`, the `AI` binding, no key): the news on Vietnamese and global stocks, bonds and rates, crypto and gold since
the last trading session, a line on what it did to your holdings, and one next step. **The news
comes first**; the holdings only say which markets matter to you. The pure half is
`lib/market-summary.ts` (self-check: `node scripts/check-market-summary.mjs`), and the reads
are `lib/market-summary-run.ts`. The model call itself is `askModel` in `lib/ai.ts`, shared with the chat.

- **The model can't browse.** `lib/news.ts` fetches publishers' RSS feeds and hands it the
  window's stories, numbered, those naming a stock you hold first. It cites the numbers;
  `takeRefs` takes them out of the text and they become the card's sources. A dead feed is
  logged and skipped. To cover another market, add a feed to `FEEDS`.

- **When:** Settings → AI summary (`meta.market_summary_schedule`, `SummarySchedule`): trading
  days, every day or never, at a Vietnam time (default trading days, 15:30). The every-minute
  cron calls `writeScheduledSummary`, and `summaryDue` decides. From 14:45 on, "trading days"
  waits for a stock close dated today (`needsClose`), which skips holidays; an earlier time has
  no close to go by, so it only skips weekends. The
  card's button (`summarizeMarket`) writes one any time. Each run uses the daily free
  allowance, so an attempt is stamped before it starts and a failed one waits an hour.
- **One at a time, account-wide.** `writeSummary` claims `meta.market_summary_writing_at`
  (`db.claimSummary`, one atomic statement) and releases it when it ends; a claim left by a run
  that was cut off lapses after 3 minutes. The card reads it as `summaryWriting` off the
  price-status poll, so every tab and device shows "Writing…".
- **The window** runs from the last stock session *before* today (`db.stockSessions`) to now,
  summed from `buildDaily`'s breakdown (`movesSince`), so money added isn't a gain. Fund NAVs
  settle late and are sent apart, with their dates.
- **What's sent:** market-priced holdings (names, values, moves), transactions in the window,
  asset-type percentages, the monthly commitment and the persona. Holdings valued by hand only
  count inside the percentages. If you add a field, update the note in `persona-steps.tsx`.
- **The persona** is an onboarding list of questions (Settings → AI summary, `PERSONA_STEPS` in
  `lib/persona.ts`), saved after each answer. A new question is one entry in that list. The
  next step keeps to your own plan: the prompt rules out buy or sell calls on a named security.
- **Storage is `meta`** (`market_summary`, `market_summary_tried_at`, `market_summary_schedule`, `ai_persona`, `job:summary`),
  latest summary only. `env.AI` is passed in because a cron tick never goes through the adapter.
- ₫ figures in the prose are wrapped by `splitAmounts`, so "Hide amounts" covers them.

## Chat

A floating window, opened by the round button in the corner of every page, answers questions about
your own money, in the language you ask in, with the market summary's model (`askModel`). The pure
half is `lib/chat.ts` (self-check: `node scripts/check-chat.mjs`), the reads and the prompt are
`lib/chat-run.ts`, the action is `askChat` and the window is `components/chat-window.tsx`.

- **The window isn't modal**, so the page behind it still scrolls and clicks. It's mounted in the
  root layout, so it stays open from page to page, and it sits under the dialogs (`z-[45]`). On a
  phone it fills the screen below the header, which keeps "Hide amounts" in reach.
- **The app does the sums, the model copies them.** `chatFacts` writes every figure it may use as
  finished, formatted text, worked out by the same helpers the pages use. To let it answer
  something new, add a line there. Don't hand it raw rows to add up.
- **A figure the app didn't send is flagged.** `strayFigures` checks each amount in a reply
  against the facts and your own questions, and the page warns under the reply. Percentages
  aren't checked.
- **Read-only.** It has no tools, and the prompt rules out buy, sell or hold advice on a named
  security. `askChat` does run `materializeRecurring` first, as the pages do, so its answers
  agree with them.
- **Nothing is stored.** The conversation is a module-level store in the browser: it survives
  moving between pages and goes on a reload. Each request sends the last 10 messages, the question
  included, and `cleanChat` bounds and checks them on the server, since they come from a client.
- **What's sent** is more than the summary sends: hand-valued holdings, deposits, debts, card
  spending, subscriptions, goals and the latest 30 transactions, but never your notes. If you add
  a field, update the note at the top of the window.
- **What it can't answer:** past net worth, recurring rules, everyday expenses, the budget and land estimates. The prompt has it
  name the page that can.
- "Hide amounts" goes through `splitFigures`, which is wider than `splitAmounts` because a reply
  can be in Vietnamese ("5 triệu").

## Precious metals

Gold is a holding like any other (`METALS` = "Precious Metals" in `lib/types.ts`), with two rules:

- **Counted in mace** (`METAL_UNIT`, the English name for a chỉ; 10 mace = 1 tael/lượng = 37.5 g;
  the forms say it in English) and **valued at the dealer's
  buy-back price** — what you'd get selling today, so a fresh purchase shows the spread as a loss.
- **Its weight is always typed in.** A buy or sell of a metal requires the quantity (form and
  `signedTx`): pricing units out of the amount would divide the dealer's *sell* price by the
  *buy-back* price and invent metal. So a recurring rule buys a metal **by weight**
  (`recurring_rules.quantity`, migration `0020`): each run books that weight at the board's
  sell price (`giaban`, `sellPrices` in `lib/prices.ts`), fetched at run time; the rule's
  `amount` is only an estimate (weight × sell price), re-priced by every price refresh
  (`refreshRuleEstimates`, from the same board response). No sell price, no run — it retries on the next load.

The price is the seeded `pnj_gold` source (migration `0018`): PNJ's public board, one batch
request, `masp` as the symbol (`SJC` bars, `N24K` 9999 rings), `giamua` × `price_multiplier`
1000 (the board quotes thousands of ₫ per chỉ). Not sjc.com.vn, which only answers Vietnamese
IPs and so not the Worker. The board has no history, so its strategy is `daily`: the live price
is kept as each day's close (`CONTINUOUS_STRATEGIES`), from the first refresh on.

## Crypto buys from Binance receipts

The Gmail script (`scripts/gmail-fund-units.gs`) also reads Binance's "Purchase Success"
emails and posts each one to `POST /api/crypto-buys`, which books it with
`db.bookReceiptBuy`. **A receipt is booked once.** Its id is `transactions.source_ref`
(migration `0029`, unique). A buy already there for the same holding and amount, within a day
and with no ref yet (a recurring rule's run), takes the receipt's exact units instead of a
second row being booked. The ticker finds the holding through `db.cryptoHoldingsFor`. Only
₫ buys are booked. Details: [`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md#binance-receipts).

## Holding symbols are searched, not remembered

The holding form's Symbol field is an autocomplete (`components/symbol-autocomplete.tsx`):
free text, with suggestions for the price source picked beside it. Typing waits 300 ms for a
pause, then calls `searchSymbols`; scrolling to the end of the list loads the next page of 8.
Whatever is in the box is what's saved, so a symbol the search can't find can still be typed.

- **The search reads D1, not the feed** (`symbol_catalog`, migration `0019`). The cron refills
  it once a day (`syncSymbolCatalogs`, self-throttled, like the corporate events), writing only
  rows that changed; a source with an empty catalog is filled on its first search instead.
  It is a cache, so backups keep its schema but skip its rows (`CACHE_TABLES`).
- **What has a catalog:** any batch source that returns its whole list unasked
  (`listsItsSymbols` — PNJ gold, fmarket), and CoinGecko's top 1,000 coins by market cap.
- **Yahoo searches live** (its ticker search API), because Yahoo has no "every ticker" list to
  sync. Any other source can't be searched, and the field is plain text with a hint.
- Sources are told apart by their URL, not their key, so a copied source behaves the same.
  A batch source's `name_field` (migration `0021`; PNJ's `tensp`) names each row in the search,
  and picking a hit fills an empty holding Name with it. Per-source hints live in `SYMBOL_HELP`.

## Holding logos

A row's avatar shows, in order: a logo you **uploaded** in the holding form, a **bundled** mark
(`public/logos/`, keyed in `lib/logos.ts`), else the tinted letter tile. Always resolve it with
`instrumentLogo(inst)` — not `holdingLogo`, which only knows the bundled ones.

- The browser shrinks the pick to a 96px letterboxed square (WebP, PNG on Safari) before it's
  sent, so a stored logo is a few KB. The server only accepts a PNG/WebP/JPEG data: URL.
- The image is in `instrument_logos` (migration `0012`), **not** on `instruments`, which every
  page reads. `instruments.logo_at` marks that one exists and is the `?v=` in its URL
  (`/api/logo/<name>?v=…`), so the image is cached forever and a new upload is a new URL.
- Where no `Instrument` is in hand, pass the URL down: `LivePayload.portfolio[].logo`, and the
  `logos` map `app/transactions/page.tsx` hands `TransactionsView`.

## The comic-book look

A second look, chosen per device in the header's theme menu or Settings → Appearance. It is
**not a third theme**: light and dark still come from `next-themes`, and comic book is in
bright colour in one and a violet night in the other.

- **`lib/look.ts` keeps it in a cookie** (`pf.look`), not localStorage, because the server draws
  a different dashboard for it. `app/layout.tsx` puts `data-look="comic"` on `<html>`; changing
  it calls `setLook` and then `router.refresh()`.
- **Every page** is restyled by `app/comic.css` alone, which swaps tokens and a few shared
  shapes under `html[data-look="comic"]`. Don't branch on the look in a
  component for that; the charts, the P&L calendar and the opening scenes are the exceptions (below).
- **Two voices.** Page intros, panel notes and empty states are written twice with
  `say(plain, comic)` (`components/comic/say.tsx`); the CSS shows one. The narrator's version keeps every
  fact and warning of the plain one, so change both together. Labels, buttons, forms and errors
  are said once, plainly.
- **Three faces, each with a job.** Bangers letters anything short that names a thing: titles, nav,
  buttons, tabs, table heads, tags, tile labels. Shantell Sans is the words, in capitals inside a scene's
  balloon and a caption. Grandstander is every figure (`--font-mono`), never light, and 900 italic for
  the one figure a tile is about; it has its own face because a 7 in Bangers reads as a 1. In a table a
  column's figure is 800 italic, as tall as the words beside it (`--comic-cell-figure`).
- **Nothing in a table is cut off.** Names and second lines wrap (`whitespace-normal`, not `truncate`), and a
  column is sized for its longest tag or nine digits in this look, whose type is the wider one. The
  widths of a table add up to at most 1084px, what a 1440px screen has.
- **A headline figure** (a tile's or panel's main one) is a solid bright colour over a hard shadow,
  by CSS alone (`--comic-headline`, `--comic-gain`, `--comic-loss`). Never white by day, and never animated.
- **Colour**: dotted sky-blue paper under a yellow masthead by day, violet by night. Summary tiles
  (`data-stat-tile`) take turns through the `--comic-*` tints, nav icons are coloured per section
  (`data-nav-disc`), and a tag or letter tile with its own colour carries `data-tinted` + `--tint`.
- **Scrollbars** are drawn too, for a mouse only: iOS won't let a page restyle its own, and Firefox takes just
  the colours. The side rail's stays a thin line.
- **The dashboard** is `components/comic/comic-dashboard.tsx`, fed by `DashboardCharts` with the
  same figures. The streak, portfolio chart, calendar and market summary are the classic
  components. `skyline.tsx` replaces the net-worth panel *and* its chart, and draws the same days
  through `useNetWorthDays`. A new dashboard panel has to be added to both looks.
- **Every other main page opens with a scene** (`components/comic/scenes.tsx`): its character
  saying one or two things from that page's own figures. The page builds it on the server when
  `isComic()` (`lib/look-server.ts`) and passes it to its view as `scene`, so views never ask
  which look is on. What a character says must be true of the rows below it, wraps every ₫ figure
  in `<Amt>`, and never says buy or sell. Settings and the single-plot/goal pages have none.
- **Charts are inked** (`components/comic/ink.tsx`): halftone fills, a line with an ink outline and a
  burst on its latest figure. A line chart adds `inkBase()` and `inkLine()` to its marks when
  `useLook()` says comic, on top of its own marks, which keep the focus and tooltip. The patterns
  live once in the root layout (`InkDefs`). Asset-type colours (`--chart-1…5`) are brighter there.
- **The P&L calendar's grid** is its own component there (`pnl-calendar-grid.tsx`), fed the same cells: a burst (on a
  phone, a bright square) marks a move of about half the biggest one on screen or more, and the
  caption names that figure.
- **The cast** (`components/comic/cast.tsx`) is original; keep it that way, and don't draw
  anyone else's characters. Poses come from your figures (`lib/villains.ts` for the debts and
  subscriptions) and only repeat what the text beside them says.
- On a phone it opens on net worth, the news and the goals; "Turn the page" unfolds the rest.

## Where the portfolio panels live

**Allocation and Top holdings are on `/investments`**, not the dashboard: the dashboard's job is net
worth and the shape of the year, and "how is the portfolio split" is a question about the page that
lists the holdings. They live in `components/portfolio-panels.tsx` and are driven by `LivePayload`,
which `/investments` builds for free with the pure `db.livePayload(instruments, costBy)` — no extra
query. `typeColor` has one home there now; it used to be copied into `investment-manager.tsx` too.

`components/use-pnl-history.ts` holds the `/api/pnl-history` fetch, its module-level cache and the
price-tick top-up, extracted from the dashboard so Investments can draw the row sparks without a
second implementation. **The cache is shared**, so moving between the two pages no longer rebuilds
the series the other just fetched.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
