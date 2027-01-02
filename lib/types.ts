/** Shared types & constants safe to import from client components (no Node deps). */

export const ASSET_TYPES = ["Funds", "Stocks", "Crypto", "Real Estate", "Precious Metals"] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

/** Gold and the like. A metal holding is counted in **mace** — the English name for a chỉ,
 *  the unit a Vietnamese dealer quotes (10 mace make a tael, or lượng, of 37.5 g) — and priced at what a dealer pays you for it — the
 *  seeded `pnj_gold` source reads PNJ's buy-back board. Its units are always typed in, never
 *  priced out of the amount: that would divide what you paid (the dealer's sell price) by
 *  the buy-back price and invent the spread as extra metal. */
export const METALS: AssetType = "Precious Metals";
export const METAL_UNIT = "mace";
/** The conversion shown beside a weight field — in English, like the rest of the UI. */
export const METAL_UNIT_HINT = "1 tael = 10 mace (37.5 g)";

/** One suggestion in the holding form's symbol search. `symbol` is what's saved; `label`
 *  and `detail` only help you pick it. */
export interface SymbolHit {
  symbol: string;
  label: string | null;
  detail: string | null;
}

export interface SymbolPage {
  items: SymbolHit[];
  hasMore: boolean;
  /** False when the source has no way to look symbols up: the field is then plain text. */
  searchable: boolean;
  error?: string;
}

/** What the symbol is for each built-in source, shown under the field. */
export const SYMBOL_HELP: Record<string, string> = {
  manual: "Optional. Nothing is fetched for a manual holding, so this is only a label.",
  yahoo: "Search by company or ticker. Vietnamese stocks end in .VN, e.g. FPT.VN.",
  coingecko: "Search the top 1,000 coins by name or ticker. Its CoinGecko id is what's saved, e.g. bitcoin.",
  fmarket: "Search fmarket's fund list by its short name, e.g. VESAF.",
  pnj_gold: "Pick the product you hold from PNJ's price board.",
};
export const SYMBOL_HELP_DEFAULT =
  "The id this source's feed uses for the holding. Settings → Price sources → Test tries one.";
/** The always-present, no-fetch source. Every other source is user-defined in the DB. */
export const MANUAL_SOURCE = "manual";

export type PriceSourceKind = "json" | "html";
/** `daily`: no history feed to fetch from, so the live price is kept as each day's close
 *  from the day the holding is first priced — the PNJ gold board publishes no history. */
export type HistoryStrategy = "none" | "yahoo" | "coingecko" | "fmarket" | "dcvfm" | "daily";

/** Fund sources: they publish a NAV *struck at the close of an earlier valuation day*
 *  (T+1 reporting), so `instruments.last_price` for these is never today's value — it's
 *  a past day's, and the live and history feeds publish it at different times. Pricing
 *  today from it (`buildDaily`) books the disagreement between the two feeds as a phantom
 *  move on today, so these price today from the stored close like any other day.
 *  Everything else (crypto around the clock, stocks intraday) quotes today for real. */
export const NAV_STRATEGIES: ReadonlySet<string> = new Set<HistoryStrategy>(["fmarket", "dcvfm"]);

/**
 * A user-defined price feed, stored in the DB and driving `lib/prices.ts`.
 * `kind`:  'json' extracts a number via dot-paths; 'html' via a regex capture group.
 * `batch`: 1 = a single request returns prices for many instruments (matched by
 *          `symbol ?? name`); 0 = one request per instrument, with `{symbol}` in the URL.
 * URL/body templates support `{symbol}` (per-instrument) and `{symbols}` (batch, the
 * comma-joined sorted symbols).
 */
export interface PriceSource {
  key: string;                  // stable id stored on instruments.price_source
  label: string;
  kind: PriceSourceKind;
  method: "GET" | "POST";
  url: string;
  body: string | null;          // POST body template (JSON string)
  batch: number;                // 0 | 1
  rows_path: string | null;     // batch json: dot-path to the rows array/object ("" = root)
  key_field: string | null;     // batch json: field in each row matching the instrument symbol
  price_field: string | null;   // batch json: field holding the price value
  name_field: string | null;    // batch json: field naming the product, for the symbol search
  price_path: string | null;    // single json: dot-path to the price value
  price_regex: string | null;   // html: regex with one capture group
  history_strategy: string;     // HistoryStrategy — which built-in history fetcher to use
  price_multiplier: number;     // the extracted number × this (1000 for a feed quoting in thousands)
  builtin: number;              // 1 = seeded, protected from deletion
  created_at: string | null;
}

