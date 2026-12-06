import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProjection, priceForRsi, relativeStrength } from './projection';

test('a close that solves for RSI 70 and 30 reprints those readings', () => {
  const prev = 10_000;
  const average = 100;
  const upper = priceForRsi(prev, average, average, 14, 70);
  const lower = priceForRsi(prev, average, average, 14, 30);
  assert.ok(upper != null && lower != null);
  assert.ok(Math.abs(upper - (prev + 13 * average * (7 / 3 - 1))) < 1e-6);
  assert.ok(Math.abs(lower - (prev - 13 * average * (7 / 3 - 1))) < 1e-6);
  assert.ok(upper - prev === prev - lower);
});

test('relative strength saturates when every close is higher', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + i);
  const { rsi, upper, lower } = relativeStrength(closes, 14);
  assert.equal(rsi[14], 100);
  assert.equal(rsi[39], 100);
  assert.ok(upper[39] != null && lower[39] != null);
  assert.ok(upper[39]! > lower[39]!);
});

test('a pure exponential keeps the fitted daily drift and a collapsed cone', () => {
  const start = Date.parse('2024-01-01T00:00:00Z') / 1000;
  const points = Array.from({ length: 200 }, (_, i) => ({
    time: start + i * 86_400,
    close: 100 * Math.exp(0.001 * i),
  }));
  const projection = buildProjection(points, { historyDays: 30, horizonDays: 90 });
  assert.ok(projection);
  assert.equal(projection.forward[0].mid, points[points.length - 1].close);
  assert.equal(projection.forward[0].low2, projection.forward[0].high2);
  assert.ok(Math.abs(projection.driftPerDay - 0.001) < 1e-9);
  assert.ok(projection.dailySigma < 1e-9);
  assert.equal(projection.history.length, 30);
  assert.equal(projection.rsiState, 'overbought');
});

test('realized volatility opens the cone as the horizon lengthens', () => {
  const start = Date.parse('2024-01-01T00:00:00Z') / 1000;
  const points = Array.from({ length: 200 }, (_, i) => ({
    time: start + i * 86_400,
    close: 100 * Math.exp(0.001 * i + (i % 2 === 0 ? 0.02 : -0.02)),
  }));
  const projection = buildProjection(points, { horizonDays: 90 });
  assert.ok(projection);
  const early = projection.forward[10];
  const end = projection.horizon;
  assert.ok(end.high2 > end.high1 && end.high1 > end.mid && end.mid > end.low1 && end.low1 > end.low2);
  assert.ok(end.high1 - end.low1 > early.high1 - early.low1);
});

test('a short history does not invent a path', () => {
  assert.equal(buildProjection([{ time: 0, close: 1 }, { time: 86_400, close: 2 }]), null);
});
