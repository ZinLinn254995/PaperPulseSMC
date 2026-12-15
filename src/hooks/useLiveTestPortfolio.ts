import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AutoTradeConfig,
  AutoTradeSimulationResult,
  Candle,
  FeedStatus,
  LiveTestBot,
  LiveTestBotRuntime,
  LiveTestClosedTrade,
  LiveTestLimitOrderItem,
  LiveTestOpenPositionItem,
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
import {
  MultiMarketStreamTarget,
  fetchCandlesInRange,
  fetchLiveCandlesAndTicker,
  subscribeMultiMarketStream,
} from '../services/liveMarketFeed';

const STORAGE_LIVE_BOTS_KEY = 'paperpulse_live_test_bots_v1';
const STORAGE_LIVE_LOSS_LEARN_KEY = 'paperpulse_live_loss_learning_v1';
const DEFAULT_BOT_CAPITAL = 100;
const WARMUP_BARS = 220;
const MAX_BOT_CANDLES = 5200;

export interface AddLiveTestBotInput {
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

export interface UpdateLiveTestBotSettings {
  startingCapital?: number;
  sizePercent?: number;
  leverage?: number;
  feeRate?: number;
  slippageRate?: number;
}

export interface SeedMarketSnapshot {
  candles: Candle[];
  livePrice: number;
  priceChange24h: number;
}

interface BotMarketState {
  pair: PairId;
  timeframe: Timeframe;
  candles: Candle[];
  livePrice: number;
  priceChange24h: number;
  isLoading: boolean;
  error: string | null;
  updatedAt: number;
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

function sanitizeBot(raw: Partial<LiveTestBot>): LiveTestBot | null {
  if (!isValidPairId(raw.pair)) return null;
  const validTf = TIMEFRAMES.some((tf) => tf.id === raw.timeframe)
    ? (raw.timeframe as Timeframe)
    : '5m';
  const strategyId = sanitizeStrategyId(raw.strategyId);
  const strategyParams = sanitizeStrategyParams(raw.strategyParams, strategyId);
  const startedAt =
    typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt)
      ? raw.startedAt
      : Date.now();
  const isRunning = raw.isRunning !== false;
  const stoppedAt =
    !isRunning &&
    typeof raw.stoppedAt === 'number' &&
    Number.isFinite(raw.stoppedAt)
      ? raw.stoppedAt
      : isRunning
        ? null
        : Date.now();

