'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Projection } from '@/lib/chart/projection';

function fmtPrice(price: number): string {
  if (price >= 1000) return `$${Math.round(price).toLocaleString('en-US')}`;
  return `$${price.toFixed(0)}`;
}

function fmtPct(value: number): string {
  const pct = value * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%`;
}

function pathOf(points: Array<{ x: number; y: number }>): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
}

export default function ProjectionChart({ isLightMode }: { isLightMode: boolean }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [projection, setProjection] = useState<Projection | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => setSize({ width: frame.clientWidth, height: frame.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch('/api/projection', { signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json() as Projection;
        if (!controller.signal.aborted) setProjection(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };
    void load();
    return () => controller.abort();
  }, []);

  const ink = isLightMode ? '#0a0a0a' : '#e8e4dc';
  const muted = isLightMode ? '#8a8a8a' : '#6a6a6a';
  const grid = isLightMode ? '#e5e5e6' : '#1a1a1a';
  const width = size.width;
  const height = size.height;
  const ready = projection && width > 40 && height > 80;

  let chart: ReactNode = null;
  if (ready && projection) {
    const pad = { top: 58, right: 64, bottom: 22, left: 12 };
    const gap = 16;
    const priceBottom = Math.round(height * 0.72);
    const rsiTop = priceBottom + gap;
    const plotW = width - pad.left - pad.right;
    const priceH = priceBottom - pad.top;
    const rsiH = height - pad.bottom - rsiTop;
    const times = [
      projection.history[0]?.time ?? projection.asOf,
      projection.forward[projection.forward.length - 1]?.time ?? projection.asOf,
    ];
    const xAt = (time: number) => pad.left + ((time - times[0]) / (times[1] - times[0] || 1)) * plotW;
    const prices = [
      ...projection.history.map(point => point.close),
      ...projection.forward.flatMap(point => [point.low2, point.high2]),
    ];
    let min = Math.min(...prices);
    let max = Math.max(...prices);
    const span = max - min || max * 0.05;
    min -= span * 0.08;
    max += span * 0.08;
    const yAt = (price: number) => pad.top + ((max - price) / (max - min)) * priceH;
    const rsiAt = (value: number) => rsiTop + ((100 - value) / 100) * rsiH;
    const nowX = xAt(projection.asOf);

    const band = (key: 'low2' | 'high2' | 'low1' | 'high1' | 'mid') =>
      projection.forward.map(point => ({ x: xAt(point.time), y: yAt(point[key]) }));
    const cone = (low: 'low1' | 'low2', high: 'high1' | 'high2') => {
      const lower = band(low);
      const upper = band(high);
      return `${pathOf(lower)} ${pathOf([...upper].reverse()).replace('M', 'L')} Z`;
    };
    const closeLine = pathOf(projection.history.map(point => ({ x: xAt(point.time), y: yAt(point.close) })));
    const rsLine = (key: 'rsLower' | 'rsUpper') => pathOf(
      projection.history
        .filter(point => point[key] != null)
        .map(point => ({ x: xAt(point.time), y: yAt(point[key] as number) })),
    );
    const rsiLine = pathOf(
      projection.history
        .filter(point => point.rsi != null)
        .map(point => ({ x: xAt(point.time), y: rsiAt(point.rsi as number) })),
    );
    const ticks = [0, 0.5, 1].map(share => {
      const time = times[0] + (times[1] - times[0]) * share;
      const label = new Date(time * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      return { x: xAt(time), label };
    });

    chart = (
      <svg width={width} height={height} role="img" aria-label="Ninety day price path and relative strength bands" style={{ fontFamily: 'var(--cb-font-mono)' }}>
        <clipPath id="projection-price-clip">
          <rect x={pad.left} y={pad.top} width={plotW} height={priceH} />
        </clipPath>
        <rect x={pad.left} y={rsiTop} width={plotW} height={Math.max(rsiH, 0)} fill={isLightMode ? 'rgba(247,147,26,0.04)' : 'rgba(247,147,26,0.05)'} />
        {[30, 70].map(level => (
          <g key={level}>
            <line x1={pad.left} x2={pad.left + plotW} y1={rsiAt(level)} y2={rsiAt(level)} stroke={grid} />
            <text x={pad.left + plotW + 6} y={rsiAt(level) + 3} fill={muted} fontSize="9">{level}</text>
          </g>
        ))}
        <g clipPath="url(#projection-price-clip)">
          <path d={cone('low2', 'high2')} fill="rgba(247,147,26,0.10)" />
          <path d={cone('low1', 'high1')} fill="rgba(247,147,26,0.16)" />
          <path d={pathOf(band('mid'))} fill="none" stroke="#F7931A" strokeDasharray="4 3" strokeWidth="1.25" />
          <path d={rsLine('rsUpper')} fill="none" stroke={muted} strokeDasharray="2 3" />
          <path d={rsLine('rsLower')} fill="none" stroke={muted} strokeDasharray="2 3" />
          <path d={closeLine} fill="none" stroke={ink} strokeWidth="1.5" />
        </g>
        <path d={rsiLine} fill="none" stroke="#F7931A" strokeWidth="1.25" />
        <line x1={nowX} x2={nowX} y1={pad.top} y2={height - pad.bottom} stroke={muted} strokeDasharray="2 3" />
        {ticks.map(tick => (
          <text key={tick.label} x={tick.x} y={height - 6} fill={muted} fontSize="9" textAnchor={tick.x < 24 ? 'start' : tick.x > width - 24 ? 'end' : 'middle'}>
            {tick.label}
          </text>
        ))}
        <text x={width - pad.right + 6} y={yAt(projection.horizon.high2) + 3} fill={muted} fontSize="9">{fmtPrice(projection.horizon.high2)}</text>
        <text x={width - pad.right + 6} y={yAt(projection.horizon.mid) + 3} fill="#F7931A" fontSize="9">{fmtPrice(projection.horizon.mid)}</text>
        <text x={width - pad.right + 6} y={yAt(projection.horizon.low2) + 3} fill={muted} fontSize="9">{fmtPrice(projection.horizon.low2)}</text>
      </svg>
    );
  }

  const rsiLabel = projection?.rsi == null ? '—' : `${projection.rsi.toFixed(0)} ${projection.rsiState}`;

  return (
    <div ref={frameRef} className="projection-frame">
      <style jsx>{`
        .projection-frame {
          flex: 1;
          min-height: 0;
          position: relative;
          font-family: var(--cb-font-mono);
        }
        .projection-legend {
          position: absolute;
          top: 8px;
          left: 12px;
          right: 72px;
          display: flex;
          flex-wrap: wrap;
          gap: 6px 14px;
          font-size: 10px;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: ${muted};
          pointer-events: none;
        }
        .projection-legend strong { color: ${ink}; font-weight: 500; }
        .projection-status {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 10px;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: ${muted};
        }
      `}</style>
      {projection && (
        <div className="projection-legend">
          <span>90d mid <strong>{fmtPrice(projection.horizon.mid)}</strong></span>
          <span>1σ <strong>{fmtPrice(projection.horizon.low1)}–{fmtPrice(projection.horizon.high1)}</strong></span>
          <span>RSI <strong>{rsiLabel}</strong></span>
          {projection.rsLower != null && projection.rsUpper != null && (
            <span>RS band <strong>{fmtPrice(projection.rsLower)}–{fmtPrice(projection.rsUpper)}</strong></span>
          )}
          <span>trend <strong>{fmtPct(projection.trendAnnualized)}/yr</strong></span>
        </div>
      )}
      {chart}
      {!projection && <div className="projection-status">{failed ? 'Path unavailable' : 'Loading...'}</div>}
    </div>
  );
}
