import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AutoTradeConfig,
  AutoTradeSimulationResult,
  Candle,
  ClosedTrade,
  FeedStatus,
  Language,
  PairId,
  Timeframe,
} from './types/trading';
import {
  DEFAULT_FEE_RATE,
  DEFAULT_SLIPPAGE_RATE,
  MARKET_PAIRS,
  TIMEFRAME_MS,
  TIMEFRAMES,
} from './engine/marketEngine';
import { simulateSmcMlAutoTrade } from './engine/smcMlEngine';
import {
  fetchCandlesInRange,
  fetchLiveCandlesAndTicker,
  fetchOlderCandles,
  subscribeLiveMarketStream,
} from './services/liveMarketFeed';
import { TRANSLATIONS } from './i18n/translations';
import { CapitalSummaryBar } from './components/CapitalSummaryBar';
import { TradingChart } from './components/TradingChart';
import { AutoTradeBar } from './components/AutoTradeBar';
import { TradeHistoryTable } from './components/TradeHistoryTable';

const STORAGE_SESSIONS_KEY = 'paperpulse_auto_sessions_v2';
const LEGACY_SESSION_KEY = 'paperpulse_auto_session_v1';
const STORAGE_VIEW_KEY = 'paperpulse_view_v2';
const STORAGE_LANG_KEY = 'paperpulse_lang_v1';
const DEFAULT_CAPITAL = 10_000;
const WARMUP_BARS = 220;
const MAX_CANDLES_IN_MEMORY = 5500;

function makeSessionKey(pair: PairId, timeframe: Timeframe): string {
  return `${pair}__${timeframe}`;
}

