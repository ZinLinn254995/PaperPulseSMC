import {
  AutoTradeConfig,
  Candle,
  LabRobustness,
  StrategyId,
  StrategyLabBenchmarkRow,
  StrategyParams,
} from '../types/trading';
import { calculateUnrealizedPnl } from './marketEngine';
import {
  PrecomputedStrategyContext,
  STRATEGY_CATALOG,
  STRATEGY_MAP,
  formatStrategyParamsSummary,
  prepareStrategyContext,
  simulateSmcMlAutoTrade,
} from './smcMlEngine';

export interface StrategyLabRunInput {
  candles: Candle[];
  baseConfig: AutoTradeConfig;
  testBars: number; // e.g. 100, 300, 500, 1000
  exactStartTime?: number | null;
  livePrice: number;
  nowMs?: number;
}

export interface StrategyLabRunOutput {
  rows: StrategyLabBenchmarkRow[];
  evaluatedBars: number;
  splitTime: number;
  startTime: number;
  endTime: number;
  elapsedMs: number;
}

function scoreCandidate(params: {
  candles: Candle[];
  baseConfig: AutoTradeConfig;
  startIdx: number;
  splitTime: number;
  livePrice: number;
  nowMs: number;
  ctx: PrecomputedStrategyContext;
  id: string;
  label: string;
  strategyId: StrategyId;
  strategyParams: StrategyParams;
}): StrategyLabBenchmarkRow {
  const {
    candles,
    baseConfig,
    startIdx,
    splitTime,
    livePrice,
    nowMs,
    ctx,
    id,
    label,
    strategyId,
    strategyParams,
  } = params;

  const simConfig: AutoTradeConfig = {
    ...baseConfig,
    strategyId,
    strategyParams,
    startedAt: candles[startIdx].time,
    stoppedAt: null,
    isRunning: true,
  };

  const sim = simulateSmcMlAutoTrade({
    candles,
    config: simConfig,
    livePrice,
    nowMs,
    precomputed: ctx,
  });

  const startCap = Math.max(1, sim.startingCapital);
  const openUnrealized =
    sim.openPosition && livePrice > 0
      ? calculateUnrealizedPnl(sim.openPosition, livePrice).pnl
      : 0;
  const finalEquity = Math.max(0, sim.balance + openUnrealized);
  const totalReturnPct = ((finalEquity - startCap) / startCap) * 100;

  const chronological = [...sim.tradeHistory].sort(
    (a, b) => a.tradeNumber - b.tradeNumber
  );

  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let runningEq = startCap;
  let peakEq = startCap;
  let maxDdPct = 0;

  let eqAtSplit = startCap;
  let oosTrades = 0;

  for (const tr of chronological) {
    if (tr.pnl > 0) {
      wins += 1;
      grossProfit += tr.pnl;
    } else if (tr.pnl < 0) {
      grossLoss += Math.abs(tr.pnl);
    }

    runningEq = Math.max(0, runningEq + tr.pnl);
    if (tr.exitTime <= splitTime) {
      eqAtSplit = runningEq;
    } else {
      oosTrades += 1;
    }

    if (runningEq > peakEq) peakEq = runningEq;
    const ddPct = peakEq > 0 ? ((peakEq - runningEq) / peakEq) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
  }

  if (finalEquity > peakEq) peakEq = finalEquity;
  const liveDdPct = peakEq > 0 ? ((peakEq - finalEquity) / peakEq) * 100 : 0;
  if (liveDdPct > maxDdPct) maxDdPct = liveDdPct;

  const inSampleReturnPct = ((eqAtSplit - startCap) / startCap) * 100;
  const outOfSampleReturnPct =
    eqAtSplit > 0 ? ((finalEquity - eqAtSplit) / eqAtSplit) * 100 : 0;

  const totalTrades = chronological.length;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const profitFactor =
    totalTrades === 0
      ? null
      : grossLoss === 0
        ? grossProfit > 0
          ? 99.99
          : 0
        : grossProfit / grossLoss;

  let robustness: LabRobustness = 'Weak';
  if (
    totalTrades >= 3 &&
    inSampleReturnPct > 0 &&
    outOfSampleReturnPct > 0 &&
    (profitFactor ?? 0) >= 1.15 &&
    maxDdPct < 18
  ) {
    robustness = 'Strong';
  } else if (
    totalTrades >= 1 &&
    (totalReturnPct > 0 || outOfSampleReturnPct > 0)
  ) {
    robustness = 'Mixed';
  }

  // Anti-overfitting composite score: heavily favors unseen Forward 30% profitability & low drawdown
  const pfBonus =
    profitFactor === null ? 0 : Math.min(3, Math.max(0, profitFactor - 1)) * 2.5;
  const activityPenalty = totalTrades === 0 ? -25 : totalTrades < 3 ? -3 : 0;
  const consistencyBonus =
    inSampleReturnPct > 0 && outOfSampleReturnPct > 0 ? 4.5 : 0;

  const compositeScore =
    outOfSampleReturnPct * 1.55 +
    totalReturnPct * 0.85 +
    pfBonus +
    consistencyBonus -
    maxDdPct * 0.55 +
    activityPenalty;

  return {
    id,
    label,
    strategyId,
    params: strategyParams,
    paramSummary: formatStrategyParamsSummary(strategyParams),
    finalEquity,
    netProfitUsd: finalEquity - startCap,
    totalReturnPct,
    inSampleReturnPct,
    outOfSampleReturnPct,
    winRate,
    profitFactor,
    maxDrawdownPct: maxDdPct,
    totalTrades,
    oosTrades,
    robustness,
    compositeScore,
  };
}