export const INTEREST_TYPES = ["simple", "compound"] as const;
export type InterestType = (typeof INTEREST_TYPES)[number];

/** What a deposit's term is counted in. Debts are always months. */
export const TERM_UNITS = ["day", "week", "month", "year"] as const;
export type TermUnit = (typeof TERM_UNITS)[number];

export const DEBT_KINDS = ["fixed", "flexible", "credit"] as const;
export type DebtKind = (typeof DEBT_KINDS)[number];

export interface Tx {
  id: number;
  date: string;
  asset_type: string;
  instrument: string;
  amount: number;
  quantity: number | null;
  note: string | null;
  created_at: string;
  /** The broker's id for it when it was booked from a receipt (`binance:<Transaction ID>`),
   *  else null. What makes a receipt read twice the same buy. Migration `0029`. */
  source_ref?: string | null;
}

/**
 * What a transaction is, read from its shape: there is no column for it.
 * - **dividend**: cash paid out by a holding. Money back with no units moved, so it is a
 *   negative amount with `quantity` 0, never NULL (NULL means "price the amount into units on
 *   its date", which would read it as a sale). It lowers the holding's net cost, so it lands
 *   in P&L as realised income.
 * - **bonus**: units that moved with no money, so the cost stays put. A stock dividend or a
 *   split (positive `quantity`), and also the older "Reconciliation" rows that align a
 *   holding to its stated units, either way. Hence the label "Units adjustment".
 */
export type TxKind = "buy" | "sell" | "dividend" | "bonus";

export const TX_KIND_LABEL: Record<TxKind, string> = {
  buy: "Buy", sell: "Sell", dividend: "Dividend", bonus: "Units adjustment",
};

export function txKind(t: Pick<Tx, "amount" | "quantity">): TxKind {
  if (t.amount === 0 && t.quantity) return "bonus";
  if (t.amount < 0 && t.quantity === 0) return "dividend";
  return t.amount >= 0 ? "buy" : "sell";
}

export interface Instrument {
  name: string;
  asset_type: string;
  price_source: string;
  symbol: string | null;
  quantity: number | null;
  manual_value: number | null;
  last_price: number | null;
  last_price_at: string | null;
  updated_at: string | null;
  /** 1 once fully sold and tidied away — kept for its transaction and P&L history. */
  archived: number;
  /** When a logo was uploaded for it (the image is in `instrument_logos`); null = none. */
  logo_at: string | null;
  /** The sinking fund the whole holding is earmarked for (migration 0023), or null. Like an
   *  earmarked deposit it stays in Investments, fills the fund at today's value, and is
   *  left out of net-worth goals. Never set from the bulk holdings table. */
  goal_id: number | null;
}

/**
 * Where the investing streak's monthly bar comes from (`meta.streak_commitment`, set in
 * Settings → Investing streak). `auto` is the original rule: your recurring rules, else your
 * goals' monthly plans. The rest pin one of those, or a figure you type (`custom`).
 * Configuration, not a derived figure — the streak itself is still never stored.
 */
export const COMMITMENT_MODES = ["auto", "recurring", "goals", "custom"] as const;
export type CommitmentMode = (typeof COMMITMENT_MODES)[number];
export interface StreakCommitment {
  mode: CommitmentMode;
  /** ₫/month, read only in `custom` mode. Kept while another mode is picked, so switching
   *  back restores what you typed. */
  amount: number | null;
}
export const DEFAULT_STREAK_COMMITMENT: StreakCommitment = { mode: "auto", amount: null };

/** A sinking-fund goal a deposit or a holding can be earmarked for. */
export type FundOption = { id: number; name: string };

/** How often a recurring rule buys. Stored as text in `recurring_rules.freq`; the schedule
 *  maths is `lib/recurring.ts`. */
export const RECURRING_FREQS = [
  "daily", "weekly", "biweekly", "monthly", "quarterly", "semiannually", "yearly",
] as const;
export type RecurringFreq = (typeof RECURRING_FREQS)[number];
/** A rule's `freq` when it runs on `cron` instead of a fixed step. */
export const CRON_FREQ = "cron";