function createDefaultSession(
  pair: PairId,
  timeframe: Timeframe,
  defaults?: Partial<
    Pick<
      AutoTradeConfig,
      'startingCapital' | 'sizePercent' | 'leverage' | 'feeRate' | 'slippageRate'
    >
  >
): AutoTradeConfig {
  return {
    pair,
    timeframe,
    startingCapital: defaults?.startingCapital ?? DEFAULT_CAPITAL,
    sizePercent: defaults?.sizePercent ?? 100,
    leverage: defaults?.leverage ?? 5,
    feeRate: defaults?.feeRate ?? DEFAULT_FEE_RATE,
    slippageRate: defaults?.slippageRate ?? DEFAULT_SLIPPAGE_RATE,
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
  const validPair = MARKET_PAIRS.some((p) => p.id === raw?.pair)
    ? (raw!.pair as PairId)
    : fallbackPair;
  const validTf = TIMEFRAMES.some((tf) => tf.id === raw?.timeframe)
    ? (raw!.timeframe as Timeframe)
    : fallbackTf;
  const cap =
    typeof raw?.startingCapital === 'number' &&
    Number.isFinite(raw.startingCapital) &&
    raw.startingCapital >= 10
      ? raw.startingCapital
      : DEFAULT_CAPITAL;
  return {
    pair: validPair,
    timeframe: validTf,
    startingCapital: cap,
    sizePercent: typeof raw?.sizePercent === 'number' ? raw.sizePercent : 100,
    leverage: typeof raw?.leverage === 'number' ? raw.leverage : 5,
    feeRate: typeof raw?.feeRate === 'number' ? raw.feeRate : DEFAULT_FEE_RATE,
    slippageRate:
      typeof raw?.slippageRate === 'number'
        ? raw.slippageRate
        : DEFAULT_SLIPPAGE_RATE,
    startedAt: typeof raw?.startedAt === 'number' ? raw.startedAt : null,
    stoppedAt: typeof raw?.stoppedAt === 'number' ? raw.stoppedAt : null,
    isRunning: Boolean(raw?.isRunning && typeof raw?.startedAt === 'number'),
  };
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
        const validPair = MARKET_PAIRS.some((p) => p.id === pPart)
          ? (pPart as PairId)
          : 'BTC/USDT';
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

function loadSavedView(): { pair: PairId; timeframe: Timeframe } {
  try {
    const raw = localStorage.getItem(STORAGE_VIEW_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { pair?: PairId; timeframe?: Timeframe };
      const validPair = MARKET_PAIRS.some((p) => p.id === parsed.pair)
        ? (parsed.pair as PairId)
        : 'BTC/USDT';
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

function loadSavedLanguage(): Language {
  try {
    return localStorage.getItem(STORAGE_LANG_KEY) === 'mm' ? 'mm' : 'en';
  } catch {
    return 'en';
  }
}

export default function App() {
  const initialView = useRef(loadSavedView());
  const [activePair, setActivePair] = useState<PairId>(initialView.current.pair);
  const [activeTimeframe, setActiveTimeframe] = useState<Timeframe>(
    initialView.current.timeframe
  );
  const [sessions, setSessions] =
    useState<Record<string, AutoTradeConfig>>(loadSavedSessions);
  const [language, setLanguage] = useState<Language>(loadSavedLanguage);

  const activeKey = makeSessionKey(activePair, activeTimeframe);
  const activeConfig: AutoTradeConfig = useMemo(() => {
    return (
      sessions[activeKey] ?? createDefaultSession(activePair, activeTimeframe)
    );
  }, [sessions, activeKey, activePair, activeTimeframe]);

  // Which pairs & timeframes currently have an active running Auto Trade session
  const runningPairsSet = useMemo(() => {
    const set = new Set<PairId>();
    for (const s of Object.values(sessions)) {
      if (s.isRunning) set.add(s.pair);
    }
    return set;
  }, [sessions]);

  const runningTimeframesForActivePair = useMemo(() => {
    const list: Timeframe[] = [];
    for (const tf of TIMEFRAMES) {
      const s = sessions[makeSessionKey(activePair, tf.id)];
      if (s?.isRunning) list.push(tf.id);
    }
    return list;
  }, [sessions, activePair]);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesMarketKey, setCandlesMarketKey] = useState<string>('');
  const [livePrice, setLivePrice] = useState<number>(0);
  const [priceChange24h, setPriceChange24h] = useState<number>(0);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('connecting');
  const [isLoadingCandles, setIsLoadingCandles] = useState<boolean>(true);
  const [isSyncingRange, setIsSyncingRange] = useState<boolean>(false);
  const [isLoadingMoreHistory, setIsLoadingMoreHistory] =
    useState<boolean>(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState<number>(0);
  const [simEpoch, setSimEpoch] = useState<number>(0);

  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    trade: ClosedTrade;
    seq: number;
  } | null>(null);
  const [lastClosedFlash, setLastClosedFlash] = useState<{
    pnl: number;
    seq: number;
  } | null>(null);

  const candlesRef = useRef<Candle[]>(candles);
  candlesRef.current = candles;
  const livePriceRef = useRef<number>(livePrice);
  livePriceRef.current = livePrice;
  const serverTimeOffsetRef = useRef<number>(0);
  const loadingHistoryRef = useRef<boolean>(false);
  const reachedHistoryStartRef = useRef<boolean>(false);
  const prevTradeCountByKeyRef = useRef<Record<string, number>>({});

  const t = TRANSLATIONS[language];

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
        JSON.stringify({ pair: activePair, timeframe: activeTimeframe })
      );
    } catch {
      // ignore
    }
  }, [activePair, activeTimeframe]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LANG_KEY, language);
    } catch {
      // ignore
    }
  }, [language]);

  // Fetch Binance OHLCV candles for the active (pair, timeframe) covering [Start Date - warmup .. Current Date]
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    const reqKey = makeSessionKey(activePair, activeTimeframe);
    const hasRangeSession = activeConfig.startedAt !== null;

    setIsLoadingCandles(true);
    setIsSyncingRange(hasRangeSession);
    setIsLoadingMoreHistory(false);
    loadingHistoryRef.current = false;
    reachedHistoryStartRef.current = false;
    setFeedError(null);
    setCandles([]);
    setCandlesMarketKey('');
    setLivePrice(0);
    setSelectedTradeId(null);

    const init = async () => {
      try {
        const nowMs = Date.now() + serverTimeOffsetRef.current;
        const tfMs = TIMEFRAME_MS[activeTimeframe];

        let snapshot;
        if (activeConfig.startedAt !== null) {
          const fetchStart = activeConfig.startedAt - WARMUP_BARS * tfMs;
          const fetchEnd = activeConfig.isRunning
            ? nowMs
            : Math.max(nowMs, activeConfig.stoppedAt ?? nowMs);
          snapshot = await fetchCandlesInRange(
            activePair,
            activeTimeframe,
            fetchStart,
            fetchEnd,
            MAX_CANDLES_IN_MEMORY,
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

        if (cancelled) return;

        setCandles(snapshot.candles);
        setCandlesMarketKey(reqKey);
        setPriceChange24h(snapshot.priceChangePercent24h);
        setLivePrice(snapshot.lastPrice);
        setIsLoadingCandles(false);
        setIsSyncingRange(false);
        setSimEpoch((e) => e + 1);
      } catch (err) {
        if (cancelled) return;
        setIsLoadingCandles(false);
        setIsSyncingRange(false);
        setFeedStatus('error');
        setFeedError(
          err instanceof Error ? err.message : 'Failed to load live feed'
        );
        return;
      }

      if (cancelled) return;

      unsubscribe = subscribeLiveMarketStream(activePair, activeTimeframe, {
        onStatus: (status) => {
          if (!cancelled) setFeedStatus(status);
        },
        onServerTime: (serverTimeMs) => {
          serverTimeOffsetRef.current = serverTimeMs - Date.now();
        },
        onKline: (incoming) => {
          if (cancelled) return;
          let openedNewBar = false;
          setCandles((prev) => {
            if (prev.length === 0) return [incoming];
            const last = prev[prev.length - 1];
            if (incoming.time === last.time) {
              const updated = [...prev];
              updated[updated.length - 1] = {
                ...incoming,
                high: Math.max(last.high, incoming.high),
                low: Math.min(last.low, incoming.low),
              };
              return updated;
            }
            if (incoming.time > last.time) {
              openedNewBar = true;
              const next = [...prev, incoming];
              return next.length > MAX_CANDLES_IN_MEMORY
                ? next.slice(next.length - MAX_CANDLES_IN_MEMORY)
                : next;
            }
            return prev;
          });
          if (openedNewBar) {
            setSimEpoch((e) => e + 1);
          }
        },
        onTradePrice: (_pairId, price) => {
          if (cancelled || !Number.isFinite(price) || price <= 0) return;
          setLivePrice(price);
          setCandles((prev) => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            if (
              last.close === price &&
              price <= last.high &&
              price >= last.low
            ) {
              return prev;
            }
            const updated = [...prev];
            updated[updated.length - 1] = {
              ...last,
              close: price,
              high: Math.max(last.high, price),
              low: Math.min(last.low, price),
            };
            return updated;
          });
        },
        on24hChange: (_pairId, changePct) => {
          if (!cancelled) {
            setPriceChange24h(changePct);
          }
        },
      });
    };

    void init();

    return () => {
      cancelled = true;
      controller.abort();
      if (unsubscribe) unsubscribe();
    };
  }, [
    activePair,
    activeTimeframe,
    activeConfig.startedAt,
    activeConfig.isRunning,
    activeConfig.stoppedAt,
    reloadSeq,
  ]);

  // Deterministic client-side ML + SMC simulation for the currently viewed (pair, timeframe) session
  const simulation: AutoTradeSimulationResult = useMemo(() => {
    const nowMs = Date.now() + serverTimeOffsetRef.current;
    // Guard against stale candles from a previous pair/timeframe while switching
    if (candlesMarketKey !== activeKey || candlesRef.current.length === 0) {
      return {
        startingCapital: activeConfig.startingCapital,
        balance: activeConfig.startingCapital,
        openPosition: null,
        limitOrders: [],
        tradeHistory: [],
        nextTradeNumber: 1,
        latestSignal: null,
        evaluatedBars: 0,
        fromTime: activeConfig.startedAt ?? nowMs,
        toTime: activeConfig.isRunning
          ? nowMs
          : (activeConfig.stoppedAt ?? nowMs),
      };
    }
    return simulateSmcMlAutoTrade({
      candles: candlesRef.current,
      config: activeConfig,
      livePrice: livePriceRef.current,
      nowMs,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConfig, activeKey, candlesMarketKey, simEpoch]);

  // Real-time intra-candle TP / SL / Limit Fill detection on live ticks
  useEffect(() => {
    if (!activeConfig.isRunning || livePrice <= 0 || candlesMarketKey !== activeKey)
      return;
    const pos = simulation.openPosition;
    if (pos) {
      const isLong = pos.side === 'LONG';
      const hitTp =
        pos.takeProfit != null &&
        (isLong ? livePrice >= pos.takeProfit : livePrice <= pos.takeProfit);
      const hitSl =
        pos.stopLoss != null &&
        (isLong ? livePrice <= pos.stopLoss : livePrice >= pos.stopLoss);
      if (hitTp || hitSl) {
        setSimEpoch((e) => e + 1);
        return;
      }
    }
    const lim = simulation.limitOrders[0];
    if (!pos && lim) {
      const hitLimit =
        lim.side === 'LONG'
          ? livePrice <= lim.limitPrice
          : livePrice >= lim.limitPrice;
      if (hitLimit) {
        setSimEpoch((e) => e + 1);
      }
    }
  }, [
    activeConfig.isRunning,
    activeKey,
    candlesMarketKey,
    livePrice,
    simulation.openPosition,
    simulation.limitOrders,
  ]);

  // Subtle equity flash when a new trade closes on the active session
  useEffect(() => {
    if (candlesMarketKey !== activeKey) return;
    const count = simulation.tradeHistory.length;
    const prevCount = prevTradeCountByKeyRef.current[activeKey];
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
    prevTradeCountByKeyRef.current[activeKey] = count;
  }, [simulation.tradeHistory, activeKey, candlesMarketKey]);

  const handleLoadMoreHistory = useCallback(() => {
    if (
      loadingHistoryRef.current ||
      reachedHistoryStartRef.current ||
      candlesRef.current.length === 0 ||
      candlesRef.current.length >= MAX_CANDLES_IN_MEMORY
    ) {
      return;
    }

    const oldestTime = candlesRef.current[0].time;
    const reqPair = activePair;
    const reqTf = activeTimeframe;
    loadingHistoryRef.current = true;
    setIsLoadingMoreHistory(true);

    fetchOlderCandles(reqPair, reqTf, oldestTime, 500)
      .then((older) => {
        if (older.length === 0) {
          reachedHistoryStartRef.current = true;
          return;
        }
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const firstExistingTime = prev[0].time;
          const uniqueOlder = older.filter((c) => c.time < firstExistingTime);
          if (uniqueOlder.length === 0) {
            reachedHistoryStartRef.current = true;
            return prev;
          }
          return [...uniqueOlder, ...prev];
        });
      })
      .catch(() => {
        // Ignore transient pagination error
      })
      .finally(() => {
        loadingHistoryRef.current = false;
        setIsLoadingMoreHistory(false);
      });
  }, [activePair, activeTimeframe]);

  const handleUpdateConfig = useCallback(
    (patch: Partial<AutoTradeConfig>) => {
      setSessions((prev) => {
        const key = makeSessionKey(activePair, activeTimeframe);
        const cur =
          prev[key] ?? createDefaultSession(activePair, activeTimeframe);
        if (cur.isRunning) return prev;
        return {
          ...prev,
          [key]: {
            ...cur,
            ...patch,
            pair: activePair,
            timeframe: activeTimeframe,
          },
        };
      });
      setSelectedTradeId(null);
    },
    [activePair, activeTimeframe]
  );

  const handleStartAutoTrade = useCallback(
    (startTimestamp: number) => {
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
            startedAt: startTimestamp,
            stoppedAt: null,
            isRunning: true,
          },
        };
      });
    },
    [activePair, activeTimeframe]
  );

  const handleStopAutoTrade = useCallback(() => {
    const stopMs = Date.now() + serverTimeOffsetRef.current;
    setSessions((prev) => {
      const key = makeSessionKey(activePair, activeTimeframe);
      const cur =
        prev[key] ?? createDefaultSession(activePair, activeTimeframe);
      return {
        ...prev,
        [key]: {
          ...cur,
          isRunning: false,
          stoppedAt: stopMs,
        },
      };
    });
  }, [activePair, activeTimeframe]);

  const handleResetCurrentSession = useCallback(() => {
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
          startedAt: null,
          stoppedAt: null,
          isRunning: false,
        },
      };
    });
    setSimEpoch((e) => e + 1);
  }, [activePair, activeTimeframe]);

  const handleFocusTrade = useCallback((trade: ClosedTrade) => {
    setSelectedTradeId(trade.id);
    setFocusRequest((prev) => ({ trade, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const activePairPrice =
    livePrice > 0 ? livePrice : (candles[candles.length - 1]?.close ?? 0);

  const livePricesMap = useMemo(
    () => ({ [activePair]: activePairPrice }),
    [activePair, activePairPrice]
  );

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#0B0F17] text-slate-100 lg:overflow-hidden">
      {/* Top Bar: Strict 3-Zone Contract */}
      <header className="h-[52px] shrink-0 flex items-center justify-between gap-8 px-5 border-b border-slate-800/90 bg-[#0E131E]">
        {/* Zone 1: Single text wordmark */}
        <a
          href="#top"
          onClick={(e) => e.preventDefault()}
          className="text-base font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0"
        >
          PaperPulse
        </a>

        {/* Zone 2: 4 clean single-line live market links (always clickable; dot shows active running Auto Trade) */}
        <nav
          aria-label="Live Markets"
          className="flex items-center gap-6 overflow-x-auto no-scrollbar"
        >
          {MARKET_PAIRS.map((pairCfg) => {
            const isActive = activePair === pairCfg.id;
            const hasRunningBot = runningPairsSet.has(pairCfg.id);
            return (
              <button
                key={pairCfg.id}
                type="button"
                onClick={() => setActivePair(pairCfg.id)}
                className={`relative flex items-center gap-1.5 py-3.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>{pairCfg.id}</span>
                {hasRunningBot && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                  />
                )}
                {isActive && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-400" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action (resets active pair + timeframe session) */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleResetCurrentSession}
            className="px-3.5 py-1.5 text-xs font-semibold text-slate-100 bg-[#182234] hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.resetSession}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 flex flex-col min-h-0">
        {/* Compact Capital Amount Strip Directly Above Chart */}
        <CapitalSummaryBar
          positionMarkPrice={activePairPrice}
          startingCapital={simulation.startingCapital}
          balance={simulation.balance}
          openPosition={simulation.openPosition}
          tradeHistory={simulation.tradeHistory}
          lastClosedFlash={lastClosedFlash}
          t={t}
        />

        {/* Full-Width Live Candlestick Chart + Independent ML+SMC Auto-Trade Control Bar */}
        <div className="flex-1 flex flex-col min-w-0 min-h-[420px] lg:min-h-0">
          <TradingChart
            pair={activePair}
            timeframe={activeTimeframe}
            runningTimeframes={runningTimeframesForActivePair}
            onChangeTimeframe={setActiveTimeframe}
            candles={candles}
            livePrice={activePairPrice}
            priceChange24h={priceChange24h}
            feedStatus={feedStatus}
            isLoading={isLoadingCandles}
            isLoadingMoreHistory={isLoadingMoreHistory}
            onLoadMoreHistory={handleLoadMoreHistory}
            errorMessage={feedError}
            onRetryFeed={() => setReloadSeq((n) => n + 1)}
            autoStartTime={activeConfig.startedAt}
            openPosition={simulation.openPosition}
            limitOrders={simulation.limitOrders}
            closedTrades={simulation.tradeHistory}
            selectedTradeId={selectedTradeId}
            focusRequest={focusRequest}
            onSelectTrade={setSelectedTradeId}
            language={language}
            onToggleLanguage={() =>
              setLanguage((l) => (l === 'en' ? 'mm' : 'en'))
            }
            t={t}
          />

          <AutoTradeBar
            config={activeConfig}
            latestSignal={simulation.latestSignal}
            evaluatedBars={simulation.evaluatedBars}
            isSyncing={isSyncingRange || isLoadingCandles}
            onUpdateConfig={handleUpdateConfig}
            onStartAutoTrade={handleStartAutoTrade}
            onStopAutoTrade={handleStopAutoTrade}
            onSyncNow={() => setReloadSeq((n) => n + 1)}
            t={t}
          />
        </div>

        {/* Bottom Full-Width Auto Trade History for the Active Pair + Timeframe */}
        <TradeHistoryTable
          openPosition={simulation.openPosition}
          limitOrders={simulation.limitOrders}
          livePrices={livePricesMap}
          positionMarkPrice={activePairPrice}
          trades={simulation.tradeHistory}
          selectedTradeId={selectedTradeId}
          onFocusTrade={handleFocusTrade}
          t={t}
        />
      </main>
    </div>
  );
}
