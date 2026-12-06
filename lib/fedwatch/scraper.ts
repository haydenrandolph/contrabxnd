import type { FedWatchSnapshot, MeetingForecast, RateProbability } from './types';
import { FOMC_DATES as ALL_FOMC_DATES } from './calendar';
import { isFreshDate } from '../etf/math';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// ---------------------------------------------------------------------------
// 2. ZQ futures contract month codes
// ---------------------------------------------------------------------------

const MONTH_CODES: Record<number, string> = {
  1: 'F', 2: 'G', 3: 'H', 4: 'J', 5: 'K', 6: 'M',
  7: 'N', 8: 'Q', 9: 'U', 10: 'V', 11: 'X', 12: 'Z',
};

/**
 * Build the Barchart symbol for a ZQ contract.
 * Format: ZQ{MonthCode}{2-digit year}
 * Example: ZQN26 = July 2026
 */
function zqSymbol(year: number, month: number): string {
  const code = MONTH_CODES[month];
  const yy = String(year).slice(-2);
  return `ZQ${code}${yy}`;
}

// ---------------------------------------------------------------------------
// 3. Fetch current fed funds target rate from FRED
// ---------------------------------------------------------------------------

async function fetchCurrentRate(): Promise<{
  lower: number;
  upper: number;
  midpoint: number;
  source: 'fred' | 'ny-fed';
}> {
  const fredKey = process.env.FRED_API_KEY;

  if (fredKey) {
    try {
      // Use FRED API for authoritative data
      const [upperRes, lowerRes] = await Promise.all([
        fetch(
          `https://api.stlouisfed.org/fred/series/observations?series_id=DFEDTARU&sort_order=desc&limit=1&file_type=json&api_key=${fredKey}`,
          { cache: 'no-store', signal: AbortSignal.timeout(8000) },
        ),
        fetch(
          `https://api.stlouisfed.org/fred/series/observations?series_id=DFEDTARL&sort_order=desc&limit=1&file_type=json&api_key=${fredKey}`,
          { cache: 'no-store', signal: AbortSignal.timeout(8000) },
        ),
      ]);

      if (upperRes.ok && lowerRes.ok) {
        const upperData = await upperRes.json();
        const lowerData = await lowerRes.json();
        const upper = parseFloat(upperData.observations?.[0]?.value);
        const lower = parseFloat(lowerData.observations?.[0]?.value);

        if (Number.isFinite(upper) && Number.isFinite(lower) && upper - lower === 0.25 && lower >= 0 &&
          isFreshDate(upperData.observations?.[0]?.date, 7) && isFreshDate(lowerData.observations?.[0]?.date, 7)) {
          return { lower, upper, midpoint: (lower + upper) / 2, source: 'fred' };
        }
      }
    } catch {
      // Transport, timeout and JSON failures must also reach the NY Fed fallback.
    }
  }

  // Fallback: NY Fed EFFR. The unsecured path replaced /api/rates/effr, which now returns 400.
  const effRes = await fetch(
    'https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json',
    { headers: { 'User-Agent': BROWSER_UA }, cache: 'no-store', signal: AbortSignal.timeout(8000) },
  );

  if (effRes.ok) {
    const effData = await effRes.json();
    const rate = effData?.refRates?.[0];
    if (rate) {
      const targetUpper = parseFloat(rate.targetRateUpper ?? rate.targetRateTo);
      const targetLower = parseFloat(rate.targetRateLower ?? rate.targetRateFrom);
      if (Number.isFinite(targetUpper) && Number.isFinite(targetLower) && targetUpper - targetLower === 0.25 &&
          targetLower >= 0 && isFreshDate(rate.effectiveDate, 7)) {
        return {
          lower: targetLower,
          upper: targetUpper,
          midpoint: (targetLower + targetUpper) / 2,
          source: 'ny-fed',
        };
      }
    }
  }

  throw new Error('Could not fetch current fed funds rate from any source');
}

// ---------------------------------------------------------------------------
// 4. Fetch ZQ futures prices from Barchart OnDemand
// ---------------------------------------------------------------------------