export function resolveLabWindow(
  candles: Candle[],
  testBars: number,
  exactStartTime?: number | null
) {
  const n = candles.length;
  const warmup = Math.min(60, Math.max(20, Math.floor(n * 0.12)));
  const available = Math.max(10, n - 1 - warmup);
  let startIdx: number;

  if (exactStartTime != null && Number.isFinite(exactStartTime)) {
    const exactIdx = candles.findIndex((c) => c.time >= exactStartTime);
    if (exactIdx >= 0 && n - 1 - exactIdx >= 5) {
      startIdx = exactIdx;
    } else {
      const effectiveBars = Math.min(testBars, available);
      startIdx = Math.max(warmup, n - 1 - effectiveBars);
    }
  } else {
    const effectiveBars = Math.min(testBars, available);
    startIdx = Math.max(warmup, n - 1 - effectiveBars);
  }

  const evaluatedBars = Math.max(1, n - 1 - startIdx);
  const splitIdx = Math.min(
    n - 2,
    startIdx + Math.max(3, Math.floor(evaluatedBars * 0.7))
  );
  return {
    startIdx,
    splitIdx,
    splitTime: candles[splitIdx]?.time ?? candles[n - 1]?.time ?? Date.now(),
    startTime: candles[startIdx]?.time ?? Date.now(),
    endTime: candles[n - 1]?.time ?? Date.now(),
    evaluatedBars,
  };
}

/**
 * Benchmarks all 5 distinct trading strategies simultaneously on the active pair & timeframe.
 */
