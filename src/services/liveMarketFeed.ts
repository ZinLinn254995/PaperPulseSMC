import { Candle, FeedStatus, PairId, Timeframe } from '../types/trading';
import {
  MARKET_PAIRS,
  PAIR_MAP,
  TIMEFRAME_MS,
  getPairConfig,
} from '../engine/marketEngine';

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

interface CachedTicker {
  lastPrice: string;
  priceChangePercent: string;
  fetchedAt: number;
}

const TICKER_CACHE_TTL_MS = 10_000;
const tickerCache = new Map<string, CachedTicker>();

async function fetchTicker24hCached(
  symbol: string,
  signal?: AbortSignal
): Promise<{ lastPrice: string; priceChangePercent: string } | null> {
  const cached = tickerCache.get(symbol);
  if (cached && Date.now() - cached.fetchedAt < TICKER_CACHE_TTL_MS) {
    return {
      lastPrice: cached.lastPrice,
      priceChangePercent: cached.priceChangePercent,
    };
  }
  try {
    const data = await fetchJsonWithFallback<{
      lastPrice: string;
      priceChangePercent: string;
    }>(`/api/v3/ticker/24hr?symbol=${symbol}`, signal);
    tickerCache.set(symbol, {
      lastPrice: data.lastPrice,
      priceChangePercent: data.priceChangePercent,
      fetchedAt: Date.now(),
    });
    return data;
  } catch (err) {
    if (signal?.aborted) throw err;
    return cached
      ? {
          lastPrice: cached.lastPrice,
          priceChangePercent: cached.priceChangePercent,
        }
      : null;
  }
}

