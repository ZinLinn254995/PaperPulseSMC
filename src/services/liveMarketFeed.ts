import { Candle, FeedStatus, PairId, Timeframe } from '../types/trading';
import { PAIR_MAP, TIMEFRAME_MS } from '../engine/marketEngine';

const REST_ENDPOINTS = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
];

const WS_ENDPOINTS = [
  'wss://data-stream.binance.vision:443',
  'wss://stream.binance.com:9443',
];

export interface LiveMarketSnapshot {
  candles: Candle[];
  priceChangePercent24h: number;
  lastPrice: number;
}

interface BinanceKlineTuple extends Array<string | number> {
  0: number; // Open time
  1: string; // Open
  2: string; // High
  3: string; // Low
  4: string; // Close
  5: string; // Volume
}

function parseKlineRow(row: BinanceKlineTuple): Candle {
  return {
    time: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  };
}

async function fetchJsonWithFallback<T>(
  path: string,
  signal?: AbortSignal
): Promise<T> {
  let lastError: unknown = null;
  for (const base of REST_ENDPOINTS) {
    try {
      const res = await fetch(`${base}${path}`, { signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }
  throw lastError ?? new Error('Unable to reach live market feed');
}

export async function fetchLiveCandlesAndTicker(
  pairId: PairId,
  timeframe: Timeframe,
  limit = 500,
  signal?: AbortSignal
): Promise<LiveMarketSnapshot> {
  const symbol = PAIR_MAP[pairId].symbol;

  const [rawKlines, ticker] = await Promise.all([
    fetchJsonWithFallback<BinanceKlineTuple[]>(
      `/api/v3/klines?symbol=${symbol}&interval=${timeframe}&limit=${limit}`,
      signal
    ),
    fetchJsonWithFallback<{
      lastPrice: string;
      priceChangePercent: string;
    }>(`/api/v3/ticker/24hr?symbol=${symbol}`, signal).catch(() => null),
  ]);

  const candles = rawKlines.map(parseKlineRow);
  const lastCandle = candles[candles.length - 1];
  const firstCandle = candles[0];

  const lastPrice = ticker ? Number(ticker.lastPrice) : (lastCandle?.close ?? 0);
  if (lastCandle && lastPrice > 0) {
    lastCandle.close = lastPrice;
    lastCandle.high = Math.max(lastCandle.high, lastPrice);
    lastCandle.low = Math.min(lastCandle.low, lastPrice);
  }
  const fallbackPct =
    firstCandle && firstCandle.open > 0 && lastCandle
      ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100
      : 0;
  const priceChangePercent24h = ticker
    ? Number(ticker.priceChangePercent)
    : fallbackPct;

  return {
    candles,
    priceChangePercent24h,
    lastPrice,
  };
}

/**
 * Fetches real Binance OHLCV candles from `startTimeMs` through `endTimeMs`
 * using forward pagination (1,000 candles per chunk), plus live 24h ticker.
 * Enables 100% serverless deterministic simulation between Start Date and Current Date.
 */
export async function fetchCandlesInRange(
  pairId: PairId,
  timeframe: Timeframe,
  startTimeMs: number,
  endTimeMs: number,
  maxCandles = 5000,
  signal?: AbortSignal
): Promise<LiveMarketSnapshot> {
  const symbol = PAIR_MAP[pairId].symbol;
  const tfMs = TIMEFRAME_MS[timeframe];
  const safeEnd = Math.max(startTimeMs + tfMs, endTimeMs);
  const minAllowedStart = safeEnd - Math.max(250, maxCandles - 1) * tfMs;
  const effectiveStart = Math.max(startTimeMs, minAllowedStart);

  const tickerPromise = fetchJsonWithFallback<{
    lastPrice: string;
    priceChangePercent: string;
  }>(`/api/v3/ticker/24hr?symbol=${symbol}`, signal).catch(() => null);

  const collected: Candle[] = [];
  let cursor = effectiveStart;
  let pages = 0;
  const maxPages = Math.ceil(maxCandles / 1000) + 1;

  while (cursor <= safeEnd && collected.length < maxCandles && pages < maxPages) {
    pages += 1;
    const batch = await fetchJsonWithFallback<BinanceKlineTuple[]>(
      `/api/v3/klines?symbol=${symbol}&interval=${timeframe}&startTime=${Math.floor(cursor)}&endTime=${Math.floor(safeEnd)}&limit=1000`,
      signal
    );
    if (!batch || batch.length === 0) break;

    const parsed = batch.map(parseKlineRow);
    collected.push(...parsed);

    const lastTime = parsed[parsed.length - 1].time;
    if (batch.length < 1000 || lastTime + tfMs > safeEnd) {
      break;
    }
    cursor = lastTime + tfMs;
  }

  // Deduplicate & sort chronologically
  const byTime = new Map<number, Candle>();
  for (const c of collected) {
    byTime.set(c.time, c);
  }
  const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

  const ticker = await tickerPromise;
  const lastCandle = candles[candles.length - 1];
  const firstCandle = candles[0];

  const lastPrice = ticker ? Number(ticker.lastPrice) : (lastCandle?.close ?? 0);
  if (lastCandle && lastPrice > 0 && Date.now() - safeEnd < tfMs * 2) {
    lastCandle.close = lastPrice;
    lastCandle.high = Math.max(lastCandle.high, lastPrice);
    lastCandle.low = Math.min(lastCandle.low, lastPrice);
  }

  const fallbackPct =
    firstCandle && firstCandle.open > 0 && lastCandle
      ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100
      : 0;
  const priceChangePercent24h = ticker
    ? Number(ticker.priceChangePercent)
    : fallbackPct;

  return {
    candles,
    priceChangePercent24h,
    lastPrice,
  };
}

export async function fetchOlderCandles(
  pairId: PairId,
  timeframe: Timeframe,
  beforeTimeMs: number,
  limit = 500,
  signal?: AbortSignal
): Promise<Candle[]> {
  const symbol = PAIR_MAP[pairId].symbol;
  const endTime = Math.max(0, beforeTimeMs - 1);
  const rawKlines = await fetchJsonWithFallback<BinanceKlineTuple[]>(
    `/api/v3/klines?symbol=${symbol}&interval=${timeframe}&endTime=${endTime}&limit=${limit}`,
    signal
  );
  return rawKlines.map(parseKlineRow);
}

export interface LiveStreamCallbacks {
  onStatus: (status: FeedStatus) => void;
  onKline: (candle: Candle) => void;
  onTradePrice: (pairId: PairId, price: number) => void;
  on24hChange?: (pairId: PairId, changePercent: number) => void;
  onServerTime?: (serverTimeMs: number) => void;
}

/**
 * Opens a resilient live Binance WebSocket stream for the active pair's klines + trades.
 * Automatically falls back to REST polling if WebSockets are blocked or temporarily disconnected.
 */
export function subscribeLiveMarketStream(
  activePair: PairId,
  timeframe: Timeframe,
  callbacks: LiveStreamCallbacks
): () => void {
  let disposed = false;
  let ws: WebSocket | null = null;
  let endpointIndex = 0;
  let reconnectTimer: number | null = null;
  let pollTimer: number | null = null;
  let reconnectAttempts = 0;

  const activeSym = PAIR_MAP[activePair].symbol.toLowerCase();
  const streamQuery = [
    `${activeSym}@kline_${timeframe}`,
    `${activeSym}@aggTrade`,
    `${activeSym}@ticker`,
  ].join('/');

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startPollingFallback = () => {
    if (pollTimer !== null || disposed) return;
    callbacks.onStatus('polling');

    const pollOnce = async () => {
      if (disposed) return;
      try {
        const snap = await fetchLiveCandlesAndTicker(activePair, timeframe, 3);
        const latest = snap.candles[snap.candles.length - 1];
        if (latest && !disposed) {
          callbacks.onKline(latest);
          callbacks.onTradePrice(activePair, snap.lastPrice);
          callbacks.on24hChange?.(activePair, snap.priceChangePercent24h);
        }
      } catch {
        // Keep trying on next poll tick
      }
    };

    void pollOnce();
    pollTimer = window.setInterval(pollOnce, 2500);
  };

  const connect = () => {
    if (disposed) return;

    const base = WS_ENDPOINTS[endpointIndex % WS_ENDPOINTS.length];
    const url = `${base}/stream?streams=${streamQuery}`;

    try {
      ws = new WebSocket(url);
    } catch {
      startPollingFallback();
      return;
    }

    const connectTimeout = window.setTimeout(() => {
      if (ws && ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }, 6000);

    ws.onopen = () => {
      window.clearTimeout(connectTimeout);
      if (disposed) return;
      reconnectAttempts = 0;
      stopPolling();
      callbacks.onStatus('live');
    };

    ws.onmessage = (event) => {
      if (disposed) return;
      try {
        const msg = JSON.parse(event.data as string) as {
          stream?: string;
          data?: Record<string, unknown>;
        };
        const stream = msg.stream ?? '';
        const data = msg.data;
        if (!data) return;

        const eventTime = Number(data.E);
        if (Number.isFinite(eventTime) && eventTime > 1_000_000_000_000) {
          callbacks.onServerTime?.(eventTime);
        }

        if (stream.includes('@kline_')) {
          const k = data.k as Record<string, unknown> | undefined;
          if (!k) return;
          callbacks.onKline({
            time: Number(k.t),
            open: Number(k.o),
            high: Number(k.h),
            low: Number(k.l),
            close: Number(k.c),
            volume: Number(k.v),
          });
          callbacks.onTradePrice(activePair, Number(k.c));
        } else if (stream.includes('@aggTrade')) {
          const p = Number(data.p);
          if (Number.isFinite(p) && p > 0) {
            callbacks.onTradePrice(activePair, p);
          }
        } else if (stream.endsWith('@ticker')) {
          const pct = Number(data.P);
          if (Number.isFinite(pct)) {
            callbacks.on24hChange?.(activePair, pct);
          }
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      window.clearTimeout(connectTimeout);
    };

    ws.onclose = () => {
      window.clearTimeout(connectTimeout);
      if (disposed) return;

      reconnectAttempts += 1;
      endpointIndex += 1;

      startPollingFallback();

      const delay = Math.min(
        15_000,
        1500 * Math.pow(1.6, Math.min(reconnectAttempts, 5))
      );
      reconnectTimer = window.setTimeout(() => {
        connect();
      }, delay);
    };
  };

  callbacks.onStatus('connecting');
  connect();

  return () => {
    disposed = true;
    stopPolling();
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
  };
}
