/** Daily path model. The cone is a log trend plus realized volatility, not a price target. */

export interface PricePoint {
  time: number;
  close: number;
}

export interface HistoryPoint {
  time: number;
  close: number;
  rsi: number | null;
  rsLower: number | null;
  rsUpper: number | null;
}

export interface ForwardPoint {
  time: number;
  mid: number;
  low1: number;
  high1: number;
  low2: number;
  high2: number;
}

export interface Projection {
  asOf: number;
  fitDays: number;
  historyDays: number;
  horizonDays: number;
  driftPerDay: number;
  dailySigma: number;
  trendAnnualized: number;
  rsi: number | null;
  rsiState: 'oversold' | 'neutral' | 'overbought' | 'unavailable';
  rsLower: number | null;
  rsUpper: number | null;
  horizon: { mid: number; low1: number; high1: number; low2: number; high2: number };
  history: HistoryPoint[];
  forward: ForwardPoint[];
}

const DAY = 86_400;

function rsiValue(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function nextRsi(prevClose: number, avgGain: number, avgLoss: number, period: number, close: number): number {
  const change = close - prevClose;
  const avgGainNext = (avgGain * (period - 1) + Math.max(change, 0)) / period;
  const avgLossNext = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  return rsiValue(avgGainNext, avgLossNext);
}

/** Close that would print `target` RSI on the next bar, given Wilder averages through the previous bar. */
export function priceForRsi(
  prevClose: number,
  avgGain: number,
  avgLoss: number,
  period: number,
  target: number,
): number | null {
  if (!(prevClose > 0) || period < 2 || !(target > 0) || !(target < 100)) return null;
  if (!Number.isFinite(avgGain) || !Number.isFinite(avgLoss) || avgGain < 0 || avgLoss < 0) return null;
  const rs = target / (100 - target);
  const span = period - 1;
  const candidates = [
    prevClose + rs * avgLoss * span - avgGain * span,
    prevClose - (avgGain * span / rs - avgLoss * span),
  ];
  let best: number | null = null;
  let bestErr = Infinity;
  for (const price of candidates) {
    if (!Number.isFinite(price) || price <= 0) continue;
    const err = Math.abs(nextRsi(prevClose, avgGain, avgLoss, period, price) - target);
    if (err < bestErr) {
      bestErr = err;
      best = price;
    }
  }
  return best != null && bestErr <= 0.05 ? best : null;
}

export function relativeStrength(closes: number[], period = 14): {
  rsi: Array<number | null>;
  lower: Array<number | null>;
  upper: Array<number | null>;
} {
  const n = closes.length;
  const rsi = Array<number | null>(n).fill(null);
  const lower = Array<number | null>(n).fill(null);
  const upper = Array<number | null>(n).fill(null);
  if (n <= period || period < 2) return { rsi, lower, upper };

  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    if (change >= 0) gain += change;
    else loss -= change;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  rsi[period] = rsiValue(avgGain, avgLoss);

  for (let i = period + 1; i < n; i++) {
    upper[i] = priceForRsi(closes[i - 1], avgGain, avgLoss, period, 70);
    lower[i] = priceForRsi(closes[i - 1], avgGain, avgLoss, period, 30);
    const change = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
    rsi[i] = rsiValue(avgGain, avgLoss);
  }
  return { rsi, lower, upper };
}

function logTrend(closes: number[]): { slope: number } | null {
  const n = closes.length;
  if (n < 3) return null;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = 0; i < n; i++) {
    const y = Math.log(closes[i]);
    if (!Number.isFinite(y)) return null;
    sumX += i;
    sumY += y;
    sumXX += i * i;
    sumXY += i * y;
  }
  const denominator = n * sumXX - sumX * sumX;
  if (denominator === 0) return null;
  return { slope: (n * sumXY - sumX * sumY) / denominator };
}

function realizedSigma(closes: number[]): number | null {
  if (closes.length < 3) return null;
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const value = Math.log(closes[i] / closes[i - 1]);
    if (!Number.isFinite(value)) return null;
    returns.push(value);
  }
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance);
}

function rsiState(rsi: number | null): Projection['rsiState'] {
  if (rsi == null) return 'unavailable';
  if (rsi <= 30) return 'oversold';
  if (rsi >= 70) return 'overbought';
  return 'neutral';
}

export function buildProjection(
  points: PricePoint[],
  options?: { historyDays?: number; horizonDays?: number; rsiPeriod?: number },
): Projection | null {
  const historyDays = options?.historyDays ?? 180;
  const horizonDays = options?.horizonDays ?? 90;
  const rsiPeriod = options?.rsiPeriod ?? 14;
  const ordered = [...points]
    .filter(point => Number.isFinite(point.time) && Number.isFinite(point.close) && point.close > 0)
    .sort((a, b) => a.time - b.time);
  if (ordered.length < 120 || historyDays < 2 || horizonDays < 1) return null;

  const closes = ordered.map(point => point.close);
  const trend = logTrend(closes);
  const dailySigma = realizedSigma(closes);
  if (!trend || dailySigma == null) return null;

  const strength = relativeStrength(closes, rsiPeriod);
  const start = Math.max(0, ordered.length - historyDays);
  const history = ordered.slice(start).map((point, offset) => {
    const index = start + offset;
    return {
      time: point.time,
      close: point.close,
      rsi: strength.rsi[index],
      rsLower: strength.lower[index],
      rsUpper: strength.upper[index],
    };
  });

  const last = ordered[ordered.length - 1];
  const forward: ForwardPoint[] = [];
  for (let day = 0; day <= horizonDays; day++) {
    const drift = trend.slope * day;
    const width = dailySigma * Math.sqrt(day);
    const mid = last.close * Math.exp(drift);
    forward.push({
      time: last.time + day * DAY,
      mid,
      low1: last.close * Math.exp(drift - width),
      high1: last.close * Math.exp(drift + width),
      low2: last.close * Math.exp(drift - 2 * width),
      high2: last.close * Math.exp(drift + 2 * width),
    });
  }

  const latest = history[history.length - 1];
  const horizon = forward[forward.length - 1];
  return {
    asOf: last.time,
    fitDays: ordered.length,
    historyDays: history.length,
    horizonDays,
    driftPerDay: trend.slope,
    dailySigma,
    trendAnnualized: Math.exp(trend.slope * 365.25) - 1,
    rsi: latest.rsi,
    rsiState: rsiState(latest.rsi),
    rsLower: latest.rsLower,
    rsUpper: latest.rsUpper,
    horizon: {
      mid: horizon.mid,
      low1: horizon.low1,
      high1: horizon.high1,
      low2: horizon.low2,
      high2: horizon.high2,
    },
    history,
    forward,
  };
}
