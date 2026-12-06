import { NextResponse } from 'next/server';
import { fetchCandles } from '@/lib/chart/candles';
import { buildProjection } from '@/lib/chart/projection';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const candles = await fetchCandles('1d', 1460);
    const projection = buildProjection(candles.map(candle => ({ time: candle.time, close: candle.close })));
    if (!projection) return NextResponse.json({ error: 'Not enough daily history' }, { status: 502 });
    return NextResponse.json(projection);
  } catch (error) {
    console.error('Projection API error:', error);
    return NextResponse.json({ error: 'Failed to build projection' }, { status: 502 });
  }
}
