import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AutoTradeConfig,
  AutoTradeSimulationResult,
  BacktestBot,
  BacktestBotRuntime,
  BacktestClosedTrade,
  BacktestOpenPositionItem,
  Candle,
  PairId,
  StrategyId,
  StrategyParams,
  Timeframe,
} from '../types/trading';
import {
  DEFAULT_FEE_RATE,
  DEFAULT_SLIPPAGE_RATE,
  TIMEFRAME_MS,
  TIMEFRAMES,
  calculateUnrealizedPnl,
  isValidPairId,
} from '../engine/marketEngine';
import {
  sanitizeStrategyId,
  sanitizeStrategyParams,
  simulateSmcMlAutoTrade,
} from '../engine/smcMlEngine';
import { fetchCandlesInRange } from '../services/liveMarketFeed';

const STORAGE_BACKTEST_BOTS_KEY = 'paperpulse_backtest_bots_v1';
const STORAGE_BACKTEST_START_KEY = 'paperpulse_backtest_start_date_v1';
const STORAGE_BACKTEST_END_KEY = 'paperpulse_backtest_end_date_v1';
const DEFAULT_BOT_CAPITAL = 100;
const WARMUP_BARS = 220;
const MAX_BACKTEST_CANDLES = 10_000;
const FETCH_CONCURRENCY = 3;

export interface AddBacktestBotInput {
  pair: PairId;
  timeframe: Timeframe;
  strategyId: StrategyId;
  strategyParams: StrategyParams;
  wasTuned?: boolean;
  startingCapital: number;
  sizePercent: number;
  leverage: number;
  feeRate: number;
  slippageRate: number;
}

export interface UpdateBacktestBotSettings {
  startingCapital?: number;
  sizePercent?: number;
  leverage?: number;
  feeRate?: number;
  slippageRate?: number;
}

interface HistoricalDatasetState {
  status: 'loading' | 'ready' | 'error';
  candles: Candle[];
  markPrice: number;
  error: string | null;
  fetchedForStartMs: number;
  fetchedForEndMs: number | null;
  fetchedAtMs: number;
}

function isDatasetRangeMatch(
  ds: HistoricalDatasetState | undefined,
  targetStartMs: number,
  targetEndMs: number | null
): boolean {
  if (!ds) return false;
  if (Math.abs(ds.fetchedForStartMs - targetStartMs) >= 60_000) return false;
  if (targetEndMs === null) {
    return ds.fetchedForEndMs === null;
  }
  return (
    ds.fetchedForEndMs !== null &&
    Math.abs(ds.fetchedForEndMs - targetEndMs) < 60_000
  );
}

function makeMarketKey(pair: PairId, timeframe: Timeframe): string {
  return `${pair}__${timeframe}`;
}

function clampCapital(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_BOT_CAPITAL;
  }
  return Math.min(10_000_000, Math.max(10, Math.round(value * 100) / 100));
}

function clampSizePercent(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 50;
  }
  return Math.min(100, Math.max(5, Math.round(value)));
}

function clampLeverage(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }
  return Math.min(50, Math.max(1, Math.round(value)));
}

function clampFeeRate(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_FEE_RATE;
  }
  return Math.min(0.02, Math.max(0, Math.round(value * 1_000_000) / 1_000_000));
}

function clampSlippageRate(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_SLIPPAGE_RATE;
  }
  return Math.min(0.05, Math.max(0, Math.round(value * 1_000_000) / 1_000_000));
}

function defaultStartDateMs(): number {
  const d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  return d.getTime();
}

function loadSavedStartDateMs(): number {
  try {
    const raw = localStorage.getItem(STORAGE_BACKTEST_START_KEY);
    if (!raw) return defaultStartDateMs();
    const parsed = Number(raw);
    const now = Date.now();
    // Must be in the past and within the last 3 years
    if (
      Number.isFinite(parsed) &&
      parsed < now - 60_000 &&
      parsed > now - 3 * 365 * 24 * 60 * 60 * 1000
    ) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return defaultStartDateMs();
}

function loadSavedEndDateMs(startMs: number): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_BACKTEST_END_KEY);
    if (!raw || raw === 'now') return null;
    const parsed = Number(raw);
    const now = Date.now();
    if (
      Number.isFinite(parsed) &&
      parsed > startMs + 60_000 &&
      parsed <= now + 60_000
    ) {
      return Math.min(now, parsed);
    }
  } catch {
    // ignore
  }
  return null;
}