export function runMultiStrategyArena(
  input: StrategyLabRunInput
): StrategyLabRunOutput {
  const t0 = performance.now();
  const { candles, baseConfig, testBars, livePrice } = input;
  const nowMs = input.nowMs ?? Date.now();

  if (candles.length < 45) {
    return {
      rows: [],
      evaluatedBars: 0,
      splitTime: nowMs,
      startTime: nowMs,
      endTime: nowMs,
      elapsedMs: 0,
    };
  }

  const win = resolveLabWindow(candles, testBars, input.exactStartTime);
  const ctx = prepareStrategyContext({
    candles,
    timeframe: baseConfig.timeframe,
    feeRate: baseConfig.feeRate,
    slippageRate: baseConfig.slippageRate,
    startIndexHint: win.startIdx,
  });

  const rows: StrategyLabBenchmarkRow[] = STRATEGY_CATALOG.map((def) =>
    scoreCandidate({
      candles,
      baseConfig,
      startIdx: win.startIdx,
      splitTime: win.splitTime,
      livePrice,
      nowMs,
      ctx,
      id: `arena-${def.id}`,
      label: def.name,
      strategyId: def.id,
      strategyParams:
        baseConfig.strategyId === def.id
          ? baseConfig.strategyParams
          : def.defaultParams,
    })
  );

  rows.sort((a, b) => b.compositeScore - a.compositeScore);

  return {
    rows,
    evaluatedBars: win.evaluatedBars,
    splitTime: win.splitTime,
    startTime: win.startTime,
    endTime: win.endTime,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

/**
 * Curated 16-combination orthogonal parameter grid for fast, anti-overfit tuning.
 */
function buildParameterGrid(): Array<{ tag: string; params: StrategyParams }> {
  return [
    {
      tag: 'Tight 1.8R · Fast BE · Trail',
      params: { rrTarget: 1.8, beTriggerR: 1.0, useTrailing: true, adxMin: 16, strictConfluence: false },
    },
    {
      tag: 'Tight 1.8R · No BE · Fixed TP',
      params: { rrTarget: 1.8, beTriggerR: 0, useTrailing: false, adxMin: 16, strictConfluence: false },
    },
    {
      tag: 'Tight 1.8R · Strict Filter',
      params: { rrTarget: 1.8, beTriggerR: 1.0, useTrailing: true, adxMin: 20, strictConfluence: true },
    },
    {
      tag: 'Balanced 2.2R · BE 1.1R · Trail',
      params: { rrTarget: 2.2, beTriggerR: 1.1, useTrailing: true, adxMin: 18, strictConfluence: false },
    },
    {
      tag: 'Balanced 2.2R · No BE · Fixed TP',
      params: { rrTarget: 2.2, beTriggerR: 0, useTrailing: false, adxMin: 18, strictConfluence: false },
    },
    {
      tag: 'Balanced 2.2R · Low ADX 14',
      params: { rrTarget: 2.2, beTriggerR: 1.1, useTrailing: true, adxMin: 14, strictConfluence: false },
    },
    {
      tag: 'Balanced 2.2R · High ADX 22',
      params: { rrTarget: 2.2, beTriggerR: 1.1, useTrailing: true, adxMin: 22, strictConfluence: false },
    },
    {
      tag: 'Balanced 2.2R · Strict Filter',
      params: { rrTarget: 2.2, beTriggerR: 1.1, useTrailing: true, adxMin: 18, strictConfluence: true },
    },
    {
      tag: 'Swing 2.6R · BE 1.1R · Trail',
      params: { rrTarget: 2.6, beTriggerR: 1.1, useTrailing: true, adxMin: 18, strictConfluence: false },
    },
    {
      tag: 'Swing 2.6R · No BE · Trail',
      params: { rrTarget: 2.6, beTriggerR: 0, useTrailing: true, adxMin: 18, strictConfluence: false },
    },
    {
      tag: 'Swing 2.6R · No BE · Fixed TP',
      params: { rrTarget: 2.6, beTriggerR: 0, useTrailing: false, adxMin: 16, strictConfluence: false },
    },
    {
      tag: 'Swing 2.6R · High ADX 22 · Strict',
      params: { rrTarget: 2.6, beTriggerR: 1.2, useTrailing: true, adxMin: 22, strictConfluence: true },
    },
    {
      tag: 'Runner 3.0R · BE 1.2R · Trail',
      params: { rrTarget: 3.0, beTriggerR: 1.2, useTrailing: true, adxMin: 18, strictConfluence: false },
    },
    {
      tag: 'Runner 3.0R · No BE · Fixed TP',
      params: { rrTarget: 3.0, beTriggerR: 0, useTrailing: false, adxMin: 20, strictConfluence: false },
    },
    {
      tag: 'Runner 3.0R · Low ADX 14 · Trail',
      params: { rrTarget: 3.0, beTriggerR: 1.0, useTrailing: true, adxMin: 14, strictConfluence: false },
    },
    {
      tag: 'Sniper 2.4R · High ADX 22 · No Trail',
      params: { rrTarget: 2.4, beTriggerR: 1.2, useTrailing: false, adxMin: 22, strictConfluence: true },
    },
  ];
}

/**
 * Runs a 16-configuration Parameter Grid Optimizer on the chosen StrategyId
 * with In-Sample 70% / Out-of-Sample 30% anti-overfitting validation.
 */
export function runParameterOptimizer(
  input: StrategyLabRunInput & { targetStrategyId: StrategyId }
): StrategyLabRunOutput {
  const t0 = performance.now();
  const { candles, baseConfig, testBars, livePrice, targetStrategyId } = input;
  const nowMs = input.nowMs ?? Date.now();

  if (candles.length < 45) {
    return {
      rows: [],
      evaluatedBars: 0,
      splitTime: nowMs,
      startTime: nowMs,
      endTime: nowMs,
      elapsedMs: 0,
    };
  }

  const win = resolveLabWindow(candles, testBars, input.exactStartTime);
  const ctx = prepareStrategyContext({
    candles,
    timeframe: baseConfig.timeframe,
    feeRate: baseConfig.feeRate,
    slippageRate: baseConfig.slippageRate,
    startIndexHint: win.startIdx,
  });

  const strategyName = STRATEGY_MAP[targetStrategyId]?.shortName ?? targetStrategyId;
  const grid = buildParameterGrid();

  const rows: StrategyLabBenchmarkRow[] = grid.map((item, idx) =>
    scoreCandidate({
      candles,
      baseConfig,
      startIdx: win.startIdx,
      splitTime: win.splitTime,
      livePrice,
      nowMs,
      ctx,
      id: `opt-${targetStrategyId}-${idx}`,
      label: `${strategyName} · ${item.tag}`,
      strategyId: targetStrategyId,
      strategyParams: item.params,
    })
  );

  rows.sort((a, b) => b.compositeScore - a.compositeScore);

  return {
    rows,
    evaluatedBars: win.evaluatedBars,
    splitTime: win.splitTime,
    startTime: win.startTime,
    endTime: win.endTime,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

/**
 * Curated compact grid (6 key variations) used when Auto-Tune is enabled
 * so all 5 strategies can be automatically tuned and compared in ~150-250ms.
 */
const SMART_TUNE_PRESETS: StrategyParams[] = [
  { rrTarget: 1.8, beTriggerR: 1.0, useTrailing: true, adxMin: 16, strictConfluence: false },
  { rrTarget: 2.2, beTriggerR: 1.1, useTrailing: true, adxMin: 18, strictConfluence: false },
  { rrTarget: 2.2, beTriggerR: 0, useTrailing: false, adxMin: 18, strictConfluence: false },
  { rrTarget: 2.6, beTriggerR: 1.1, useTrailing: true, adxMin: 18, strictConfluence: false },
  { rrTarget: 3.0, beTriggerR: 1.2, useTrailing: true, adxMin: 18, strictConfluence: false },
  { rrTarget: 2.4, beTriggerR: 1.1, useTrailing: true, adxMin: 20, strictConfluence: true },
];

function sameStrategyParams(a: StrategyParams, b: StrategyParams): boolean {
  return (
    Math.abs(a.rrTarget - b.rrTarget) < 0.01 &&
    Math.abs(a.beTriggerR - b.beTriggerR) < 0.01 &&
    a.useTrailing === b.useTrailing &&
    a.adxMin === b.adxMin &&
    a.strictConfluence === b.strictConfluence
  );
}

/**
 * Unified, beginner-friendly Strategy Lab runner:
 * Benchmarks all 5 strategies once. When `autoTune` is true, automatically tests
 * curated parameter presets per strategy and picks the highest anti-overfit score
 * so the user gets 5 clean, actionable results with zero jargon.
 */
export function runSmartStrategyLab(
  input: StrategyLabRunInput & { autoTune: boolean }
): StrategyLabRunOutput {
  const t0 = performance.now();
  const { candles, baseConfig, testBars, livePrice, autoTune } = input;
  const nowMs = input.nowMs ?? Date.now();

  if (candles.length < 45) {
    return {
      rows: [],
      evaluatedBars: 0,
      splitTime: nowMs,
      startTime: nowMs,
      endTime: nowMs,
      elapsedMs: 0,
    };
  }

  const win = resolveLabWindow(candles, testBars, input.exactStartTime);
  const ctx = prepareStrategyContext({
    candles,
    timeframe: baseConfig.timeframe,
    feeRate: baseConfig.feeRate,
    slippageRate: baseConfig.slippageRate,
    startIndexHint: win.startIdx,
  });

  const rows: StrategyLabBenchmarkRow[] = STRATEGY_CATALOG.map((def) => {
    const baseParams =
      baseConfig.strategyId === def.id
        ? baseConfig.strategyParams
        : def.defaultParams;

    const defaultScore = scoreCandidate({
      candles,
      baseConfig,
      startIdx: win.startIdx,
      splitTime: win.splitTime,
      livePrice,
      nowMs,
      ctx,
      id: `smart-${def.id}`,
      label: def.name,
      strategyId: def.id,
      strategyParams: baseParams,
    });

    if (!autoTune) {
      return { ...defaultScore, wasTuned: false };
    }

    let best = defaultScore;
    let tuned = false;

    for (const preset of SMART_TUNE_PRESETS) {
      if (sameStrategyParams(preset, baseParams)) continue;
      const candidate = scoreCandidate({
        candles,
        baseConfig,
        startIdx: win.startIdx,
        splitTime: win.splitTime,
        livePrice,
        nowMs,
        ctx,
        id: `smart-${def.id}`,
        label: def.name,
        strategyId: def.id,
        strategyParams: preset,
      });
      // Only switch away from default if the tuned setup meaningfully improves score
      if (candidate.compositeScore > best.compositeScore + 0.15) {
        best = candidate;
        tuned = !sameStrategyParams(candidate.params, def.defaultParams);
      }
    }

    return { ...best, wasTuned: tuned };
  });

  rows.sort((a, b) => b.compositeScore - a.compositeScore);

  return {
    rows,
    evaluatedBars: win.evaluatedBars,
    splitTime: win.splitTime,
    startTime: win.startTime,
    endTime: win.endTime,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