/**
 * What a recurring rule does on each run (`recurring_rules.kind`, migration `0024`): buy into a
 * holding, top up one deposit, or open a new deposit. The savings kinds book real rows in
 * `saving_movements` / `savings`, so everything that reads deposits counts them unchanged.
 */
export const RULE_KINDS = ["buy", "topup", "deposit"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
export const RULE_KIND_LABELS: Record<RuleKind, string> = {
  buy: "Buy a holding",
  topup: "Top up a deposit",
  deposit: "Open a deposit",
};
/** `asset_type` on a savings rule, which has no holding (`instrument` is ''). */
export const SAVINGS_RULE_TYPE = "Savings";

export const RECURRING_FREQ_LABELS: Record<RecurringFreq, string> = {
  daily: "Daily",
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  quarterly: "Quarterly",
  semiannually: "Every 6 months",
  yearly: "Yearly",
};

export interface RecurringRule {
  id: number;
  instrument: string;
  asset_type: string;
  amount: number;
  /** Weight bought per run (a metal, in `METAL_UNIT`), or null for an amount rule. Then
   *  `amount` is an estimate, re-priced by each price refresh; each run is priced at the day's sell price. */
  quantity: number | null;
  freq: RecurringFreq | typeof CRON_FREQ;
  /** The 5-field expression when `freq` is `CRON_FREQ`: runs once on each matching day. */
  cron: string | null;
  start_date: string;
  last_run: string | null;
  active: number;
  note: string | null;
  created_at: string;
  /** What each run does. `instrument`/`asset_type`/`quantity` only mean something for "buy". */
  kind: RuleKind;
  /** "topup": the deposit each run adds to. */
  saving_id: number | null;
  /** "deposit": the terms each new deposit opens on. */
  bank: string | null;
  rate: number | null;
  term: number | null;
  term_unit: TermUnit | null;
  interest_type: InterestType | null;
  /** "deposit": the sinking fund each new deposit is earmarked for. */
  goal_id: number | null;
}

export interface Saving {
  id: number;
  bank: string | null;
  principal: number;
  rate: number;
  start_date: string;
  /** The term's length in `term_unit` — named for when months were the only unit. */
  term_months: number;
  term_unit: TermUnit;
  interest_type: InterestType;
  /** Earmarked for a sinking-fund goal, if any. The deposit still counts once — under
   *  Savings in net worth — and its live value counts toward that goal's progress. */
  goal_id: number | null;
  note: string | null;
  created_at: string;
  /** Withdrawn — the day it stopped counting. Null while it's still at the bank. Like a
   *  settled debt, not just display: `listSavings()` hides archived deposits by default. */
  archived_date: string | null;
  /** The matured deposit this one was rolled over from, if any. Only the principal above
   *  that deposit's payout counts toward the streak. */
  rolled_from: number | null;
  /** 1 = renews itself at maturity: principal + interest roll into a new deposit on the same
   *  terms (`materializeRollovers`), and this one is archived that day. */
  auto_rollover: number;
  /** Top-ups (+) and withdrawals (−), oldest first. Not a column: `listSavings` attaches them. */
  movements: SavingMovement[];
}

export interface SavingMovement {
  id: number;
  saving_id: number;
  date: string;
  /** Signed: + top-up, − withdrawal. */
  amount: number;
  note: string | null;
  created_at: string;
}

export interface Debt {
  id: number;
  lender: string | null;
  principal: number;
  rate: number;
  start_date: string;
  term_months: number;
  interest_type: InterestType;
  kind: DebtKind;
  monthly_payment: number | null;
  /** 1 = what you pay on it counts as spending on the Expenses page (`lib/expenses.ts`). */
  is_expense: number;
  /** Settled — paid off and put away. Not just a display flag: an archived debt owes
   *  nothing from here on, which is what `listDebts()` hiding them by default encodes. */
  archived: number;
  /** The day it was settled (`YYYY-MM-DD`), or null while it's still open. This is what
   *  lets the chart keep a settled debt's history: it's drawn up to this date and worth
   *  nothing after. Null on an archived debt (closed before the column existed, and with
   *  no repayment to backfill from) means "we don't know" — the chart leaves it out. */
  settled_date: string | null;
  /** An older card's limit, no longer asked for: the limit, for utilisation. Null = not given, utilisation not shown. */
  credit_limit: number | null;
  /** An older card's, no longer asked for: the day of the month the statement closes (1–31, clamped to the
   *  month's end). Null = spending is grouped by calendar month. See `lib/cards.ts`. */
  statement_day: number | null;
  note: string | null;
  created_at: string;
}

export interface DebtPayment {
  id: number;
  debt_id: number;
  date: string;
  amount: number;
  note: string | null;
  created_at: string;
}

export const CARD_CATEGORIES = [
  "groceries", "dining", "transport", "shopping", "bills", "travel", "health", "supplements", "skincare", "entertainment", "other",
] as const;
export type CardCategory = (typeof CARD_CATEGORIES)[number];

export const CARD_CATEGORY_LABELS: Record<CardCategory, string> = {
  groceries: "Groceries",
  dining: "Dining",
  transport: "Transport",
  shopping: "Shopping",
  bills: "Utilities",
  travel: "Travel",
  health: "Health",
  supplements: "Supplements",
  skincare: "Skin care",
  entertainment: "Entertainment",
  other: "Other",
};

/**
 * One purchase on a credit card (`debts.kind` = "credit"). `amount` is always positive;
 * a refund is recorded as a payment. A charge dated on or after the card's `start_date`
 * (its "balance as of") adds to what you owe (`debtOwed`). An earlier one is already in
 * the balance you typed, so it's spending history only. See `migrations/0025_*`.
 */
export interface CardCharge {
  id: number;
  debt_id: number;
  date: string;
  amount: number;
  category: string;
  note: string | null;
  created_at: string;
}

// ---------- expenses ----------

/** The card's categories plus what people rarely put on one, so both add up together. */
export const EXPENSE_CATEGORIES = [
  "housing", "groceries", "dining", "transport", "shopping", "bills", "family", "education", "travel", "health",
  "supplements", "skincare", "entertainment", "other",
] as const;

/** Every category a line on the Expenses page can carry. The last two are never picked:
 *  they come from the Bills & subscriptions and Debts pages (`expenseRows` in lib/expenses.ts). */
export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  ...CARD_CATEGORY_LABELS,
  housing: "Rent & housing",
  family: "Family",
  education: "Education",
  subscriptions: "Bills & subscriptions",
  card: "Debt payments",
};

