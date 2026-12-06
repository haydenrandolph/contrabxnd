import test from 'node:test';
import assert from 'node:assert/strict';
import { getBitcoinPrice } from '../price';

test('price fallback is marked stale and expires against the actual source timestamp', async t => {
  let now = Date.parse('2026-11-08T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  let fail = false;
  t.mock.method(globalThis, 'fetch', async () => fail ? new Response('', { status: 503 }) : Response.json({
    bitcoin: { usd: 100000, usd_24h_change: 1, usd_market_cap: 2e12, usd_24h_vol: 1e10, last_updated_at: now / 1000 },
  }));
  assert.equal((await getBitcoinPrice())?.stale, undefined);
  now += 60_000;
  fail = true;
  assert.equal((await getBitcoinPrice())?.stale, true);
  now += 5 * 60_000;
  assert.equal(await getBitcoinPrice(), null);
});

test('a live Coinbase ticker is used when CoinGecko is down', async t => {
  const now = Date.parse('2026-12-05T23:38:09Z');
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/ticker')) return Response.json({ price: '42752.4', time: '2026-12-05T23:38:09.520444592Z' });
    if (url.endsWith('/stats')) return Response.json({ open: '45429.12', volume: '10', last: '42752.4' });
    return new Response('', { status: 503 });
  });
  const result = await getBitcoinPrice();
  assert.equal(result?.stale, undefined);
  assert.equal(result?.data.price, 42752.4);
  assert.ok(Math.abs((result?.data.change24h ?? 0) - ((42752.4 - 45429.12) / 45429.12) * 100) < 1e-9);
  assert.equal(result?.data.volume24h, 42752.4 * 10);
});
