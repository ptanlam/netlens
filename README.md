# Netlens

A self-hosted, single-user net-worth tracker. It keeps investments, savings, debts and
subscriptions in one place, values them with live prices, and charts how they change over time.

It runs on your own Cloudflare account, and your data stays in your own database. Amounts are
in Vietnamese đồng, and the built-in price sources cover Vietnamese stocks and funds, crypto
and gold.

## Features

- **Dashboard:** net worth today and over time, profit and loss, a monthly investing streak,
  and an optional AI summary of the market news that affects what you hold.
- **Chat:** a floating window on every page where you ask an AI model about your own figures.
  It's read-only, and conversations aren't saved.
- **Investments and transactions:** holdings by asset type, every buy, sell and dividend, and
  CSV export.
- **Recurring rules:** regular buys, deposits and top-ups, on a fixed interval or a cron
  expression.
- **Savings:** term deposits with interest, top-ups, withdrawals and rollovers.
- **Debts:** loans, and credit cards paid off in monthly installments.
- **Expenses:** what you spend by month and category, subscriptions and the debts you mark included,
  and a monthly budget that fills up as you spend and warns you when it's nearly full.
- **Bills and subscriptions:** rent, internet, streaming and the like, with their monthly cost, next renewal and a 12-month forecast.
- **Goals and forecast:** targets, sinking funds, and when you'd reach them at your current pace.
- **Real estate:** land value estimates from comparable sales and listings.

## Stack

Next.js 16 and React 19 (TypeScript), Tailwind CSS 4, Base UI components, and TanStack Charts
and Table. It's deployed to Cloudflare Workers with
[OpenNext](https://opennext.js.org/cloudflare), and uses D1 for storage, R2 for nightly backups,
Workers AI for the market summary and chat, and Cron Triggers for scheduled work.

## Run it locally

You need [pnpm](https://pnpm.io) and Node.js 22.18 or later. You don't need a Cloudflare account.

```bash
pnpm install
pnpm db:migrate   # create the local database
pnpm dev          # http://localhost:3000
```

The app starts empty. Add your first holding on the Investments page.

`pnpm dev` runs on Node. To try the app on the Workers runtime, use `pnpm preview`, which needs
a Cloudflare login because Workers AI has no local version.

## Deploy your own

> [!WARNING]
> The app has no login of its own. Put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/)
> in front of your domain before you add real data, and keep `workers_dev` and `preview_urls`
> set to `false`. Otherwise anyone with the URL can read and change everything.

1. Log in with both CLIs: `npx cf auth login` and `npx wrangler login`.
2. Create a D1 database and an R2 bucket for backups.
3. Replace this repo's values with yours: the domain, database ID and bucket name in
   `wrangler.jsonc`, and the database ID in the two `db:migrate` scripts in `package.json`.
4. Set up Cloudflare Access for your domain.
5. Run `pnpm run deploy`. It builds, applies database migrations, then deploys.

[`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md) covers each step, plus backups, restoring and the
optional email import.

## Configuration

The app needs no environment variables or API keys. Cloudflare bindings and cron triggers are in
`wrangler.jsonc`. Price sources, the refresh schedule and the AI summary are set in the app,
under **Settings**.

Dates follow Vietnam time (`APP_TIMEZONE` in `lib/db.ts`).

## Development

```bash
npx tsc --noEmit                # types
pnpm lint                       # lint
node scripts/check-savings.mjs  # one of the self-checks in scripts/
```

| Path | What's there |
| --- | --- |
| `app/` | Pages, API routes and server actions |
| `components/` | UI |
| `lib/` | Database access, prices and the calculations |
| `migrations/` | Database schema |
| `custom-worker.ts` | Worker entry point and scheduled jobs |
| `docs/` | Guides |

Start with [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), then
[`docs/ADDING_A_FEATURE.md`](docs/ADDING_A_FEATURE.md),
[`docs/CONVENTIONS.md`](docs/CONVENTIONS.md) and [`docs/WORKFLOW.md`](docs/WORKFLOW.md).
Coding agents should read [`AGENTS.md`](AGENTS.md) first.
