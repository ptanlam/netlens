/**
 * Market headlines for the summary, read from publishers' public RSS feeds. The model can't
 * browse, so what's fetched here is all the news it knows.
 * Self-check: `node scripts/check-market-summary.mjs`.
 */
export interface NewsItem {
  title: string;
  /** The feed's own blurb, often empty. */
  summary: string;
  url: string;
  source: string;
  /** What the feed covers, to help the model file the story under a market. */
  about: string;
  /** When it was published, ISO with the Z. */
  at: string;
}

const cnbc = (id: number) => `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=${id}`;

const FEEDS = [
  { source: "Vietstock", about: "Vietnam stocks", url: "https://vietstock.vn/144/chung-khoan.rss" },
  { source: "VnEconomy", about: "Vietnam stocks", url: "https://vneconomy.vn/chung-khoan.rss" },
  { source: "CafeF", about: "Vietnam stocks", url: "https://cafef.vn/thi-truong-chung-khoan.rss" },
  { source: "VnEconomy", about: "Vietnam rates, bonds, currency and gold", url: "https://vneconomy.vn/tai-chinh.rss" },
  { source: "Vietstock", about: "Gold", url: "https://vietstock.vn/759/hang-hoa/vang-va-kim-loai-quy.rss" },
  { source: "CNBC", about: "Global stocks, bonds and rates", url: cnbc(10000664) },
  { source: "CNBC", about: "Global stocks, bonds and rates", url: cnbc(15839069) },
  { source: "CNBC", about: "Global economy and top news", url: cnbc(100003114) },
  { source: "MarketWatch", about: "Global stocks, bonds and rates", url: "https://feeds.content.dowjones.io/public/rss/mw_topstories" },
  { source: "Cointelegraph", about: "Crypto", url: "https://cointelegraph.com/rss" },
  { source: "Decrypt", about: "Crypto", url: "https://decrypt.co/feed" },
];

/** Enough for each market without spending the free daily allowance on filler. */
const PER_FEED = 10;
const SUMMARY_MAX = 280;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    if (code === null) return ENTITIES[name.toLowerCase()] ?? all;
    return code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

/** A tag's content as plain text. Blurbs carry HTML, either in CDATA or escaped. */
function field(item: string, tag: string): string {
  const raw = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i").exec(item)?.[1] ?? "";
  return decode(decode(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ").trim();
}

export function parseFeed(xml: string): Pick<NewsItem, "title" | "summary" | "url" | "at">[] {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].flatMap(([item]) => {
    const [title, url, at] = [field(item, "title"), field(item, "link"), Date.parse(field(item, "pubDate"))];
    if (!title || !/^https?:\/\//.test(url) || Number.isNaN(at)) return [];
    return [{ title, url, summary: field(item, "description").slice(0, SUMMARY_MAX), at: new Date(at).toISOString() }];
  });
}

/** One feed's stories inside the window: those naming a ticker you hold first, then the newest. */
export function pickNews<T extends { title: string; summary: string; at: string }>(
  items: T[], from: number, to: number, tickers: string[],
): T[] {
  const held = (i: T) => Number(tickers.some((t) => `${i.title} ${i.summary}`.split(/[^\p{L}\d]+/u).includes(t)));
  return items
    .filter((i) => Date.parse(i.at) >= from && Date.parse(i.at) <= to)
    .sort((a, b) => held(b) - held(a) || b.at.localeCompare(a.at))
    .slice(0, PER_FEED);
}

/** The window's stories from every feed that answered, each once. A feed that fails is logged
 *  and skipped, since the others cover the same markets. */
export async function recentNews(from: number, tickers: string[]): Promise<NewsItem[]> {
  const now = Date.now();
  const read = await Promise.all(FEEDS.map(async ({ url, source, about }) => {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/rss+xml, application/xml" },
        cache: "no-store", signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return pickNews(parseFeed(await res.text()), from, now, tickers).map((i) => ({ ...i, source, about }));
    } catch (e) {
      console.warn(`[market-summary] feed skipped: ${url} (${(e as Error).message})`);
      return [];
    }
  }));
  return [...new Map(read.flat().map((i) => [i.url, i])).values()];
}
