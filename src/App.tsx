import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlaskConical, History, Radio } from 'lucide-react';
import {
  AutoTradeConfig,
  AutoTradeSimulationResult,
  BacktestBot,
  Candle,
  CandleRangeOption,
  ClosedTrade,
  FeedStatus,
  LiveTestBot,
  PairId,
  StrategyId,
  StrategyLabBenchmarkRow,
  StrategyParams,
  Timeframe,
} from './types/trading';
import {
  DEFAULT_FEE_RATE,
  DEFAULT_SLIPPAGE_RATE,
  TIMEFRAME_MS,
  TIMEFRAMES,
  calculateUnrealizedPnl,
  formatCurrency,
  formatPercent,
  formatPrice,
  isValidPairId,
} from './engine/marketEngine';
import {
  DEFAULT_STRATEGY_ID,
  DEFAULT_STRATEGY_PARAMS,
  STRATEGY_MAP,
  sanitizeStrategyId,
  sanitizeStrategyParams,
  simulateSmcMlAutoTrade,
} from './engine/smcMlEngine';
import { resolveLabWindow } from './engine/strategyLab';
import {
  fetchCandlesInRange,
  fetchLiveCandlesAndTicker,
  fetchOlderCandles,
  subscribeLiveMarketStream,
} from './services/liveMarketFeed';
import { TRANSLATIONS } from './i18n/translations';
import { TradingChart } from './components/TradingChart';
import { ChartToolbar } from './components/ChartToolbar';
import { StrategyLabSidebar } from './components/StrategyLabSidebar';
import { TradeHistoryTable } from './components/TradeHistoryTable';
import { MarketPairPicker } from './components/MarketPairPicker';
import { BacktestPage } from './components/BacktestPage';
import { LiveTestPage } from './components/LiveTestPage';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { useLiveTestPortfolio } from './hooks/useLiveTestPortfolio';
import { useBacktestPortfolio } from './hooks/useBacktestPortfolio';

const STORAGE_SESSIONS_KEY = 'paperpulse_auto_sessions_v2';
const LEGACY_SESSION_KEY = 'paperpulse_auto_session_v1';
const STORAGE_VIEW_KEY = 'paperpulse_view_v2';
const DEFAULT_CAPITAL = 100;
const DEFAULT_LEVERAGE = 1;
const WARMUP_BARS = 220;
const MAX_CANDLES_IN_MEMORY = 6500;

function makeSessionKey(pair: PairId, timeframe: Timeframe): string {
  return `${pair}__${timeframe}`;
}

function createDefaultSession(
  pair: PairId,
  timeframe: Timeframe,
  defaults?: Partial<
    Pick<
      AutoTradeConfig,
      | 'startingCapital'
      | 'sizePercent'
      | 'leverage'
      | 'feeRate'
      | 'slippageRate'
      | 'strategyId'
      | 'strategyParams'
    >
  >
): AutoTradeConfig {
  const strategyId = defaults?.strategyId ?? DEFAULT_STRATEGY_ID;
  return {
    pair,
    timeframe,
    startingCapital: defaults?.startingCapital ?? DEFAULT_CAPITAL,
    sizePercent: defaults?.sizePercent ?? 100,
    leverage: defaults?.leverage ?? DEFAULT_LEVERAGE,
    feeRate: defaults?.feeRate ?? DEFAULT_FEE_RATE,
    slippageRate: defaults?.slippageRate ?? DEFAULT_SLIPPAGE_RATE,
    strategyId,
    strategyParams: sanitizeStrategyParams(
      defaults?.strategyParams ?? DEFAULT_STRATEGY_PARAMS,
      strategyId
    ),
    lossLearning: true,
    startedAt: null,
    stoppedAt: null,
    isRunning: false,
  };
}

function sanitizeSession(
  raw: Partial<AutoTradeConfig> | undefined,
  fallbackPair: PairId,
  fallbackTf: Timeframe
): AutoTradeConfig {
  const validPair = isValidPairId(raw?.pair) ? raw.pair : fallbackPair;
  const validTf = TIMEFRAMES.some((tf) => tf.id === raw?.timeframe)
    ? (raw!.timeframe as Timeframe)
    : fallbackTf;
  const cap =
    typeof raw?.startingCapital === 'number' &&
    Number.isFinite(raw.startingCapital) &&
    raw.startingCapital >= 10
      ? raw.startingCapital
      : DEFAULT_CAPITAL;
  const strategyId = sanitizeStrategyId(raw?.strategyId);
  const strategyParams = sanitizeStrategyParams(raw?.strategyParams, strategyId);
  const session: AutoTradeConfig = {
    pair: validPair,
    timeframe: validTf,
    startingCapital: cap,
    sizePercent: typeof raw?.sizePercent === 'number' ? raw.sizePercent : 100,
    leverage:
      typeof raw?.leverage === 'number' ? raw.leverage : DEFAULT_LEVERAGE,
    feeRate: typeof raw?.feeRate === 'number' ? raw.feeRate : DEFAULT_FEE_RATE,
    slippageRate:
      typeof raw?.slippageRate === 'number'
        ? raw.slippageRate
        : DEFAULT_SLIPPAGE_RATE,
    strategyId,
    strategyParams,
    lossLearning: raw?.lossLearning !== false,
    startedAt: typeof raw?.startedAt === 'number' ? raw.startedAt : null,
    stoppedAt: typeof raw?.stoppedAt === 'number' ? raw.stoppedAt : null,
    isRunning: Boolean(raw?.isRunning && typeof raw?.startedAt === 'number'),
  };
  // Upgrade untouched idle entries that still hold legacy defaults ($10,000 / 5x)
  if (
    !session.isRunning &&
    session.startedAt === null &&
    session.startingCapital === 10_000 &&
    session.leverage === 5
  ) {
    session.startingCapital = DEFAULT_CAPITAL;
    session.leverage = DEFAULT_LEVERAGE;
  }
  return session;
}