function sanitizeBacktestBot(raw: Partial<BacktestBot>): BacktestBot | null {
  if (!isValidPairId(raw.pair)) return null;
  const validTf = TIMEFRAMES.some((tf) => tf.id === raw.timeframe)
    ? (raw.timeframe as Timeframe)
    : '1h';
  const strategyId = sanitizeStrategyId(raw.strategyId);
  const strategyParams = sanitizeStrategyParams(raw.strategyParams, strategyId);
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : Date.now();

  return {
    id:
      typeof raw.id === 'string' && raw.id.length > 0
        ? raw.id
        : `bt-${raw.pair}-${validTf}-${strategyId}-${createdAt}`,
    pair: raw.pair,
    timeframe: validTf,
    strategyId,
    strategyParams,
    wasTuned: Boolean(raw.wasTuned),
    startingCapital: clampCapital(raw.startingCapital),
    sizePercent: clampSizePercent(raw.sizePercent),
    leverage: clampLeverage(raw.leverage),
    feeRate:
      typeof raw.feeRate === 'number' && Number.isFinite(raw.feeRate)
        ? raw.feeRate
        : DEFAULT_FEE_RATE,
    slippageRate:
      typeof raw.slippageRate === 'number' && Number.isFinite(raw.slippageRate)
        ? raw.slippageRate
        : DEFAULT_SLIPPAGE_RATE,
    createdAt,
  };
}

