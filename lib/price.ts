// Canonical Bitcoin price fetch, shared by the public /api/price proxy and any
// server code that needs an authoritative price (e.g. alert checking). Keeping
// this in one place means clients never get to dictate "the current price".

export interface BitcoinPrice {
  price: number;
  change24h: number;
  marketCap: number;
  volume24h: number;
}

export interface BitcoinPriceResult {
  data: BitcoinPrice;
  cached: boolean;
  stale?: boolean;
  updatedAt: string;
}

// Cache for 30 seconds to stay under CoinGecko rate limits. Module-scoped, so
// this is best-effort per server instance — combined with the `next.revalidate`
// hint below it's plenty for this use case.
let cachedPrice: BitcoinPrice | null = null;
let lastFetch = 0;
let sourceUpdatedAt = 0;
const CACHE_DURATION = 30 * 1000;
const MAX_STALE_MS = 5 * 60 * 1000;

const COINGECKO_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true&include_last_updated_at=true';
const COINBASE_TICKER = 'https://api.exchange.coinbase.com/products/BTC-USD/ticker';
const COINBASE_STATS = 'https://api.exchange.coinbase.com/products/BTC-USD/stats';

function parseExchangeTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value.replace(/(\.\d{3})\d+/, '$1'));
  return Number.isFinite(time) ? time : null;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

/** Same BTC-USD tape as the chart websocket. */
async function fetchCoinbase(now: number): Promise<BitcoinPrice | null> {
  const [tickerResult, statsResult] = await Promise.allSettled([
    fetchJson(COINBASE_TICKER),
    fetchJson(COINBASE_STATS),
  ]);
  if (tickerResult.status !== 'fulfilled') return null;
  const ticker = tickerResult.value as { price?: unknown; time?: unknown };
  const price = Number(ticker.price);
  const updatedAt = parseExchangeTime(ticker.time);
  if (!Number.isFinite(price) || price <= 0 || updatedAt == null || updatedAt > now + 5_000 || now - updatedAt > 2 * 60 * 1000) {
    return null;
  }
  const stats = statsResult.status === 'fulfilled'
    ? statsResult.value as { open?: unknown; volume?: unknown }
    : null;
  const open = Number(stats?.open);
  const volumeBtc = Number(stats?.volume);
  return {
    price,
    change24h: Number.isFinite(open) && open > 0 ? ((price - open) / open) * 100 : 0,
    marketCap: 0,
    volume24h: Number.isFinite(volumeBtc) && volumeBtc >= 0 ? volumeBtc * price : 0,
  };
}

async function fetchCoinGecko(now: number): Promise<(BitcoinPrice & { updatedAt: number }) | null> {
  const data = await fetchJson(COINGECKO_URL) as { bitcoin?: { usd?: unknown; usd_24h_change?: unknown; usd_market_cap?: unknown; usd_24h_vol?: unknown; last_updated_at?: unknown } };
  const bitcoin = data.bitcoin;
  const updatedAt = Number(bitcoin?.last_updated_at) * 1000;
  const price = Number(bitcoin?.usd);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(updatedAt) || updatedAt > now || now - updatedAt > 15 * 60 * 1000) {
    return null;
  }
  return {
    price,
    change24h: Number(bitcoin?.usd_24h_change) || 0,
    marketCap: Number(bitcoin?.usd_market_cap) || 0,
    volume24h: Number(bitcoin?.usd_24h_vol) || 0,
    updatedAt,
  };
}

export async function getBitcoinPrice(): Promise<BitcoinPriceResult | null> {
  const now = Date.now();

  if (cachedPrice && now - lastFetch < CACHE_DURATION && now - sourceUpdatedAt <= 2 * 60 * 1000) {
    return { data: cachedPrice, cached: true, updatedAt: new Date(sourceUpdatedAt).toISOString() };
  }

  const [coinbase, gecko] = await Promise.all([
    fetchCoinbase(now).catch(() => null),
    fetchCoinGecko(now).catch((error) => {
      console.error('CoinGecko fetch error:', error);
      return null;
    }),
  ]);

  const live = coinbase ?? (gecko && now - gecko.updatedAt <= 2 * 60 * 1000 ? gecko : null);
  if (live) {
    cachedPrice = {
      price: live.price,
      change24h: live.change24h,
      marketCap: gecko?.marketCap || live.marketCap,
      volume24h: live.volume24h || gecko?.volume24h || 0,
    };
    lastFetch = now;
    sourceUpdatedAt = coinbase ? now : gecko!.updatedAt;
    return { data: cachedPrice, cached: false, updatedAt: new Date(sourceUpdatedAt).toISOString() };
  }

  if (cachedPrice && now - sourceUpdatedAt <= MAX_STALE_MS) {
    return { data: cachedPrice, cached: true, stale: true, updatedAt: new Date(sourceUpdatedAt).toISOString() };
  }

  return null;
}