function loadSavedSessions(): Record<string, AutoTradeConfig> {
  try {
    const rawV2 = localStorage.getItem(STORAGE_SESSIONS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Record<
        string,
        Partial<AutoTradeConfig>
      >;
      const out: Record<string, AutoTradeConfig> = {};
      for (const [key, value] of Object.entries(parsed)) {
        const [pPart, tfPart] = key.split('__');
        const validPair = isValidPairId(pPart) ? pPart : 'BTC/USDT';
        const validTf = TIMEFRAMES.some((tf) => tf.id === tfPart)
          ? (tfPart as Timeframe)
          : '5m';
        const clean = sanitizeSession(value, validPair, validTf);
        out[makeSessionKey(clean.pair, clean.timeframe)] = clean;
      }
      return out;
    }

    // Migrate single-session v1 if present
    const rawV1 = localStorage.getItem(LEGACY_SESSION_KEY);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1) as Partial<AutoTradeConfig>;
      const migrated = sanitizeSession(parsedV1, 'BTC/USDT', '5m');
      return {
        [makeSessionKey(migrated.pair, migrated.timeframe)]: migrated,
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return {};
}

function loadSavedView(): {
  pair: PairId;
  timeframe: Timeframe;
} {
  try {
    const raw = localStorage.getItem(STORAGE_VIEW_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        pair?: PairId;
        timeframe?: Timeframe;
      };
      const validPair = isValidPairId(parsed.pair) ? parsed.pair : 'BTC/USDT';
      const validTf = TIMEFRAMES.some((tf) => tf.id === parsed.timeframe)
        ? (parsed.timeframe as Timeframe)
        : '5m';
      return { pair: validPair, timeframe: validTf };
    }
  } catch {
    // ignore
  }
  return { pair: 'BTC/USDT', timeframe: '5m' };
}

interface DisplayedMarket {
  key: string;
  pair: PairId;
  timeframe: Timeframe;
  candles: Candle[];
  livePrice: number;
  priceChange24h: number;
}

interface CachedMarketSnapshot {
  pair: PairId;
  timeframe: Timeframe;
  candles: Candle[];
  livePrice: number;
  priceChange24h: number;
  updatedAt: number;
}

function mergeLatestCandles(existing: Candle[], incoming: Candle[]): Candle[] {
  if (existing.length === 0) return incoming;
  if (incoming.length === 0) return existing;
  const byTime = new Map<number, Candle>();
  for (const c of existing) byTime.set(c.time, c);
  for (const c of incoming) byTime.set(c.time, c);
  const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return merged.length > MAX_CANDLES_IN_MEMORY
    ? merged.slice(merged.length - MAX_CANDLES_IN_MEMORY)
    : merged;
}