export async function fetchLiveCandlesAndTicker(
  pairId: PairId,
  timeframe: Timeframe,
  limit = 500,
  signal?: AbortSignal
): Promise<LiveMarketSnapshot> {
  const symbol = getPairConfig(pairId).symbol;

  const [rawKlines, ticker] = await Promise.all([
    fetchJsonWithFallback<BinanceKlineTuple[]>(
      `/api/v3/klines?symbol=${symbol}&interval=${timeframe}&limit=${limit}`,
      signal
    ),
    fetchTicker24hCached(symbol, signal).catch(() => null),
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
  const symbol = getPairConfig(pairId).symbol;
  const tfMs = TIMEFRAME_MS[timeframe];
  const safeEnd = Math.max(startTimeMs + tfMs, endTimeMs);
  const minAllowedStart = safeEnd - Math.max(250, maxCandles - 1) * tfMs;
  const effectiveStart = Math.max(startTimeMs, minAllowedStart);

  const tickerPromise = fetchTicker24hCached(symbol, signal).catch(() => null);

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
  const symbol = getPairConfig(pairId).symbol;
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

  const activeSym = getPairConfig(activePair).symbol.toLowerCase();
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

export interface MultiMarketStreamTarget {
  pair: PairId;
  timeframe: Timeframe;
}

export interface MultiMarketStreamCallbacks {
  onStatus?: (status: FeedStatus) => void;
  onKline: (pair: PairId, timeframe: Timeframe, candle: Candle) => void;
  onPrice: (pair: PairId, price: number) => void;
  on24hChange?: (pair: PairId, changePercent: number) => void;
  onServerTime?: (serverTimeMs: number) => void;
}

/**
 * Opens ONE combined Binance WebSocket for all unique (pair, timeframe) Live Test targets.
 * Falls back to lightweight REST polling if WebSocket is unavailable or disconnected.
 */
export function subscribeMultiMarketStream(
  targets: MultiMarketStreamTarget[],
  callbacks: MultiMarketStreamCallbacks
): () => void {
  if (targets.length === 0) {
    return () => {};
  }

  let disposed = false;
  let ws: WebSocket | null = null;
  let endpointIndex = 0;
  let reconnectTimer: number | null = null;
  let pollTimer: number | null = null;
  let reconnectAttempts = 0;

  const uniqueTargets: MultiMarketStreamTarget[] = [];
  const seenTargets = new Set<string>();
  const uniquePairs = new Map<string, PairId>();
  const klineStreamToTarget = new Map<string, MultiMarketStreamTarget>();
  const tickerStreamToPair = new Map<string, PairId>();
  const streamNames: string[] = [];

  for (const t of targets) {
    const key = `${t.pair}__${t.timeframe}`;
    if (seenTargets.has(key)) continue;
    seenTargets.add(key);
    uniqueTargets.push(t);

    const sym = getPairConfig(t.pair).symbol.toLowerCase();
    const klineStream = `${sym}@kline_${t.timeframe}`;
    klineStreamToTarget.set(klineStream, t);
    streamNames.push(klineStream);

    if (!uniquePairs.has(sym)) {
      uniquePairs.set(sym, t.pair);
      const tickerStream = `${sym}@ticker`;
      tickerStreamToPair.set(tickerStream, t.pair);
      streamNames.push(tickerStream);
    }
  }

  const streamQuery = streamNames.join('/');

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startPollingFallback = () => {
    if (pollTimer !== null || disposed) return;
    callbacks.onStatus?.('polling');

    const pollOnce = async () => {
      if (disposed) return;
      await Promise.allSettled(
        uniqueTargets.map(async (target) => {
          if (disposed) return;
          try {
            const snap = await fetchLiveCandlesAndTicker(
              target.pair,
              target.timeframe,
              3
            );
            const latest = snap.candles[snap.candles.length - 1];
            if (latest && !disposed) {
              callbacks.onKline(target.pair, target.timeframe, latest);
              if (snap.lastPrice > 0) {
                callbacks.onPrice(target.pair, snap.lastPrice);
              }
              callbacks.on24hChange?.(target.pair, snap.priceChangePercent24h);
            }
          } catch {
            // retry on next tick
          }
        })
      );
    };

    void pollOnce();
    pollTimer = window.setInterval(pollOnce, 4000);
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
    }, 6500);

    ws.onopen = () => {
      window.clearTimeout(connectTimeout);
      if (disposed) return;
      reconnectAttempts = 0;
      stopPolling();
      callbacks.onStatus?.('live');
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
        if (!data || !stream) return;

        const eventTime = Number(data.E);
        if (Number.isFinite(eventTime) && eventTime > 1_000_000_000_000) {
          callbacks.onServerTime?.(eventTime);
        }

        const klineTarget = klineStreamToTarget.get(stream);
        if (klineTarget) {
          const k = data.k as Record<string, unknown> | undefined;
          if (!k) return;
          const candle: Candle = {
            time: Number(k.t),
            open: Number(k.o),
            high: Number(k.h),
            low: Number(k.l),
            close: Number(k.c),
            volume: Number(k.v),
          };
          callbacks.onKline(klineTarget.pair, klineTarget.timeframe, candle);
          if (Number.isFinite(candle.close) && candle.close > 0) {
            callbacks.onPrice(klineTarget.pair, candle.close);
          }
          return;
        }

        const tickerPair = tickerStreamToPair.get(stream);
        if (tickerPair) {
          const lastPrice = Number(data.c);
          if (Number.isFinite(lastPrice) && lastPrice > 0) {
            callbacks.onPrice(tickerPair, lastPrice);
          }
          const pct = Number(data.P);
          if (Number.isFinite(pct)) {
            callbacks.on24hChange?.(tickerPair, pct);
          }
        }
      } catch {
        // ignore malformed frame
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

  callbacks.onStatus?.('connecting');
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


export interface MarketTickerItem {
  pair: PairId;
  symbol: string;
  baseAsset: string;
  name: string;
  lastPrice: number;
  priceChangePercent24h: number;
  quoteVolume24h: number;
  isPopular: boolean;
}

interface Binance24hrTickerRow {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  quoteVolume: string;
}

const EXCLUDED_BASE_ASSETS = new Set([
  'USDC',
  'FDUSD',
  'TUSD',
  'USDP',
  'DAI',
  'BUSD',
  'EUR',
  'USD1',
  'BFUSD',
  'EURI',
  'AEUR',
  'USDE',
  'PYUSD',
  'RLUSD',
  'USDJ',
  'USTC',
  'USDS',
  'XUSD',
  'SUSD',
  'GUSD',
  'EURC',
  'TRY',
  'BRL',
  'GBP',
  'AUD',
  'ARS',
  'ZAR',
  'PLN',
  'RON',
  'UAH',
  'MXN',
  'COP',
  'CZK',
  'JPY',
]);

const LEVERAGED_SUFFIX_RE = /(UP|DOWN|BULL|BEAR)$/;
const VALID_BASE_RE = /^[A-Z0-9]{2,14}$/;
const ALL_MARKETS_CACHE_TTL_MS = 60_000;

let cachedAllMarkets: { items: MarketTickerItem[]; fetchedAt: number } | null =
  null;
let inflightAllMarkets: Promise<MarketTickerItem[]> | null = null;

export async function fetchAllUsdtMarketTickers(
  forceRefresh = false,
  signal?: AbortSignal
): Promise<MarketTickerItem[]> {
  if (
    !forceRefresh &&
    cachedAllMarkets &&
    Date.now() - cachedAllMarkets.fetchedAt < ALL_MARKETS_CACHE_TTL_MS
  ) {
    return cachedAllMarkets.items;
  }

  if (!forceRefresh && inflightAllMarkets) {
    return inflightAllMarkets;
  }

  const request = (async () => {
    const rows = await fetchJsonWithFallback<Binance24hrTickerRow[]>(
      '/api/v3/ticker/24hr',
      signal
    );

    const curatedOrder = new Map<PairId, number>();
    MARKET_PAIRS.forEach((cfg, idx) => curatedOrder.set(cfg.id, idx));

    const parsed: MarketTickerItem[] = [];
    for (const row of rows) {
      if (!row?.symbol || !row.symbol.endsWith('USDT')) continue;
      const baseAsset = row.symbol.slice(0, -4);
      if (!VALID_BASE_RE.test(baseAsset)) continue;
      if (EXCLUDED_BASE_ASSETS.has(baseAsset)) continue;
      if (LEVERAGED_SUFFIX_RE.test(baseAsset)) continue;

      const pair: PairId = `${baseAsset}/USDT`;
      const isPopular = curatedOrder.has(pair);
      const lastPrice = Number(row.lastPrice);
      const priceChangePercent24h = Number(row.priceChangePercent);
      const quoteVolume24h = Number(row.quoteVolume);

      if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;
      if (!isPopular && (!Number.isFinite(quoteVolume24h) || quoteVolume24h < 500_000)) {
        continue;
      }

      parsed.push({
        pair,
        symbol: row.symbol,
        baseAsset,
        name: PAIR_MAP[pair]?.name ?? baseAsset,
        lastPrice,
        priceChangePercent24h: Number.isFinite(priceChangePercent24h)
          ? priceChangePercent24h
          : 0,
        quoteVolume24h: Number.isFinite(quoteVolume24h) ? quoteVolume24h : 0,
        isPopular,
      });
    }

    parsed.sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);

    const topItems = parsed.slice(0, 180);
    const seen = new Set(topItems.map((i) => i.pair));
    for (const item of parsed) {
      if (item.isPopular && !seen.has(item.pair)) {
        topItems.push(item);
        seen.add(item.pair);
      }
    }

    cachedAllMarkets = { items: topItems, fetchedAt: Date.now() };
    return topItems;
  })();

  inflightAllMarkets = request;
  try {
    return await request;
  } finally {
    if (inflightAllMarkets === request) {
      inflightAllMarkets = null;
    }
  }
}