  return {
    id:
      typeof raw.id === 'string' && raw.id.length > 0
        ? raw.id
        : `bot-${raw.pair}-${validTf}-${strategyId}-${startedAt}`,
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
    startedAt,
    stoppedAt,
    isRunning,
    createdAt:
      typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
        ? raw.createdAt
        : startedAt,
  };
}

function loadSavedBots(): LiveTestBot[] {
  try {
    const raw = localStorage.getItem(STORAGE_LIVE_BOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: LiveTestBot[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const clean = sanitizeBot(item as Partial<LiveTestBot>);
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

function loadSavedLiveLossLearning(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_LIVE_LOSS_LEARN_KEY);
    if (raw === 'false') return false;
  } catch {
    // ignore
  }
  return true;
}

export function useLiveTestPortfolio() {
  const [bots, setBots] = useState<LiveTestBot[]>(loadSavedBots);
  const [lossLearning, setLossLearning] = useState<boolean>(
    loadSavedLiveLossLearning
  );
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('live');
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [simEpoch, setSimEpoch] = useState<number>(0);
  const [priceTickSeq, setPriceTickSeq] = useState<number>(0);
  const [syncSeq, setSyncSeq] = useState<number>(0);

  const marketsRef = useRef<Map<string, BotMarketState>>(new Map());
  const serverTimeOffsetRef = useRef<number>(0);
  const botsRef = useRef<LiveTestBot[]>(bots);
  botsRef.current = bots;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LIVE_BOTS_KEY, JSON.stringify(bots));
    } catch {
      // ignore storage errors
    }
  }, [bots]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LIVE_LOSS_LEARN_KEY, String(lossLearning));
    } catch {
      // ignore
    }
  }, [lossLearning]);

  const allTargetsSignature = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of bots) {
      const key = makeMarketKey(b.pair, b.timeframe);
      const prev = map.get(key);
      if (prev === undefined || b.startedAt < prev) {
        map.set(key, b.startedAt);
      }
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, ts]) => `${k}@${Math.floor(ts / 60_000)}`)
      .join('|');
  }, [bots]);

  // Fetch initial / catch-up historical candles for every unique (pair, timeframe)
  useEffect(() => {
    if (bots.length === 0) {
      setIsSyncing(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const neededByKey = new Map<
      string,
      { pair: PairId; timeframe: Timeframe; minStartedAt: number }
    >();
    for (const b of bots) {
      const key = makeMarketKey(b.pair, b.timeframe);
      const existing = neededByKey.get(key);
      if (!existing || b.startedAt < existing.minStartedAt) {
        neededByKey.set(key, {
          pair: b.pair,
          timeframe: b.timeframe,
          minStartedAt: b.startedAt,
        });
      }
    }

    const fetchAll = async () => {
      const nowMs = Date.now() + serverTimeOffsetRef.current;
      const tasks: Array<Promise<void>> = [];

      for (const [key, info] of neededByKey.entries()) {
        const tfMs = TIMEFRAME_MS[info.timeframe];
        const requiredStart = info.minStartedAt - WARMUP_BARS * tfMs;
        const neededBars = Math.ceil((nowMs - requiredStart) / tfMs) + 12;
        const existing = marketsRef.current.get(key);

        const isFreshEnough =
          syncSeq === 0 &&
          existing &&
          !existing.error &&
          existing.candles.length >= Math.min(480, WARMUP_BARS + 20) &&
          existing.candles[0].time <= requiredStart + tfMs * 3 &&
          nowMs - existing.updatedAt < Math.min(25_000, tfMs);

        if (isFreshEnough) {
          continue;
        }

        if (!existing) {
          marketsRef.current.set(key, {
            pair: info.pair,
            timeframe: info.timeframe,
            candles: [],
            livePrice: 0,
            priceChange24h: 0,
            isLoading: true,
            error: null,
            updatedAt: 0,
          });
        } else {
          existing.isLoading = true;
          existing.error = null;
        }

        tasks.push(
          (async () => {
            try {
              const snap =
                neededBars <= 480
                  ? await fetchLiveCandlesAndTicker(
                      info.pair,
                      info.timeframe,
                      500,
                      controller.signal
                    )
                  : await fetchCandlesInRange(
                      info.pair,
                      info.timeframe,
                      requiredStart,
                      nowMs,
                      Math.min(MAX_BOT_CANDLES, Math.max(500, neededBars + 40)),
                      controller.signal
                    );

              if (cancelled) return;
              marketsRef.current.set(key, {
                pair: info.pair,
                timeframe: info.timeframe,
                candles: snap.candles,
                livePrice: snap.lastPrice,
                priceChange24h: snap.priceChangePercent24h,
                isLoading: false,
                error: null,
                updatedAt: Date.now(),
              });
              setSimEpoch((e) => e + 1);
            } catch (err) {
              if (cancelled || controller.signal.aborted) return;
              const prev = marketsRef.current.get(key);
              marketsRef.current.set(key, {
                pair: info.pair,
                timeframe: info.timeframe,
                candles: prev?.candles ?? [],
                livePrice: prev?.livePrice ?? 0,
                priceChange24h: prev?.priceChange24h ?? 0,
                isLoading: false,
                error:
                  err instanceof Error ? err.message : 'Market sync failed',
                updatedAt: prev?.updatedAt ?? 0,
              });
              setSimEpoch((e) => e + 1);
            }
          })()
        );
      }

      if (tasks.length > 0) {
        setIsSyncing(true);
        setSimEpoch((e) => e + 1);
        await Promise.allSettled(tasks);
        if (!cancelled) {
          setIsSyncing(false);
          setSimEpoch((e) => e + 1);
        }
      }
    };

    void fetchAll();

    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTargetsSignature, syncSeq]);

  const runningTargetsSignature = useMemo(() => {
    const keys = new Set<string>();
    for (const b of bots) {
      if (b.isRunning) {
        keys.add(makeMarketKey(b.pair, b.timeframe));
      }
    }
    return Array.from(keys).sort().join('|');
  }, [bots]);

  // Single combined WebSocket stream for all running Live Test bots
  useEffect(() => {
    if (!runningTargetsSignature) {
      return;
    }

    const targets: MultiMarketStreamTarget[] = runningTargetsSignature
      .split('|')
      .map((k) => {
        const [pair, tf] = k.split('__');
        return { pair, timeframe: tf as Timeframe };
      });

    let priceFlushTimer: number | null = null;
    const schedulePriceFlush = () => {
      if (priceFlushTimer !== null) return;
      priceFlushTimer = window.setTimeout(() => {
        priceFlushTimer = null;
        setPriceTickSeq((n) => n + 1);
      }, 140);
    };

    const unsubscribe = subscribeMultiMarketStream(targets, {
      onStatus: (status) => {
        setFeedStatus(status);
      },
      onServerTime: (serverTimeMs) => {
        serverTimeOffsetRef.current = serverTimeMs - Date.now();
      },
      onKline: (pair, timeframe, incoming) => {
        const key = makeMarketKey(pair, timeframe);
        const state = marketsRef.current.get(key);
        if (!state || state.candles.length === 0) return;

        const last = state.candles[state.candles.length - 1];
        let openedNewBar = false;
        if (incoming.time === last.time) {
          state.candles[state.candles.length - 1] = {
            ...incoming,
            high: Math.max(last.high, incoming.high),
            low: Math.min(last.low, incoming.low),
          };
        } else if (incoming.time > last.time) {
          openedNewBar = true;
          state.candles = [...state.candles, incoming];
          if (state.candles.length > MAX_BOT_CANDLES) {
            state.candles = state.candles.slice(
              state.candles.length - MAX_BOT_CANDLES
            );
          }
        }
        if (incoming.close > 0) {
          state.livePrice = incoming.close;
        }
        state.updatedAt = Date.now();

        if (openedNewBar) {
          setSimEpoch((e) => e + 1);
        } else {
          schedulePriceFlush();
        }
      },
      onPrice: (pair, price) => {
        if (!Number.isFinite(price) || price <= 0) return;
        let touched = false;
        for (const state of marketsRef.current.values()) {
          if (state.pair !== pair) continue;
          state.livePrice = price;
          if (state.candles.length > 0) {
            const last = state.candles[state.candles.length - 1];
            state.candles[state.candles.length - 1] = {
              ...last,
              close: price,
              high: Math.max(last.high, price),
              low: Math.min(last.low, price),
            };
          }
          touched = true;
        }
        if (touched) {
          schedulePriceFlush();
        }
      },
      on24hChange: (pair, pct) => {
        let touched = false;
        for (const state of marketsRef.current.values()) {
          if (state.pair !== pair) continue;
          state.priceChange24h = pct;
          touched = true;
        }
        if (touched) {
          schedulePriceFlush();
        }
      },
    });

    return () => {
      if (priceFlushTimer !== null) {
        window.clearTimeout(priceFlushTimer);
      }
      unsubscribe();
    };
  }, [runningTargetsSignature]);

  // Unit-normalized per-bot signal & trade replay (recomputed on new bar or bot changes)
  const simByBotId = useMemo(() => {
    const nowMs = Date.now() + serverTimeOffsetRef.current;
    const out = new Map<string, AutoTradeSimulationResult>();

    for (const bot of bots) {
      const key = makeMarketKey(bot.pair, bot.timeframe);
      const market = marketsRef.current.get(key);
      const candles = market?.candles ?? [];
      if (candles.length < 45) {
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
        lossLearning,
        startedAt: bot.startedAt,
        stoppedAt: bot.stoppedAt,
        isRunning: bot.isRunning,
      };
      const mark =
        market && market.livePrice > 0
          ? market.livePrice
          : (candles[candles.length - 1]?.close ?? 0);
      out.set(
        bot.id,
        simulateSmcMlAutoTrade({
          candles,
          config,
          livePrice: mark,
          nowMs,
        })
      );
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bots, simEpoch, lossLearning]);

  // Intra-candle TP / SL / Breakeven / Limit Fill detection on live price ticks
  useEffect(() => {
    if (priceTickSeq === 0) return;
    for (const bot of botsRef.current) {
      if (!bot.isRunning) continue;
      const sim = simByBotId.get(bot.id);
      if (!sim) continue;
      const market = marketsRef.current.get(
        makeMarketKey(bot.pair, bot.timeframe)
      );
      const price = market?.livePrice ?? 0;
      if (price <= 0) continue;

      const pos = sim.openPosition;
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
        const beTriggerR = bot.strategyParams?.beTriggerR ?? 1.1;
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

      const lim = sim.limitOrders[0];
      if (!pos && lim) {
        const hitLimit =
          lim.side === 'LONG'
            ? price <= lim.limitPrice
            : price >= lim.limitPrice;
        if (hitLimit) {
          setSimEpoch((e) => e + 1);
          return;
        }
      }
    }
  }, [priceTickSeq, simByBotId]);

  // Per-Bot Independent Simulation & Combined Portfolio Metrics
  const portfolio = useMemo(() => {
    const runtimes: LiveTestBotRuntime[] = [];
    const allOpenPositions: LiveTestOpenPositionItem[] = [];
    const allLimitOrders: LiveTestLimitOrderItem[] = [];
    const allClosedTrades: LiveTestClosedTrade[] = [];

    let totalStartingCapital = 0;
    let totalLiveEquity = 0;
    let totalAllocatedMargin = 0;
    let totalRealizedPnl = 0;
    let totalUnrealizedPnl = 0;
    let totalGrossProfit = 0;
    let totalGrossLoss = 0;
    let totalCosts = 0;
    let totalWins = 0;
    let totalLosses = 0;
    let activeBotsCount = 0;
    let pausedBotsCount = 0;
    let totalSkippedSignals = 0;
    let totalBrakeScaledTrades = 0;

    for (const bot of bots) {
      const key = makeMarketKey(bot.pair, bot.timeframe);
      const market = marketsRef.current.get(key);
      const sim = simByBotId.get(bot.id);

      if (bot.isRunning) activeBotsCount += 1;
      else pausedBotsCount += 1;

      const livePrice =
        market && market.livePrice > 0
          ? market.livePrice
          : (market?.candles[market.candles.length - 1]?.close ?? 0);
      const priceChange24h = market?.priceChange24h ?? 0;

      const openPosition = sim?.openPosition ?? null;
      const limitOrders = sim ? sim.limitOrders : [];
      const balance = sim ? sim.balance : bot.startingCapital;
      const allocatedMargin = openPosition?.margin ?? 0;

      const mappedTrades: LiveTestClosedTrade[] = (sim?.tradeHistory ?? []).map(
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
        openPosition && livePrice > 0
          ? calculateUnrealizedPnl(openPosition, livePrice)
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

      const liveEquity = Math.max(0, balance + unrealizedPnl);
      if (liveEquity > botPeakEq) botPeakEq = liveEquity;
      const liveDdUsd = Math.max(0, botPeakEq - liveEquity);
      const liveDdPct = botPeakEq > 0 ? (liveDdUsd / botPeakEq) * 100 : 0;
      if (liveDdPct > botMaxDdPct) botMaxDdPct = liveDdPct;
      if (liveDdUsd > botMaxDdUsd) botMaxDdUsd = liveDdUsd;

      const netProfit = liveEquity - bot.startingCapital;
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
          livePrice,
          unrealizedPnl,
          unrealizedPnlPct,
        });
      }

      for (const lim of limitOrders) {
        allLimitOrders.push({
          bot,
          order: lim,
          livePrice,
        });
      }

      allClosedTrades.push(...botTrades);
      totalStartingCapital += bot.startingCapital;
      totalLiveEquity += liveEquity;
      totalAllocatedMargin += allocatedMargin;
      totalRealizedPnl += realizedPnl;
      totalUnrealizedPnl += unrealizedPnl;
      totalGrossProfit += grossProfit;
      totalGrossLoss += grossLoss;
      totalCosts += botCosts;
      totalWins += wins;
      totalLosses += losses;

      const skippedSignals = sim?.lossLearningStats?.skippedSignals ?? 0;
      const brakeScaledTrades = sim?.lossLearningStats?.brakeScaledTrades ?? 0;
      const blockedBuckets = sim?.lossLearningStats?.blockedBuckets ?? [];
      totalSkippedSignals += skippedSignals;
      totalBrakeScaledTrades += brakeScaledTrades;

      runtimes.push({
        bot,
        isLoading: Boolean(market?.isLoading || (!sim && !market?.error)),
        error: market?.error ?? null,
        livePrice,
        priceChange24h,
        balance,
        liveEquity,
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
        limitOrders,
        tradeHistory: botTrades,
        latestSignal: sim?.latestSignal ?? null,
        evaluatedBars: sim?.evaluatedBars ?? 0,
        skippedSignals,
        brakeScaledTrades,
        blockedBuckets,
      });
    }

    // Overall peak-to-trough max drawdown across combined chronological trade curve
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

    if (totalLiveEquity > overallPeakEq) overallPeakEq = totalLiveEquity;
    const finalDdUsd = Math.max(0, overallPeakEq - totalLiveEquity);
    const finalDdPct =
      overallPeakEq > 0 ? (finalDdUsd / overallPeakEq) * 100 : 0;
    if (finalDdPct > overallMaxDrawdownPct) overallMaxDrawdownPct = finalDdPct;
    if (finalDdUsd > overallMaxDrawdownUsd) overallMaxDrawdownUsd = finalDdUsd;

    allClosedTrades.sort((a, b) => b.exitTime - a.exitTime);

    const totalNetProfit = totalLiveEquity - totalStartingCapital;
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
      allLimitOrders,
      allClosedTrades,
      totalStartingCapital,
      totalLiveEquity,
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
      activeBotsCount,
      pausedBotsCount,
      openPositionsCount: allOpenPositions.length,
      pendingLimitsCount: allLimitOrders.length,
      totalSkippedSignals,
      totalBrakeScaledTrades,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bots, simByBotId, priceTickSeq]);

  const runningPairs = useMemo(() => {
    const set = new Set<PairId>();
    for (const b of bots) {
      if (b.isRunning) set.add(b.pair);
    }
    return set;
  }, [bots]);

  const addBot = useCallback(
    (
      input: AddLiveTestBotInput,
      seedMarket?: SeedMarketSnapshot
    ): { bot: LiveTestBot; alreadyExists: boolean } => {
      const existing = botsRef.current.find(
        (b) =>
          b.pair === input.pair &&
          b.timeframe === input.timeframe &&
          b.strategyId === input.strategyId
      );
      if (existing) {
        return { bot: existing, alreadyExists: true };
      }

      const nowMs = Date.now() + serverTimeOffsetRef.current;
      const newBot: LiveTestBot = {
        id: `live-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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
        startedAt: nowMs,
        stoppedAt: null,
        isRunning: true,
        createdAt: nowMs,
      };

      if (seedMarket && seedMarket.candles.length >= 45) {
        const key = makeMarketKey(input.pair, input.timeframe);
        const existingMarket = marketsRef.current.get(key);
        if (
          !existingMarket ||
          existingMarket.candles.length < seedMarket.candles.length
        ) {
          marketsRef.current.set(key, {
            pair: input.pair,
            timeframe: input.timeframe,
            candles: [...seedMarket.candles],
            livePrice: seedMarket.livePrice,
            priceChange24h: seedMarket.priceChange24h,
            isLoading: false,
            error: null,
            updatedAt: Date.now(),
          });
        }
      }

      setBots((prev) => [newBot, ...prev]);
      setSimEpoch((e) => e + 1);
      return { bot: newBot, alreadyExists: false };
    },
    []
  );

  const updateBotSettings = useCallback(
    (botId: string, patch: UpdateLiveTestBotSettings) => {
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
      setSimEpoch((e) => e + 1);
    },
    []
  );

  const updateAllBotsSettings = useCallback(
    (patch: UpdateLiveTestBotSettings) => {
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
      setSimEpoch((e) => e + 1);
    },
    []
  );

  const toggleBotRunning = useCallback((botId: string) => {
    const nowMs = Date.now() + serverTimeOffsetRef.current;
    setBots((prev) =>
      prev.map((b) => {
        if (b.id !== botId) return b;
        if (b.isRunning) {
          return { ...b, isRunning: false, stoppedAt: nowMs };
        }
        return { ...b, isRunning: true, stoppedAt: null };
      })
    );
    setSimEpoch((e) => e + 1);
  }, []);

  const pauseAllBots = useCallback(() => {
    const nowMs = Date.now() + serverTimeOffsetRef.current;
    setBots((prev) =>
      prev.map((b) =>
        b.isRunning ? { ...b, isRunning: false, stoppedAt: nowMs } : b
      )
    );
    setSimEpoch((e) => e + 1);
  }, []);

  const resumeAllBots = useCallback(() => {
    setBots((prev) =>
      prev.map((b) =>
        !b.isRunning ? { ...b, isRunning: true, stoppedAt: null } : b
      )
    );
    setSimEpoch((e) => e + 1);
  }, []);

  const resetBot = useCallback((botId: string) => {
    const nowMs = Date.now() + serverTimeOffsetRef.current;
    setBots((prev) =>
      prev.map((b) =>
        b.id === botId
          ? { ...b, startedAt: nowMs, stoppedAt: null, isRunning: true }
          : b
      )
    );
    setSimEpoch((e) => e + 1);
  }, []);

  const removeBot = useCallback((botId: string) => {
    setBots((prev) => prev.filter((b) => b.id !== botId));
  }, []);

  const syncAllNow = useCallback(() => {
    setSyncSeq((n) => n + 1);
  }, []);

  const toggleLossLearning = useCallback(() => {
    setLossLearning((v) => !v);
  }, []);

  return {
    bots,
    portfolio,
    lossLearning,
    toggleLossLearning,
    runningPairs,
    feedStatus,
    isSyncing,
    addBot,
    updateBotSettings,
    updateAllBotsSettings,
    toggleBotRunning,
    pauseAllBots,
    resumeAllBots,
    resetBot,
    removeBot,
    syncAllNow,
  };
}