/**
 * Something you paid for, typed by hand. `amount` is positive. Card charges, card
 * payments and subscriptions aren't stored here: they have tables of their own, and the Expenses page adds them in. See
 * `lib/expenses.ts`.
 */
export interface Expense {
  id: number;
  date: string;
  /** "HH:MM" in Vietnam, or null when you didn't say (and on rows from before migration `0032`). */
  time: string | null;
  amount: number;
  category: string;
  note: string | null;
  /** When its photo was added (the image is in `expense_photos`); null = none. */
  photo_at: string | null;
  created_at: string;
}

export const BILLING_CYCLES = ["weekly", "monthly", "quarterly", "yearly"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};

/** The period a single charge covers — "₫260.000 / month". */
export const BILLING_CYCLE_UNITS: Record<BillingCycle, string> = {
  weekly: "week",
  monthly: "month",
  quarterly: "quarter",
  yearly: "year",
};

/** A fixed list, not free text: the category picks the row's colour, and a colour has to
 *  come from a slot the theme defines. "Other" is the neutral tile — see `CATEGORY_COLORS`
 *  in `components/subscriptions-manager.tsx`. Housing and Utilities share a hue there, as do
 *  Insurance and Finance, and Health and Education, so each pair sits together. */
export const SUBSCRIPTION_CATEGORIES = [
  "Housing", "Utilities", "Insurance", "Finance", "Entertainment", "Software", "Health", "Education", "Other",
] as const;
export type SubscriptionCategory = (typeof SUBSCRIPTION_CATEGORIES)[number];

/**
 * A recurring charge you've committed to. Not an asset and not a debt — a subscription is
 * a *rate of spend*, so it stays out of net worth entirely and is measured in ₫/month.
 *
 * `amount` is what one charge costs, in that plan's own period: a yearly plan stores the
 * year's price. Everything comparable (monthly equivalent, annual commitment, the next
 * renewal date, what it has cost you so far) is derived in `lib/subscriptions.ts` from
 * `start_date` — nothing about a future charge is stored, so nothing can go stale.
 */
