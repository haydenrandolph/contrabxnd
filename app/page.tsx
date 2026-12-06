'use client';

import { useState, useEffect, useEffectEvent, useCallback, useRef, useMemo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import SiteNav from '@/components/SiteNav';
import { PriceAlertModal, NewsTicker, NewsModal, BTCChart } from '@/components/dashboard';
import type { NewsItem } from '@/lib/news/types';

function unchanged<T>(previous: T, next: T): T {
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}

function useVisiblePolling(fetchData: (signal: AbortSignal) => Promise<void>, delay: number) {
  const poll = useEffectEvent(fetchData);
  useEffect(() => {
    let controller: AbortController | null = null;
    const run = async () => {
      if (document.hidden || controller) return;
      controller = new AbortController();
      try { await poll(controller.signal); } finally { controller = null; }
    };
    const onVisibility = () => { if (!document.hidden) void run(); };
    void run();
    const timer = setInterval(run, delay);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [delay]);
}

// Node cities for transaction route labels in the feed
const CITIES = [
  'New York', 'San Francisco', 'Los Angeles', 'Austin', 'Chicago', 'Miami',
  'Toronto', 'Vancouver', 'London', 'Paris', 'Amsterdam', 'Frankfurt',
  'Zurich', 'Berlin', 'Stockholm', 'Moscow', 'Tel Aviv', 'Dubai',
  'Johannesburg', 'Mumbai', 'Singapore', 'Hong Kong', 'Seoul', 'Tokyo',
  'Sydney', 'Melbourne', 'São Paulo', 'Buenos Aires',
];


interface Transaction {
  id: string;
  hash: string;
  amount: number;
  fromCity: string;
  toCity: string;
  timestamp: number;
  type: 'normal' | 'large' | 'whale';
}

interface Block {
  height: number;
  txCount: number;
  timestamp: number;
  hash: string;
}

interface NetworkData {
  price: number;
  change24h: number;
  marketCap: number;
  volume24h: number;
  blockHeight: number;
  hashRate: number;
  mempoolCount: number;
  priorityFee: number;
}

interface FearGreedData {
  value: number | null;
  label: string | null;
}

interface EtfFlowData {
  source: string;
  date: string | null;
  funds: Array<{ ticker: string; name: string; flow: number | null }>;
  netFlow: number | null;
}

interface SignalData {
  score: number;
  label: string;
  components: Record<string, { score: number; weight: number; detail: string }>;
}

interface FedWatchData {
  date: string | null;
  current_rate: number | null;
  next_meeting: { date: string; cut: number; hold: number; hike: number } | null;
}

interface LiquidityData {
  date: string | null;
  net_liquidity: number | null;
  momentum_13w: number | null;
  tga_trend: string | null;
  rrp_trend: string | null;
}

interface SlrData {
  date: string | null;
  policy_signal: number | null;
  policy_label: string | null;
  leverage_subindex: number | null;
}

interface PolymarketData {
  markets: Array<{ question: string; slug: string; yes: number; volume: number }>;
  avg_bull_prob: number | null;
  count: number;
}

interface HashrateData {
  current_hashrate_ehs: number;
  hash_ribbon: { state: string; ratio: number; recovery_signal: boolean };
  difficulty_adjustment: { estimated_change_percent: number; days_until: number };
  source: string;
}

interface OnchainData {
  pending: boolean;
  mvrv: number | null;
  mvrv_label: string | null;
  realized_price: number | null;
}

export default function TerminalPage() {
  const [networkData, setNetworkData] = useState<NetworkData>({
    price: 0, change24h: 0, marketCap: 0, volume24h: 0,
    blockHeight: 0, hashRate: 0, mempoolCount: 0, priorityFee: 0,
  });
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [recentBlocks, setRecentBlocks] = useState<Block[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<Block | null>(null);
  const [showAlertModal, setShowAlertModal] = useState(false);
  const [selectedNews, setSelectedNews] = useState<NewsItem | null>(null);

  const [fearGreed, setFearGreed] = useState<FearGreedData>({ value: null, label: null });
  const [etfFlows, setEtfFlows] = useState<EtfFlowData | null>(null);
  const [sidebarTab, setSidebarTab] = useState<'macro' | 'flows' | 'derivatives' | 'events' | 'ai'>('macro');
  const [calendarEvents, setCalendarEvents] = useState<Array<{
    date: string; type: string; title: string; detail: string;
    impact: number; impactLabel: string; daysUntil: number;
  }>>([]);
  const [derivativesData, setDerivativesData] = useState<{
    openInterest: { value: number | null; change24h: number | null };
    fundingRate: { value: number | null; predicted: number | null };
    liquidations24h: { long: number | null; short: number | null; total: number | null };
    longShortRatio: { ratio: number | null; longPct: number | null; shortPct: number | null };
    source: string;
  } | null>(null);
  const [signalData, setSignalData] = useState<SignalData | null>(null);
  const [fedwatchData, setFedwatchData] = useState<FedWatchData | null>(null);
  const [liquidityData, setLiquidityData] = useState<LiquidityData | null>(null);
  const [slrData, setSlrData] = useState<SlrData | null>(null);
  const [polymarketData, setPolymarketData] = useState<PolymarketData | null>(null);
  const [hashrateData, setHashrateData] = useState<HashrateData | null>(null);
  const [onchainData, setOnchainData] = useState<OnchainData | null>(null);
  const [briefData, setBriefData] = useState<{ date: string; headline: string; summary: string; sections: Array<{ title: string; body: string }> } | null>(null);
  const [briefExpanded, setBriefExpanded] = useState(false);
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string; context?: boolean }>>([]);
  const [aiInput, setAiInput] = useState('');
  const [aiStreaming, setAiStreaming] = useState(false);
  const [aiRemaining, setAiRemaining] = useState<number | null>(null);
  const aiScrollRef = useRef<HTMLDivElement>(null);
  const aiRequestRef = useRef<AbortController | null>(null);
  const { isLightMode } = useTheme();
  const wsRef = useRef<WebSocket | null>(null);
  const seenTxIds = useRef<Set<string>>(new Set());


  const feedItems = useMemo(() => {
    const items: Array<{
      id: string;
      kind: 'tx' | 'block';
      timestamp: number;
      tx?: Transaction;
      block?: Block;
    }> = [];
    transactions.forEach(tx => items.push({ id: tx.id, kind: 'tx', timestamp: tx.timestamp, tx }));
    recentBlocks.forEach(block => items.push({ id: `blk-${block.height}`, kind: 'block', timestamp: block.timestamp * 1000, block }));
    return items.sort((a, b) => b.timestamp - a.timestamp).slice(0, 40);
  }, [transactions, recentBlocks]);

  // ── Data fetching ──

  const fetchPriceData = useCallback(async (signal: AbortSignal) => {
    try {
      const res = await fetch('/api/price', { signal });
      if (!res.ok) throw new Error('fail');
      const data = await res.json();
      if (data.price && !signal.aborted) {
        setNetworkData(prev => unchanged(prev, {
          ...prev, price: data.price, change24h: data.change24h ?? 0,
          marketCap: data.marketCap ?? 0, volume24h: data.volume24h ?? 0,
        }));
      }
    } catch { /* retry next interval */ }
  }, []);

  const fetchNetworkData = useCallback(async (signal: AbortSignal) => {
    try {
      const [blocksRes, mempoolRes, feesRes, hashRateRes] = await Promise.all([
        fetch('/api/node/v1/blocks', { signal }).catch(() => null),
        fetch('/api/node/mempool', { signal }).catch(() => null),
        fetch('/api/node/v1/fees/recommended', { signal }).catch(() => null),
        fetch('/api/node/v1/mining/hashrate/3d', { signal }).catch(() => null),
      ]);
      if (blocksRes?.ok) {
        const blocks = await blocksRes.json();
        if (blocks?.length > 0 && !signal.aborted) {
          setNetworkData(prev => unchanged(prev, { ...prev, blockHeight: blocks[0].height }));
          setRecentBlocks(prev => unchanged(prev, blocks.slice(0, 6).map((b: { height: number; tx_count: number; timestamp: number; id: string }) => ({
            height: b.height, txCount: b.tx_count, timestamp: b.timestamp, hash: b.id,
          }))));
        }
      }
      if (mempoolRes?.ok) { const m = await mempoolRes.json(); if (m && !signal.aborted) setNetworkData(prev => unchanged(prev, { ...prev, mempoolCount: m.count ?? 0 })); }
      if (feesRes?.ok) { const f = await feesRes.json(); if (f && !signal.aborted) setNetworkData(prev => unchanged(prev, { ...prev, priorityFee: f.fastestFee ?? 0 })); }
      if (hashRateRes?.ok) { const h = await hashRateRes.json(); if (h?.currentHashrate && !signal.aborted) setNetworkData(prev => unchanged(prev, { ...prev, hashRate: h.currentHashrate / 1e18 })); }
    } catch { /* retry next interval */ }
  }, []);

  const processTransaction = useCallback((txData: { txid: string; value: number }) => {
    const fromIdx = Math.floor(Math.random() * CITIES.length);
    let toIdx = Math.floor(Math.random() * CITIES.length);
    while (toIdx === fromIdx) toIdx = Math.floor(Math.random() * CITIES.length);
    const amount = txData.value / 100000000;
    let type: 'normal' | 'large' | 'whale';
    if (amount < 1) type = 'normal'; else if (amount < 10) type = 'large'; else type = 'whale';
    const txId = txData.txid.slice(0, 9);
    setTransactions(prev => [{
      id: txId, hash: txData.txid, amount,
      fromCity: CITIES[fromIdx], toCity: CITIES[toIdx],
      timestamp: Date.now(), type,
    }, ...prev.slice(0, 29)]);
  }, []);

  // ── Effects ──

  useVisiblePolling(fetchPriceData, 30000);
  useVisiblePolling(fetchNetworkData, 15000);

  useVisiblePolling(async (signal) => {
    const fetchFG = async () => {
      try {
        const res = await fetch('/api/fear-greed', { signal });
        if (res.ok) { const d = await res.json(); if (d.value !== null && !signal.aborted) setFearGreed(prev => unchanged(prev, d)); }
      } catch { /* silent */ }
    };
    await fetchFG();
  }, 5 * 60 * 1000);

  useVisiblePolling(async (signal) => {
    const fetchETF = async () => {
      try {
        const res = await fetch('/api/etf-flows', { signal });
        if (res.ok) { const data = await res.json(); if (!signal.aborted) setEtfFlows(prev => unchanged(prev, data)); }
      } catch { /* silent */ }
    };
    await fetchETF();
  }, 5 * 60 * 1000);

  useVisiblePolling(async (signal) => {
    const fetchMacro = async () => {
      const fetches = [
        fetch('/api/signal', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/fedwatch', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/liquidity', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/slr', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/polymarket', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/brief', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/hashrate', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/onchain', { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
      ];
      const [sig, fed, liq, slr, poly, brief, hash, onchain] = await Promise.all(fetches);
      if (signal.aborted) return;
      if (sig && typeof sig.score === 'number') setSignalData(prev => unchanged(prev, sig));
      if (fed) setFedwatchData(prev => unchanged(prev, fed));
      if (liq) setLiquidityData(prev => unchanged(prev, liq));
      if (slr) setSlrData(prev => unchanged(prev, slr));
      if (poly) setPolymarketData(prev => unchanged(prev, poly));
      if (brief?.brief) setBriefData(prev => unchanged(prev, brief.brief));
      if (hash?.hash_ribbon) setHashrateData(prev => unchanged(prev, hash));
      if (onchain && !onchain.pending) setOnchainData(prev => unchanged(prev, onchain));
    };
    await fetchMacro();
  }, 5 * 60 * 1000);

  useVisiblePolling(async (signal) => {
    const fetchDerivatives = async () => {
      try {
        const res = await fetch('/api/derivatives', { signal });
        if (res.ok) { const data = await res.json(); if (!signal.aborted) setDerivativesData(prev => unchanged(prev, data)); }
      } catch { /* silent */ }
    };
    await fetchDerivatives();
  }, 5 * 60 * 1000);

  useVisiblePolling(async (signal) => {
    const fetchCalendar = async () => {
      try {
        const res = await fetch('/api/calendar', { signal });
        if (res.ok) {
          const data = await res.json();
          if (data.events && !signal.aborted) setCalendarEvents(prev => unchanged(prev, data.events));
        }
      } catch { /* silent */ }
    };
    await fetchCalendar();
  }, 30 * 60 * 1000);

  // WebSocket
  useEffect(() => {
    let disposed = false;
    let txPoll: ReturnType<typeof setInterval> | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    const controller = new AbortController();
    const txTimers = new Set<ReturnType<typeof setTimeout>>();
    const fetchRecentTransactions = async () => {
      if (disposed || document.hidden || pending) return;
      pending = true;
      try {
        const res = await fetch('/api/node/mempool/recent', { signal: controller.signal });
        if (!res.ok) return;
        const txs: Array<{ txid: string; value: number }> = await res.json();
        if (disposed) return;
        let count = 0;
        for (const tx of txs) {
          if (!seenTxIds.current.has(tx.txid) && count < 5) {
            seenTxIds.current.add(tx.txid);
            const timer = setTimeout(() => {
              txTimers.delete(timer);
              if (!disposed && !document.hidden) processTransaction(tx);
            }, count++ * 400);
            txTimers.add(timer);
          }
        }
        if (seenTxIds.current.size > 500) seenTxIds.current = new Set(Array.from(seenTxIds.current).slice(-250));
      } catch { /* retry next poll */ } finally { pending = false; }
    };
    const startPolling = () => {
      clearInterval(txPoll);
      void fetchRecentTransactions();
      txPoll = setInterval(fetchRecentTransactions, 2000);
    };
    const connect = () => {
      if (disposed) return;
      try {
        const ws = new WebSocket(process.env.NEXT_PUBLIC_NODE_MEMPOOL_WS_URL || 'wss://mempool.space/api/v1/ws');
        wsRef.current = ws;
        ws.onopen = () => {
          if (disposed) return;
          setWsConnected(true);
          ws.send(JSON.stringify({ action: 'want', data: ['blocks', 'stats', 'mempool-blocks'] }));
          startPolling();
        };
        ws.onmessage = (e) => {
          if (disposed) return;
          try {
            const d = JSON.parse(e.data);
            if (d.block) { setNetworkData(prev => unchanged(prev, { ...prev, blockHeight: d.block.height ?? prev.blockHeight })); void fetchRecentTransactions(); }
            if (d.mempoolInfo) setNetworkData(prev => unchanged(prev, { ...prev, mempoolCount: d.mempoolInfo.size ?? prev.mempoolCount }));
            if (d.fees) setNetworkData(prev => unchanged(prev, { ...prev, priorityFee: d.fees.fastestFee ?? prev.priorityFee }));
          } catch { /* ignore */ }
        };
        ws.onclose = () => {
          if (disposed) return;
          setWsConnected(false);
          startPolling();
          reconnectTimer = setTimeout(connect, 3000);
        };
        ws.onerror = () => ws.close();
      } catch {
        setWsConnected(false);
        startPolling();
        reconnectTimer = setTimeout(connect, 3000);
      }
    };
    connect();
    return () => {
      disposed = true;
      controller.abort();
      clearInterval(txPoll);
      clearTimeout(reconnectTimer);
      txTimers.forEach(clearTimeout);
      const ws = wsRef.current;
      if (ws) { ws.onopen = null; ws.onmessage = null; ws.onclose = null; ws.onerror = null; ws.close(); }
      wsRef.current = null;
    };
  }, [processTransaction]);

  // ── Helpers ──

  useEffect(() => () => aiRequestRef.current?.abort(), []);

  const fmtNum = (n: number, d = 2) => {
    if (n >= 1e12) return (n / 1e12).toFixed(d) + 'T';
    if (n >= 1e9) return (n / 1e9).toFixed(d) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(d) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(d) + 'K';
    return n.toFixed(d);
  };

  const fmtPrice = (p: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(p);

  const fmtAgo = (ms: number) => {
    const s = Math.floor((Date.now() - ms) / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    return `${Math.floor(m / 60)}h`;
  };

  const fmtFlow = (flow: number) => {
    const abs = Math.abs(flow);
    const v = abs >= 1e9 ? `$${(abs / 1e9).toFixed(1)}B` : abs >= 1e6 ? `$${(abs / 1e6).toFixed(1)}M` : `$${abs.toFixed(0)}`;
    return flow >= 0 ? `+${v}` : `-${v}`;
  };

  const skel = (w: string) => <span className="skeleton" style={{ width: w, height: '1em', display: 'inline-block' }} />;

  const fmtTrillion = (millions: number | null | undefined) => {
    if (millions == null) return '—';
    const abs = Math.abs(millions);
    if (abs >= 1e6) return `$${(millions / 1e6).toFixed(1)}T`;
    if (abs >= 1e3) return `$${(millions / 1e3).toFixed(0)}B`;
    return `$${millions.toFixed(0)}M`;
  };

  const scoreLabel = (score: number): 'BUY' | 'HOLD' | 'SELL' => {
    if (score >= 20) return 'BUY';
    if (score <= -20) return 'SELL';
    return 'HOLD';
  };

  const scoreBarWidth = (score: number): number => ((score + 100) / 200) * 100;

  const sendAiMessage = useCallback(async () => {
    const text = aiInput.trim();
    if (!text || text.length > 500 || aiStreaming || aiRequestRef.current) return;
    const controller = new AbortController();
    aiRequestRef.current = controller;
    const userMsg = { role: 'user' as const, content: text, context: false };
    const history = [...aiMessages, userMsg];
    // Retain complete successful exchanges so the window always starts with a user.
    const conversation = aiMessages.flatMap((message, index) => {
      const reply = aiMessages[index + 1];
      return message.role === 'user' && message.context !== false && message.content.trim() &&
        message.content.trim().length <= 500 && reply?.role === 'assistant' &&
        reply.context !== false && reply.content.trim()
        ? [{ role: message.role, content: message.content.trim() }, { role: reply.role, content: reply.content.trim().slice(0, 4000) }]
        : [];
    }).slice(-8);
    conversation.push({ role: 'user', content: text });
    setAiMessages(history);
    setAiInput('');
    setAiStreaming(true);

    try {
      const res = await fetch('/api/ai/analyst', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: conversation, _hp: '' }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' }));
        if (controller.signal.aborted) return;
        if (res.status === 429) setAiRemaining(0);
        setAiMessages([...history, { role: 'assistant', content: err.error || 'Something went wrong.', context: false }]);
        setAiStreaming(false);
        return;
      }

      if (controller.signal.aborted) return;
      const reader = res.body?.getReader();
      if (!reader) throw new Error('Empty response');
      const decoder = new TextDecoder();
      let accumulated = '';
      let buffer = '';
      let finished = false;

      setAiMessages([...history, { role: 'assistant', content: '', context: false }]);

      try {
        while (!finished && !controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (controller.signal.aborted) break;
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? '';
          if (done && buffer.trim()) { frames.push(buffer); buffer = ''; }
          for (const frame of frames) {
            const payload = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
            if (!payload) continue;
            if (payload === '[DONE]') { finished = true; break; }
            const parsed = JSON.parse(payload);
            if (parsed.error || parsed.type === 'error') throw new Error(parsed.error || 'Stream failed');
            if (parsed.text) {
              accumulated += parsed.text;
              setAiMessages(prev => {
                if (controller.signal.aborted) return prev;
                const updated = [...prev];
                updated[updated.length - 1] = { role: 'assistant', content: accumulated, context: false };
                return updated;
              });
            }
            if (parsed.remaining !== undefined) {
              setAiRemaining(parsed.remaining);
            }
          }
          if (done) break;
        }
        if (!finished && !controller.signal.aborted) throw new Error('Connection ended before the response completed. Try again.');
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (!controller.signal.aborted) {
        setAiMessages(prev => prev.map((message, index) => index >= history.length - 1 ? { ...message, context: true } : message));
        aiScrollRef.current?.scrollTo({ top: aiScrollRef.current.scrollHeight, behavior: 'smooth' });
      }
    } catch (error) {
      if (!controller.signal.aborted) setAiMessages(prev => [...prev, { role: 'assistant', content: error instanceof Error ? error.message : 'Connection error. Try again.', context: false }]);
    } finally {
      if (aiRequestRef.current === controller) aiRequestRef.current = null;
      if (!controller.signal.aborted) setAiStreaming(false);
    }
  }, [aiInput, aiMessages, aiStreaming]);

  return (
    <>
      <style jsx global>{`


        .terminal {
          background: var(--cb-bg);
          color: var(--cb-text);
          font-family: var(--cb-font-mono);
          font-size: 13px;
          height: 100vh;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }

        .terminal-content {
          flex: 1;
          display: flex;
          flex-direction: column;
          padding-top: 48px;
          min-height: 0;
        }

        .terminal-body {
          flex: 1;
          display: flex;
          min-height: 0;
        }

        /* ── Chart ── */

        .chart-panel {
          flex: 1;
          position: relative;
          min-width: 0;
          overflow: hidden;
        }


        /* ── Sidebar ── */

        .terminal-sidebar {
          width: 360px;
          border-left: 1px solid var(--cb-border);
          display: flex;
          flex-direction: column;
          overflow-y: auto;
          background: var(--cb-bg);
        }

        .terminal-sidebar::-webkit-scrollbar { width: 4px; }
        .terminal-sidebar::-webkit-scrollbar-track { background: transparent; }
        .terminal-sidebar::-webkit-scrollbar-thumb { background: var(--cb-border); border-radius: var(--cb-radius); }

        .sidebar-section {
          border-bottom: 1px solid var(--cb-border);
        }

        .sidebar-section-title {
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          padding: 12px 24px;
          border-bottom: 1px solid var(--cb-border);
        }

        /* Price */

        .sidebar-price { padding: 24px; }

        .price-pair {
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          margin-bottom: 8px;
        }

        .price-row {
          display: flex;
          align-items: baseline;
          gap: 12px;
        }

        .price-value {
          font-size: 1.75rem;
          font-weight: 700;
          color: var(--cb-text);
          line-height: 1;
        }

        .price-change { font-size: 13px; font-weight: 600; }
        .price-change.positive { color: #22c55e; }
        .price-change.negative { color: #ef4444; }

        .alert-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          margin-top: 16px;
          padding: 8px 16px;
          background: transparent;
          border: 1px solid var(--cb-border);
          border-radius: var(--cb-radius);
          color: var(--cb-text-muted);
          font-family: var(--cb-font-mono);
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          cursor: pointer;
          transition: border-color 0.15s ease, color 0.15s ease;
        }

        .alert-btn:hover { border-color: var(--cb-accent); color: var(--cb-accent); }
        .alert-btn svg { width: 12px; height: 12px; }

        /* Metrics */

        .metrics-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1px;
          background: var(--cb-border);
        }

        .metric-cell {
          background: var(--cb-bg);
          padding: 12px 16px;
        }

        .metric-label {
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          margin-bottom: 4px;
        }

        .metric-value {
          font-size: 14px;
          font-weight: 700;
          color: var(--cb-text);
          font-variant-numeric: tabular-nums;
        }

        /* Sentiment */

        .sentiment-content { padding: 16px 24px; }

        .fg-row {
          display: flex;
          align-items: baseline;
          gap: 12px;
          margin-bottom: 10px;
        }

        .fg-value { font-size: 1.5rem; font-weight: 700; color: var(--cb-accent); line-height: 1; }
        .fg-label { font-size: 12px; color: var(--cb-text-muted); text-transform: uppercase; letter-spacing: 0.08em; }

        .fg-bar { width: 100%; height: 4px; background: var(--cb-surface); border-radius: var(--cb-radius); overflow: hidden; }
        .fg-bar-fill { height: 100%; background: var(--cb-accent); border-radius: var(--cb-radius); transition: width 0.6s ease; }
        .fg-unavailable { font-size: 11px; color: var(--cb-text-muted); font-style: italic; }

        /* Polymarket */
        .poly-markets { display: flex; flex-direction: column; gap: 0; width: 100%; }
        .poly-market-row { display: flex; justify-content: space-between; align-items: baseline; padding: 3px 0; }
        .poly-q { font-size: 10px; color: var(--cb-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; margin-right: 8px; }
        .poly-yes { font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--cb-text); }

        /* ETF Flows */

        .etf-content { padding: 0; }

        .etf-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 10px 24px;
          border-bottom: 1px solid var(--cb-border);
        }

        .etf-row:last-child { border-bottom: none; }
        .etf-row.net-row { background: var(--cb-surface); }

        .etf-ticker { font-size: 12px; font-weight: 700; color: var(--cb-text); min-width: 50px; }
        .etf-name { flex: 1; font-size: 10px; color: var(--cb-text-muted); margin-left: 12px; }
        .etf-flow { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
        .etf-flow.positive { color: #22c55e; }
        .etf-flow.negative { color: #ef4444; }
        .etf-flow.unavailable { color: var(--cb-text-muted); font-weight: 400; font-style: italic; }

        .etf-setup-note {
          padding: 16px 24px;
          font-size: 10px;
          color: var(--cb-text-muted);
          line-height: 1.6;
        }

        /* Score */

        .score-section { padding: 16px 24px; }

        .score-header {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          margin-bottom: 4px;
        }

        .score-label-title {
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
        }

        .score-number {
          font-size: 24px;
          font-weight: 700;
          color: var(--cb-text);
          font-variant-numeric: tabular-nums;
          line-height: 1;
        }

        .score-bar {
          width: 100%;
          height: 4px;
          background: var(--cb-surface);
          border-radius: var(--cb-radius);
          overflow: hidden;
          margin-top: 8px;
          margin-bottom: 8px;
        }

        .score-bar-fill {
          height: 100%;
          background: var(--cb-accent);
          border-radius: var(--cb-radius);
          transition: width 0.6s ease;
        }

        .score-signal-label {
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          text-align: right;
        }

        .score-buy { color: var(--cb-positive); }
        .score-sell { color: var(--cb-negative); }
        .score-hold { color: var(--cb-text-muted); }

        .score-calibrating {
          font-size: 11px;
          color: var(--cb-text-muted);
          font-style: italic;
        }

        /* Brief */

        .brief-card {
          border-bottom: 1px solid var(--cb-border);
        }

        .brief-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 12px 24px;
          cursor: pointer;
          transition: background 0.15s ease;
        }

        .brief-header:hover {
          background: var(--cb-surface);
        }

        .brief-header-left {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }

        .brief-tag {
          font-size: 8px;
          font-weight: 700;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--cb-bg);
          background: var(--cb-accent);
          padding: 2px 6px;
          border-radius: var(--cb-radius);
          flex-shrink: 0;
        }

        .brief-headline {
          font-size: 11px;
          color: var(--cb-text);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          min-width: 0;
        }

        .brief-chevron {
          color: var(--cb-text-muted);
          flex-shrink: 0;
          transition: transform 0.2s ease;
        }

        .brief-chevron.open {
          transform: rotate(180deg);
        }

        .brief-body {
          padding: 0 24px 16px;
        }

        .brief-summary {
          font-size: 12px;
          line-height: 1.6;
          color: var(--cb-text-muted);
          margin-bottom: 12px;
        }

        .brief-section {
          padding: 8px 0;
          border-top: 1px solid var(--cb-border);
        }

        .brief-section-title {
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          margin-bottom: 4px;
        }

        .brief-section-body {
          font-size: 11px;
          line-height: 1.6;
          color: var(--cb-text);
        }

        .brief-date {
          font-size: 9px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          margin-top: 8px;
        }

        /* Tab bar */

        .sidebar-tabs {
          display: flex;
          border-bottom: 1px solid var(--cb-border);
        }

        .sidebar-tab-btn {
          flex: 1;
          font-family: var(--cb-font-mono);
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          padding: 12px 0;
          background: transparent;
          border: none;
          border-bottom: 1px solid transparent;
          color: var(--cb-text-muted);
          cursor: pointer;
          transition: color 0.15s ease, border-color 0.15s ease;
          min-height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .sidebar-tab-btn:hover {
          color: var(--cb-text);
        }

        .sidebar-tab-btn.active {
          color: var(--cb-accent);
          border-bottom-color: var(--cb-accent);
        }

        .tab-content {
          min-height: 0;
          flex: 1;
          display: flex;
          flex-direction: column;
        }

        /* Macro rows */

        .macro-row {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          padding: 10px 24px;
          border-bottom: 1px solid var(--cb-border);
        }

        .macro-row:last-child { border-bottom: none; }

        .macro-label {
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          flex-shrink: 0;
        }

        .tip-wrap {
          position: relative;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          cursor: help;
        }

        .tip-icon {
          width: 12px;
          height: 12px;
          border-radius: 50%;
          border: 1px solid var(--cb-border);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 8px;
          color: var(--cb-text-muted);
          flex-shrink: 0;
          opacity: 0.5;
          transition: opacity 0.15s ease;
        }

        .tip-wrap:hover .tip-icon {
          opacity: 1;
          border-color: var(--cb-accent);
          color: var(--cb-accent);
        }

        .tip-bubble {
          display: none;
          position: absolute;
          top: calc(100% + 8px);
          left: 0;
          width: 220px;
          padding: 10px 12px;
          background: var(--cb-surface);
          border: 1px solid var(--cb-border);
          border-radius: var(--cb-radius);
          font-family: var(--cb-font-mono);
          font-size: 10px;
          line-height: 1.6;
          letter-spacing: 0;
          text-transform: none;
          color: var(--cb-text);
          z-index: 50;
          pointer-events: none;
        }

        .tip-wrap:hover .tip-bubble {
          display: block;
        }

        .tip-wrap.tip-up .tip-bubble {
          top: auto;
          bottom: calc(100% + 8px);
        }

        .macro-value-group {
          display: flex;
          align-items: baseline;
          gap: 8px;
          text-align: right;
        }

        .macro-value {
          font-size: 13px;
          font-variant-numeric: tabular-nums;
          color: var(--cb-text);
        }

        .macro-detail {
          font-size: 10px;
          color: var(--cb-text-muted);
        }

        .macro-detail.positive { color: #22c55e; }
        .macro-detail.negative { color: #ef4444; }

        /* Feed */

        .sidebar-feed {
          flex: 1;
          overflow-y: auto;
          min-height: 0;
        }

        .sidebar-feed::-webkit-scrollbar { width: 4px; }
        .sidebar-feed::-webkit-scrollbar-track { background: transparent; }
        .sidebar-feed::-webkit-scrollbar-thumb { background: var(--cb-border); border-radius: var(--cb-radius); }

        .feed-item {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          padding: 10px 24px;
          border-bottom: 1px solid var(--cb-border);
          cursor: pointer;
          transition: background 0.1s ease;
        }

        .feed-item:hover { background: var(--cb-surface); }

        .feed-badge {
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          min-width: 28px;
          padding: 2px 0;
          color: var(--cb-text-muted);
        }

        .feed-badge.block { color: var(--cb-accent); }
        .feed-badge.whale { color: var(--cb-accent); }

        .feed-body { flex: 1; min-width: 0; }
        .feed-primary { font-size: 12px; color: var(--cb-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .feed-secondary { font-size: 10px; color: var(--cb-text-muted); margin-top: 2px; }
        .feed-time { font-size: 10px; color: var(--cb-text-muted); white-space: nowrap; padding-top: 2px; }

        .feed-empty {
          padding: 24px;
          text-align: center;
          color: var(--cb-text-muted);
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }

        /* ── AI Chat ── */

        .ai-chat {
          display: flex;
          flex-direction: column;
          height: 100%;
          min-height: 0;
        }

        .ai-messages {
          flex: 1;
          overflow-y: auto;
          padding: 16px 24px;
          display: flex;
          flex-direction: column;
          gap: 16px;
        }

        .ai-messages::-webkit-scrollbar { width: 4px; }
        .ai-messages::-webkit-scrollbar-track { background: transparent; }
        .ai-messages::-webkit-scrollbar-thumb { background: var(--cb-border); border-radius: var(--cb-radius); }

        .ai-welcome {
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          padding: 24px 0;
          gap: 12px;
        }

        .ai-welcome-title {
          font-family: var(--cb-font-display);
          font-size: 1.3rem;
          color: var(--cb-text);
        }

        .ai-welcome-desc {
          font-size: 11px;
          color: var(--cb-text-muted);
          line-height: 1.5;
          max-width: 280px;
        }

        .ai-suggestions {
          display: flex;
          flex-direction: column;
          gap: 6px;
          width: 100%;
          margin-top: 8px;
        }

        .ai-suggestion {
          background: var(--cb-surface);
          border: 1px solid var(--cb-border);
          border-radius: var(--cb-radius);
          padding: 8px 12px;
          font-family: var(--cb-font-mono);
          font-size: 10px;
          color: var(--cb-text-muted);
          text-align: left;
          cursor: pointer;
          transition: border-color 0.15s ease, color 0.15s ease;
        }

        .ai-suggestion:hover {
          border-color: var(--cb-accent);
          color: var(--cb-text);
        }

        .ai-msg {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }

        .ai-msg-label {
          font-size: 9px;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
        }

        .ai-msg-user .ai-msg-label {
          color: var(--cb-accent);
        }

        .ai-msg-content {
          font-size: 12px;
          line-height: 1.6;
          color: var(--cb-text);
          white-space: pre-wrap;
          word-break: break-word;
        }

        .ai-msg-user .ai-msg-content {
          color: var(--cb-text-muted);
        }

        .ai-cursor {
          display: inline-block;
          width: 6px;
          height: 12px;
          background: var(--cb-accent);
          margin-left: 2px;
          animation: aiCursorBlink 0.8s step-end infinite;
          vertical-align: text-bottom;
        }

        @keyframes aiCursorBlink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0; }
        }

        .ai-remaining {
          padding: 6px 16px;
          font-size: 9px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          text-align: center;
          border-top: 1px solid var(--cb-border);
        }

        .ai-input-bar {
          display: flex;
          gap: 0;
          border-top: 1px solid var(--cb-border);
          flex-shrink: 0;
        }

        .ai-input {
          flex: 1;
          background: var(--cb-bg);
          border: none;
          padding: 12px 16px;
          font-family: var(--cb-font-mono);
          font-size: 12px;
          color: var(--cb-text);
          outline: none;
        }

        .ai-input::placeholder {
          color: var(--cb-text-muted);
        }

        .ai-send-btn {
          background: var(--cb-accent);
          border: none;
          color: #fff;
          padding: 12px 16px;
          font-family: var(--cb-font-mono);
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: opacity 0.15s ease;
          letter-spacing: 0.05em;
        }

        .ai-send-btn:hover:not(:disabled) {
          opacity: 0.88;
        }

        .ai-send-btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }

        /* ── Status bar ── */

        .terminal-status {
          height: 32px;
          border-top: 1px solid var(--cb-border);
          display: flex;
          align-items: center;
          padding: 0 24px;
          gap: 24px;
          font-size: 10px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--cb-text-muted);
          background: var(--cb-surface);
          flex-shrink: 0;
        }

        .status-live { display: flex; align-items: center; gap: 6px; }

        .status-dot {
          width: 6px; height: 6px; border-radius: 50%;
          animation: livePulse 2s ease infinite;
        }

        @keyframes livePulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }

        .status-sep { color: var(--cb-border); }

        /* ── Modals ── */

        .modal-overlay {
          position: fixed; inset: 0;
          background: rgba(0, 0, 0, 0.7);
          z-index: 200;
          display: flex; align-items: center; justify-content: center;
          padding: 24px;
        }

        .modal {
          background: var(--cb-bg);
          border: 1px solid var(--cb-border);
          border-radius: var(--cb-radius);
          width: 100%; max-width: 480px;
          overflow: hidden;
        }

        .modal-header {
          display: flex; align-items: center; justify-content: space-between;
          padding: 20px 24px;
          border-bottom: 1px solid var(--cb-border);
        }

        .modal-title { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--cb-text-muted); }

        .modal-close {
          background: none; border: none; color: var(--cb-text-muted);
          cursor: pointer; padding: 4px; display: flex;
          transition: color 0.15s ease;
        }

        .modal-close:hover { color: var(--cb-text); }
        .modal-close svg { width: 16px; height: 16px; }

        .modal-row {
          display: flex; justify-content: space-between; align-items: center;
          padding: 14px 24px; border-bottom: 1px solid var(--cb-border);
        }
        .modal-row:last-child { border-bottom: none; }

        .modal-label { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--cb-text-muted); }
        .modal-value { font-size: 13px; color: var(--cb-text); text-align: right; max-width: 60%; overflow: hidden; text-overflow: ellipsis; }
        .modal-value.highlight { color: var(--cb-accent); font-weight: 700; font-size: 18px; }
        .modal-value.hash { font-size: 11px; word-break: break-all; }

        .modal-route { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--cb-text); }
        .modal-route svg { width: 14px; height: 14px; stroke: var(--cb-accent); }

        .modal-footer { padding: 20px 24px; border-top: 1px solid var(--cb-border); }

        .modal-link {
          display: flex; align-items: center; justify-content: center; gap: 8px;
          width: 100%; padding: 12px 24px;
          background: transparent; border: 1px solid var(--cb-border); border-radius: var(--cb-radius);
          color: var(--cb-text); font-family: var(--cb-font-mono);
          font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase;
          text-decoration: none; cursor: pointer; transition: all 0.15s ease;
        }

        .modal-link:hover { background: var(--cb-accent); border-color: var(--cb-accent); color: #fff; }

        /* ── Util ── */

        .skeleton { background: var(--cb-surface); border-radius: var(--cb-radius); animation: shimmer 1.5s ease-in-out infinite; }
        @keyframes shimmer { 0%, 100% { opacity: 0.5; } 50% { opacity: 1; } }

        /* ── Mobile ── */

        @media (max-width: 1024px) {
          .terminal { height: auto; min-height: 100vh; min-height: 100dvh; overflow: visible; }
          .terminal-content { min-height: 0; }
          .terminal-body { flex-direction: column; }
          .chart-panel { height: 40vh; min-height: 250px; flex: none; }
          .terminal-sidebar { width: 100%; border-left: none; border-top: 1px solid var(--cb-border); flex: none; }
          .tab-content { min-height: auto; }
          .sidebar-feed { max-height: 300px; }
        }

        @media (max-width: 768px) {
          .terminal-status { padding: 0 12px; gap: 8px; font-size: 9px; overflow-x: auto; white-space: nowrap; -webkit-overflow-scrolling: touch; }
          .terminal-status::-webkit-scrollbar { display: none; }
          .sidebar-price { padding: 16px; }
          .price-value { font-size: 1.5rem; }
          .feed-item { padding: 10px 16px; }
          .metric-cell { padding: 10px 12px; }
          .chart-pair-btn { padding: 10px 12px; font-size: 9px; min-height: 44px; }
          .alert-btn { min-height: 44px; padding: 10px 16px; }
          .macro-row { padding: 10px 16px; }
          .etf-row { padding: 10px 16px; }
          .score-section { padding: 14px 16px; }
          .sentiment-content { padding: 14px 16px; }
          .sidebar-section-title { padding: 10px 16px; }
          .ai-messages { padding: 12px 16px; }
          .brief-header { padding: 10px 16px; }
          .brief-body { padding: 0 16px 12px; }
          .ai-input { font-size: 16px; padding: 14px 16px; }
          .ai-send-btn { padding: 14px 16px; min-height: 48px; }
          .modal-header { padding: 16px; }
          .modal-row { padding: 12px 16px; }
          .modal-footer { padding: 16px; }
        }

        @media (max-width: 480px) {
          .chart-panel { height: 35vh; min-height: 200px; }
          .chart-pairs { overflow-x: auto; -webkit-overflow-scrolling: touch; }
          .chart-pairs::-webkit-scrollbar { display: none; }
          .chart-pair-btn { white-space: nowrap; flex-shrink: 0; }
          .price-value { font-size: 1.35rem; }
          .sidebar-price { padding: 12px 16px; }
          .macro-label { font-size: 9px; }
          .macro-value { font-size: 12px; }
          .macro-detail { font-size: 9px; }
          .score-number { font-size: 20px; }
          .metric-label { font-size: 9px; }
          .metric-value { font-size: 12px; }
          .etf-ticker { font-size: 11px; }
          .etf-flow { font-size: 11px; }
          .etf-name { display: none; }
          .feed-badge { font-size: 8px; }
          .feed-primary { font-size: 11px; }
          .feed-secondary { font-size: 9px; }
          .feed-time { font-size: 9px; }
          .ai-welcome-title { font-size: 1.1rem; }
          .ai-suggestion { padding: 10px 12px; min-height: 44px; display: flex; align-items: center; }
          .modal { margin: 0 8px; }
          .modal-overlay { padding: 16px; }
        }
      `}</style>

      <div className="terminal">
        <SiteNav activePath="/" liveIndicator={{ connected: wsConnected }} />

        <div className="terminal-content">
          <NewsTicker onItemClick={(item) => setSelectedNews(item)} isLightMode={isLightMode} />

          <div className="terminal-body">
            {/* ── Chart ── */}
            <div className="chart-panel">
              <BTCChart isLightMode={isLightMode} onPriceTick={(p) => setNetworkData(prev => prev.price === p ? prev : { ...prev, price: p })} />
            </div>

            {/* ── Sidebar ── */}
            <div className="terminal-sidebar">
              {/* 1. Price (unchanged) */}
              <div className="sidebar-section">
                <div className="sidebar-price">
                  <div className="price-pair">BTC / USD</div>
                  <div className="price-row">
                    {networkData.price === 0 ? skel('160px') : (
                      <>
                        <span className="price-value">{fmtPrice(networkData.price)}</span>
                        <span className={`price-change ${networkData.change24h >= 0 ? 'positive' : 'negative'}`}>
                          {networkData.change24h >= 0 ? '+' : ''}{networkData.change24h.toFixed(2)}%
                        </span>
                      </>
                    )}
                  </div>
                  <button className="alert-btn" onClick={() => setShowAlertModal(true)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                    </svg>
                    Set Alert
                  </button>
                </div>
              </div>

              {/* 2. Contrabxnd Score (hero) */}
              <div className="sidebar-section">
                <div className="score-section">
                  <div className="score-header">
                    <span className="score-label-title tip-wrap">Contrabxnd Score<span className="tip-icon">?</span><span className="tip-bubble">One call from the composite. BUY at +20 or higher, SELL at -20 or lower, HOLD in between.</span></span>
                    {signalData ? (
                      <span className="score-number">{signalData.score > 0 ? '+' : ''}{signalData.score}</span>
                    ) : null}
                  </div>
                  {signalData ? (
                    <>
                      <div className="score-bar">
                        <div className="score-bar-fill" style={{ width: `${scoreBarWidth(signalData.score)}%` }} />
                      </div>
                      <div className={`score-signal-label score-${(signalData.label || scoreLabel(signalData.score)).toLowerCase()}`}>{signalData.label || scoreLabel(signalData.score)}</div>
                    </>
                  ) : (
                    <span className="score-calibrating">CALIBRATING...</span>
                  )}
                </div>
              </div>

              {/* 3. Daily Brief */}
              {briefData && (
                <div className="brief-card">
                  <div className="brief-header" onClick={() => setBriefExpanded(!briefExpanded)}>
                    <div className="brief-header-left">
                      <span className="brief-tag">Brief</span>
                      <span className="brief-headline">{briefData.headline}</span>
                    </div>
                    <svg className={`brief-chevron${briefExpanded ? ' open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </div>
                  {briefExpanded && (
                    <div className="brief-body">
                      <div className="brief-summary">{briefData.summary}</div>
                      {briefData.sections.map((s, i) => (
                        <div key={i} className="brief-section">
                          <div className="brief-section-title">{s.title}</div>
                          <div className="brief-section-body">{s.body}</div>
                        </div>
                      ))}
                      <div className="brief-date">{briefData.date}</div>
                    </div>
                  )}
                </div>
              )}

              {/* 4. Tab bar */}
              <div className="sidebar-tabs">
                <button
                  className={`sidebar-tab-btn ${sidebarTab === 'macro' ? 'active' : ''}`}
                  onClick={() => setSidebarTab('macro')}
                >
                  Macro
                </button>
                <button
                  className={`sidebar-tab-btn ${sidebarTab === 'flows' ? 'active' : ''}`}
                  onClick={() => setSidebarTab('flows')}
                >
                  Flows
                </button>
                <button
                  className={`sidebar-tab-btn ${sidebarTab === 'derivatives' ? 'active' : ''}`}
                  onClick={() => setSidebarTab('derivatives')}
                >
                  Derivs
                </button>
                <button
                  className={`sidebar-tab-btn ${sidebarTab === 'events' ? 'active' : ''}`}
                  onClick={() => setSidebarTab('events')}
                >
                  Events
                </button>
                <button
                  className={`sidebar-tab-btn ${sidebarTab === 'ai' ? 'active' : ''}`}
                  onClick={() => setSidebarTab('ai')}
                >
                  AI
                </button>
              </div>

              {/* 4. Tab content */}
              <div className="sidebar-section tab-content">
                {sidebarTab === 'macro' && (
                  <>
                    {/* Net Liquidity */}
                    <div className="macro-row">
                      <span className="macro-label tip-wrap">Net Liquidity<span className="tip-icon">?</span><span className="tip-bubble">Total money flowing through the financial system: Fed balance sheet minus Treasury General Account and reverse repos. Bitcoin price tends to follow net liquidity over time.</span></span>
                      <div className="macro-value-group">
                        <span className="macro-value">
                          {liquidityData?.net_liquidity != null ? fmtTrillion(liquidityData.net_liquidity) : '—'}
                        </span>
                        {liquidityData?.momentum_13w != null && (
                          <span className={`macro-detail ${liquidityData.momentum_13w >= 0 ? 'positive' : 'negative'}`}>
                            {liquidityData.momentum_13w >= 0 ? '↑' : '↓'} {Math.abs(liquidityData.momentum_13w * 100).toFixed(1)}% 13w
                          </span>
                        )}
                      </div>
                    </div>

                    {/* FedWatch */}
                    <div className="macro-row">
                      <span className="macro-label tip-wrap">FedWatch<span className="tip-icon">?</span><span className="tip-bubble">Market-implied probability of a Fed interest rate cut at the next FOMC meeting, derived from futures pricing. Higher cut probability is generally bullish for risk assets.</span></span>
                      <div className="macro-value-group">
                        <span className="macro-value">
                          {fedwatchData?.next_meeting ? (() => {
                            const meeting = fedwatchData.next_meeting;
                            const asPct = (value: number) => value <= 1 ? value * 100 : value;
                            const call = ([
                              ['HIKE', asPct(meeting.hike)],
                              ['CUT', asPct(meeting.cut)],
                              ['HOLD', asPct(meeting.hold)],
                            ] as Array<[string, number]>).sort((a, b) => b[1] - a[1])[0];
                            return `${Math.round(call[1])}% ${call[0]}`;
                          })() : '—'}
                        </span>
                        {fedwatchData?.next_meeting?.date && (
                          <span className="macro-detail">
                            {new Date(`${fedwatchData.next_meeting.date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* SLR Regime */}
                    <div className="macro-row">
                      <span className="macro-label tip-wrap">SLR Regime<span className="tip-icon">?</span><span className="tip-bubble">Supplementary Leverage Ratio — a bank capital rule. When eased or exempted, banks can hold more Treasuries without extra capital, increasing system liquidity. Bullish for BTC.</span></span>
                      <div className="macro-value-group">
                        <span className="macro-value">
                          {slrData?.policy_label != null ? slrData.policy_label.toUpperCase() : '—'}
                        </span>
                      </div>
                    </div>

                    {/* Hash Ribbon */}
                    <div className="macro-row">
                      <span className="macro-label tip-wrap">Hash Ribbon<span className="tip-icon">?</span><span className="tip-bubble">30-day vs 60-day moving average of network hash rate. When miners capitulate (30d falls below 60d) and then recover (crosses back above), it has historically marked major price bottoms. Difficulty change shown is the next retarget estimate.</span></span>
                      <div className="macro-value-group">
                        {hashrateData?.hash_ribbon ? (
                          <>
                            <span className="macro-value" style={hashrateData.hash_ribbon.recovery_signal ? { color: 'var(--cb-accent)' } : undefined}>
                              {hashrateData.hash_ribbon.recovery_signal ? 'RECOVERY' : hashrateData.hash_ribbon.state.toUpperCase()}
                            </span>
                            <span className={`macro-detail ${hashrateData.difficulty_adjustment.estimated_change_percent >= 0 ? 'positive' : 'negative'}`}>
                              diff {hashrateData.difficulty_adjustment.estimated_change_percent >= 0 ? '+' : ''}{hashrateData.difficulty_adjustment.estimated_change_percent.toFixed(1)}% · {hashrateData.current_hashrate_ehs.toFixed(0)} EH/s
                            </span>
                          </>
                        ) : (
                          <span className="macro-value">—</span>
                        )}
                      </div>
                    </div>

                    {/* MVRV — only renders once the sovereign UTXO indexer has run */}
                    {onchainData && onchainData.mvrv != null && (
                      <div className="macro-row">
                        <span className="macro-label tip-wrap">MVRV<span className="tip-icon">?</span><span className="tip-bubble">Market Value to Realized Value — market cap divided by realized cap (the aggregate cost basis of all coins). Below 1 is historically undervalued (price under what holders paid); above ~3.2 is cycle-top territory. Computed from our own node&apos;s UTXO set.</span></span>
                        <div className="macro-value-group">
                          <span className="macro-value">{onchainData.mvrv.toFixed(2)}</span>
                          <span className="macro-detail">{onchainData.mvrv_label?.toLowerCase()}{onchainData.realized_price ? ` · RP $${Math.round(onchainData.realized_price).toLocaleString()}` : ''}</span>
                        </div>
                      </div>
                    )}

                    {/* Polymarket */}
                    <div className="macro-row" style={{ flexDirection: 'column', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', width: '100%' }}>
                        <span className="macro-label tip-wrap">Polymarket<span className="tip-icon">?</span><span className="tip-bubble">Prediction market odds for Bitcoin-related events. Real-money bets give a crowd-sourced probability of price targets, regulatory outcomes, and adoption milestones.</span></span>
                        <div className="macro-value-group">
                          {polymarketData?.avg_bull_prob != null ? (
                            <>
                              <span className="macro-value">{(polymarketData.avg_bull_prob * 100).toFixed(0)}%</span>
                              <span className="macro-detail">avg bull</span>
                            </>
                          ) : (
                            <span className="macro-value">—</span>
                          )}
                        </div>
                      </div>
                      {polymarketData?.markets && polymarketData.markets.length > 0 && (
                        <div className="poly-markets">
                          {polymarketData.markets.slice(0, 3).map((m) => (
                            <div key={m.slug} className="poly-market-row">
                              <span className="poly-q">{m.question.replace(/Will Bitcoin |Will |by |\?/g, '').replace(/before /g, 'pre-').trim()}</span>
                              <span className="poly-yes">{(m.yes * 100).toFixed(1)}%</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Fear & Greed (moved from Sentiment section) */}
                    <div className="macro-row" style={{ flexDirection: 'column', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', width: '100%' }}>
                        <span className="macro-label tip-wrap tip-up">Fear &amp; Greed<span className="tip-icon">?</span><span className="tip-bubble">Market sentiment index from 0 (Extreme Fear) to 100 (Extreme Greed). Based on volatility, momentum, social media, and BTC dominance. Contrarian signal — extreme fear can mean opportunity.</span></span>
                        <div className="macro-value-group">
                          {fearGreed.value !== null ? (
                            <>
                              <span className="macro-value" style={{ color: 'var(--cb-accent)' }}>{fearGreed.value}</span>
                              <span className="macro-detail">{fearGreed.label}</span>
                            </>
                          ) : (
                            <span className="macro-value">—</span>
                          )}
                        </div>
                      </div>
                      {fearGreed.value !== null && (
                        <div className="fg-bar" style={{ width: '100%' }}>
                          <div className="fg-bar-fill" style={{ width: `${fearGreed.value}%` }} />
                        </div>
                      )}
                    </div>
                  </>
                )}

                {sidebarTab === 'flows' && (
                  <div className="etf-content">
                    {etfFlows?.date && (
                      <div style={{ padding: '8px 24px 0', fontSize: '10px', letterSpacing: '0.08em', textTransform: 'uppercase' as const, color: 'var(--cb-text-muted)' }}>
                        {etfFlows.date}
                      </div>
                    )}
                    {etfFlows && etfFlows.source !== 'unavailable' ? (
                      <>
                        {etfFlows.funds.map((fund) => (
                          <div key={fund.ticker} className="etf-row">
                            <span className="etf-ticker">{fund.ticker}</span>
                            <span className="etf-name">{fund.name}</span>
                            <span className={`etf-flow ${fund.flow === null ? 'unavailable' : fund.flow >= 0 ? 'positive' : 'negative'}`}>
                              {fund.flow !== null ? fmtFlow(fund.flow) : '—'}
                            </span>
                          </div>
                        ))}
                        {etfFlows.netFlow !== null && (
                          <div className="etf-row net-row">
                            <span className="etf-ticker">NET</span>
                            <span className="etf-name">All Funds</span>
                            <span className={`etf-flow ${etfFlows.netFlow >= 0 ? 'positive' : 'negative'}`}>{fmtFlow(etfFlows.netFlow)}</span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="etf-setup-note">
                        Add SOSOVALUE_API_KEY to .env.local to enable ETF flow data.
                      </div>
                    )}

                    {/* Feed */}
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', borderTop: '1px solid var(--cb-border)', marginTop: '8px' }}>
                      <div className="sidebar-section-title">Feed</div>
                      <div className="sidebar-feed">
                        {feedItems.length === 0 ? (
                          <div className="feed-empty">Awaiting data...</div>
                        ) : feedItems.map((item) => {
                          if (item.kind === 'tx' && item.tx) {
                            const tx = item.tx;
                            return (
                              <div key={item.id} className="feed-item" onClick={() => setSelectedTx(tx)}>
                                <span className={`feed-badge ${tx.type === 'whale' ? 'whale' : ''}`}>TX</span>
                                <div className="feed-body">
                                  <div className="feed-primary">{tx.amount < 1 ? tx.amount.toFixed(4) : tx.amount.toFixed(2)} BTC</div>
                                  <div className="feed-secondary">{tx.fromCity} → {tx.toCity}</div>
                                </div>
                                <span className="feed-time">{fmtAgo(tx.timestamp)}</span>
                              </div>
                            );
                          }
                          if (item.kind === 'block' && item.block) {
                            const block = item.block;
                            return (
                              <div key={item.id} className="feed-item" onClick={() => setSelectedBlock(block)}>
                                <span className="feed-badge block">BLK</span>
                                <div className="feed-body">
                                  <div className="feed-primary">#{block.height.toLocaleString()}</div>
                                  <div className="feed-secondary">{block.txCount.toLocaleString()} transactions</div>
                                </div>
                                <span className="feed-time">{fmtAgo(block.timestamp * 1000)}</span>
                              </div>
                            );
                          }
                          return null;
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {sidebarTab === 'derivatives' && (
                  <>
                    {/* Open Interest */}
                    <div className="macro-row">
                      <span className="macro-label tip-wrap">Open Interest<span className="tip-icon">?</span><span className="tip-bubble">Total value of outstanding futures contracts. Rising OI with rising price = new money entering longs. Rising OI with falling price = new shorts opening. Signals conviction behind a move.</span></span>
                      <div className="macro-value-group">
                        <span className="macro-value">
                          {derivativesData?.openInterest.value != null
                            ? `$${(derivativesData.openInterest.value / 1e9).toFixed(2)}B`
                            : '—'}
                        </span>
                        {derivativesData?.openInterest.change24h != null && (
                          <span className={`macro-detail ${derivativesData.openInterest.change24h >= 0 ? 'positive' : 'negative'}`}>
                            {derivativesData.openInterest.change24h >= 0 ? '↑' : '↓'} {Math.abs(derivativesData.openInterest.change24h).toFixed(1)}%
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Funding Rate */}
                    <div className="macro-row">
                      <span className="macro-label tip-wrap">Funding Rate<span className="tip-icon">?</span><span className="tip-bubble">Periodic payment between long and short futures traders. Positive = longs pay shorts (bullish crowding). Negative = shorts pay longs (bearish crowding). Extreme values often precede reversals.</span></span>
                      <div className="macro-value-group">
                        <span className="macro-value" style={{
                          color: derivativesData?.fundingRate.value != null
                            ? derivativesData.fundingRate.value >= 0 ? 'var(--cb-positive)' : 'var(--cb-negative)'
                            : undefined
                        }}>
                          {derivativesData?.fundingRate.value != null
                            ? `${(derivativesData.fundingRate.value * 100).toFixed(4)}%`
                            : '—'}
                        </span>
                        {derivativesData?.fundingRate.predicted != null && (
                          <span className="macro-detail">
                            pred {(derivativesData.fundingRate.predicted * 100).toFixed(4)}%
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Liquidations 24h */}
                    <div className="macro-row" style={{ flexDirection: 'column', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', width: '100%' }}>
                        <span className="macro-label tip-wrap">Liquidations 24h<span className="tip-icon">?</span><span className="tip-bubble">Total value of futures positions forcefully closed in the last 24 hours. High liquidations signal over-leveraged markets. Long liquidations = cascading sells. Short liquidations = short squeezes.</span></span>
                        <div className="macro-value-group">
                          <span className="macro-value">
                            {derivativesData?.liquidations24h.total != null
                              ? `$${(derivativesData.liquidations24h.total / 1e6).toFixed(1)}M`
                              : '—'}
                          </span>
                        </div>
                      </div>
                      {derivativesData?.liquidations24h.long != null && derivativesData?.liquidations24h.short != null && (
                        <div style={{ display: 'flex', gap: '12px', fontSize: '10px', letterSpacing: '0.06em', textTransform: 'uppercase' as const }}>
                          <span style={{ color: 'var(--cb-positive)' }}>
                            Long ${(derivativesData.liquidations24h.long / 1e6).toFixed(1)}M
                          </span>
                          <span style={{ color: 'var(--cb-negative)' }}>
                            Short ${(derivativesData.liquidations24h.short / 1e6).toFixed(1)}M
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Long/Short Ratio */}
                    <div className="macro-row" style={{ flexDirection: 'column', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', width: '100%' }}>
                        <span className="macro-label tip-wrap tip-up">L/S Ratio<span className="tip-icon">?</span><span className="tip-bubble">Ratio of long to short positions across exchanges. Above 1.0 = more longs than shorts. Extreme readings in either direction often precede liquidation cascades in the crowded side.</span></span>
                        <div className="macro-value-group">
                          <span className="macro-value">
                            {derivativesData?.longShortRatio.ratio != null
                              ? derivativesData.longShortRatio.ratio.toFixed(2)
                              : '—'}
                          </span>
                        </div>
                      </div>
                      {derivativesData?.longShortRatio.longPct != null && derivativesData?.longShortRatio.shortPct != null && (
                        <div className="fg-bar" style={{ width: '100%' }}>
                          <div className="fg-bar-fill" style={{
                            width: `${derivativesData.longShortRatio.longPct}%`,
                            background: 'var(--cb-positive)',
                          }} />
                        </div>
                      )}
                      {derivativesData?.longShortRatio.longPct != null && derivativesData?.longShortRatio.shortPct != null && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', letterSpacing: '0.06em', textTransform: 'uppercase' as const }}>
                          <span style={{ color: 'var(--cb-positive)' }}>
                            Long {derivativesData.longShortRatio.longPct.toFixed(1)}%
                          </span>
                          <span style={{ color: 'var(--cb-negative)' }}>
                            Short {derivativesData.longShortRatio.shortPct.toFixed(1)}%
                          </span>
                        </div>
                      )}
                    </div>

                    {!derivativesData && (
                      <div className="etf-setup-note">
                        Add COINALYZE_API_KEY to .env.local to enable derivatives data.
                      </div>
                    )}
                  </>
                )}

                {sidebarTab === 'events' && (
                  <div className="sidebar-feed" style={{ flex: 1 }}>
                    {calendarEvents.length === 0 ? (
                      <div className="feed-empty">Loading calendar...</div>
                    ) : calendarEvents.map((evt, i) => {
                      const evtDate = new Date(evt.date + 'T00:00:00Z');
                      const month = evtDate.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase();
                      const day = evtDate.getUTCDate();
                      const typeColors: Record<string, string> = {
                        fomc: 'var(--cb-accent)', cpi: '#ef4444', pce: '#f59e0b',
                        jobs: '#3b82f6', gdp: '#8b5cf6', options: '#6366f1',
                        difficulty: '#22c55e', halving: 'var(--cb-accent)',
                      };
                      const color = typeColors[evt.type] || 'var(--cb-text-muted)';
                      return (
                        <div key={`${evt.date}-${evt.type}-${i}`} className="feed-item" style={{ cursor: 'default' }}>
                          <div style={{ minWidth: 40, textAlign: 'center', flexShrink: 0 }}>
                            <div style={{ fontSize: '9px', letterSpacing: '0.08em', color: 'var(--cb-text-muted)' }}>{month}</div>
                            <div style={{ fontSize: '18px', fontWeight: 700, color: 'var(--cb-text)', lineHeight: 1 }}>{day}</div>
                          </div>
                          <div className="feed-body" style={{ minWidth: 0 }}>
                            <div className="feed-primary" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, flexShrink: 0 }} />
                              {evt.title}
                            </div>
                            <div className="feed-secondary">{evt.detail}</div>
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--cb-text)', fontVariantNumeric: 'tabular-nums' }}>
                              ±{evt.impact}%
                            </div>
                            <div style={{
                              fontSize: '8px', letterSpacing: '0.1em', fontWeight: 700,
                              color: evt.impactLabel === 'HIGH' || evt.impactLabel === 'EXTREME' ? color : 'var(--cb-text-muted)',
                            }}>
                              {evt.impactLabel}
                            </div>
                            <div style={{ fontSize: '9px', color: 'var(--cb-text-muted)', marginTop: 2 }}>
                              {evt.daysUntil === 0 ? 'TODAY' : evt.daysUntil === 1 ? '1d' : `${evt.daysUntil}d`}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {sidebarTab === 'ai' && (
                  <div className="ai-chat">
                    <div className="ai-messages" ref={aiScrollRef}>
                      {aiMessages.length === 0 && (
                        <div className="ai-welcome">
                          <div className="ai-welcome-title">Contrabxnd Analyst</div>
                          <div className="ai-welcome-desc">Ask about market signals, macro conditions, ETF flows, or on-chain data.</div>
                          <div className="ai-suggestions">
                            {[
                              'What is the current market signal?',
                              'Break down the Contrabxnd Score',
                              'What are ETF flows telling us?',
                              'How is net liquidity trending?',
                            ].map((q) => (
                              <button
                                key={q}
                                className="ai-suggestion"
                                onClick={() => { setAiInput(q); }}
                              >
                                {q}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {aiMessages.map((msg, i) => (
                        <div key={i} className={`ai-msg ai-msg-${msg.role}`}>
                          <div className="ai-msg-label">{msg.role === 'user' ? 'YOU' : 'ANALYST'}</div>
                          <div className="ai-msg-content">{msg.content}{aiStreaming && i === aiMessages.length - 1 && msg.role === 'assistant' ? <span className="ai-cursor" /> : null}</div>
                        </div>
                      ))}
                    </div>
                    {aiRemaining !== null && (
                      <div className="ai-remaining">
                        {aiRemaining === 0
                          ? 'Daily limit reached'
                          : `${aiRemaining} message${aiRemaining === 1 ? '' : 's'} remaining today`}
                      </div>
                    )}
                    <div className="ai-input-bar">
                      <input
                        className="ai-input"
                        type="text"
                        maxLength={500}
                        aria-label="Message the analyst"
                        placeholder={aiRemaining === 0 ? 'Limit reached — sign in for more' : 'Ask the analyst...'}
                        value={aiInput}
                        onChange={(e) => setAiInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') sendAiMessage(); }}
                        disabled={aiStreaming || aiRemaining === 0}
                      />
                      <button
                        className="ai-send-btn"
                        onClick={sendAiMessage}
                        disabled={aiStreaming || !aiInput.trim() || aiRemaining === 0}
                      >
                        {aiStreaming ? '...' : '->'}
                      </button>
                    </div>
                    {aiMessages.length > 0 && (
                      <div className="ai-input-bar">
                        {aiStreaming && <button className="ai-suggestion" onClick={() => { aiRequestRef.current?.abort(); aiRequestRef.current = null; setAiStreaming(false); }}>Stop</button>}
                        <button className="ai-suggestion" onClick={() => { aiRequestRef.current?.abort(); aiRequestRef.current = null; setAiStreaming(false); setAiMessages([]); setAiInput(''); }}>New Chat</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ── Status Bar ── */}
        <div className="terminal-status">
          <div className="status-live">
            <span className="status-dot" style={{ background: wsConnected ? '#22c55e' : '#f59e0b' }} />
            <span>{wsConnected ? 'Live' : 'Connecting'}</span>
          </div>
          <span className="status-sep">│</span>
          <span>BLK {networkData.blockHeight > 0 ? networkData.blockHeight.toLocaleString() : '—'}</span>
          <span className="status-sep">│</span>
          <span>MEMPOOL {networkData.mempoolCount > 0 ? fmtNum(networkData.mempoolCount, 0) : '—'}</span>
          <span className="status-sep">│</span>
          <span>FEE {networkData.priorityFee > 0 ? `${networkData.priorityFee} sat/vB` : '—'}</span>
          <span className="status-sep">│</span>
          <span>HASH {networkData.hashRate > 0 ? `${networkData.hashRate.toFixed(1)} EH/s` : '—'}</span>
          <span className="status-sep">│</span>
          <span>MCAP {networkData.marketCap > 0 ? `$${fmtNum(networkData.marketCap)}` : '—'}</span>
          <span className="status-sep">│</span>
          <span>VOL {networkData.volume24h > 0 ? `$${fmtNum(networkData.volume24h)}` : '—'}</span>
          {fearGreed.value !== null && (
            <><span className="status-sep">│</span><span>F&G {fearGreed.value} {fearGreed.label?.toUpperCase()}</span></>
          )}
        </div>

        {/* ── Modals ── */}
        {selectedTx && (
          <div className="modal-overlay" onClick={() => setSelectedTx(null)}>
            <div className="modal" onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <span className="modal-title">Transaction</span>
                <button className="modal-close" onClick={() => setSelectedTx(null)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
              <div className="modal-body">
                <div className="modal-row"><span className="modal-label">Amount</span><span className="modal-value highlight">{selectedTx.amount < 1 ? selectedTx.amount.toFixed(6) : selectedTx.amount.toFixed(4)} BTC</span></div>
                <div className="modal-row"><span className="modal-label">USD Value</span><span className="modal-value">{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(selectedTx.amount * networkData.price)}</span></div>
                <div className="modal-row">
                  <span className="modal-label">Route</span>
                  <div className="modal-route">
                    <span>{selectedTx.fromCity}</span>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                    <span>{selectedTx.toCity}</span>
                  </div>
                </div>
                <div className="modal-row"><span className="modal-label">Type</span><span className="modal-value">{selectedTx.type === 'whale' ? 'Whale' : selectedTx.type === 'large' ? 'Large' : 'Standard'}</span></div>
                <div className="modal-row"><span className="modal-label">Hash</span><span className="modal-value hash">{selectedTx.hash}</span></div>
              </div>
              <div className="modal-footer">
                <a href={`https://mempool.space/tx/${selectedTx.hash}`} target="_blank" rel="noopener noreferrer" className="modal-link">View on Mempool.space ↗</a>
              </div>
            </div>
          </div>
        )}

        {selectedBlock && (
          <div className="modal-overlay" onClick={() => setSelectedBlock(null)}>
            <div className="modal" onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <span className="modal-title">Block</span>
                <button className="modal-close" onClick={() => setSelectedBlock(null)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
              <div className="modal-body">
                <div className="modal-row"><span className="modal-label">Height</span><span className="modal-value highlight">#{selectedBlock.height.toLocaleString()}</span></div>
                <div className="modal-row"><span className="modal-label">Transactions</span><span className="modal-value">{selectedBlock.txCount.toLocaleString()}</span></div>
                <div className="modal-row"><span className="modal-label">Mined</span><span className="modal-value">{fmtAgo(selectedBlock.timestamp * 1000)} ago</span></div>
                <div className="modal-row"><span className="modal-label">Timestamp</span><span className="modal-value">{new Date(selectedBlock.timestamp * 1000).toLocaleString()}</span></div>
                <div className="modal-row"><span className="modal-label">Hash</span><span className="modal-value hash">{selectedBlock.hash}</span></div>
              </div>
              <div className="modal-footer">
                <a href={`https://mempool.space/block/${selectedBlock.hash}`} target="_blank" rel="noopener noreferrer" className="modal-link">View on Mempool.space ↗</a>
              </div>
            </div>
          </div>
        )}

        <PriceAlertModal isOpen={showAlertModal} onClose={() => setShowAlertModal(false)} currentPrice={networkData.price} />
        <NewsModal item={selectedNews} onClose={() => setSelectedNews(null)} isLightMode={isLightMode} />
      </div>
    </>
  );
}
