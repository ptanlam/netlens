# Running on Cloudflare Workers

The app is deployed as a Worker via [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare),
with **D1** for storage and a **Cron Trigger** for price refreshes.

## Which CLI: `cf`, except to build and deploy

Use Cloudflare's `cf` CLI (a dev dependency, so `npx cf`) for anything on the account:
migrations, queries, secrets, R2. `npx cf cli search "<task>"` finds a command. It takes the
database's **id**, not its name, and acts on production unless told `--local`.

Wrangler stays for what `cf` can't do here:

- **Build, preview, deploy and `cf-typegen`.** `cf` doesn't support OpenNext (`cf migrate`
  refuses), and the adapter runs Wrangler itself. So `wrangler.jsonc` stays too. Dropping
  Wrangler means moving from OpenNext to
  [vinext](https://vinext.dev/docs/getting-started/migrating-from-opennext).
- **Loading a `.sql` file** (`wrangler d1 execute --file`), which `cf` has no command for.

The two keep separate logins.

## First-time setup

```bash
pnpm install
npx cf auth login                # migrations, queries, secrets
npx wrangler login               # deploys
npx cf d1 create --name netlens  # copy the uuid it prints
```

Paste that id into `wrangler.jsonc` and the two `db:migrate` scripts in
`package.json`, then:

```bash
pnpm cf-typegen                  # regenerate worker-configuration.d.ts
pnpm db:migrate                  # apply migrations/ to the LOCAL D1
pnpm db:migrate:remote           # ...and to production
```

Only the local one is a habit: after this first run, `pnpm run deploy` applies pending
migrations to production itself (see [Day to day](#day-to-day)). `db:migrate:remote` stays
for the times you want the schema moved without shipping code.

The app needs no secret to run (see below).

## Authentication is Cloudflare Access

The deployed app is guarded by a **Cloudflare Access** application over
`netlens.lamphan.com`, configured in Zero Trust rather than in this repo. Access
authenticates the request and only then forwards it; the Worker itself checks nothing.

Two things here are what make that safe, and both are easy to undo by accident:

- **`routes` with `custom_domain: true`** (`wrangler.jsonc`). Access can only protect a
  hostname on an active zone in the account, never a `*.workers.dev` URL — so the app has to
  serve from the zone to be protectable at all.
- **`workers_dev: false` and `preview_urls: false`**, stated outright. Wrangler otherwise
  infers them from whether a route exists, so editing routes silently flips them. Either one
  turned on is a live hostname Access cannot cover, reaching this same Worker and the same
  D1 data.

Locally, and under `pnpm preview`, there is no Access and no gate: the app opens straight up.

The app used to carry a shared-password gate of its own (`APP_PASSWORD`, a cookie checked in
`custom-worker.ts`, before that `proxy.ts`). It was always meant to be temporary cover while
the domain moved onto the zone, and it is gone: a second prompt in front of a door Access has
already shut, backed by a static secret with no expiry, no rotation and no record of who
used it. If you find `APP_PASSWORD` in an old `.dev.vars` or a stale secret, delete it —
nothing reads it.

### The market summary and the chat

The dashboard's market summary and the chat window's answers are written by an open-weight model
(`MODEL` in `lib/ai.ts`) on Workers AI, through the `AI` binding, so there's no key to set.
A summary takes roughly 450 of the account's 10,000 free Neurons a day and a chat question about
140, more as your records grow. They share that allowance, which resets at 07:00 in Vietnam. On the Workers Free plan
a call past that fails; on Workers Paid it's billed. Before changing the model, check it isn't on
the [paid-only list](https://developers.cloudflare.com/workers-ai/platform/pricing/).

Workers AI has no local simulation: a summary or an answer written under `pnpm preview` runs
on the account, with your Wrangler login, and counts toward its allowance. `pnpm dev` can't write
either (`next.config.ts`).

To fire the scheduled summary under `wrangler dev`, give the tick a time after the one set in
Settings → AI summary (15:30 in Vietnam by default):
`curl "localhost:8787/cdn-cgi/handler/scheduled?time=<epoch ms>"`. On "Trading days" from 14:45 on, it
still needs a stock close stored for today.

### The fund-units API

`POST /api/fund-units` confirms a fund buy's units for a machine: the Gmail Apps Script in
`scripts/gmail-fund-units.gs`. It's still Access, not an app secret. A script can't do
the browser login, so it gets an Access **service token**, scoped to that one path:

1. Zero Trust → Access → Service credentials → **Create service token** (`netlens-gmail`).
   Copy the Client ID and Secret. The secret is shown once. Pick an expiry and put a
   reminder in your calendar.
2. Zero Trust → Access → Applications → **Add a self-hosted application** for
   `netlens.lamphan.com`, path `api/fund-units`. Give it one policy, action **Service Auth**,
   include **Service Token = netlens-gmail**. The action has to be Service Auth. With Allow, Access
   ignores the token headers and redirects the script to the login page (a 302). The most specific path wins, so this app
   (not the main one) guards that path, and the token opens that path and nothing else.
   Add a second destination to the same application, path `api/crypto-buys`, for the
   Binance receipts below. Without it, Access sends the script's crypto posts to the login
   page and the run stops with a 302.

   Check both paths without a token. Each should answer **403** (the Service Auth app).
   A **302** to `…cloudflareaccess.com/…/login` means that path fell through to the main app:

   ```bash
   for p in fund-units crypto-buys; do
     curl -s -o /dev/null -w "$p %{http_code}\n" -X POST https://netlens.lamphan.com/api/$p
   done
   ```

3. In the Apps Script project, Project Settings → Script Properties: `CF_ACCESS_CLIENT_ID`
   and `CF_ACCESS_CLIENT_SECRET`. Never put them in the script's source.

The script reads VPBankS and Dragon Capital confirmations. Both are HTML only, so it parses
the HTML itself rather than Gmail's plain-text rendering. Each email is matched to its exact
buy by date: VPBankS states it ("cho kỳ mua ngày 16/10/2026"), and Dragon Capital's Order ID
starts with it as YYMMDD (the email's "trading date" is the NAV day, not the buy's). The fund
is the code ending the email's heading, so another Dragon Capital fund (DCDS, DCBF) needs no
change to the script, only a Funds holding in Netlens **named exactly that code**. The
parsers have a self-check: `node scripts/check-gmail-fund-units.mjs`.

Each run ends with a heartbeat, `{"heartbeat": true, "unread": n}` to the same endpoint
(`meta` `job:gmail`). The dashboard warns when the heartbeat is more than 3 hours old, or
when the last run met emails it couldn't read. The backup reports the same way
(`job:backup`), with a warning when a night failed or none succeeded in 36 hours. A job
that has never reported raises no warning, so the script's warnings start once its
updated copy is pasted into Apps Script.

A leaked token can, at worst, set units on buys still awaiting them and book crypto buys
into holdings that already exist. It can't browse your data or change or delete a row it
didn't book, and it can't overwrite units that are already set (`setTransactionQuantity` only
fills a NULL). To revoke it, delete the token.

### Binance receipts

The same script books Binance's "Binance Purchase Success" emails through
`POST /api/crypto-buys` (`app/api/crypto-buys/route.ts`). Each receipt gives the Transaction
ID, the UTC time, the ₫ paid and the coins received. The buy is dated on that instant's day in
`APP_TIMEZONE`, so a buy at 20:00 UTC lands the next morning.

- **Which holding.** The ticker ("BTC") is matched against Crypto holdings by name ("BTC",
  "Bitcoin (BTC)"), by symbol, and by the ticker `symbol_catalog` gives a CoinGecko id
  (`db.cryptoHoldingsFor`). If no holding matches, or more than one does, the answer is a
  404/409 and the email is retried. Add the holding, or map the ticker in the script's
  `CONFIG.cryptoHoldings`.
- **Booked once.** The id is stored as `transactions.source_ref` (`binance:<id>`, unique,
  migration `0029`), so a receipt sent again reads back as a duplicate.
- **No double count with a rule.** A buy already there for the same holding and amount, within
  a day and not yet tied to a receipt, takes the receipt's units and date instead of a second
  row being booked (`db.bookReceiptBuy`). That buy is usually a recurring rule's run with no
  units (or units estimated at the latest close). The holding moves by the difference.
- **₫ only.** A buy paid in USDT is refused with a 400 and not retried. Money here is whole
  ₫, and the receipt gives no ₫ rate for it.
- **Older receipts.** Run `dryRunBackfill`, then `backfillBinance`, once from the script
  editor. That covers the last ~13 months and is safe to repeat. One run stops after 6
  minutes. It labels each thread as it goes, so run it again to carry on.

The parser shares the self-check: `node scripts/check-gmail-fund-units.mjs`.

## Bringing your data across

The authoritative copy lives on the **Railway** volume (`netlens-volume`, mounted at
`/app/data`), not in the local `data/investments.db` — that one is whatever your last local
run left behind and is typically stale. Pull a snapshot from Railway first.

Do not just `cat` the file down. It runs in WAL mode, and the WAL is routinely several MB of
writes that are not yet in the main file, so a naive copy silently loses recent rows. There
is no `sqlite3` binary in the container, but better-sqlite3 is, and its `.backup()` gives a
consistent snapshot without disturbing the live database:

```bash
cat > /tmp/snap.js <<'EOF'
const Database = require('/app/node_modules/better-sqlite3');
new Database('/app/data/investments.db', { readonly: true })
  .backup('/tmp/snapshot.db').then(() => console.log('ok'));
EOF
railway ssh "echo $(base64 < /tmp/snap.js | tr -d '\n') | base64 -d > /tmp/snap.js && node /tmp/snap.js"
railway ssh "gzip -9c /tmp/snapshot.db | base64" \
  | grep -E '^[A-Za-z0-9+/=]+$' | tr -d '\n' | base64 -d | gunzip > railway.db
sqlite3 railway.db "PRAGMA integrity_check;"     # expect: ok
```

Then dump and load it. Run the migrations **first** — they own the schema; the dump is
data-only:

```bash
./scripts/dump-for-d1.py railway.db d1-import.sql
npx wrangler d1 execute netlens --local  --file=d1-import.sql
npx wrangler d1 execute netlens --remote --file=d1-import.sql
```

The dump uses `INSERT OR REPLACE`, so re-running it updates rows and adds new ones — but it
will **not** remove a row that you deleted upstream. To make an import authoritative, clear
the data tables first (leave `d1_migrations` alone):

```bash
npx cf d1 query 5d23d27e-031a-40b7-a294-e536ae84760d --sql \
  "DELETE FROM debt_payments; DELETE FROM goal_contributions; DELETE FROM price_history;
   DELETE FROM transactions; DELETE FROM savings; DELETE FROM debts; DELETE FROM goals;
   DELETE FROM instruments; DELETE FROM price_sources; DELETE FROM recurring_rules;
   DELETE FROM meta;"
```

Afterwards, check the counts match the source — the failure mode this guards against is an
import that reports success while quietly landing values in the wrong columns:

```bash
npx cf d1 query 5d23d27e-031a-40b7-a294-e536ae84760d --sql \
  "SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COUNT(*) FROM price_history) ph,
          (SELECT COUNT(*) FROM debts) debts, (SELECT COUNT(*) FROM savings) sav"
```

Read the header of `scripts/dump-for-d1.py` before changing it. It exists rather than a
plain `sqlite3 .dump` for a reason that cost real debugging time: `.dump` writes positional
`INSERT INTO t VALUES (…)`, which silently assumes the destination column *order* matches.
It doesn't — the live database grew `goals.position`, `debts.kind`, `debts.monthly_payment`
and `savings.goal_id` via `ALTER TABLE`, so SQLite appended them at the end, while
`migrations/0001_init.sql` declares them in their logical place. A positional import
"succeeds" with matching row counts and then renders `NaN`. The script names every column.

## Day to day

```bash
pnpm dev            # next dev, with D1 bound through initOpenNextCloudflareForDev()
pnpm preview        # build + run the real Worker locally (wrangler dev)
pnpm run deploy     # build, migrate production, then deploy
```

A push to the production branch also ships, through Workers Builds — that pipeline is
configured in the dashboard, not in this repo, so nothing here reveals it. Both routes
migrate first; see below.

`deploy` needs the explicit `run`: bare `pnpm deploy` is pnpm's own workspace command
(it copies a package into a directory) and will not touch this script. The others have no
builtin of that name, so the shorthand is fine.

### Migrations run as part of the deploy, in this order

`build && db:migrate:remote && deploy` — and the order is the whole point:

- **Build first.** A build that fails must not leave production's schema moved forward for
  code that never shipped. Nothing before the migration touches the account at all.
- **Migrate second.** New code routinely reads columns the old schema doesn't have, so a
  migration *after* the deploy means every request in that window queries a column that
  isn't there yet. Cheap to get wrong, very loud when you do.
- **Deploy last**, into a database that already has what it expects.

This works because the window between the migration and the deploy is served by the *old*
Worker against the *new* schema — which is only safe for **additive** migrations (a new
table, or a new column with a default). That is every migration here so far, and the
constraint is worth keeping: adding `goals.target_ccy` is invisible to code that has never
heard of it.

A migration that renames or drops something breaks the running Worker in that window, and
this pipeline will not save you. Split it: deploy code that tolerates both shapes, then
drop the old one in a second deploy.

The step is a no-op when nothing is pending, so it costs one API round trip on a code-only
deploy. From a terminal, `cf` asks before applying; in CI it goes ahead.

### The same order in Workers Builds

There are two ways this app ships — `pnpm run deploy` from a machine, and **Workers
Builds** (the git-connected CI, configured in the dashboard under the Worker's *Settings →
Build*). Both apply pending migrations before deploying; keep them that way, or the path
you use less often becomes the one that breaks production.

The dashboard's three command fields, which stay on Wrangler because the deploy has to:

| Field | Value |
| --- | --- |
| Build command | `pnpm run build` |
| Deploy command | `npx wrangler d1 migrations apply netlens --remote && npx wrangler deploy` |
| Version command | `npx wrangler versions upload` |

**The migration belongs in the deploy command, and nowhere else.** The build command runs
on *every* branch push; the deploy command runs only on the production branch, and
non-production branches run the version command instead. A migration in the build command
would let an unmerged branch move production's schema — which is exactly the failure this
ordering exists to prevent.

Two consequences of that split:

- A preview version binds the **same production D1** (there is no second database), so a
  branch whose code needs a pending migration cannot work as a preview until it merges.
  Moot here — `workers_dev` and `preview_urls` are both off — but it is why the version
  command must not migrate either.
- **The build token may not have D1 permission.** Workers Builds provisions a token for
  Workers Scripts, KV, R2 and Routes; `d1 migrations apply` needs **D1:Edit**, which is not
  included by default. If the deploy step fails on a 403 or an authentication error, add a
  `CLOUDFLARE_API_TOKEN` build *secret* with that permission — wrangler reads it from the
  environment. See [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)
  and [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/).

`pnpm preview` is the one that catches Workers-specific breakage; `next dev` still runs
on Node and will happily accept things the Worker won't.

Query the database directly:

```bash
npx cf d1 query 5d23d27e-031a-40b7-a294-e536ae84760d --sql "SELECT COUNT(*) FROM transactions"   # production
npx cf d1 raw 5d23d27e-031a-40b7-a294-e536ae84760d --local --persist-to .wrangler/state \
  --sql "SELECT COUNT(*) FROM transactions"                                                # local
```

D1 rejects compound `SELECT`s with many terms — `SELECT (SELECT …) a, (SELECT …) b` works
where a long `UNION ALL` chain returns `too many terms in compound SELECT`.

### Backups

Every night at 20:00 UTC (03:00 in Vietnam) the second Cron Trigger writes the whole
database as SQL to the R2 bucket `netlens-backups`, as `netlens-YYYY-MM-DD.sql.gz`
(`lib/backup.ts`). A dump holds the schema, every row and `d1_migrations`. The bucket's
lifecycle rule `expire-after-1y` deletes each dump after 365 days. It lives on the bucket,
not in this repo (`npx cf r2 buckets lifecycle get netlens-backups`), so a mistake
older than a year can no longer be undone from a backup.

```bash
npx cf r2 objects list --bucket-name netlens-backups --per-page 1000   # what's there
npx cf r2 objects get netlens-2026-10-21.sql.gz --bucket-name netlens-backups > dump.sql   # arrives unzipped
```

To restore, load the dump into an **empty** database. Its `CREATE TABLE`s fail on one that
already has tables, and that is deliberate, so it can't be layered over live data by mistake:

```bash
npx cf d1 create --name netlens-restore
npx wrangler d1 execute netlens-restore --remote --file dump.sql
```

Then check it, and point `database_id` in `wrangler.jsonc` and the id in the `db:migrate`
scripts in `package.json` at it (or copy the rows you lost back). To take a backup now,
outside the schedule, run `npx wrangler dev --test-scheduled`
and `curl "localhost:8787/__scheduled?cron=0+20+*+*+*"`. That writes to the local bucket from
the local database. The self-check is `node scripts/check-backup.mjs`.

## Things that changed, and why

**The schema is in `migrations/`, not a `SCHEMA` string.** Adding a table means adding a
numbered file. The old `CREATE TABLE IF NOT EXISTS`-on-every-boot trick, and the
`migrate()` ALTER-ladder beside it, are both gone.

**Every `lib/db.ts` function is async.** D1 has no synchronous API. The pure maths in
`goals.ts` / `savings.ts` was untouched — `db.ts` depends on those and never the reverse, so
the async only spreads outward into pages and actions.

**Watch for N+1s.** On better-sqlite3 a query inside a loop was free. On D1 it's a network
round trip, so several loops were hoisted into a single query plus a `Map` (see
`lib/pnl.ts`, `lib/prices.ts`, `app/investments/page.tsx`, `app/goals/page.tsx`). Independent
reads in a page go out through one `Promise.all`.

**No interactive transactions.** `db.transaction(() => …)` became `db().batch([…])`, which
is atomic but can't branch mid-way.

**Positional parameters only.** D1 doesn't support better-sqlite3's `@named` binding.

**The price cron lives in `custom-worker.ts`.** A Worker has no long-lived process to hold
`setInterval`, so `instrumentation.ts` was replaced by a `scheduled()` handler on the
schedule in `wrangler.jsonc`.

**The cron trigger is every minute; the refresh cadence is not.** `crons` fires every
minute and `refreshScheduled()` (`lib/prices.ts`) decides whether that minute is due,
against an **account-wide setting in `meta`** — `price_refresh_ms`, written by the header
pill through `setPriceRefresh` — and `meta.prices_refreshed_at`, stamped by every
`refreshAll()`. So one cron expression serves every cadence on the menu, `Off` really is
off, and changing how often prices are pulled doesn't need a deploy. A tick that isn't due
costs one D1 read and logs nothing.

This is *the* price scheduler. Browsers used to run their own — an interval in
`localStorage` plus a pull on open, each firing the `refreshPrices` server action — which
meant the schedule was whatever tab happened to be open, two devices ran two of them, and
merely visiting the app spent a round of upstream API calls. `components/live-prices.tsx`
now polls `GET /api/price-status` (one `meta` read) to notice the stamp moved and
re-renders; the only browser path left to an upstream feed is the reader pressing Refresh
or pulling to refresh.

To exercise it locally, `wrangler dev` exposes the handler:
```bash
curl "http://localhost:8787/cdn-cgi/handler/scheduled"   # one tick, as Cloudflare would
```

**The password gate also lives in `custom-worker.ts`.** It was `proxy.ts`. Next.js 16 runs
Proxy on the Node.js runtime and rejects a `runtime` override, and the adapter refuses
Node.js middleware — so no `proxy.ts` can build at all. Doing it in the Worker is arguably
where it belonged, and it now covers the route handlers (`/api/*`, `/export.csv`,
`/healthz`) that the old `matcher` let through.

**`keep_names: false` is load-bearing.** esbuild's keep-names rewrites functions to call a
`__name` helper. `next-themes` ships its no-flash script by stringifying a function into an
inline `<script>`, which by then has been rewritten — so the browser throws
`__name is not defined` and the stored theme is never applied on first paint.

## The DCVFM feed, and why `lib/tls.ts` went away

`lib/tls.ts` and `certs/*.pem` are gone. They existed because `dragoncapital.com.vn` serves
an **incomplete TLS chain** (leaf only, no intermediate). Browsers and curl quietly fetch
the missing intermediate via the certificate's AIA URL; **Node does not**, so under Node the
`dcvfm` source died with `UNABLE_TO_VERIFY_LEAF_SIGNATURE` and needed a custom undici
dispatcher that trusted the intermediate from disk.

The Workers runtime does not share that limitation — it completes the chain itself. So the
workaround is not merely unsupported on Workers, it is **unnecessary**. Verified in
production rather than assumed: after deploying, a price refresh updated DCDS via `dcvfm`
and moved its `last_price_at` forward.

```
$ wrangler d1 execute netlens --remote --command \
    "SELECT name, price_source, last_price_at FROM instruments WHERE name='DCDS'"
DCDS | dcvfm | 2026-07-27T14:29:14      # imported row said 14:22:12 — the Worker rewrote it
```

So there is **no functional loss** here, and DCDS should stay on `dcvfm` — which `lib/db.ts`
records as a deliberate single-source choice. Nothing to do.

**Local `wrangler dev` is the exception.** The workerd binary on your machine does not do
what the edge does, so both the live price and the history fetch fail there with
`DCDS: internal error`, on every strategy that hits `dragoncapital.com.vn`. Expect one
failed holding in the toast when refreshing or rebuilding locally; it is an artefact of the
local runtime, not of the change you are testing. Check against production before believing
DCDS is broken.

If you ever do want to move it, fmarket lists the same fund, the holding's `symbol` is
already `DCDS` (what fmarket keys on via `key_field: shortName`), and `history_strategy` is
`fmarket` there too:

```bash
npx cf d1 query 5d23d27e-031a-40b7-a294-e536ae84760d \
  --sql "UPDATE instruments SET price_source='fmarket' WHERE name='DCDS'"
```