export interface Subscription {
  id: number;
  name: string;
  amount: number;
  cycle: BillingCycle;
  start_date: string;
  category: string;
  payment_method: string | null;
  /** The day it stopped billing (`YYYY-MM-DD`), or null while it's live. This one column
   *  is the entire cancellation state — there's no separate flag to fall out of step with
   *  it, and it's what stops a cancelled plan projecting charges into next year. */
  cancelled_date: string | null;
  note: string | null;
  created_at: string;
}

// ---------- real estate (land valuation) ----------

/** A hard match between a plot and its comps — residential land trades at several times the
 *  agricultural land beside it, so mixing the two would average two different markets. */
/** "apartment" is a flat, not land: its own market, so only another flat is a comp for one. */
export const LAND_USES = ["residential", "agricultural", "mixed", "apartment"] as const;
export type LandUse = (typeof LAND_USES)[number];

export const LAND_USE_LABELS: Record<LandUse, string> = {
  residential: "Residential",
  agricultural: "Agricultural",
  mixed: "Partly residential",
  apartment: "Apartment",
};

/** An apartment goal's place in `properties` / `property_comps` (migration 0013). */
export function goalPropertyKey(goalId: number): string {
  return `goal:${goalId}`;
}

export function goalIdOfProperty(key: string): number | null {
  const m = /^goal:(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
}

/** A soft match: a comp on a different kind of road still counts, for less. */
export const ROAD_ACCESS = ["street", "alley", "none"] as const;
export type RoadAccess = (typeof ROAD_ACCESS)[number];

export const ROAD_ACCESS_LABELS: Record<RoadAccess, string> = {
  street: "Street front",
  alley: "Alley",
  none: "No road access",
};

/** `sale` is a price someone paid; `asking` is a listing, discounted on read. */
export const COMP_KINDS = ["sale", "asking"] as const;
export type CompKind = (typeof COMP_KINDS)[number];

/** Where a Real Estate holding sits and what kind of plot it is. `instrument` is the
 *  holding's name — the holding stays what net worth reads; this only describes it. */
export interface Property {
  instrument: string;
  lat: number;
  lng: number;
  area_m2: number;
  land_use: LandUse;
  access: RoadAccess;
  /** How far "Find listings nearby" searches, and the distance at which a comp counts half. */
  radius_km: number;
  note: string | null;
  created_at: string;
}

/** A comparable plot. `price` is the whole plot in VND, as quoted — never per m². */
export interface PropertyComp {
  id: number;
  lat: number;
  lng: number;
  area_m2: number;
  price: number;
  date: string;
  kind: CompKind;
  land_use: LandUse;
  access: RoadAccess;
  label: string | null;
  source: string | null;
  note: string | null;
  /** The plot this comp is evidence for. Comps aren't shared: each belongs to one plot.
   *  Null only for a comp from before that, with no plot placed to hand it to. */
  instrument: string | null;
  /** A Nhà Tốt comp whose listing a price refresh found gone, from that day. Kept — it has
   *  often sold near its last ask — but no longer refreshed. Null = still listed, or not a
   *  listing at all. */
  delisted_on: string | null;
  created_at: string;
}

/** Fields a comp is written with; the rest (`id`, `created_at`, and which plot owns it) are
 *  passed separately. */
export type CompInput = Omit<PropertyComp, "id" | "created_at" | "instrument" | "delisted_on">;

export const VALUATION_SOURCES = ["initial", "estimate", "manual"] as const;
export type ValuationSource = (typeof VALUATION_SOURCES)[number];

/** What a manually-valued holding was worth from `date` on, until the next row. */
export interface PropertyValuation {
  instrument: string;
  date: string;
  value: number;
  source: ValuationSource;
  created_at: string;
}

/** One reading of an area price index. Only ratios between dates are used, so the unit is
 *  whatever the source publishes, as long as it stays the same. */
export interface PropertyIndexPoint {
  instrument: string;
  date: string;
  level: number;
  source: string | null;
}

/**
 * What a goal tracks. Four of these are figures the dashboard already computes, so the
 * goal reads them live. `fund` is the odd one out: a sinking fund (a car, a wedding) is
 * money you set aside on purpose, which no other figure knows about — so it carries its
 * own ledger of contributions, and its "current value" is that balance.
 */
export const GOAL_METRICS = ["net_worth", "investments", "savings", "debts", "fund"] as const;
export type GoalMetric = (typeof GOAL_METRICS)[number];

export const GOAL_METRIC_LABELS: Record<GoalMetric, string> = {
  net_worth: "Net worth",
  investments: "Investments",
  savings: "Savings",
  debts: "Debts",
  fund: "Sinking fund",
};

/**
 * Currencies a target may be denominated in. VND is the app's own money and needs no
 * conversion; every other one is stored as you said it and converted at the latest rate.
 */
export const TARGET_CURRENCIES = ["VND", "USD"] as const;
export type TargetCurrency = (typeof TARGET_CURRENCIES)[number];

/**
 * A target on a metric, with an optional deadline. Progress is *derived* from the live
 * metric on every render — a goal stores no balance of its own and can never go stale.
 *
 * `baseline`: progress is measured from here, so a debt payoff starts at 0%, not at the
 *   40% you'd already cleared before you created the goal.
 * `monthly_plan`: what you intend to put in each month. Overrides the pace Netlens would
 *   otherwise infer from your recurring rules — and it's the only way a `savings` goal
 *   gets a projection, since nothing else tells us about future deposits.
 * `target_date`: NULL means "someday" — progress still tracks, nothing is ever "late".
 * `target_ccy` / `target_amount`: a goal said in another currency ("$100k"). The amount is
 *   whole units of that currency and is what you actually committed to; `target` is then
 *   the VND it converts to at the latest rate, kept in step by `syncFxTargets`. Read
 *   `GoalProjection.target`, never `Goal.target`, anywhere the figure is shown — the
 *   projection converts at request time and the column is only as fresh as the last feed.
 */
export interface Goal {
  id: number;
  name: string;
  metric: GoalMetric;
  target: number;
  target_ccy: TargetCurrency;
  target_amount: number | null;
  baseline: number;
  monthly_plan: number | null;
  target_date: string | null;
  /** Set on an apartment fund: the target is this % of its estimated price (migration 0013). */
  down_payment_pct: number | null;
  /** Where you ranked it. Lower comes first, and it beats every other ordering — the whole
   *  point is that you, not a deadline, decide which goal matters most. */
  position: number;
  archived: number;
  note: string | null;
  created_at: string;
}

/**
 * One movement of cash into (+) or out of (−) a sinking fund. The balance is just the sum,
 * so a withdrawal is a negative row and buying the thing is a single row that drains the pot.
 *
 * This is *cash* — money set aside but not yet deposited anywhere, so it earns nothing.
 * A fund grows interest by earmarking savings deposits to it instead (`Saving.goal_id`):
 * each deposit keeps its own rate and term, which is how it actually works — you take
 * whatever rate was on offer the month you had the money. A holding can be earmarked too
 * (`Instrument.goal_id`), and counts at today's value with no growth assumed.
 */
export interface GoalContribution {
  id: number;
  goal_id: number;
  date: string;
  amount: number;
  note: string | null;
  created_at: string;
}

/**
 * Everything in `Payload` that a price refresh can actually move.
 *
 * Split out so `/api/pnl-history?today=1` can hand the dashboard fresh figures without a
 * full server re-render — the tick used to go through `router.refresh()`, which re-read
 * savings, debts, payments and the whole goal world, none of which change because a price
 * did. Both this and `buildPayload` are produced by the same `livePayload()` in lib/db.ts,
 * so the tick and a hard reload cannot disagree.
 */
export interface LivePayload {
  portfolio: {
    name: string; value: number; type: string; live: boolean; cost: number; pnl: number;
    /** `instrumentLogo` — an uploaded or bundled mark; absent for the letter tile. */
    logo?: string;
  }[];
  portfolioTotal: number;
  investedTotal: number;
  pnl: number;
  allocation: { type: string; value: number }[];
  pricesAsOf: string | null;
}

export interface Payload extends LivePayload {
  generated: string;
}

/** How settled a day's P&L is:
 *  - "complete": every held instrument has a real close on/through this day.
 *  - "partial":  some instruments are still carried-forward (their NAV for this day
 *                hasn't published yet — typical of the T+1 fund lag).
 *  - "live":     today — priced from live quotes, still moving. */
export type PnlDayStatus = "complete" | "partial" | "live";

export interface PnlPoint {
  date: string;
  invested: number;
  value: number;
  pnl: number;
  status?: PnlDayStatus;
  /** The date this day's move is really measured from — the oldest stored close still
   *  standing in for "the previous price" of anything that moved today. Normally the day
   *  before, and then the move is a true one-day move. When a holding's daily close is
   *  stale (its feed hasn't settled a new one), every day since is carried forward flat and
   *  the whole span lands on this day instead, so the move covers back to here. Only set on
   *  the live day; see the "two clocks" note on `livePrice` in lib/pnl.ts. */
  baseline?: string;
}

/** One holding's contribution to a single day's P&L move. */
export interface HoldingDayPnl {
  name: string;
  type: string;
  value: number; // holding value at end of day (rounded VND)
  pnl: number;   // day-over-day P&L change for this holding (value move net of contributions)
}

/** Per-holding breakdown of a single day, sums to that day's total P&L move. */
export interface HoldingPnlPoint {
  date: string;
  holdings: HoldingDayPnl[];
}

// ---------- price refresh schedule ----------
//
// How often prices are re-quoted is **one setting for the whole account**, kept in `meta`
// and acted on by the cron in custom-worker.ts. It used to be a per-browser localStorage
// value that made the browser itself do the fetching, which meant the schedule was
// whatever the tab that happened to be open said it was — two devices ran two schedules,
// a phone that had never set one ran none, and merely opening the app spent a round of
// upstream API calls. The server keeps one clock now; a client only reads what it wrote.

/** The pickable cadences. Nothing below a minute: the schedule is a Cloudflare Cron
 *  Trigger, whose finest granularity is one minute, so a "5s" option would have been a
 *  promise the runtime cannot keep. */
export const PRICE_REFRESH_INTERVALS = [
  { ms: 0, label: "Off" },
  { ms: 60_000, label: "1m" },
  { ms: 300_000, label: "5m" },
  { ms: 900_000, label: "15m" },
  { ms: 1_800_000, label: "30m" },
  { ms: 3_600_000, label: "1h" },
] as const;

/** What an account refreshes at until it says otherwise — the cadence the cron ran at
 *  before this was configurable, so an existing database keeps its old behaviour. */
export const DEFAULT_PRICE_REFRESH_MS = 300_000;

/** Anything unknown (an unset key, a hand-edited row, an interval that has since been
 *  dropped from the list) falls back to the default rather than to "off": a stored value
 *  no longer on the menu should not silently stop the schedule. */
export function normalizePriceRefreshMs(ms: number): number {
  return PRICE_REFRESH_INTERVALS.some((i) => i.ms === ms) ? ms : DEFAULT_PRICE_REFRESH_MS;
}

/** A refresh schedule in cron: one 5-field expression per line (see `lib/cron.ts`), read in
 *  the app timezone. A refresh runs on any minute a line matches. While `enabled`, it
 *  replaces the flat cadence. */
export interface PriceRefreshSchedule {
  enabled: boolean;
  cron: string;
}

/** Every 5 minutes on weekdays 09:00–14:55, hourly otherwise. */
export const DEFAULT_PRICE_SCHEDULE: PriceRefreshSchedule = {
  enabled: false,
  cron: "*/5 9-14 * * 1-5\n0 * * * *",
};

/** What the server is doing about prices, as the client sees it. `atMs` is epoch
 *  milliseconds rather than the stored string because `meta` holds UTC with the "Z"
 *  trimmed off — parsed in the browser that reads as local time and lands hours out. */
export interface PriceStatus {
  /** When the last refresh *ran* (success or not), or null if none ever has. */
  atMs: number | null;
  /** The account's flat cadence. 0 = the server refreshes nothing on its own. Ignored while
   *  `scheduled`. */
  intervalMs: number;
  /** A cron schedule is on and decides when the server refreshes. */
  scheduled: boolean;
  /** A market summary is being written somewhere on the account. Not about prices, but this is
   *  the one row every open page already polls. */
  summaryWriting: boolean;
}