export default function App() {
  const initialView = useRef(loadSavedView());
  const [activePair, setActivePair] = useState<PairId>(initialView.current.pair);
  const [activeTimeframe, setActiveTimeframe] = useState<Timeframe>(
    initialView.current.timeframe
  );
  const [sessions, setSessions] =
    useState<Record<string, AutoTradeConfig>>(loadSavedSessions);

  const activeKey = makeSessionKey(activePair, activeTimeframe);
  const activeConfig: AutoTradeConfig = useMemo(() => {
    return (
      sessions[activeKey] ?? createDefaultSession(activePair, activeTimeframe)
    );
  }, [sessions, activeKey, activePair, activeTimeframe]);

  const [activePage, setActivePage] = useState<'lab' | 'backtest' | 'live'>('lab');
  const [highlightBotId, setHighlightBotId] = useState<string | null>(null);
  const [highlightBacktestBotId, setHighlightBacktestBotId] = useState<string | null>(null);
  const liveTest = useLiveTestPortfolio();
  const backtest = useBacktestPortfolio();

  // Atomic market state: candles, pair, timeframe, price, and 24h change always swap together
  // in a single frame so switching pair/timeframe never wipes the screen or flashes empty states.
  const [displayedMarket, setDisplayedMarket] = useState<DisplayedMarket>(() => ({
    key: '',
    pair: initialView.current.pair,
    timeframe: initialView.current.timeframe,
    candles: [],
    livePrice: 0,
    priceChange24h: 0,
  }));

  const [feedStatus, setFeedStatus] = useState<FeedStatus>('connecting');
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);
  const [isSwitchingMarket, setIsSwitchingMarket] = useState<boolean>(false);
  const [isLoadingMoreHistory, setIsLoadingMoreHistory] =
    useState<boolean>(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState<number>(0);
  const [simEpoch, setSimEpoch] = useState<number>(0);
  const [candleRange, setCandleRange] = useState<CandleRangeOption>(300);
  const [labRows, setLabRows] = useState<StrategyLabBenchmarkRow[]>([]);
  const [showSmc, setShowSmc] = useState<boolean>(true);
  const [showHistory, setShowHistory] = useState<boolean>(true);
  const [showEma, setShowEma] = useState<boolean>(true);

  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    trade: ClosedTrade;
    seq: number;
  } | null>(null);
  const [lastClosedFlash, setLastClosedFlash] = useState<{
    pnl: number;
    seq: number;
  } | null>(null);

  const marketCacheRef = useRef<Map<string, CachedMarketSnapshot>>(new Map());
  const displayedMarketRef = useRef<DisplayedMarket>(displayedMarket);
  displayedMarketRef.current = displayedMarket;
  const feedStatusRef = useRef<FeedStatus>(feedStatus);
  feedStatusRef.current = feedStatus;

  const serverTimeOffsetRef = useRef<number>(0);
  const loadingHistoryRef = useRef<boolean>(false);
  const reachedHistoryStartByKeyRef = useRef<Record<string, boolean>>({});
  const prevTradeCountByKeyRef = useRef<Record<string, number>>({});
  const activeRequestIdRef = useRef<number>(0);
  const lastSwitchAtRef = useRef<number>(0);
  const isRapidSwitchRef = useRef<boolean>(false);
  const lastHandledReloadSeqRef = useRef<number>(0);

  const t = TRANSLATIONS.en;

  // Persist all independent (pair, timeframe) Auto-Trade sessions locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SESSIONS_KEY, JSON.stringify(sessions));
    } catch {
      // ignore storage errors
    }
  }, [sessions]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_VIEW_KEY,
        JSON.stringify({
          pair: activePair,
          timeframe: activeTimeframe,
        })
      );
    } catch {
      // ignore
    }
  }, [activePair, activeTimeframe]);

  const applyCachedSwitchIfAvailable = useCallback(
    (nextPair: PairId, nextTf: Timeframe) => {
      const nextKey = makeSessionKey(nextPair, nextTf);
      const cached = marketCacheRef.current.get(nextKey);
      if (cached && cached.candles.length > 0) {
        setDisplayedMarket({
          key: nextKey,
          pair: nextPair,
          timeframe: nextTf,
          candles: cached.candles,
          livePrice: cached.livePrice,
          priceChange24h: cached.priceChange24h,
        });
        setIsInitialLoading(false);
        setIsSwitchingMarket(false);
        setFeedError(null);
      }
      setSelectedTradeId(null);
      setFocusRequest(null);
    },
    []
  );

  const handleSelectPair = useCallback(
    (nextPair: PairId) => {
      if (nextPair === activePair) return;
      const now = performance.now();
      isRapidSwitchRef.current = now - lastSwitchAtRef.current < 240;
      lastSwitchAtRef.current = now;
      setLabRows([]);
      setActivePair(nextPair);
      applyCachedSwitchIfAvailable(nextPair, activeTimeframe);
    },
    [activePair, activeTimeframe, applyCachedSwitchIfAvailable]
  );

  const handleSelectTimeframe = useCallback(
    (nextTf: Timeframe) => {
      if (nextTf === activeTimeframe) return;
      const now = performance.now();
      isRapidSwitchRef.current = now - lastSwitchAtRef.current < 240;
      lastSwitchAtRef.current = now;
      setLabRows([]);
      setActiveTimeframe(nextTf);
      applyCachedSwitchIfAvailable(activePair, nextTf);
    },
    [activePair, activeTimeframe, applyCachedSwitchIfAvailable]
  );

  // Fetch Binance OHLCV candles for the active (pair, timeframe) with stale-while-revalidate,
  // in-memory caching, and rapid-switch debouncing to guarantee zero blinking/flickering.
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let fetchDebounceTimer: number | null = null;
    let subtleLoaderTimer: number | null = null;
    let tickFlushTimer: number | null = null;
    let pendingTickPrice: number | null = null;

    const reqId = ++activeRequestIdRef.current;
    const reqKey = makeSessionKey(activePair, activeTimeframe);
    const isExplicitReload = reloadSeq !== lastHandledReloadSeqRef.current;
    lastHandledReloadSeqRef.current = reloadSeq;

    const cached = marketCacheRef.current.get(reqKey);
    const tfMs = TIMEFRAME_MS[activeTimeframe];
    const effectiveBars = candleRange > 0 ? candleRange : 300;
    const neededBars = Math.max(500, effectiveBars + WARMUP_BARS);
    const cacheCoversRange = Boolean(
      cached && cached.candles.length >= neededBars
    );

    loadingHistoryRef.current = false;
    setIsLoadingMoreHistory(false);
    setFeedError(null);

    if (cached && cached.candles.length > 0 && displayedMarketRef.current.key !== reqKey) {
      setDisplayedMarket({
        key: reqKey,
        pair: activePair,
        timeframe: activeTimeframe,
        candles: cached.candles,
        livePrice: cached.livePrice,
        priceChange24h: cached.priceChange24h,
      });
      setIsInitialLoading(false);
    }

    const needsVisibleFetch = !cacheCoversRange || isExplicitReload;
    if (needsVisibleFetch && displayedMarketRef.current.candles.length > 0) {
      // Only show the subtle top progress bar if the network takes >160ms
      subtleLoaderTimer = window.setTimeout(() => {
        if (!cancelled && activeRequestIdRef.current === reqId) {
          setIsSwitchingMarket(true);
        }
      }, 160);
    } else {
      setIsSwitchingMarket(false);
    }

    const flushPendingTick = () => {
      tickFlushTimer = null;
      if (cancelled || activeRequestIdRef.current !== reqId) return;
      const price = pendingTickPrice;
      pendingTickPrice = null;
      if (price === null || !Number.isFinite(price) || price <= 0) return;

      setDisplayedMarket((prev) => {
        if (prev.key !== reqKey || prev.candles.length === 0) return prev;
        const last = prev.candles[prev.candles.length - 1];
        if (
          prev.livePrice === price &&
          last.close === price &&
          price <= last.high &&
          price >= last.low
        ) {
          return prev;
        }
        const updatedCandles = [...prev.candles];
        updatedCandles[updatedCandles.length - 1] = {
          ...last,
          close: price,
          high: Math.max(last.high, price),
          low: Math.min(last.low, price),
        };
        const next: DisplayedMarket = {
          ...prev,
          livePrice: price,
          candles: updatedCandles,
        };
        marketCacheRef.current.set(reqKey, {
          pair: activePair,
          timeframe: activeTimeframe,
          candles: updatedCandles,
          livePrice: price,
          priceChange24h: prev.priceChange24h,
          updatedAt: Date.now(),
        });
        return next;
      });
    };

    const startLiveStream = () => {
      if (cancelled || activeRequestIdRef.current !== reqId) return;
      unsubscribe = subscribeLiveMarketStream(activePair, activeTimeframe, {
        onStatus: (status) => {
          if (cancelled || activeRequestIdRef.current !== reqId) return;
          // Avoid flashing green -> gray -> green when switching pairs while already connected
          if (
            status === 'connecting' &&
            (feedStatusRef.current === 'live' || feedStatusRef.current === 'polling')
          ) {
            return;
          }
          setFeedStatus(status);
        },
        onServerTime: (serverTimeMs) => {
          serverTimeOffsetRef.current = serverTimeMs - Date.now();
        },
        onKline: (incoming) => {
          if (cancelled || activeRequestIdRef.current !== reqId) return;
          let openedNewBar = false;
          setDisplayedMarket((prev) => {
            if (prev.key !== reqKey) return prev;
            if (prev.candles.length === 0) {
              const nextCandles = [incoming];
              marketCacheRef.current.set(reqKey, {
                pair: activePair,
                timeframe: activeTimeframe,
                candles: nextCandles,
                livePrice: incoming.close,
                priceChange24h: prev.priceChange24h,
                updatedAt: Date.now(),
              });
              return {
                ...prev,
                candles: nextCandles,
                livePrice: incoming.close,
              };
            }
            const last = prev.candles[prev.candles.length - 1];
            let nextCandles: Candle[];
            if (incoming.time === last.time) {
              nextCandles = [...prev.candles];
              nextCandles[nextCandles.length - 1] = {
                ...incoming,
                high: Math.max(last.high, incoming.high),
                low: Math.min(last.low, incoming.low),
              };
            } else if (incoming.time > last.time) {
              openedNewBar = true;
              const appended = [...prev.candles, incoming];
              nextCandles =
                appended.length > MAX_CANDLES_IN_MEMORY
                  ? appended.slice(appended.length - MAX_CANDLES_IN_MEMORY)
                  : appended;
            } else {
              return prev;
            }
            const nextPrice = incoming.close > 0 ? incoming.close : prev.livePrice;
            marketCacheRef.current.set(reqKey, {
              pair: activePair,
              timeframe: activeTimeframe,
              candles: nextCandles,
              livePrice: nextPrice,
              priceChange24h: prev.priceChange24h,
              updatedAt: Date.now(),
            });
            return {
              ...prev,
              candles: nextCandles,
              livePrice: nextPrice,
            };
          });
          if (openedNewBar) {
            setSimEpoch((e) => e + 1);
          }
        },
        onTradePrice: (_pairId, price) => {
          if (
            cancelled ||
            activeRequestIdRef.current !== reqId ||
            !Number.isFinite(price) ||
            price <= 0
          ) {
            return;
          }
          pendingTickPrice = price;
          if (tickFlushTimer === null) {
            tickFlushTimer = window.setTimeout(flushPendingTick, 65);
          }
        },
        on24hChange: (_pairId, changePct) => {
          if (cancelled || activeRequestIdRef.current !== reqId) return;
          setDisplayedMarket((prev) => {
            if (prev.key !== reqKey || prev.priceChange24h === changePct) {
              return prev;
            }
            const cachedEntry = marketCacheRef.current.get(reqKey);
            if (cachedEntry) {
              cachedEntry.priceChange24h = changePct;
            }
            return { ...prev, priceChange24h: changePct };
          });
        },
      });
    };

    const runFetch = async () => {
      try {
        const nowMs = Date.now() + serverTimeOffsetRef.current;
        let snapshot;

        const isWarmCache =
          cacheCoversRange &&
          !isExplicitReload &&
          cached &&
          Date.now() - cached.updatedAt < 45_000;

        if (isWarmCache && cached) {
          // Fast incremental refresh: only fetch the latest 20 bars to fill any gap
          const delta = await fetchLiveCandlesAndTicker(
            activePair,
            activeTimeframe,
            20,
            controller.signal
          );
          snapshot = {
            candles: mergeLatestCandles(cached.candles, delta.candles),
            lastPrice: delta.lastPrice,
            priceChangePercent24h: delta.priceChangePercent24h,
          };
        } else if (neededBars > 500) {
          const fetchStart = nowMs - neededBars * tfMs;
          snapshot = await fetchCandlesInRange(
            activePair,
            activeTimeframe,
            fetchStart,
            nowMs,
            neededBars + 60,
            controller.signal
          );
        } else {
          snapshot = await fetchLiveCandlesAndTicker(
            activePair,
            activeTimeframe,
            500,
            controller.signal
          );
        }

        if (cancelled || activeRequestIdRef.current !== reqId) return;

        if (subtleLoaderTimer !== null) {
          window.clearTimeout(subtleLoaderTimer);
          subtleLoaderTimer = null;
        }

        marketCacheRef.current.set(reqKey, {
          pair: activePair,
          timeframe: activeTimeframe,
          candles: snapshot.candles,
          livePrice: snapshot.lastPrice,
          priceChange24h: snapshot.priceChangePercent24h,
          updatedAt: Date.now(),
        });

        setDisplayedMarket({
          key: reqKey,
          pair: activePair,
          timeframe: activeTimeframe,
          candles: snapshot.candles,
          livePrice: snapshot.lastPrice,
          priceChange24h: snapshot.priceChangePercent24h,
        });
        setIsInitialLoading(false);
        setIsSwitchingMarket(false);
        setSimEpoch((e) => e + 1);
      } catch (err) {
        if (cancelled || activeRequestIdRef.current !== reqId) return;
        if (subtleLoaderTimer !== null) {
          window.clearTimeout(subtleLoaderTimer);
          subtleLoaderTimer = null;
        }
        setIsInitialLoading(false);
        setIsSwitchingMarket(false);
        setFeedStatus('error');
        setFeedError(
          err instanceof Error ? err.message : 'Failed to load live feed'
        );
        return;
      }

      if (cancelled || activeRequestIdRef.current !== reqId) return;
      startLiveStream();
    };

    // Debounce slightly ONLY when the user is rapidly clicking through multiple pairs/timeframes
    // (or when already displaying instant cached data) to avoid churning REST/WS connections.
    const delayMs = isExplicitReload
      ? 0
      : isRapidSwitchRef.current
        ? 110
        : cacheCoversRange
          ? 90
          : 0;

    if (delayMs > 0) {
      fetchDebounceTimer = window.setTimeout(() => {
        fetchDebounceTimer = null;
        void runFetch();
      }, delayMs);
    } else {
      void runFetch();
    }

    return () => {
      cancelled = true;
      if (fetchDebounceTimer !== null) window.clearTimeout(fetchDebounceTimer);
      if (subtleLoaderTimer !== null) window.clearTimeout(subtleLoaderTimer);
      if (tickFlushTimer !== null) window.clearTimeout(tickFlushTimer);
      controller.abort();
      if (unsubscribe) unsubscribe();
    };
  }, [activePair, activeTimeframe, candleRange, reloadSeq]);

  // Config corresponding to the currently displayed market (keeps Capital Summary, Chart, Strategy Lab & Trade History 100% synchronized)
  const displayedConfig: AutoTradeConfig = useMemo(() => {
    if (!displayedMarket.key) return activeConfig;
    return (
      sessions[displayedMarket.key] ??
      createDefaultSession(displayedMarket.pair, displayedMarket.timeframe)
    );
  }, [
    sessions,
    displayedMarket.key,
    displayedMarket.pair,
    displayedMarket.timeframe,
    activeConfig,
  ]);

  const displayedCandleCount = displayedMarket.candles.length;
  const displayedFirstCandleTime = displayedMarket.candles[0]?.time ?? 0;
  const displayedLastCandleTime =
    displayedMarket.candles[displayedCandleCount - 1]?.time ?? 0;

  // Deterministic client-side simulation synced 1-to-1 with Strategy Lab's exact window
  const simulation: AutoTradeSimulationResult = useMemo(() => {
    const nowMs = Date.now() + serverTimeOffsetRef.current;
    const candles = displayedMarketRef.current.candles;
    if (!displayedMarket.key || candles.length < 45) {
      return {
        startingCapital: displayedConfig.startingCapital,
        balance: displayedConfig.startingCapital,
        openPosition: null,
        limitOrders: [],
        tradeHistory: [],
        nextTradeNumber: 1,
        latestSignal: null,
        evaluatedBars: 0,
        fromTime: nowMs,
        toTime: nowMs,
      };
    }
    const effectiveBars = candleRange > 0 ? candleRange : 300;
    const win = resolveLabWindow(candles, effectiveBars, null);
    const liveConfig: AutoTradeConfig = {
      ...displayedConfig,
      startedAt: win.startTime,
      stoppedAt: null,
      isRunning: true,
    };
    return simulateSmcMlAutoTrade({
      candles,
      config: liveConfig,
      livePrice: displayedMarketRef.current.livePrice,
      nowMs,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    displayedConfig,
    displayedMarket.key,
    displayedCandleCount,
    displayedFirstCandleTime,
    displayedLastCandleTime,
    candleRange,
    simEpoch,
  ]);

  // Real-time intra-candle TP / SL / Limit Fill detection on live ticks
  useEffect(() => {
    if (
      displayedMarket.livePrice <= 0 ||
      displayedMarket.key !== activeKey
    ) {
      return;
    }
    const price = displayedMarket.livePrice;
    const pos = simulation.openPosition;
    if (pos) {
      const isLong = pos.side === 'LONG';
      const hitTp =
        pos.takeProfit != null &&
        (isLong ? price >= pos.takeProfit : price <= pos.takeProfit);
      const hitSl =
        pos.stopLoss != null &&
        (isLong ? price <= pos.stopLoss : price >= pos.stopLoss);
      const initSl = pos.initialStopLoss ?? pos.stopLoss;
      const initialRisk =
        initSl != null ? Math.abs(pos.entryPrice - initSl) : 0;
      const beTriggerR = displayedConfig.strategyParams?.beTriggerR ?? 1.1;
      const hitBe =
        beTriggerR > 0 &&
        !pos.breakevenActive &&
        initialRisk > 0 &&
        (isLong
          ? price >= pos.entryPrice + initialRisk * beTriggerR
          : price <= pos.entryPrice - initialRisk * beTriggerR);
      if (hitTp || hitSl || hitBe) {
        setSimEpoch((e) => e + 1);
        return;
      }
    }
    const lim = simulation.limitOrders[0];
    if (!pos && lim) {
      const hitLimit =
        lim.side === 'LONG' ? price <= lim.limitPrice : price >= lim.limitPrice;
      if (hitLimit) {
        setSimEpoch((e) => e + 1);
      }
    }
  }, [
    displayedConfig.strategyParams?.beTriggerR,
    displayedMarket.key,
    displayedMarket.livePrice,
    activeKey,
    simulation.openPosition,
    simulation.limitOrders,
  ]);

  // Subtle equity flash when a new trade closes on the active session
  useEffect(() => {
    if (!displayedMarket.key || displayedMarket.key !== activeKey) return;
    const count = simulation.tradeHistory.length;
    const prevCount = prevTradeCountByKeyRef.current[displayedMarket.key];
    if (
      prevCount !== undefined &&
      count > prevCount &&
      simulation.tradeHistory[0]
    ) {
      setLastClosedFlash((prev) => ({
        pnl: simulation.tradeHistory[0].pnl,
        seq: (prev?.seq ?? 0) + 1,
      }));
    }
    prevTradeCountByKeyRef.current[displayedMarket.key] = count;
  }, [simulation.tradeHistory, displayedMarket.key, activeKey]);

  const handleLoadMoreHistory = useCallback(() => {
    const current = displayedMarketRef.current;
    if (
      loadingHistoryRef.current ||
      !current.key ||
      reachedHistoryStartByKeyRef.current[current.key] ||
      current.candles.length === 0 ||
      current.candles.length >= MAX_CANDLES_IN_MEMORY
    ) {
      return;
    }

    const oldestTime = current.candles[0].time;
    const reqPair = current.pair;
    const reqTf = current.timeframe;
    const reqKey = current.key;
    loadingHistoryRef.current = true;
    setIsLoadingMoreHistory(true);

    fetchOlderCandles(reqPair, reqTf, oldestTime, 500)
      .then((older) => {
        if (older.length === 0) {
          reachedHistoryStartByKeyRef.current[reqKey] = true;
          return;
        }
        setDisplayedMarket((prev) => {
          if (prev.key !== reqKey || prev.candles.length === 0) return prev;
          const firstExistingTime = prev.candles[0].time;
          const uniqueOlder = older.filter((c) => c.time < firstExistingTime);
          if (uniqueOlder.length === 0) {
            reachedHistoryStartByKeyRef.current[reqKey] = true;
            return prev;
          }
          const combined = [...uniqueOlder, ...prev.candles];
          marketCacheRef.current.set(reqKey, {
            pair: reqPair,
            timeframe: reqTf,
            candles: combined,
            livePrice: prev.livePrice,
            priceChange24h: prev.priceChange24h,
            updatedAt: Date.now(),
          });
          return { ...prev, candles: combined };
        });
      })
      .catch(() => {
        // Ignore transient pagination error
      })
      .finally(() => {
        loadingHistoryRef.current = false;
        setIsLoadingMoreHistory(false);
      });
  }, []);

  const handleUpdateConfig = useCallback(
    (patch: Partial<AutoTradeConfig>) => {
      let resolvedPatch = patch;
      if (patch.strategyId) {
        const labMatch = labRows.find((r) => r.strategyId === patch.strategyId);
        if (labMatch) {
          resolvedPatch = {
            ...patch,
            strategyParams: sanitizeStrategyParams(
              labMatch.params,
              patch.strategyId
            ),
          };
        }
      }
      setSessions((prev) => {
        const key = makeSessionKey(activePair, activeTimeframe);
        const cur =
          prev[key] ?? createDefaultSession(activePair, activeTimeframe);
        return {
          ...prev,
          [key]: {
            ...cur,
            ...resolvedPatch,
            pair: activePair,
            timeframe: activeTimeframe,
          },
        };
      });
      setSelectedTradeId(null);
    },
    [activePair, activeTimeframe, labRows]
  );

  const handleJumpToSection = useCallback((sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleSelectLabStrategy = useCallback(
    (
      strategyId: StrategyId,
      strategyParams: StrategyParams,
      scrollToHistory = false
    ) => {
      setSelectedTradeId(null);
      setFocusRequest(null);
      setSessions((prev) => {
        const key = makeSessionKey(activePair, activeTimeframe);
        const cur =
          prev[key] ?? createDefaultSession(activePair, activeTimeframe);
        return {
          ...prev,
          [key]: {
            ...cur,
            pair: activePair,
            timeframe: activeTimeframe,
            strategyId,
            strategyParams: sanitizeStrategyParams(strategyParams, strategyId),
          },
        };
      });
      setSimEpoch((e) => e + 1);
      if (scrollToHistory) {
        window.setTimeout(() => {
          handleJumpToSection('trade-history-section');
        }, 40);
      }
    },
    [activePair, activeTimeframe, handleJumpToSection]
  );

  const handleSelectStrategyById = useCallback(
    (strategyId: StrategyId) => {
      const labMatch = labRows.find((r) => r.strategyId === strategyId);
      const nextParams =
        labMatch?.params ??
        STRATEGY_MAP[strategyId]?.defaultParams ??
        DEFAULT_STRATEGY_PARAMS;
      handleSelectLabStrategy(strategyId, nextParams, false);
    },
    [labRows, handleSelectLabStrategy]
  );

  // Keep active strategy params 100% synced with Strategy Lab's benchmark (including Auto-Tune)
  const handleLabResultsChange = useCallback(
    (rows: StrategyLabBenchmarkRow[], resultMarketKey: string) => {
      if (!resultMarketKey || resultMarketKey !== displayedMarketRef.current.key) {
        return;
      }
      setLabRows(rows);
      if (rows.length === 0) return;

      const market = displayedMarketRef.current;
      setSessions((prev) => {
        const cur =
          prev[resultMarketKey] ??
          createDefaultSession(market.pair, market.timeframe);
        const match =
          rows.find((r) => r.strategyId === cur.strategyId) ?? rows[0];
        if (!match) return prev;

        const nextParams = sanitizeStrategyParams(
          match.params,
          match.strategyId
        );
        const sameStrategy = cur.strategyId === match.strategyId;
        const sameParams =
          Math.abs(cur.strategyParams.rrTarget - nextParams.rrTarget) < 0.01 &&
          Math.abs(cur.strategyParams.beTriggerR - nextParams.beTriggerR) < 0.01 &&
          cur.strategyParams.useTrailing === nextParams.useTrailing &&
          cur.strategyParams.adxMin === nextParams.adxMin &&
          cur.strategyParams.strictConfluence === nextParams.strictConfluence;

        if (sameStrategy && sameParams && prev[resultMarketKey]) {
          return prev;
        }

        return {
          ...prev,
          [resultMarketKey]: {
            ...cur,
            pair: market.pair,
            timeframe: market.timeframe,
            strategyId: match.strategyId,
            strategyParams: nextParams,
          },
        };
      });
    },
    []
  );

  const handleFocusTrade = useCallback((trade: ClosedTrade) => {
    setShowHistory(true);
    setSelectedTradeId(trade.id);
    setFocusRequest((prev) => ({ trade, seq: (prev?.seq ?? 0) + 1 }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleAddToLiveTest = useCallback(
    (
      strategyId: StrategyId,
      strategyParams: StrategyParams,
      wasTuned?: boolean
    ) => {
      const currentMarket = displayedMarketRef.current;
      const seedMarket =
        currentMarket.pair === activePair &&
        currentMarket.timeframe === activeTimeframe &&
        currentMarket.candles.length >= 45
          ? {
              candles: currentMarket.candles,
              livePrice: currentMarket.livePrice,
              priceChange24h: currentMarket.priceChange24h,
            }
          : undefined;

      const { bot } = liveTest.addBot(
        {
          pair: activePair,
          timeframe: activeTimeframe,
          strategyId,
          strategyParams,
          wasTuned,
          startingCapital: activeConfig.startingCapital,
          sizePercent: activeConfig.sizePercent,
          leverage: activeConfig.leverage,
          feeRate: activeConfig.feeRate,
          slippageRate: activeConfig.slippageRate,
        },
        seedMarket
      );

      setHighlightBotId(bot.id);
      window.setTimeout(() => {
        setHighlightBotId((prev) => (prev === bot.id ? null : prev));
      }, 3200);
    },
    [activePair, activeTimeframe, activeConfig, liveTest]
  );

  const handleAddToBacktest = useCallback(
    (
      strategyId: StrategyId,
      strategyParams: StrategyParams,
      wasTuned?: boolean
    ) => {
      const { bot } = backtest.addBot({
        pair: activePair,
        timeframe: activeTimeframe,
        strategyId,
        strategyParams,
        wasTuned,
        startingCapital: activeConfig.startingCapital,
        sizePercent: activeConfig.sizePercent,
        leverage: activeConfig.leverage,
        feeRate: activeConfig.feeRate,
        slippageRate: activeConfig.slippageRate,
      });

      setHighlightBacktestBotId(bot.id);
      window.setTimeout(() => {
        setHighlightBacktestBotId((prev) => (prev === bot.id ? null : prev));
      }, 3200);
    },
    [activePair, activeTimeframe, activeConfig, backtest]
  );

  const handleInspectBotOnChart = useCallback(
    (
      bot: Pick<
        LiveTestBot | BacktestBot,
        | 'pair'
        | 'timeframe'
        | 'startingCapital'
        | 'sizePercent'
        | 'leverage'
        | 'feeRate'
        | 'slippageRate'
        | 'strategyId'
        | 'strategyParams'
      >
    ) => {
      const nextKey = makeSessionKey(bot.pair, bot.timeframe);
      setLabRows([]);
      setSelectedTradeId(null);
      setFocusRequest(null);
      setSessions((prev) => {
        const cur = prev[nextKey] ?? createDefaultSession(bot.pair, bot.timeframe);
        return {
          ...prev,
          [nextKey]: {
            ...cur,
            pair: bot.pair,
            timeframe: bot.timeframe,
            startingCapital: bot.startingCapital,
            sizePercent: bot.sizePercent,
            leverage: bot.leverage,
            feeRate: bot.feeRate,
            slippageRate: bot.slippageRate,
            strategyId: bot.strategyId,
            strategyParams: sanitizeStrategyParams(
              bot.strategyParams,
              bot.strategyId
            ),
          },
        };
      });
      setActivePair(bot.pair);
      setActiveTimeframe(bot.timeframe);
      applyCachedSwitchIfAvailable(bot.pair, bot.timeframe);
      setSimEpoch((e) => e + 1);
      setActivePage('lab');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [applyCachedSwitchIfAvailable]
  );

  const displayedPrice =
    displayedMarket.livePrice > 0
      ? displayedMarket.livePrice
      : (displayedMarket.candles[displayedMarket.candles.length - 1]?.close ?? 0);

  const livePricesMap = useMemo(
    () => ({ [displayedMarket.pair]: displayedPrice }),
    [displayedMarket.pair, displayedPrice]
  );

  const latestSignal = simulation.latestSignal;
  const globalOpenStats =
    simulation.openPosition && displayedPrice > 0
      ? calculateUnrealizedPnl(simulation.openPosition, displayedPrice)
      : null;
  const globalLiveEquity = Math.max(
    0,
    simulation.balance + (globalOpenStats?.pnl ?? 0)
  );
  const globalNetProfit = globalLiveEquity - simulation.startingCapital;
  const globalNetProfitPct =
    simulation.startingCapital > 0
      ? (globalNetProfit / simulation.startingCapital) * 100
      : 0;

  return (
    <div className="min-h-screen flex flex-col bg-[#080C14] text-slate-100">
      {/* Clean Unified Single-Row Sticky Top Bar */}
      <header className="sticky top-0 z-40 shrink-0 border-b border-slate-800/80 bg-[#0B101A]/95 backdrop-blur-sm">
        <div className="max-w-[1680px] w-full mx-auto h-14 px-3 sm:px-5 flex items-center justify-between gap-3">
          {/* Left: Contextual Market Pair & Live Price (Strategy Lab) or Title (Live Test) */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {activePage === 'lab' ? (
              <>
                <MarketPairPicker
                  activePair={activePair}
                  runningPairs={liveTest.runningPairs}
                  onSelectPair={handleSelectPair}
                />

                <span
                  aria-hidden="true"
                  className="h-4 w-px bg-slate-800 shrink-0"
                />

                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="font-mono text-sm sm:text-base lg:text-lg font-bold tracking-tight text-slate-50 tabular-nums whitespace-nowrap">
                    {displayedPrice > 0
                      ? formatPrice(displayedPrice, displayedMarket.pair)
                      : '—'}
                  </span>
                  {displayedPrice > 0 && (
                    <span
                      className={`font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                        displayedMarket.priceChange24h >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {displayedMarket.priceChange24h >= 0 ? '▲' : '▼'}{' '}
                      {formatPercent(displayedMarket.priceChange24h)}
                    </span>
                  )}
                  <span className="hidden xl:flex items-center gap-1.5 text-[11px] font-medium text-slate-500 whitespace-nowrap">
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full ${
                        feedStatus === 'live'
                          ? 'bg-emerald-400'
                          : feedStatus === 'polling'
                            ? 'bg-amber-400'
                            : feedStatus === 'error'
                              ? 'bg-rose-500'
                              : 'bg-slate-500'
                      }`}
                    />
                    <span>
                      {feedStatus === 'live'
                        ? t.liveFeed
                        : feedStatus === 'polling'
                          ? t.pollingFeed
                          : t.connectingFeed}
                    </span>
                  </span>
                </div>
              </>
            ) : activePage === 'backtest' ? (
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-4 h-4 shrink-0 text-sky-400" />
                <span className="text-sm sm:text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap">
                  Backtest
                </span>
                {backtest.bots.length > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    · {backtest.bots.length}{' '}
                    {backtest.bots.length === 1 ? 'pair' : 'pairs'}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <Radio
                  className={`w-4 h-4 shrink-0 ${
                    liveTest.portfolio.activeBotsCount > 0
                      ? 'text-emerald-400'
                      : 'text-slate-400'
                  }`}
                />
                <span className="text-sm sm:text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap">
                  Live Test
                </span>
                {liveTest.bots.length > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    · {liveTest.portfolio.activeBotsCount}/{liveTest.bots.length}{' '}
                    running
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Right: Contextual Equity Readout + PWA Install */}
          <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums whitespace-nowrap shrink-0">
            {activePage === 'lab' ? (
              <>
                <button
                  type="button"
                  onClick={() => handleJumpToSection('trade-history-section')}
                  title="Jump to Trade History"
                  className="flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <span className="hidden lg:inline font-sans text-[11px] text-slate-500">
                    Equity
                  </span>
                  <span className="font-semibold text-slate-100">
                    {formatCurrency(globalLiveEquity)}
                  </span>
                  <span
                    className={
                      globalNetProfit > 0
                        ? 'text-emerald-400'
                        : globalNetProfit < 0
                          ? 'text-rose-400'
                          : 'text-slate-500'
                    }
                  >
                    ({formatPercent(globalNetProfitPct)})
                  </span>
                </button>

                {simulation.openPosition && globalOpenStats && (
                  <button
                    type="button"
                    onClick={() => handleJumpToSection('trade-history-section')}
                    className="hidden sm:flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-700/80 bg-[#131C2E] hover:border-slate-600 transition-colors cursor-pointer"
                  >
                    <span
                      className={`font-semibold ${
                        simulation.openPosition.side === 'LONG'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {simulation.openPosition.side}
                    </span>
                    <span
                      className={
                        globalOpenStats.pnl >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }
                    >
                      {formatCurrency(globalOpenStats.pnl, true)}
                    </span>
                  </button>
                )}
              </>
            ) : activePage === 'backtest' ? (
              backtest.bots.length > 0 ? (
                <div className="flex items-center gap-2 text-slate-300">
                  <span className="hidden sm:inline font-sans text-[11px] text-slate-500">
                    Backtest
                  </span>
                  <span className="font-semibold text-slate-100">
                    {formatCurrency(backtest.portfolio.totalFinalEquity)}
                  </span>
                  <span
                    className={
                      backtest.portfolio.totalNetProfit > 0
                        ? 'text-emerald-400'
                        : backtest.portfolio.totalNetProfit < 0
                          ? 'text-rose-400'
                          : 'text-slate-500'
                    }
                  >
                    ({formatPercent(backtest.portfolio.totalNetProfitPct)})
                  </span>
                </div>
              ) : null
            ) : liveTest.bots.length > 0 ? (
              <div className="flex items-center gap-2 text-slate-300">
                <span className="hidden sm:inline font-sans text-[11px] text-slate-500">
                  Portfolio
                </span>
                <span className="font-semibold text-slate-100">
                  {formatCurrency(liveTest.portfolio.totalLiveEquity)}
                </span>
                <span
                  className={
                    liveTest.portfolio.totalNetProfit > 0
                      ? 'text-emerald-400'
                      : liveTest.portfolio.totalNetProfit < 0
                        ? 'text-rose-400'
                        : 'text-slate-500'
                  }
                >
                  ({formatPercent(liveTest.portfolio.totalNetProfitPct)})
                </span>
              </div>
            ) : null}

            <PWAInstallButton />
          </div>
        </div>
      </header>

      {/* Main Workspace: Strategy Lab (kept mounted for instant tab switching) & Live Test Page */}
      <main className="flex-1 max-w-[1680px] w-full mx-auto px-3 sm:px-5 py-4 pb-24">
        {/* Page 1: Strategy Lab */}
        <div className={activePage === 'lab' ? 'space-y-4' : 'hidden'}>
          {/* Primary Above-the-Fold Split: Live Chart (Left) + Unified Strategy Lab & Settings (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_384px] xl:grid-cols-[minmax(0,1fr)_412px] gap-4 items-stretch">
            {/* Left Focal Anchor: Live Candlestick Chart */}
            <section
              aria-label="Live Candlestick Chart"
              className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden flex flex-col min-w-0"
            >
              <ChartToolbar
                config={displayedConfig}
                latestSignal={latestSignal}
                showSmc={showSmc}
                onToggleSmc={() => setShowSmc((v) => !v)}
                showHistory={showHistory}
                onToggleHistory={() => setShowHistory((v) => !v)}
                showEma={showEma}
                onToggleEma={() => setShowEma((v) => !v)}
                t={t}
              />
              <div className="flex-1 min-h-[420px] sm:min-h-[520px] lg:min-h-[600px] flex flex-col min-w-0">
                <TradingChart
                  marketKey={displayedMarket.key}
                  pair={displayedMarket.pair}
                  timeframe={displayedMarket.timeframe}
                  strategyId={displayedConfig.strategyId}
                  strategyParams={displayedConfig.strategyParams}
                  candles={displayedMarket.candles}
                  livePrice={displayedPrice}
                  showSmc={showSmc}
                  showHistory={showHistory}
                  showEma={showEma}
                  isLoading={isInitialLoading}
                  isSwitching={isSwitchingMarket}
                  isLoadingMoreHistory={isLoadingMoreHistory}
                  onLoadMoreHistory={handleLoadMoreHistory}
                  errorMessage={feedError}
                  onRetryFeed={() => setReloadSeq((n) => n + 1)}
                  autoStartTime={simulation.fromTime}
                  openPosition={simulation.openPosition}
                  limitOrders={simulation.limitOrders}
                  closedTrades={simulation.tradeHistory}
                  selectedTradeId={selectedTradeId}
                  focusRequest={focusRequest}
                  onSelectTrade={setSelectedTradeId}
                  t={t}
                />
              </div>
            </section>

            {/* Right Unified Cockpit: Live KPIs + Simulation Settings + Ranked 5-Strategy Lab */}
            <StrategyLabSidebar
              marketKey={displayedMarket.key}
              expectedMarketKey={activeKey}
              isMarketLoading={isInitialLoading || isSwitchingMarket}
              candles={displayedMarket.candles}
              livePrice={displayedPrice}
              config={activeConfig}
              displayedConfig={displayedConfig}
              startingCapital={simulation.startingCapital}
              balance={simulation.balance}
              openPosition={simulation.openPosition}
              tradeHistory={simulation.tradeHistory}
              lastClosedFlash={lastClosedFlash}
              activeTimeframe={activeTimeframe}
              onSelectTimeframe={handleSelectTimeframe}
              candleRange={candleRange}
              onChangeCandleRange={setCandleRange}
              onUpdateConfig={handleUpdateConfig}
              onSelectStrategy={handleSelectLabStrategy}
              liveTestBots={liveTest.bots}
              onAddToLiveTest={handleAddToLiveTest}
              backtestBots={backtest.bots}
              onAddToBacktest={handleAddToBacktest}
              onLabResultsChange={handleLabResultsChange}
              t={t}
            />
          </div>

          {/* Per-Strategy Trade History: Directly Beneath Chart + Strategy Lab */}
          <TradeHistoryTable
            activeStrategyId={displayedConfig.strategyId}
            labRows={labRows}
            onSelectStrategyId={handleSelectStrategyById}
            openPosition={simulation.openPosition}
            limitOrders={simulation.limitOrders}
            livePrices={livePricesMap}
            positionMarkPrice={displayedPrice}
            trades={simulation.tradeHistory}
            selectedTradeId={selectedTradeId}
            onFocusTrade={handleFocusTrade}
            t={t}
          />
        </div>

        {/* Page 2: Multi-Pair Historical Backtest */}
        {activePage === 'backtest' && (
          <BacktestPage
            portfolio={backtest.portfolio}
            period={backtest.period}
            onSelectPeriod={backtest.selectPeriod}
            lossLearning={backtest.lossLearning}
            onToggleLossLearning={backtest.toggleLossLearning}
            isRunning={backtest.isRunning}
            progress={backtest.progress}
            lastRunAtMs={backtest.lastRunAtMs}
            highlightBotId={highlightBacktestBotId}
            onRunBacktest={backtest.runBacktest}
            onUpdateBotSettings={backtest.updateBotSettings}
            onUpdateAllBotsSettings={backtest.updateAllBotsSettings}
            onRemoveBot={backtest.removeBot}
            onClearAll={backtest.clearAllBots}
            onGoToLab={() => {
              setActivePage('lab');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onInspectBotOnChart={handleInspectBotOnChart}
          />
        )}

        {/* Page 3: Multi-Pair Live Test Portfolio */}
        {activePage === 'live' && (
          <LiveTestPage
            portfolio={liveTest.portfolio}
            lossLearning={liveTest.lossLearning}
            onToggleLossLearning={liveTest.toggleLossLearning}
            feedStatus={liveTest.feedStatus}
            isSyncing={liveTest.isSyncing}
            highlightBotId={highlightBotId}
            onUpdateBotSettings={liveTest.updateBotSettings}
            onUpdateAllBotsSettings={liveTest.updateAllBotsSettings}
            onToggleBot={liveTest.toggleBotRunning}
            onPauseAll={liveTest.pauseAllBots}
            onResumeAll={liveTest.resumeAllBots}
            onResetBot={liveTest.resetBot}
            onRemoveBot={liveTest.removeBot}
            onSyncAll={liveTest.syncAllNow}
            onGoToLab={() => {
              setActivePage('lab');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onInspectBotOnChart={handleInspectBotOnChart}
          />
        )}
      </main>

      {/* Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Primary Workspace"
        className="fixed bottom-0 inset-x-0 z-40 border-t border-slate-800/80 bg-[#0B101A]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        <div className="max-w-lg mx-auto grid grid-cols-3 h-14 px-2">
          <button
            type="button"
            onClick={() => {
              setActivePage('lab');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            aria-current={activePage === 'lab' ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              activePage === 'lab'
                ? 'text-slate-50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <span
              aria-hidden="true"
              className={`absolute top-0 h-0.5 w-12 rounded-full transition-opacity ${
                activePage === 'lab'
                  ? 'bg-sky-400 opacity-100'
                  : 'opacity-0'
              }`}
            />
            <FlaskConical
              className={`w-4 h-4 ${
                activePage === 'lab' ? 'text-sky-400' : 'text-slate-500'
              }`}
            />
            <span className="text-[11px] font-medium whitespace-nowrap">
              Strategy Lab
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActivePage('backtest');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            aria-current={activePage === 'backtest' ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              activePage === 'backtest'
                ? 'text-slate-50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <span
              aria-hidden="true"
              className={`absolute top-0 h-0.5 w-12 rounded-full transition-opacity ${
                activePage === 'backtest'
                  ? 'bg-sky-400 opacity-100'
                  : 'opacity-0'
              }`}
            />
            <History
              className={`w-4 h-4 ${
                activePage === 'backtest'
                  ? 'text-sky-400'
                  : backtest.bots.length > 0
                    ? 'text-sky-400/80'
                    : 'text-slate-500'
              }`}
            />
            <span className="flex items-center gap-1 text-[11px] font-medium whitespace-nowrap">
              <span>Backtest</span>
              {backtest.bots.length > 0 && (
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    activePage === 'backtest'
                      ? 'text-sky-300'
                      : 'text-slate-400'
                  }`}
                >
                  ({backtest.bots.length})
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActivePage('live');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            aria-current={activePage === 'live' ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              activePage === 'live'
                ? 'text-slate-50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <span
              aria-hidden="true"
              className={`absolute top-0 h-0.5 w-12 rounded-full transition-opacity ${
                activePage === 'live'
                  ? 'bg-emerald-400 opacity-100'
                  : 'opacity-0'
              }`}
            />
            <span className="relative inline-flex items-center justify-center">
              <Radio
                className={`w-4 h-4 ${
                  activePage === 'live'
                    ? 'text-emerald-400'
                    : liveTest.portfolio.activeBotsCount > 0
                      ? 'text-emerald-400/80'
                      : 'text-slate-500'
                }`}
              />
              {liveTest.portfolio.activeBotsCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400"
                />
              )}
            </span>
            <span className="flex items-center gap-1 text-[11px] font-medium whitespace-nowrap">
              <span>Live Test</span>
              {liveTest.bots.length > 0 && (
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    activePage === 'live'
                      ? 'text-emerald-300'
                      : 'text-slate-400'
                  }`}
                >
                  ({liveTest.bots.length})
                </span>
              )}
            </span>
          </button>
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