function loadSavedBacktestBots(): BacktestBot[] {
  try {
    const raw = localStorage.getItem(STORAGE_BACKTEST_BOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: BacktestBot[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const clean = sanitizeBacktestBot(item as Partial<BacktestBot>);
      if (clean && !seen.has(clean.id)) {
        seen.add(clean.id);
        out.push(clean);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function useBacktestPortfolio() {
  const [bots, setBots] = useState<BacktestBot[]>(loadSavedBacktestBots);
  const [startDateMs, setStartDateMsState] = useState<number>(
    loadSavedStartDateMs
  );
  const [endDateMs, setEndDateMsState] = useState<number | null>(() =>
    loadSavedEndDateMs(loadSavedStartDateMs())
  );
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [lastRunAtMs, setLastRunAtMs] = useState<number | null>(null);
  const [datasetEpoch, setDatasetEpoch] = useState<number>(0);

  const datasetsRef = useRef<Map<string, HistoricalDatasetState>>(new Map());
  const activeRunIdRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const botsRef = useRef<BacktestBot[]>(bots);
  botsRef.current = bots;
  const startDateMsRef = useRef<number>(startDateMs);
  startDateMsRef.current = startDateMs;
  const endDateMsRef = useRef<number | null>(endDateMs);
  endDateMsRef.current = endDateMs;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_BACKTEST_BOTS_KEY, JSON.stringify(bots));
    } catch {
      // ignore
    }
  }, [bots]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_BACKTEST_START_KEY, String(startDateMs));
    } catch {
      // ignore
    }
  }, [startDateMs]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_BACKTEST_END_KEY,
        endDateMs === null ? 'now' : String(endDateMs)
      );
    } catch {
      // ignore
    }
  }, [endDateMs]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const setStartDateMs = useCallback((nextMs: number) => {
    if (!Number.isFinite(nextMs)) return;
    const now = Date.now();
    const minBound = now - 3 * 365 * 24 * 60 * 60 * 1000;
    const upperBound = (endDateMsRef.current ?? now) - 60_000;
    const clamped = Math.min(upperBound, Math.max(minBound, nextMs));
    setStartDateMsState(clamped);
  }, []);

  const setEndDateMs = useCallback((nextMs: number | null) => {
    if (nextMs === null) {
      setEndDateMsState(null);
      return;
    }
    if (!Number.isFinite(nextMs)) return;
    const now = Date.now();
    const minBound = now - 3 * 365 * 24 * 60 * 60 * 1000 + 60_000;
    const clampedEnd = Math.min(now, Math.max(minBound, nextMs));
    setEndDateMsState(clampedEnd);
    if (clampedEnd <= startDateMsRef.current + 60_000) {
      const shiftedStart = Math.max(
        now - 3 * 365 * 24 * 60 * 60 * 1000,
        clampedEnd - 24 * 60 * 60 * 1000
      );
      setStartDateMsState(shiftedStart);
    }
  }, []);

  const runBacktest = useCallback(
    async (
      overrideStartMs?: number,
      overrideEndMs?: number | null,
      forceRefetch = false
    ) => {
      const currentBots = botsRef.current;
      const effectiveStartMs =
        typeof overrideStartMs === 'number' && Number.isFinite(overrideStartMs)
          ? overrideStartMs
          : startDateMsRef.current;
      const effectiveEndMs =
        overrideEndMs !== undefined ? overrideEndMs : endDateMsRef.current;

      if (currentBots.length === 0) {
        setIsRunning(false);
        setProgress({ done: 0, total: 0 });
        return;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const runId = ++activeRunIdRef.current;

      const uniqueTargets = new Map<
        string,
        { pair: PairId; timeframe: Timeframe }
      >();
      for (const bot of currentBots) {
        const key = makeMarketKey(bot.pair, bot.timeframe);
        if (!uniqueTargets.has(key)) {
          uniqueTargets.set(key, { pair: bot.pair, timeframe: bot.timeframe });
        }
      }

      const targets = Array.from(uniqueTargets.entries());
      const nowMs = Date.now();
      const fetchEndMs =
        effectiveEndMs !== null ? Math.min(nowMs, effectiveEndMs) : nowMs;

      // Determine which (pair, timeframe) datasets need fetching
      const toFetch: Array<[string, { pair: PairId; timeframe: Timeframe }]> = [];
      for (const [key, target] of targets) {
        const existing = datasetsRef.current.get(key);
        const rangeMatches = isDatasetRangeMatch(
          existing,
          effectiveStartMs,
          effectiveEndMs
        );
        const isFreshEnough =
          effectiveEndMs !== null ||
          (existing ? nowMs - existing.fetchedAtMs < 5 * 60_000 : false);
        const isFreshMatch =
          !forceRefetch &&
          existing &&
          existing.status === 'ready' &&
          existing.candles.length >= 45 &&
          rangeMatches &&
          isFreshEnough;
        if (!isFreshMatch) {
          toFetch.push([key, target]);
          datasetsRef.current.set(key, {
            status: 'loading',
            candles: existing?.candles ?? [],
            markPrice: existing?.markPrice ?? 0,
            error: null,
            fetchedForStartMs: effectiveStartMs,
            fetchedForEndMs: effectiveEndMs,
            fetchedAtMs: 0,
          });
        }
      }

      if (toFetch.length === 0) {
        setLastRunAtMs(Date.now());
        setDatasetEpoch((e) => e + 1);
        return;
      }

      setIsRunning(true);
      setProgress({ done: 0, total: toFetch.length });
      setDatasetEpoch((e) => e + 1);

      let completed = 0;

      for (let i = 0; i < toFetch.length; i += FETCH_CONCURRENCY) {
        if (controller.signal.aborted || activeRunIdRef.current !== runId) return;
        const batch = toFetch.slice(i, i + FETCH_CONCURRENCY);

        await Promise.all(
          batch.map(async ([key, target]) => {
            const tfMs = TIMEFRAME_MS[target.timeframe];
            const fetchStartMs = effectiveStartMs - WARMUP_BARS * tfMs;
            const requestedBars =
              Math.ceil((fetchEndMs - fetchStartMs) / tfMs) + 25;
            const maxCandles = Math.min(
              MAX_BACKTEST_CANDLES,
              Math.max(400, requestedBars)
            );

            try {
              const snapshot = await fetchCandlesInRange(
                target.pair,
                target.timeframe,
                fetchStartMs,
                fetchEndMs,
                maxCandles,
                controller.signal
              );
              if (controller.signal.aborted || activeRunIdRef.current !== runId) {
                return;
              }
              const boundedCandles =
                effectiveEndMs !== null
                  ? snapshot.candles.filter((c) => c.time <= fetchEndMs)
                  : snapshot.candles;
              const lastCandleClose =
                boundedCandles[boundedCandles.length - 1]?.close ?? 0;
              // For custom historical End Date, mark price must be the historical close at End Date (not today's live ticker)
              const resolvedMark =
                effectiveEndMs === null && snapshot.lastPrice > 0
                  ? snapshot.lastPrice
                  : lastCandleClose;
              datasetsRef.current.set(key, {
                status: 'ready',
                candles: boundedCandles,
                markPrice: resolvedMark,
                error: null,
                fetchedForStartMs: effectiveStartMs,
                fetchedForEndMs: effectiveEndMs,
                fetchedAtMs: Date.now(),
              });
            } catch (err) {
              if (controller.signal.aborted || activeRunIdRef.current !== runId) {
                return;
              }
              datasetsRef.current.set(key, {
                status: 'error',
                candles: [],
                markPrice: 0,
                error:
                  err instanceof Error
                    ? err.message
                    : 'Failed to load historical candles',
                fetchedForStartMs: effectiveStartMs,
                fetchedForEndMs: effectiveEndMs,
                fetchedAtMs: Date.now(),
              });
            } finally {
              if (!controller.signal.aborted && activeRunIdRef.current === runId) {
                completed += 1;
                setProgress({ done: completed, total: toFetch.length });
                setDatasetEpoch((e) => e + 1);
              }
            }
          })
        );
      }

      if (!controller.signal.aborted && activeRunIdRef.current === runId) {
        setIsRunning(false);
        setLastRunAtMs(Date.now());
        setDatasetEpoch((e) => e + 1);
      }
    },
    []
  );

  // Deterministic simulations for every queued Backtest bot
  const simByBotId = useMemo(() => {
    const out = new Map<string, AutoTradeSimulationResult>();
    const simEndMs = endDateMs ?? Date.now();

    for (const bot of bots) {
      const key = makeMarketKey(bot.pair, bot.timeframe);
      const ds = datasetsRef.current.get(key);
      if (
        !ds ||
        ds.status !== 'ready' ||
        ds.candles.length < 45 ||
        !isDatasetRangeMatch(ds, startDateMs, endDateMs)
      ) {
        continue;
      }

      const config: AutoTradeConfig = {
        pair: bot.pair,
        timeframe: bot.timeframe,
        startingCapital: bot.startingCapital,
        sizePercent: bot.sizePercent,
        leverage: bot.leverage,
        feeRate: bot.feeRate,
        slippageRate: bot.slippageRate,
        strategyId: bot.strategyId,
        strategyParams: bot.strategyParams,
        startedAt: startDateMs,
        stoppedAt: endDateMs,
        isRunning: true,
      };

      const mark =
        ds.markPrice > 0
          ? ds.markPrice
          : (ds.candles[ds.candles.length - 1]?.close ?? 0);

      out.set(
        bot.id,
        simulateSmcMlAutoTrade({
          candles: ds.candles,
          config,
          livePrice: mark,
          nowMs: simEndMs,
        })
      );
    }

    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bots, startDateMs, endDateMs, datasetEpoch]);

  // Per-Bot & Combined Overall Backtest Portfolio Metrics
  const portfolio = useMemo(() => {
    const runtimes: BacktestBotRuntime[] = [];
    const allOpenPositions: BacktestOpenPositionItem[] = [];
    const allClosedTrades: BacktestClosedTrade[] = [];

    let totalStartingCapital = 0;
    let totalFinalEquity = 0;
    let totalAllocatedMargin = 0;
    let totalRealizedPnl = 0;
    let totalUnrealizedPnl = 0;
    let totalGrossProfit = 0;
    let totalGrossLoss = 0;
    let totalCosts = 0;
    let totalWins = 0;
    let totalLosses = 0;
    let readyBotsCount = 0;
    let loadingBotsCount = 0;
    let needsRunCount = 0;

    for (const bot of bots) {
      const key = makeMarketKey(bot.pair, bot.timeframe);
      const ds = datasetsRef.current.get(key);
      const sim = simByBotId.get(bot.id);

      const isCurrentDataset = isDatasetRangeMatch(ds, startDateMs, endDateMs);

      const status: BacktestBotRuntime['status'] = !isCurrentDataset
        ? 'idle'
        : ds?.status === 'loading'
          ? 'loading'
          : ds?.status === 'error'
            ? 'error'
            : sim
              ? 'ready'
              : 'idle';

      if (status === 'ready') readyBotsCount += 1;
      else if (status === 'loading') loadingBotsCount += 1;
      else if (status === 'idle') needsRunCount += 1;

      const markPrice =
        isCurrentDataset && ds
          ? ds.markPrice > 0
            ? ds.markPrice
            : (ds.candles[ds.candles.length - 1]?.close ?? 0)
          : 0;

      const openPosition = sim?.openPosition ?? null;
      const balance = sim ? sim.balance : bot.startingCapital;
      const allocatedMargin = openPosition?.margin ?? 0;

      const mappedTrades: BacktestClosedTrade[] = (sim?.tradeHistory ?? []).map(
        (tr) => ({
          ...tr,
          id: `${bot.id}__${tr.id}`,
          botId: bot.id,
          strategyId: bot.strategyId,
          timeframe: bot.timeframe,
        })
      );

      const chronologicalBotTrades = [...mappedTrades].sort(
        (a, b) => a.exitTime - b.exitTime
      );
      const botTrades = [...chronologicalBotTrades].reverse();

      const openStats =
        openPosition && markPrice > 0
          ? calculateUnrealizedPnl(openPosition, markPrice)
          : null;
      const unrealizedPnl = openStats?.pnl ?? 0;
      const unrealizedPnlPct = openStats?.pnlPercent ?? 0;

      let realizedPnl = 0;
      let grossProfit = 0;
      let grossLoss = 0;
      let wins = 0;
      let losses = 0;
      let botCosts = openPosition?.entryFee ?? 0;

      let botRunningEq = bot.startingCapital;
      let botPeakEq = bot.startingCapital;
      let botMaxDdPct = 0;
      let botMaxDdUsd = 0;

      for (const tr of chronologicalBotTrades) {
        realizedPnl += tr.pnl;
        if (tr.pnl > 0) {
          wins += 1;
          grossProfit += tr.pnl;
        } else {
          losses += 1;
          grossLoss += Math.abs(tr.pnl);
        }
        botCosts += (tr.fee ?? 0) + (tr.slippageCost ?? 0);

        botRunningEq = Math.max(0, botRunningEq + tr.pnl);
        if (botRunningEq > botPeakEq) botPeakEq = botRunningEq;
        const ddUsd = Math.max(0, botPeakEq - botRunningEq);
        const ddPct = botPeakEq > 0 ? (ddUsd / botPeakEq) * 100 : 0;
        if (ddPct > botMaxDdPct) botMaxDdPct = ddPct;
        if (ddUsd > botMaxDdUsd) botMaxDdUsd = ddUsd;
      }

      const finalEquity = Math.max(0, balance + unrealizedPnl);
      if (finalEquity > botPeakEq) botPeakEq = finalEquity;
      const liveDdUsd = Math.max(0, botPeakEq - finalEquity);
      const liveDdPct = botPeakEq > 0 ? (liveDdUsd / botPeakEq) * 100 : 0;
      if (liveDdPct > botMaxDdPct) botMaxDdPct = liveDdPct;
      if (liveDdUsd > botMaxDdUsd) botMaxDdUsd = liveDdUsd;

      const netProfit = finalEquity - bot.startingCapital;
      const netProfitPct =
        bot.startingCapital > 0 ? (netProfit / bot.startingCapital) * 100 : 0;
      const totalBotClosed = wins + losses;
      const profitFactor =
        totalBotClosed === 0
          ? null
          : grossLoss === 0
            ? grossProfit > 0
              ? Infinity
              : 0
            : grossProfit / grossLoss;

      if (openPosition) {
        allOpenPositions.push({
          bot,
          position: openPosition,
          markPrice,
          unrealizedPnl,
          unrealizedPnlPct,
        });
      }

      allClosedTrades.push(...botTrades);
      totalStartingCapital += bot.startingCapital;
      totalFinalEquity += finalEquity;
      totalAllocatedMargin += allocatedMargin;
      totalRealizedPnl += realizedPnl;
      totalUnrealizedPnl += unrealizedPnl;
      totalGrossProfit += grossProfit;
      totalGrossLoss += grossLoss;
      totalCosts += botCosts;
      totalWins += wins;
      totalLosses += losses;

      runtimes.push({
        bot,
        status,
        error: isCurrentDataset ? (ds?.error ?? null) : null,
        markPrice,
        actualFromTime: sim ? sim.fromTime : null,
        actualToTime: sim ? sim.toTime : null,
        evaluatedBars: sim?.evaluatedBars ?? 0,
        balance,
        finalEquity,
        allocatedMargin,
        realizedPnl,
        unrealizedPnl,
        unrealizedPnlPct,
        netProfit,
        netProfitPct,
        grossProfit,
        grossLoss,
        profitFactor,
        maxDrawdownPct: botMaxDdPct,
        maxDrawdownUsd: botMaxDdUsd,
        totalCosts: botCosts,
        wins,
        losses,
        winRate: totalBotClosed > 0 ? (wins / totalBotClosed) * 100 : 0,
        openPosition,
        tradeHistory: botTrades,
      });
    }

    // Combined chronological max drawdown across all queued bots
    const chronologicalAllTrades = [...allClosedTrades].sort(
      (a, b) => a.exitTime - b.exitTime
    );
    let overallRunningEq = totalStartingCapital;
    let overallPeakEq = totalStartingCapital;
    let overallMaxDrawdownPct = 0;
    let overallMaxDrawdownUsd = 0;

    for (const tr of chronologicalAllTrades) {
      overallRunningEq = Math.max(0, overallRunningEq + tr.pnl);
      if (overallRunningEq > overallPeakEq) overallPeakEq = overallRunningEq;
      const ddUsd = Math.max(0, overallPeakEq - overallRunningEq);
      const ddPct = overallPeakEq > 0 ? (ddUsd / overallPeakEq) * 100 : 0;
      if (ddPct > overallMaxDrawdownPct) overallMaxDrawdownPct = ddPct;
      if (ddUsd > overallMaxDrawdownUsd) overallMaxDrawdownUsd = ddUsd;
    }

    if (totalFinalEquity > overallPeakEq) overallPeakEq = totalFinalEquity;
    const finalDdUsd = Math.max(0, overallPeakEq - totalFinalEquity);
    const finalDdPct =
      overallPeakEq > 0 ? (finalDdUsd / overallPeakEq) * 100 : 0;
    if (finalDdPct > overallMaxDrawdownPct) overallMaxDrawdownPct = finalDdPct;
    if (finalDdUsd > overallMaxDrawdownUsd) overallMaxDrawdownUsd = finalDdUsd;

    allClosedTrades.sort((a, b) => b.exitTime - a.exitTime);

    const totalNetProfit = totalFinalEquity - totalStartingCapital;
    const totalNetProfitPct =
      totalStartingCapital > 0
        ? (totalNetProfit / totalStartingCapital) * 100
        : 0;
    const totalClosedTrades = totalWins + totalLosses;
    const overallWinRate =
      totalClosedTrades > 0 ? (totalWins / totalClosedTrades) * 100 : 0;
    const overallProfitFactor =
      totalClosedTrades === 0
        ? null
        : totalGrossLoss === 0
          ? totalGrossProfit > 0
            ? Infinity
            : 0
          : totalGrossProfit / totalGrossLoss;

    return {
      runtimes,
      allOpenPositions,
      allClosedTrades,
      totalStartingCapital,
      totalFinalEquity,
      totalAllocatedMargin,
      totalRealizedPnl,
      totalUnrealizedPnl,
      totalNetProfit,
      totalNetProfitPct,
      totalGrossProfit,
      totalGrossLoss,
      overallProfitFactor,
      overallMaxDrawdownPct,
      overallMaxDrawdownUsd,
      totalCosts,
      totalWins,
      totalLosses,
      totalClosedTrades,
      overallWinRate,
      readyBotsCount,
      loadingBotsCount,
      needsRunCount,
      openPositionsCount: allOpenPositions.length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bots, simByBotId, startDateMs, endDateMs, datasetEpoch]);

  const addBot = useCallback(
    (input: AddBacktestBotInput): { bot: BacktestBot; alreadyExists: boolean } => {
      const existing = botsRef.current.find(
        (b) =>
          b.pair === input.pair &&
          b.timeframe === input.timeframe &&
          b.strategyId === input.strategyId
      );
      if (existing) {
        return { bot: existing, alreadyExists: true };
      }

      const nowMs = Date.now();
      const newBot: BacktestBot = {
        id: `bt-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
        pair: input.pair,
        timeframe: input.timeframe,
        strategyId: input.strategyId,
        strategyParams: sanitizeStrategyParams(
          input.strategyParams,
          input.strategyId
        ),
        wasTuned: Boolean(input.wasTuned),
        startingCapital: clampCapital(input.startingCapital),
        sizePercent: clampSizePercent(input.sizePercent),
        leverage: clampLeverage(input.leverage),
        feeRate: input.feeRate,
        slippageRate: input.slippageRate,
        createdAt: nowMs,
      };

      setBots((prev) => [newBot, ...prev]);
      return { bot: newBot, alreadyExists: false };
    },
    []
  );

  const updateBotSettings = useCallback(
    (botId: string, patch: UpdateBacktestBotSettings) => {
      setBots((prev) =>
        prev.map((b) => {
          if (b.id !== botId) return b;
          return {
            ...b,
            startingCapital:
              patch.startingCapital !== undefined
                ? clampCapital(patch.startingCapital)
                : b.startingCapital,
            sizePercent:
              patch.sizePercent !== undefined
                ? clampSizePercent(patch.sizePercent)
                : b.sizePercent,
            leverage:
              patch.leverage !== undefined
                ? clampLeverage(patch.leverage)
                : b.leverage,
            feeRate:
              patch.feeRate !== undefined
                ? clampFeeRate(patch.feeRate)
                : b.feeRate,
            slippageRate:
              patch.slippageRate !== undefined
                ? clampSlippageRate(patch.slippageRate)
                : b.slippageRate,
          };
        })
      );
    },
    []
  );

  const updateAllBotsSettings = useCallback(
    (patch: UpdateBacktestBotSettings) => {
      setBots((prev) =>
        prev.map((b) => ({
          ...b,
          startingCapital:
            patch.startingCapital !== undefined
              ? clampCapital(patch.startingCapital)
              : b.startingCapital,
          sizePercent:
            patch.sizePercent !== undefined
              ? clampSizePercent(patch.sizePercent)
              : b.sizePercent,
          leverage:
            patch.leverage !== undefined
              ? clampLeverage(patch.leverage)
              : b.leverage,
          feeRate:
            patch.feeRate !== undefined
              ? clampFeeRate(patch.feeRate)
              : b.feeRate,
          slippageRate:
            patch.slippageRate !== undefined
              ? clampSlippageRate(patch.slippageRate)
              : b.slippageRate,
        }))
      );
    },
    []
  );

  const removeBot = useCallback((botId: string) => {
    setBots((prev) => prev.filter((b) => b.id !== botId));
  }, []);

  const clearAllBots = useCallback(() => {
    abortControllerRef.current?.abort();
    setBots([]);
    setIsRunning(false);
    setProgress({ done: 0, total: 0 });
  }, []);

  return {
    bots,
    startDateMs,
    setStartDateMs,
    endDateMs,
    setEndDateMs,
    isRunning,
    progress,
    lastRunAtMs,
    portfolio,
    addBot,
    updateBotSettings,
    updateAllBotsSettings,
    removeBot,
    clearAllBots,
    runBacktest,
  };
}