interface FuturesPrice {
  symbol: string;
  year: number;
  month: number;
  price: number;
  impliedRate: number;
}

async function fetchYahooFutures(
  months: Array<{ year: number; month: number }>,
): Promise<Map<string, FuturesPrice>> {
  const results = new Map<string, FuturesPrice>();
  // Yahoo rejects a parallel burst with 429. One contract at a time stays under that limit.
  for (const { year, month } of months) {
    const symbol = `${zqSymbol(year, month)}.CBT`;
    const key = `${year}-${String(month).padStart(2, '0')}`;
    try {
      const chartUrl = (host: string) =>
        `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
      const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };
      const res = await fetch(chartUrl('query2.finance.yahoo.com'), {
        headers, cache: 'no-store', signal: AbortSignal.timeout(8000),
      });
      if (res.status === 429) break;
      if (!res.ok) continue;
      await new Promise(resolve => setTimeout(resolve, 250));
      const data = await res.json();
      const meta = data?.chart?.result?.[0]?.meta;
      const price = Number(meta?.regularMarketPrice);
      const tradedAt = Number(meta?.regularMarketTime);
      // ZQ is quoted as 100 minus the implied fed funds rate, so a live print sits near 95, not near 0.
      if (!Number.isFinite(price) || price <= 50 || price > 100 || !Number.isFinite(tradedAt)) continue;
      if (!isFreshDate(new Date(tradedAt * 1000).toISOString(), 4)) continue;
      results.set(key, { symbol, year, month, price, impliedRate: 100 - price });
    } catch {
      // One missing contract month is skipped; the meeting loop stops at the first gap.
    }
  }
  return results;
}

/** Same Yahoo ZQ prints, one request, used when chart hosts answer 429. Probabilities are still computed here. */
async function fetchCachedFutures(
  months: Array<{ year: number; month: number }>,
): Promise<Map<string, FuturesPrice>> {
  const results = new Map<string, FuturesPrice>();
  const res = await fetch('https://marketpulseai.us/data/fedwatch.json', {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return results;
  const data = await res.json();
  if (!isFreshDate(data?.updatedAt, 4) || data?.dataSource !== 'yahoo_finance') return results;
  const contracts = data?.futures?.contracts;
  if (!contracts || typeof contracts !== 'object') return results;
  const wanted = new Set(months.map(({ year, month }) => `${year}-${String(month).padStart(2, '0')}`));
  for (const [key, quote] of Object.entries(contracts) as Array<[string, { price?: unknown; symbol?: unknown }]>) {
    if (!wanted.has(key)) continue;
    const price = Number(quote?.price);
    if (!Number.isFinite(price) || price <= 50 || price > 100) continue;
    const [year, month] = key.split('-').map(Number);
    if (!year || !month) continue;
    results.set(key, {
      symbol: typeof quote?.symbol === 'string' ? quote.symbol : key,
      year,
      month,
      price,
      impliedRate: 100 - price,
    });
  }
  return results;
}

async function fetchFuturesPrices(
  months: Array<{ year: number; month: number }>,
): Promise<{ prices: Map<string, FuturesPrice>; source: 'barchart' | 'yahoo' }> {
  const apiKey = process.env.BARCHART_API_KEY;
  if (!apiKey) {
    const direct = await fetchYahooFutures(months);
    if (direct.size > 0) return { prices: direct, source: 'yahoo' };
    return { prices: await fetchCachedFutures(months), source: 'yahoo' };
  }

  const results = new Map<string, FuturesPrice>();

  // Build symbol list and a lookup map
  const symbolMap = new Map<string, { year: number; month: number; key: string }>();
  for (const { year, month } of months) {
    const sym = zqSymbol(year, month);
    const key = `${year}-${String(month).padStart(2, '0')}`;
    symbolMap.set(sym, { year, month, key });
  }

  const symbols = Array.from(symbolMap.keys()).join(',');

  try {
    const url = `https://ondemand.websol.barchart.com/getQuote.json?apikey=${apiKey}&symbols=${symbols}&fields=lastPrice,previousClose,settlement`;
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });

    if (!res.ok) {
      console.warn(`Barchart API: HTTP ${res.status}`);
    } else {
      const data = await res.json();
      if (data.status?.code !== 200 || !Array.isArray(data.results)) {
        console.warn('Barchart API unexpected response:', data.status);
      } else {
        for (const quote of data.results) {
          const sym = quote.symbol;
          const meta = symbolMap.get(sym);
          if (!meta) continue;

          // Prefer settlement price (EOD), fall back to lastPrice, then previousClose
          const price = quote.settlement ?? quote.lastPrice ?? quote.previousClose ?? null;

          if (typeof price === 'number' && Number.isFinite(price) && price > 0 && price <= 100 &&
              isFreshDate(quote.tradeTimestamp, 4)) {
            results.set(meta.key, {
              symbol: sym,
              year: meta.year,
              month: meta.month,
              price,
              impliedRate: 100 - price,
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn('Barchart fetch failed:', err);
  }

  if (results.size > 0) return { prices: results, source: 'barchart' };
  const direct = await fetchYahooFutures(months);
  if (direct.size > 0) return { prices: direct, source: 'yahoo' };
  return { prices: await fetchCachedFutures(months), source: 'yahoo' };
}

// ---------------------------------------------------------------------------
// 5. CME FedWatch probability calculation
// ---------------------------------------------------------------------------

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dayOfMonth(dateStr: string): number {
  return new Date(dateStr).getUTCDate();
}

/**
 * Calculate FedWatch-style probabilities for a single FOMC meeting.
 *
 * Uses the CME methodology:
 *   Implied monthly avg rate = 100 - futures price
 *   R_post = (totalDays * avgRate - daysBefore * R_pre) / daysAfter
 *   P(25bp move) = |R_post - R_pre| / 0.25
 */
export function calculateMeetingProbabilities(
  meetingDate: string,
  startRate: number,
  meetingMonthRate: number,
  priorMonthRate: number | null,
  targetLower = startRate - 0.125,
): { endRate: number; probabilities: RateProbability[] } {
  const date = new Date(meetingDate);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const meetingDay = dayOfMonth(meetingDate);
  const totalDays = daysInMonth(year, month);
  if (!Number.isFinite(date.getTime()) || ![startRate, meetingMonthRate, targetLower].every(Number.isFinite) ||
      (priorMonthRate !== null && !Number.isFinite(priorMonthRate)) || meetingDay === totalDays) {
    throw new Error('Invalid or underdetermined meeting inputs');
  }

  // Days before the meeting (rate hasn't changed yet)
  const daysBefore = meetingDay;
  // The new rate takes effect the day after the decision.
  const daysAfter = totalDays - daysBefore;

  // Determine the pre-meeting rate for this month
  let preMeetingRate: number;

  if (priorMonthRate !== null) {
    // If we have the prior month's futures-implied rate and the prior month
    // had no meeting, it directly gives us the start rate
    preMeetingRate = priorMonthRate;
  } else {
    // Use the start rate (current EFFR or computed end rate from prior meeting)
    preMeetingRate = startRate;
  }

  // Solve for post-meeting rate:
  // monthlyAvg = (daysBefore * preMeetingRate + daysAfter * postMeetingRate) / totalDays
  // postMeetingRate = (totalDays * monthlyAvg - daysBefore * preMeetingRate) / daysAfter
  const postMeetingRate =
    (totalDays * meetingMonthRate - daysBefore * preMeetingRate) / daysAfter;

  // Clamp to reasonable bounds
  const endRate = Math.max(0, postMeetingRate);

  // Calculate implied change in basis points
  const changeBps = Math.round((endRate - startRate) * 10000) / 100;

  // Determine which 25bp outcomes are implied
  const changeIn25bpUnits = changeBps / 25;
  const floorMoves = Math.floor(changeIn25bpUnits);
  const ceilMoves = floorMoves + 1;

  // Weight on the upper bracketing outcome, for either sign of the move.
  const fracPart = changeIn25bpUnits - floorMoves;

  // Current rate in bps (lower bound of target range)
  const currentLowerBps = Math.round(targetLower * 100);
  // Snap to nearest 25bp
  const snappedBps = Math.round(currentLowerBps / 25) * 25;

  // Build probabilities for the two bracketing outcomes
  const probabilities: RateProbability[] = [];

  if (changeBps === 0) {
    // Essentially no change implied
    probabilities.push({
      lower_bps: snappedBps,
      upper_bps: snappedBps + 25,
      label: `${snappedBps}-${snappedBps + 25}`,
      probability: 1.0,
    });
  } else {
    const outcome1Bps = snappedBps + floorMoves * 25;
    const outcome2Bps = snappedBps + ceilMoves * 25;

    const p2 = Math.min(1, Math.max(0, fracPart));
    const p1 = 1 - p2;

    if (p1 > 0) {
      probabilities.push({
        lower_bps: outcome1Bps,
        upper_bps: outcome1Bps + 25,
        label: `${outcome1Bps}-${outcome1Bps + 25}`,
        probability: Math.round(p1 * 10000) / 10000,
      });
    }
    if (p2 > 0) {
      probabilities.push({
        lower_bps: outcome2Bps,
        upper_bps: outcome2Bps + 25,
        label: `${outcome2Bps}-${outcome2Bps + 25}`,
        probability: Math.round(p2 * 10000) / 10000,
      });
    }
  }

  // Sort by lower_bps descending (highest rate first, matching CME convention)
  probabilities.sort((a, b) => b.lower_bps - a.lower_bps);

  return { endRate, probabilities };
}

// ---------------------------------------------------------------------------
// 6. Main scraper: assemble the full FedWatch snapshot
// ---------------------------------------------------------------------------

async function buildFedWatch(): Promise<FedWatchSnapshot> {
  const today = new Date();
  const todayStr = today.toISOString().split('T')[0];

  // Get upcoming FOMC meetings (within the next ~12 months)
  const upcomingMeetings = ALL_FOMC_DATES.filter(d => d > todayStr).slice(0, 8);

  if (upcomingMeetings.length === 0) {
    throw new Error('No upcoming FOMC meetings found — update FOMC_DATES arrays');
  }

  // 1. Fetch current fed funds rate
  const currentRate = await fetchCurrentRate();
  const effrRes = await fetch('https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json', {
    headers: { 'User-Agent': BROWSER_UA }, cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  if (!effrRes.ok) throw new Error('Current EFFR unavailable');
  const effr = (await effrRes.json())?.refRates?.[0];
  const effectiveRate = Number.parseFloat(effr?.percentRate);
  if (!Number.isFinite(effectiveRate) || !isFreshDate(effr?.effectiveDate, 7)) {
    throw new Error('Current EFFR missing or stale');
  }
  // ZQ prices imply EFFR. Translate to target-midpoint units using today's spread.
  const targetSpread = currentRate.midpoint - effectiveRate;

  // 2. Determine which contract months we need
  const neededMonths = new Set<string>();
  for (const meeting of upcomingMeetings) {
    const d = new Date(meeting);
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    neededMonths.add(ym);

    // Also need the prior month for Type 2 meetings
    const priorDate = new Date(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
    const priorYm = `${priorDate.getFullYear()}-${String(priorDate.getMonth() + 1).padStart(2, '0')}`;
    neededMonths.add(priorYm);
  }

  const monthsToFetch = Array.from(neededMonths).map(ym => {
    const [y, m] = ym.split('-').map(Number);
    return { year: y, month: m };
  });

  // 3. Fetch futures prices. Barchart when keyed, otherwise the public Yahoo ZQ quotes.
  const futures = await fetchFuturesPrices(monthsToFetch);
  const prices = futures.prices;
  const sources: string[] = [...new Set([futures.source, 'ny-fed', currentRate.source])];

  // 4. Calculate probabilities for each meeting
  const meetings: MeetingForecast[] = [];
  let runningRate = currentRate.midpoint;

  for (const meetingDate of upcomingMeetings) {
    const d = new Date(meetingDate);
    const meetingYm = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

    // Prior month key
    const priorDate = new Date(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
    const priorYm = `${priorDate.getFullYear()}-${String(priorDate.getMonth() + 1).padStart(2, '0')}`;

    const meetingMonthFutures = prices.get(meetingYm);
    if (!meetingMonthFutures) {
      console.warn(`No futures data for ${meetingYm}; stopping before ${meetingDate}`);
      break;
    }

    // Check if prior month had an FOMC meeting (Type 1 vs Type 2)
    const priorMonthHadMeeting = ALL_FOMC_DATES.some(m => {
      const md = new Date(m);
      return (
        md.getUTCFullYear() === priorDate.getFullYear() &&
        md.getUTCMonth() === priorDate.getMonth() &&
        m < meetingDate
      );
    });

    let priorMonthRate: number | null = null;
    if (!priorMonthHadMeeting) {
      const priorFutures = prices.get(priorYm);
      if (priorFutures) {
        priorMonthRate = priorFutures.impliedRate + targetSpread;
      }
    }

    const { endRate, probabilities } = calculateMeetingProbabilities(
      meetingDate,
      currentRate.midpoint,
      meetingMonthFutures.impliedRate + targetSpread,
      priorMonthRate ?? runningRate,
      currentRate.lower,
    );

    // Classify probabilities
    const currentLowerBps = Math.round(currentRate.lower * 100);
    const snappedCurrentBps = Math.round(currentLowerBps / 25) * 25;

    let cutProb = 0;
    let holdProb = 0;
    let hikeProb = 0;

    for (const p of probabilities) {
      if (p.lower_bps < snappedCurrentBps) {
        cutProb += p.probability;
      } else if (p.lower_bps === snappedCurrentBps) {
        holdProb += p.probability;
      } else {
        hikeProb += p.probability;
      }
    }

    meetings.push({
      meeting_date: meetingDate,
      current_rate_bps: snappedCurrentBps,
      current_rate_upper_bps: snappedCurrentBps + 25,
      probabilities,
      implied_rate: Math.round(endRate * 10000) / 10000,
      cut_probability: Math.round(cutProb * 10000) / 10000,
      hold_probability: Math.round(holdProb * 10000) / 10000,
      hike_probability: Math.round(hikeProb * 10000) / 10000,
    });

    // Carry forward the end rate for the next meeting's start rate
    runningRate = endRate;
  }

  if (meetings.length === 0) {
    throw new Error('Could not calculate probabilities for any FOMC meeting');
  }

  return {
    date: todayStr,
    current_rate: currentRate.midpoint,
    target_lower: currentRate.lower,
    target_upper: currentRate.upper,
    meetings,
    sources,
  };
}

let fedWatchCache: { at: number; snapshot: FedWatchSnapshot } | null = null;
let fedWatchInflight: Promise<FedWatchSnapshot> | null = null;

export async function scrapeFedWatch(): Promise<FedWatchSnapshot> {
  if (fedWatchCache && Date.now() - fedWatchCache.at < 5 * 60_000) return fedWatchCache.snapshot;
  if (!fedWatchInflight) {
    fedWatchInflight = buildFedWatch()
      .then(snapshot => {
        fedWatchCache = { at: Date.now(), snapshot };
        return snapshot;
      })
      .finally(() => { fedWatchInflight = null; });
  }
  return fedWatchInflight;
}

export async function publishFedWatch(supabase: {
  // The generated client accepts the fedwatch insert row; keep this loose so either caller can pass it.
  from: (table: string) => { upsert: (row: unknown, options: { onConflict: string }) => PromiseLike<{ error: { message?: string } | null }> };
} | null): Promise<FedWatchSnapshot> {
  const snapshot = await scrapeFedWatch();
  if (supabase) {
    const { error } = await supabase.from('fedwatch_snapshots').upsert({
      date: snapshot.date,
      current_rate: snapshot.current_rate,
      target_lower: snapshot.target_lower,
      target_upper: snapshot.target_upper,
      meetings: snapshot.meetings,
      sources: snapshot.sources,
    }, { onConflict: 'date' });
    if (error) console.error('FedWatch snapshot write failed:', error.message ?? error);
  }
  return snapshot;
}
