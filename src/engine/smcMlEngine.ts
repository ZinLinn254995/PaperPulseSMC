import {
  AiOrderType,
  AiSignal,
  AutoTradeConfig,
  AutoTradeSignalSummary,
  AutoTradeSimulationResult,
  Candle,
  ClosedTrade,
  ClosedTradeReason,
  LimitOrder,
  LossLearningStats,
  OpenPosition,
  PairId,
  SmcFairValueGap,
  SmcLiquiditySweep,
  SmcOrderBlock,
  SmcOverlayData,
  SmcStructureEvent,
  StrategyChartMarker,
  StrategyChartOverlayData,
  StrategyId,
  StrategyParams,
  Timeframe,
  TradeMarketRegime,
  TradeSide,
  TradeTrendAlign,
  TradeVolRegime,
} from '../types/trading';
import {
  TIMEFRAME_MS,
  applyEntrySlippage,
  calculateUnrealizedPnl,
  inferPriceDecimals,
} from './marketEngine';

export const DEFAULT_STRATEGY_ID: StrategyId = 'smc_ml_v2';

export const DEFAULT_STRATEGY_PARAMS: StrategyParams = {
  rrTarget: 2.3,
  beTriggerR: 1.1,
  useTrailing: true,
  adxMin: 18,
  strictConfluence: false,
};

export interface StrategyDefinition {
  id: StrategyId;
  name: string;
  shortName: string;
  summary: string;
  defaultParams: StrategyParams;
}

export const STRATEGY_CATALOG: StrategyDefinition[] = [
  {
    id: 'smc_ml_v2',
    name: 'SMC + ML Balanced',
    shortName: 'SMC + ML',
    summary: 'HTF trend + OB/FVG confluence with ML dual-confirmation',
    defaultParams: {
      rrTarget: 2.3,
      beTriggerR: 1.1,
      useTrailing: true,
      adxMin: 18,
      strictConfluence: false,
    },
  },
  {
    id: 'smc_sniper',
    name: 'SMC Liquidity Sniper',
    shortName: 'SMC Sniper',
    summary: 'Strict SSL/BSL liquidity sweep + OB/FVG retest only',
    defaultParams: {
      rrTarget: 2.6,
      beTriggerR: 1.1,
      useTrailing: true,
      adxMin: 16,
      strictConfluence: true,
    },
  },
  {
    id: 'trend_breakout',
    name: 'Trend Momentum Breakout',
    shortName: 'Trend Breakout',
    summary: 'EMA ribbon + 20-bar Donchian breakout with volume expansion',
    defaultParams: {
      rrTarget: 2.5,
      beTriggerR: 1.0,
      useTrailing: true,
      adxMin: 20,
      strictConfluence: false,
    },
  },
  {
    id: 'mean_reversion',
    name: 'Range Mean Reversion',
    shortName: 'Mean Reversion',
    summary: 'Bollinger extreme + RSI exhaustion + liquidity rejection bounce',
    defaultParams: {
      rrTarget: 1.9,
      beTriggerR: 1.0,
      useTrailing: false,
      adxMin: 18,
      strictConfluence: false,
    },
  },
  {
    id: 'regime_adaptive',
    name: 'Regime-Adaptive Hybrid',
    shortName: 'Adaptive Hybrid',
    summary: 'Auto-switches SMC/Trend in trends and Mean Reversion in ranges',
    defaultParams: {
      rrTarget: 2.2,
      beTriggerR: 1.1,
      useTrailing: true,
      adxMin: 18,
      strictConfluence: false,
    },
  },
];

export const STRATEGY_MAP: Record<StrategyId, StrategyDefinition> =
  STRATEGY_CATALOG.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<StrategyId, StrategyDefinition>
  );

export function formatStrategyParamsSummary(params: StrategyParams): string {
  const parts: string[] = [`${params.rrTarget.toFixed(1)}R`];
  parts.push(
    params.beTriggerR > 0 ? `BE ${params.beTriggerR.toFixed(1)}R` : 'BE Off'
  );
  parts.push(params.useTrailing ? 'Trail On' : 'Trail Off');
  parts.push(`ADX ${params.adxMin}`);
  if (params.strictConfluence) parts.push('Strict');
  return parts.join(' · ');
}

export function sanitizeStrategyId(raw: unknown): StrategyId {
  if (
    raw === 'smc_ml_v2' ||
    raw === 'smc_sniper' ||
    raw === 'trend_breakout' ||
    raw === 'mean_reversion' ||
    raw === 'regime_adaptive'
  ) {
    return raw;
  }
  return DEFAULT_STRATEGY_ID;
}

export function sanitizeStrategyParams(
  raw: Partial<StrategyParams> | undefined,
  strategyId: StrategyId = DEFAULT_STRATEGY_ID
): StrategyParams {
  const base = STRATEGY_MAP[strategyId]?.defaultParams ?? DEFAULT_STRATEGY_PARAMS;
  return {
    rrTarget:
      typeof raw?.rrTarget === 'number' && Number.isFinite(raw.rrTarget)
        ? clamp(raw.rrTarget, 1.4, 4.0)
        : base.rrTarget,
    beTriggerR:
      typeof raw?.beTriggerR === 'number' && Number.isFinite(raw.beTriggerR)
        ? clamp(raw.beTriggerR, 0, 2.5)
        : base.beTriggerR,
    useTrailing:
      typeof raw?.useTrailing === 'boolean' ? raw.useTrailing : base.useTrailing,
    adxMin:
      typeof raw?.adxMin === 'number' && Number.isFinite(raw.adxMin)
        ? clamp(Math.round(raw.adxMin), 10, 32)
        : base.adxMin,
    strictConfluence:
      typeof raw?.strictConfluence === 'boolean'
        ? raw.strictConfluence
        : base.strictConfluence,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function roundForPair(value: number, pair: PairId, refPrice: number): number {
  const decimals = inferPriceDecimals(refPrice || value, pair);
  return Number(value.toFixed(decimals));
}

function computeEmaSeries(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(0);
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeRsiSeries(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(50);
  if (closes.length <= period) return out;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeAtrSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(0);
  if (n === 0) return out;

  const trs = new Array<number>(n).fill(0);
  trs[0] = Math.max(1e-8, candles[0].high - candles[0].low);
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    trs[i] = Math.max(
      1e-8,
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
  }

  let atr = trs[0];
  out[0] = atr;
  for (let i = 1; i < n; i++) {
    if (i < period) {
      atr = (atr * i + trs[i]) / (i + 1);
    } else {
      atr = (atr * (period - 1) + trs[i]) / period;
    }
    out[i] = atr;
  }
  return out;
}

function computeAdxSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(20);
  if (n <= period * 2) return out;

  const tr = new Array<number>(n).fill(0);
  const plusDm = new Array<number>(n).fill(0);
  const minusDm = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    tr[i] = Math.max(
      1e-8,
      c.high - c.low,
      Math.abs(c.high - prev.close),
      Math.abs(c.low - prev.close)
    );
    const upMove = c.high - prev.high;
    const downMove = prev.low - c.low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smTr = 0;
  let smPlus = 0;
  let smMinus = 0;
  for (let i = 1; i <= period; i++) {
    smTr += tr[i];
    smPlus += plusDm[i];
    smMinus += minusDm[i];
  }

  const dx = new Array<number>(n).fill(0);
  for (let i = period; i < n; i++) {
    if (i > period) {
      smTr = smTr - smTr / period + tr[i];
      smPlus = smPlus - smPlus / period + plusDm[i];
      smMinus = smMinus - smMinus / period + minusDm[i];
    }
    const pDi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    const mDi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    const diSum = pDi + mDi;
    dx[i] = diSum > 0 ? (100 * Math.abs(pDi - mDi)) / diSum : 0;
  }

  let adxSum = 0;
  const firstAdxIdx = period * 2 - 1;
  for (let i = period; i <= firstAdxIdx; i++) {
    adxSum += dx[i];
  }
  let adx = adxSum / period;
  for (let i = 0; i <= firstAdxIdx; i++) {
    out[i] = adx;
  }
  for (let i = firstAdxIdx + 1; i < n; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
    out[i] = adx;
  }
  return out;
}

function computeEfficiencyRatioSeries(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(0.35);
  if (n <= period) return out;

  const absDiff = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    absDiff[i] = Math.abs(closes[i] - closes[i - 1]);
  }

  let pathSum = 0;
  for (let i = 1; i <= period; i++) pathSum += absDiff[i];
  for (let i = period; i < n; i++) {
    if (i > period) {
      pathSum += absDiff[i] - absDiff[i - period];
    }
    const netMove = Math.abs(closes[i] - closes[i - period]);
    out[i] = pathSum > 1e-9 ? clamp(netMove / pathSum, 0, 1) : 0;
  }
  return out;
}

function computeBollingerSeries(
  closes: number[],
  period = 20,
  mult = 2.0
): { upper: number[]; mid: number[]; lower: number[] } {
  const n = closes.length;
  const upper = new Array<number>(n).fill(0);
  const mid = new Array<number>(n).fill(0);
  const lower = new Array<number>(n).fill(0);
  if (n === 0) return { upper, mid, lower };

  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = closes[i];
    sum += v;
    sumSq += v * v;
    if (i >= period) {
      const old = closes[i - period];
      sum -= old;
      sumSq -= old * old;
    }
    const cnt = Math.min(i + 1, period);
    const mean = sum / cnt;
    const variance = Math.max(0, sumSq / cnt - mean * mean);
    const std = Math.sqrt(variance);
    mid[i] = mean;
    upper[i] = mean + std * mult;
    lower[i] = mean - std * mult;
  }
  return { upper, mid, lower };
}

/**
 * Strictly causal Donchian Channel using the PRIOR `period` bars [i-period .. i-1]
 * so bar `i` breakout comparison has zero lookahead.
 */
function computePriorDonchianSeries(
  candles: Candle[],
  period = 20
): { high: number[]; low: number[] } {
  const n = candles.length;
  const high = new Array<number>(n).fill(0);
  const low = new Array<number>(n).fill(0);
  if (n === 0) return { high, low };

  high[0] = candles[0].high;
  low[0] = candles[0].low;
  for (let i = 1; i < n; i++) {
    const start = Math.max(0, i - period);
    let h = -Infinity;
    let l = Infinity;
    for (let k = start; k < i; k++) {
      if (candles[k].high > h) h = candles[k].high;
      if (candles[k].low < l) l = candles[k].low;
    }
    high[i] = h;
    low[i] = l;
  }
  return { high, low };
}

interface SwingPoint {
  index: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
  broken: boolean;
}

interface InternalSmcTimeline {
  overlay: SmcOverlayData;
  trendAt: Int8Array;
  htfBiasAt: Int8Array;
  bosRecencyAt: Float32Array;
  lastChochDirAt: Int8Array;
  sweepAt: Float32Array;
  freshSweepSideAt: Int8Array;
  rangePosAt: Float32Array;
  rangeHighAt: Float64Array;
  rangeLowAt: Float64Array;
  recentSwingLowAt: Float64Array;
  recentSwingHighAt: Float64Array;
  bullZoneProxAt: Float32Array;
  bearZoneProxAt: Float32Array;
  bullZoneHighAt: Float64Array;
  bullZoneLowAt: Float64Array;
  bullZoneKindAt: Uint8Array;
  bearZoneHighAt: Float64Array;
  bearZoneLowAt: Float64Array;
  bearZoneKindAt: Uint8Array;
  lastStructAt: (string | null)[];
  atr: number[];
  avgAtr50: number[];
  ema20: number[];
  ema50: number[];
  ema200: number[];
  rsi14: number[];
  adx14: number[];
  er14: number[];
  avgVol20: number[];
  bbUpper20: number[];
  bbMid20: number[];
  bbLower20: number[];
  donchianHigh20: number[];
  donchianLow20: number[];
}

function buildSmcTimeline(candles: Candle[]): InternalSmcTimeline {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const atr = computeAtrSeries(candles, 14);
  const ema20 = computeEmaSeries(closes, 20);
  const ema50 = computeEmaSeries(closes, 50);
  const ema200 = computeEmaSeries(closes, 200);
  const rsi14 = computeRsiSeries(closes, 14);
  const adx14 = computeAdxSeries(candles, 14);
  const er14 = computeEfficiencyRatioSeries(closes, 14);
  const bb = computeBollingerSeries(closes, 20, 2.0);
  const donchian = computePriorDonchianSeries(candles, 20);

  const avgVol20 = new Array<number>(n).fill(1);
  let rollingVol = 0;
  for (let i = 0; i < n; i++) {
    rollingVol += candles[i].volume;
    if (i >= 20) rollingVol -= candles[i - 20].volume;
    const count = Math.min(i + 1, 20);
    avgVol20[i] = Math.max(1e-6, rollingVol / count);
  }

  const avgAtr50 = new Array<number>(n).fill(1e-6);
  let rollingAtr = 0;
  for (let i = 0; i < n; i++) {
    rollingAtr += atr[i];
    if (i >= 50) rollingAtr -= atr[i - 50];
    const count = Math.min(i + 1, 50);
    avgAtr50[i] = Math.max(1e-8, rollingAtr / count);
  }

  const trendAt = new Int8Array(n);
  const htfBiasAt = new Int8Array(n);
  const bosRecencyAt = new Float32Array(n);
  const lastChochDirAt = new Int8Array(n);
  const sweepAt = new Float32Array(n);
  const freshSweepSideAt = new Int8Array(n);
  const rangePosAt = new Float32Array(n);
  const rangeHighAt = new Float64Array(n);
  const rangeLowAt = new Float64Array(n);
  const recentSwingLowAt = new Float64Array(n);
  const recentSwingHighAt = new Float64Array(n);
  const bullZoneProxAt = new Float32Array(n);
  const bearZoneProxAt = new Float32Array(n);
  const bullZoneHighAt = new Float64Array(n);
  const bullZoneLowAt = new Float64Array(n);
  const bullZoneKindAt = new Uint8Array(n);
  const bearZoneHighAt = new Float64Array(n);
  const bearZoneLowAt = new Float64Array(n);
  const bearZoneKindAt = new Uint8Array(n);
  const lastStructAt: (string | null)[] = new Array(n).fill(null);

  const pivotLen = 3;
  const macroPivotLen = 7;
  const allOrderBlocks: SmcOrderBlock[] = [];
  const allFvgs: SmcFairValueGap[] = [];
  const allStructures: SmcStructureEvent[] = [];
  const allSweeps: SmcLiquiditySweep[] = [];

  let activeSwingHigh: SwingPoint | null = null;
  let activeSwingLow: SwingPoint | null = null;
  let macroSwingHigh: SwingPoint | null = null;
  let macroSwingLow: SwingPoint | null = null;
  let macroTrend: 1 | -1 | 0 = 0;

  let currentTrend: 'BULLISH' | 'BEARISH' | 'RANGING' = 'RANGING';
  let bosImpulse = 0;
  let sweepSignal = 0;
  let lastSweepIdx = -999;
  let lastSweepDir: 1 | -1 | 0 = 0;
  let lastChochIdx = -999;
  let lastChochDir: 1 | -1 | 0 = 0;
  let latestStructText: string | null = null;

  let lastRangeHigh = candles[0]?.high ?? 1;
  let lastRangeLow = candles[0]?.low ?? 1;

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const curAtr = Math.max(atr[i], c.close * 0.0005);

    bosImpulse *= 0.87;
    sweepSignal *= 0.84;

    const pIdx = i - pivotLen;
    if (pIdx >= pivotLen) {
      const candidate = candles[pIdx];
      let isHigh = true;
      let isLow = true;
      for (let j = pIdx - pivotLen; j <= pIdx + pivotLen; j++) {
        if (j === pIdx) continue;
        if (candles[j].high >= candidate.high) isHigh = false;
        if (candles[j].low <= candidate.low) isLow = false;
        if (!isHigh && !isLow) break;
      }

      if (isHigh) {
        activeSwingHigh = {
          index: pIdx,
          time: candidate.time,
          price: candidate.high,
          type: 'HIGH',
          broken: false,
        };
        lastRangeHigh = candidate.high;
      }
      if (isLow) {
        activeSwingLow = {
          index: pIdx,
          time: candidate.time,
          price: candidate.low,
          type: 'LOW',
          broken: false,
        };
        lastRangeLow = candidate.low;
      }
    }

    const mpIdx = i - macroPivotLen;
    if (mpIdx >= macroPivotLen) {
      const candidate = candles[mpIdx];
      let isHigh = true;
      let isLow = true;
      for (let j = mpIdx - macroPivotLen; j <= mpIdx + macroPivotLen; j++) {
        if (j === mpIdx) continue;
        if (candles[j].high >= candidate.high) isHigh = false;
        if (candles[j].low <= candidate.low) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) {
        macroSwingHigh = {
          index: mpIdx,
          time: candidate.time,
          price: candidate.high,
          type: 'HIGH',
          broken: false,
        };
      }
      if (isLow) {
        macroSwingLow = {
          index: mpIdx,
          time: candidate.time,
          price: candidate.low,
          type: 'LOW',
          broken: false,
        };
      }
    }

    if (
      macroSwingHigh &&
      !macroSwingHigh.broken &&
      i > macroSwingHigh.index + macroPivotLen &&
      c.close > macroSwingHigh.price
    ) {
      macroSwingHigh.broken = true;
      macroTrend = 1;
    } else if (
      macroSwingLow &&
      !macroSwingLow.broken &&
      i > macroSwingLow.index + macroPivotLen &&
      c.close < macroSwingLow.price
    ) {
      macroSwingLow.broken = true;
      macroTrend = -1;
    }

    const ema200Slope =
      i >= 10 ? (ema200[i] - ema200[i - 10]) / curAtr : 0;
    let bullHtfPoints = 0;
    let bearHtfPoints = 0;
    if (c.close > ema200[i]) bullHtfPoints += 1;
    else if (c.close < ema200[i]) bearHtfPoints += 1;

    if (ema50[i] > ema200[i]) bullHtfPoints += 1;
    else if (ema50[i] < ema200[i]) bearHtfPoints += 1;

    if (ema20[i] > ema50[i] && ema200Slope > -0.15) bullHtfPoints += 1;
    else if (ema20[i] < ema50[i] && ema200Slope < 0.15) bearHtfPoints += 1;

    if (macroTrend === 1) bullHtfPoints += 1;
    else if (macroTrend === -1) bearHtfPoints += 1;

    if (bullHtfPoints >= 3 && bearHtfPoints <= 1) {
      htfBiasAt[i] = 1;
    } else if (bearHtfPoints >= 3 && bullHtfPoints <= 1) {
      htfBiasAt[i] = -1;
    } else {
      htfBiasAt[i] = 0;
    }

    if (i >= 2) {
      const prev2 = candles[i - 2];
      const midBody = Math.abs(candles[i - 1].close - candles[i - 1].open);
      if (
        c.low > prev2.high &&
        c.low - prev2.high >= curAtr * 0.25 &&
        midBody >= curAtr * 0.45
      ) {
        allFvgs.push({
          id: `fvg-b-${i}`,
          direction: 'BULLISH',
          startTime: candles[i - 1].time,
          startIndex: i - 1,
          high: c.low,
          low: prev2.high,
          mitigated: false,
        });
      }
      if (
        c.high < prev2.low &&
        prev2.low - c.high >= curAtr * 0.25 &&
        midBody >= curAtr * 0.45
      ) {
        allFvgs.push({
          id: `fvg-s-${i}`,
          direction: 'BEARISH',
          startTime: candles[i - 1].time,
          startIndex: i - 1,
          high: prev2.low,
          low: c.high,
          mitigated: false,
        });
      }
    }

    if (
      activeSwingHigh &&
      !activeSwingHigh.broken &&
      i > activeSwingHigh.index + pivotLen &&
      c.high > activeSwingHigh.price &&
      c.close < activeSwingHigh.price
    ) {
      sweepSignal = -1;
      lastSweepIdx = i;
      lastSweepDir = -1;
      allSweeps.push({
        id: `sw-bsl-${i}`,
        side: 'BSL',
        price: c.high,
        time: c.time,
        index: i,
      });
    }
    if (
      activeSwingLow &&
      !activeSwingLow.broken &&
      i > activeSwingLow.index + pivotLen &&
      c.low < activeSwingLow.price &&
      c.close > activeSwingLow.price
    ) {
      sweepSignal = 1;
      lastSweepIdx = i;
      lastSweepDir = 1;
      allSweeps.push({
        id: `sw-ssl-${i}`,
        side: 'SSL',
        price: c.low,
        time: c.time,
        index: i,
      });
    }

    if (
      activeSwingHigh &&
      !activeSwingHigh.broken &&
      i > activeSwingHigh.index + pivotLen &&
      c.close > activeSwingHigh.price
    ) {
      const eventType: 'BOS' | 'CHOCH' =
        currentTrend === 'BEARISH' ? 'CHOCH' : 'BOS';
      activeSwingHigh.broken = true;
      currentTrend = 'BULLISH';
      bosImpulse = eventType === 'CHOCH' ? 1.25 : 1.0;
      latestStructText = `Bullish ${eventType === 'CHOCH' ? 'CHoCH' : 'BOS'}`;
      if (eventType === 'CHOCH') {
        lastChochIdx = i;
        lastChochDir = 1;
      }

      allStructures.push({
        id: `str-b-${i}`,
        type: eventType,
        direction: 'BULLISH',
        price: activeSwingHigh.price,
        fromTime: activeSwingHigh.time,
        toTime: c.time,
        fromIndex: activeSwingHigh.index,
        toIndex: i,
      });

      let obIdx = -1;
      const searchStart = Math.max(activeSwingHigh.index, i - 18);
      for (let k = i - 1; k >= searchStart; k--) {
        if (candles[k].close < candles[k].open) {
          obIdx = k;
          break;
        }
      }
      if (obIdx === -1 && i > 0) {
        let minLow = Infinity;
        for (let k = searchStart; k < i; k++) {
          if (candles[k].low < minLow) {
            minLow = candles[k].low;
            obIdx = k;
          }
        }
      }
      if (obIdx >= 0) {
        const obC = candles[obIdx];
        const obTop = Math.max(obC.open, obC.close);
        const obLow = obC.low;
        if (obTop > obLow) {
          allOrderBlocks.push({
            id: `ob-b-${obIdx}-${i}`,
            direction: 'BULLISH',
            startTime: obC.time,
            startIndex: obIdx,
            high: obTop,
            low: obLow,
            mitigated: false,
          });
        }
      }
    } else if (
      activeSwingLow &&
      !activeSwingLow.broken &&
      i > activeSwingLow.index + pivotLen &&
      c.close < activeSwingLow.price
    ) {
      const eventType: 'BOS' | 'CHOCH' =
        currentTrend === 'BULLISH' ? 'CHOCH' : 'BOS';
      activeSwingLow.broken = true;
      currentTrend = 'BEARISH';
      bosImpulse = eventType === 'CHOCH' ? -1.25 : -1.0;
      latestStructText = `Bearish ${eventType === 'CHOCH' ? 'CHoCH' : 'BOS'}`;
      if (eventType === 'CHOCH') {
        lastChochIdx = i;
        lastChochDir = -1;
      }

      allStructures.push({
        id: `str-s-${i}`,
        type: eventType,
        direction: 'BEARISH',
        price: activeSwingLow.price,
        fromTime: activeSwingLow.time,
        toTime: c.time,
        fromIndex: activeSwingLow.index,
        toIndex: i,
      });

      let obIdx = -1;
      const searchStart = Math.max(activeSwingLow.index, i - 18);
      for (let k = i - 1; k >= searchStart; k--) {
        if (candles[k].close > candles[k].open) {
          obIdx = k;
          break;
        }
      }
      if (obIdx === -1 && i > 0) {
        let maxHigh = -Infinity;
        for (let k = searchStart; k < i; k++) {
          if (candles[k].high > maxHigh) {
            maxHigh = candles[k].high;
            obIdx = k;
          }
        }
      }
      if (obIdx >= 0) {
        const obC = candles[obIdx];
        const obHigh = obC.high;
        const obLow = Math.min(obC.open, obC.close);
        if (obHigh > obLow) {
          allOrderBlocks.push({
            id: `ob-s-${obIdx}-${i}`,
            direction: 'BEARISH',
            startTime: obC.time,
            startIndex: obIdx,
            high: obHigh,
            low: obLow,
            mitigated: false,
          });
        }
      }
    }

    let bestBullProx = 0;
    let bestBearProx = 0;
    let bestBullDist = Infinity;
    let bestBullH = 0;
    let bestBullL = 0;
    let bestBullKind = 0;
    let bestBearDist = Infinity;
    let bestBearH = 0;
    let bestBearL = 0;
    let bestBearKind = 0;

    const obScanStart = Math.max(0, allOrderBlocks.length - 24);
    for (let k = obScanStart; k < allOrderBlocks.length; k++) {
      const ob = allOrderBlocks[k];
      if (ob.mitigated || i <= ob.startIndex + 1) continue;
      if (ob.direction === 'BULLISH') {
        if (c.close < ob.low) {
          ob.mitigated = true;
          continue;
        }
        if (c.low <= ob.high && c.close >= ob.low) {
          bestBullProx = Math.max(bestBullProx, 1.0);
        } else if (c.close > ob.high) {
          const distAtr = (c.close - ob.high) / curAtr;
          if (distAtr < 2.2) {
            bestBullProx = Math.max(bestBullProx, Math.exp(-distAtr * 0.95));
          }
        }
        if (ob.low < c.close) {
          const dist = Math.abs(c.close - ob.high);
          if (dist < bestBullDist) {
            bestBullDist = dist;
            bestBullH = ob.high;
            bestBullL = ob.low;
            bestBullKind = 1;
          }
        }
      } else {
        if (c.close > ob.high) {
          ob.mitigated = true;
          continue;
        }
        if (c.high >= ob.low && c.close <= ob.high) {
          bestBearProx = Math.max(bestBearProx, 1.0);
        } else if (c.close < ob.low) {
          const distAtr = (ob.low - c.close) / curAtr;
          if (distAtr < 2.2) {
            bestBearProx = Math.max(bestBearProx, Math.exp(-distAtr * 0.95));
          }
        }
        if (ob.high > c.close) {
          const dist = Math.abs(ob.low - c.close);
          if (dist < bestBearDist) {
            bestBearDist = dist;
            bestBearH = ob.high;
            bestBearL = ob.low;
            bestBearKind = 1;
          }
        }
      }
    }

    const fvgScanStart = Math.max(0, allFvgs.length - 24);
    for (let k = fvgScanStart; k < allFvgs.length; k++) {
      const fvg = allFvgs[k];
      if (fvg.mitigated || i <= fvg.startIndex + 1) continue;
      if (fvg.direction === 'BULLISH') {
        if (c.close < fvg.low) {
          fvg.mitigated = true;
          continue;
        }
        if (c.low <= fvg.high && c.close >= fvg.low) {
          bestBullProx = Math.max(bestBullProx, 0.88);
        } else if (c.close > fvg.high) {
          const distAtr = (c.close - fvg.high) / curAtr;
          if (distAtr < 1.8) {
            bestBullProx = Math.max(bestBullProx, 0.78 * Math.exp(-distAtr));
          }
        }
        if (fvg.low < c.close) {
          const dist = Math.abs(c.close - fvg.high);
          if (dist < bestBullDist) {
            bestBullDist = dist;
            bestBullH = fvg.high;
            bestBullL = fvg.low;
            bestBullKind = 2;
          }
        }
      } else {
        if (c.close > fvg.high) {
          fvg.mitigated = true;
          continue;
        }
        if (c.high >= fvg.low && c.close <= fvg.high) {
          bestBearProx = Math.max(bestBearProx, 0.88);
        } else if (c.close < fvg.low) {
          const distAtr = (fvg.low - c.close) / curAtr;
          if (distAtr < 1.8) {
            bestBearProx = Math.max(bestBearProx, 0.78 * Math.exp(-distAtr));
          }
        }
        if (fvg.high > c.close) {
          const dist = Math.abs(fvg.low - c.close);
          if (dist < bestBearDist) {
            bestBearDist = dist;
            bestBearH = fvg.high;
            bestBearL = fvg.low;
            bestBearKind = 2;
          }
        }
      }
    }

    const lookbackStart = Math.max(0, i - 48);
    let rHigh = lastRangeHigh;
    let rLow = lastRangeLow;
    for (let k = lookbackStart; k <= i; k++) {
      if (candles[k].high > rHigh) rHigh = candles[k].high;
      if (candles[k].low < rLow) rLow = candles[k].low;
    }
    const rSpan = Math.max(rHigh - rLow, curAtr);
    const rPos = clamp((c.close - rLow) / rSpan, 0, 1);

    let localLow = c.low;
    let localHigh = c.high;
    const trailLookback = Math.max(0, i - 5);
    for (let k = trailLookback; k <= i; k++) {
      if (candles[k].low < localLow) localLow = candles[k].low;
      if (candles[k].high > localHigh) localHigh = candles[k].high;
    }

    trendAt[i] =
      currentTrend === 'BULLISH' ? 1 : currentTrend === 'BEARISH' ? -1 : 0;
    bosRecencyAt[i] = bosImpulse;
    lastChochDirAt[i] = i - lastChochIdx <= 8 ? lastChochDir : 0;
    sweepAt[i] = sweepSignal;
    freshSweepSideAt[i] = i - lastSweepIdx <= 10 ? lastSweepDir : 0;
    rangePosAt[i] = rPos;
    rangeHighAt[i] = rHigh;
    rangeLowAt[i] = rLow;
    recentSwingLowAt[i] = localLow;
    recentSwingHighAt[i] = localHigh;
    bullZoneProxAt[i] = bestBullProx;
    bearZoneProxAt[i] = bestBearProx;
    bullZoneHighAt[i] = bestBullH;
    bullZoneLowAt[i] = bestBullL;
    bullZoneKindAt[i] = bestBullKind;
    bearZoneHighAt[i] = bestBearH;
    bearZoneLowAt[i] = bestBearL;
    bearZoneKindAt[i] = bestBearKind;
    lastStructAt[i] = latestStructText;
  }

  const lastPrice = candles[n - 1]?.close ?? 0;
  const recentWindow = candles.slice(Math.max(0, n - 60));
  const rangeHigh =
    recentWindow.length > 0
      ? Math.max(...recentWindow.map((c) => c.high))
      : lastPrice;
  const rangeLow =
    recentWindow.length > 0
      ? Math.min(...recentWindow.map((c) => c.low))
      : lastPrice;
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const finalRangePos =
    rangeHigh > rangeLow ? (lastPrice - rangeLow) / (rangeHigh - rangeLow) : 0.5;
  const zone: 'DISCOUNT' | 'PREMIUM' | 'EQUILIBRIUM' =
    finalRangePos < 0.43
      ? 'DISCOUNT'
      : finalRangePos > 0.57
        ? 'PREMIUM'
        : 'EQUILIBRIUM';

  const activeBullObs = allOrderBlocks
    .filter((ob) => !ob.mitigated && ob.direction === 'BULLISH')
    .slice(-2);
  const activeBearObs = allOrderBlocks
    .filter((ob) => !ob.mitigated && ob.direction === 'BEARISH')
    .slice(-2);
  const activeFvgs = allFvgs.filter((f) => !f.mitigated).slice(-3);
  const recentStructures = allStructures.slice(-4);
  const recentSweeps = allSweeps.slice(-4);

  return {
    overlay: {
      trend: currentTrend,
      zone,
      equilibrium,
      rangeHigh,
      rangeLow,
      orderBlocks: [...activeBullObs, ...activeBearObs],
      fairValueGaps: activeFvgs,
      structureEvents: recentStructures,
      liquiditySweeps: recentSweeps,
    },
    trendAt,
    htfBiasAt,
    bosRecencyAt,
    lastChochDirAt,
    sweepAt,
    freshSweepSideAt,
    rangePosAt,
    rangeHighAt,
    rangeLowAt,
    recentSwingLowAt,
    recentSwingHighAt,
    bullZoneProxAt,
    bearZoneProxAt,
    bullZoneHighAt,
    bullZoneLowAt,
    bullZoneKindAt,
    bearZoneHighAt,
    bearZoneLowAt,
    bearZoneKindAt,
    lastStructAt,
    atr,
    avgAtr50,
    ema20,
    ema50,
    ema200,
    rsi14,
    adx14,
    er14,
    avgVol20,
    bbUpper20: bb.upper,
    bbMid20: bb.mid,
    bbLower20: bb.lower,
    donchianHigh20: donchian.high,
    donchianLow20: donchian.low,
  };
}

export function detectSmcOverlay(candles: Candle[]): SmcOverlayData | null {
  if (candles.length < 25) return null;
  const slice = candles.length > 320 ? candles.slice(-320) : candles;
  return buildSmcTimeline(slice).overlay;
}

const NUM_FEATURES = 16;
const NUM_CLASSES = 3; // 0 = LONG, 1 = SHORT, 2 = WAIT

function extractFeatureVector(
  candles: Candle[],
  tl: InternalSmcTimeline,
  i: number
): number[] {
  const c = candles[i];
  const curAtr = Math.max(tl.atr[i], c.close * 0.0005);
  const range = Math.max(c.high - c.low, curAtr * 0.1);
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;

  return [
    tl.trendAt[i],
    tl.htfBiasAt[i],
    clamp(tl.bosRecencyAt[i], -1.5, 1.5),
    tl.rangePosAt[i] - 0.5,
    tl.bullZoneProxAt[i],
    tl.bearZoneProxAt[i],
    clamp(tl.sweepAt[i], -1, 1),
    clamp((tl.ema20[i] - tl.ema50[i]) / curAtr, -4, 4),
    clamp((tl.ema50[i] - tl.ema200[i]) / curAtr, -6, 6),
    clamp((c.close - tl.ema20[i]) / curAtr, -4, 4),
    (tl.rsi14[i] - 50) / 50,
    clamp((c.close - c.open) / curAtr, -3, 3),
    clamp((lowerWick - upperWick) / range, -1, 1),
    clamp(Math.log(Math.max(0.1, c.volume / tl.avgVol20[i])), -2, 2),
    clamp((tl.adx14[i] - 20) / 25, -1, 2.5),
    clamp((tl.er14[i] - 0.35) * 2.5, -1.5, 2.0),
  ];
}

function softmax3(z0: number, z1: number, z2: number): [number, number, number] {
  const m = Math.max(z0, z1, z2);
  const e0 = Math.exp(z0 - m);
  const e1 = Math.exp(z1 - m);
  const e2 = Math.exp(z2 - m);
  const sum = e0 + e1 + e2;
  return [e0 / sum, e1 / sum, e2 / sum];
}

interface TrainedMultinomialModel {
  weights: number[][];
  biases: number[];
  means: number[];
  stds: number[];
}

function trainMultinomialLogisticRegression(
  X: number[][],
  y: number[],
  epochs = 55,
  baseLr = 0.3,
  l2 = 0.055
): TrainedMultinomialModel {
  const n = X.length;
  const means = new Array<number>(NUM_FEATURES).fill(0);
  const stds = new Array<number>(NUM_FEATURES).fill(1);

  for (let f = 0; f < NUM_FEATURES; f++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += X[i][f];
    means[f] = sum / Math.max(1, n);
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = X[i][f] - means[f];
      sq += d * d;
    }
    stds[f] = Math.max(1e-5, Math.sqrt(sq / Math.max(1, n)));
  }

  const Xs: number[][] = X.map((row) =>
    row.map((v, f) => clamp((v - means[f]) / stds[f], -4, 4))
  );

  const counts = [0, 0, 0];
  for (let i = 0; i < n; i++) counts[y[i]]++;

  const classWeights = counts.map((cnt, cls) => {
    if (cnt <= 0) return 1;
    const balanced = Math.sqrt(n / (NUM_CLASSES * cnt));
    return cls === 2 ? clamp(balanced, 1.0, 1.35) : clamp(balanced, 0.85, 1.35);
  });

  const weights = Array.from({ length: NUM_CLASSES }, () =>
    new Array<number>(NUM_FEATURES).fill(0)
  );
  const biases = [0, 0, 0];

  const gradW = Array.from({ length: NUM_CLASSES }, () =>
    new Array<number>(NUM_FEATURES).fill(0)
  );
  const gradB = [0, 0, 0];

  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let c = 0; c < NUM_CLASSES; c++) {
      gradB[c] = 0;
      for (let f = 0; f < NUM_FEATURES; f++) gradW[c][f] = 0;
    }

    let totalWeight = 0;
    for (let i = 0; i < n; i++) {
      const xi = Xs[i];
      const yi = y[i];
      const recencyW = 0.72 + 0.56 * (i / Math.max(1, n - 1));
      const wSample = classWeights[yi] * recencyW;
      totalWeight += wSample;

      let z0 = biases[0];
      let z1 = biases[1];
      let z2 = biases[2];
      for (let f = 0; f < NUM_FEATURES; f++) {
        const xf = xi[f];
        z0 += weights[0][f] * xf;
        z1 += weights[1][f] * xf;
        z2 += weights[2][f] * xf;
      }

      const probs = softmax3(z0, z1, z2);
      for (let c = 0; c < NUM_CLASSES; c++) {
        const err = (probs[c] - (yi === c ? 1 : 0)) * wSample;
        gradB[c] += err;
        for (let f = 0; f < NUM_FEATURES; f++) {
          gradW[c][f] += err * xi[f];
        }
      }
    }

    const lr = baseLr * (0.28 + 0.72 * (1 - epoch / epochs));
    const invTotal = 1 / Math.max(1, totalWeight);

    for (let c = 0; c < NUM_CLASSES; c++) {
      biases[c] -= lr * gradB[c] * invTotal;
      for (let f = 0; f < NUM_FEATURES; f++) {
        const g = gradW[c][f] * invTotal + l2 * weights[c][f];
        weights[c][f] -= lr * g;
      }
    }
  }

  return { weights, biases, means, stds };
}

function predictProbabilities(
  model: TrainedMultinomialModel,
  rawFeatures: number[]
): [number, number, number] {
  const xs = rawFeatures.map((v, f) =>
    clamp((v - model.means[f]) / model.stds[f], -4, 4)
  );
  let z0 = model.biases[0];
  let z1 = model.biases[1];
  let z2 = model.biases[2];
  for (let f = 0; f < NUM_FEATURES; f++) {
    const xf = xs[f];
    z0 += model.weights[0][f] * xf;
    z1 += model.weights[1][f] * xf;
    z2 += model.weights[2][f] * xf;
  }
  return softmax3(z0, z1, z2);
}

/**
 * Reusable precomputed context for ultra-fast Strategy Lab Arena & Parameter Optimizer runs.
 * Computes SMC structure, indicators, and walk-forward causal ML predictions ONCE per dataset.
 */
export interface PrecomputedStrategyContext {
  candlesCount: number;
  warmup: number;
  horizonBars: number;
  tl: InternalSmcTimeline;
  mlProbsByBar: Array<[number, number, number]>;
  hasModelByBar: Uint8Array;
  valAccByBar: Uint8Array;
  samplesByBar: Int32Array;
  finalSamples: number;
  finalValAcc: number;
}

export function prepareStrategyContext(params: {
  candles: Candle[];
  timeframe: Timeframe;
  feeRate: number;
  slippageRate: number;
  startIndexHint?: number;
}): PrecomputedStrategyContext {
  const { candles, timeframe, feeRate, slippageRate } = params;
  const n = candles.length;
  const tl = buildSmcTimeline(candles);
  const horizonBars =
    timeframe === '1m'
      ? 18
      : timeframe === '5m'
        ? 16
        : timeframe === '15m'
          ? 14
          : timeframe === '1h'
            ? 12
            : 10;

  const labelSlMult = 1.25;
  const labelTpMult = 2.35;
  const roundTripFriction = (feeRate + slippageRate) * 2;
  const warmup = Math.min(60, Math.max(20, Math.floor(n * 0.12)));

  const allFeatures: (number[] | null)[] = new Array(n).fill(null);
  const allLabels = new Int8Array(n).fill(-1);

  for (let i = warmup; i < n; i++) {
    allFeatures[i] = extractFeatureVector(candles, tl, i);
  }

  for (let i = warmup; i < n - horizonBars; i++) {
    const entry = candles[i].close;
    const barAtr = Math.max(tl.atr[i], entry * 0.0005);
    const feeAbs = entry * roundTripFriction;

    const slDist = barAtr * labelSlMult;
    const tpDist = barAtr * labelTpMult + feeAbs;

    if (roundTripFriction > 0 && tpDist / entry < roundTripFriction * 4.0) {
      allLabels[i] = 2;
      continue;
    }

    const upTarget = entry + tpDist;
    const upStop = entry - slDist;
    const dnTarget = entry - tpDist;
    const dnStop = entry + slDist;

    let longOutcome = 0;
    let shortOutcome = 0;
    for (let h = 1; h <= horizonBars; h++) {
      const fc = candles[i + h];
      if (longOutcome === 0) {
        if (fc.low <= upStop) longOutcome = -1;
        else if (fc.high >= upTarget) longOutcome = 1;
      }
      if (shortOutcome === 0) {
        if (fc.high >= dnStop) shortOutcome = -1;
        else if (fc.low <= dnTarget) shortOutcome = 1;
      }
      if (longOutcome !== 0 && shortOutcome !== 0) break;
    }

    let label = 2;
    if (longOutcome === 1 && shortOutcome !== 1) label = 0;
    else if (shortOutcome === 1 && longOutcome !== 1) label = 1;
    allLabels[i] = label;
  }

  const MAX_TRAIN_WINDOW = 360;
  const trainModelUpTo = (
    barIndex: number,
    computeValidation: boolean
  ): {
    model: TrainedMultinomialModel | null;
    samples: number;
    validationAccuracy: number;
  } => {
    const maxLabeledIdx = Math.min(barIndex - horizonBars, n - horizonBars - 1);
    if (maxLabeledIdx < warmup + 35) {
      return { model: null, samples: 0, validationAccuracy: 50 };
    }
    const minLabeledIdx = Math.max(warmup, maxLabeledIdx - MAX_TRAIN_WINDOW + 1);
    const X: number[][] = [];
    const y: number[] = [];
    for (let j = minLabeledIdx; j <= maxLabeledIdx; j++) {
      const feat = allFeatures[j];
      if (feat && allLabels[j] >= 0) {
        X.push(feat);
        y.push(allLabels[j]);
      }
    }
    if (X.length < 35) {
      return { model: null, samples: X.length, validationAccuracy: 50 };
    }

    let validationAccuracy = 50;
    if (computeValidation && X.length >= 45) {
      const splitIdx = Math.max(25, Math.floor(X.length * 0.8));
      const valModel = trainMultinomialLogisticRegression(
        X.slice(0, splitIdx),
        y.slice(0, splitIdx),
        45
      );
      let correct = 0;
      const valLen = X.length - splitIdx;
      for (let k = splitIdx; k < X.length; k++) {
        const probs = predictProbabilities(valModel, X[k]);
        const pred =
          probs[0] >= probs[1] && probs[0] >= probs[2]
            ? 0
            : probs[1] >= probs[2]
              ? 1
              : 2;
        if (pred === y[k]) correct++;
      }
      validationAccuracy = Math.round((correct / Math.max(1, valLen)) * 100);
    }

    const model = trainMultinomialLogisticRegression(X, y, 55);
    return { model, samples: X.length, validationAccuracy };
  };

  const mlProbsByBar: Array<[number, number, number]> = new Array(n);
  const hasModelByBar = new Uint8Array(n);
  const valAccByBar = new Uint8Array(n).fill(50);
  const samplesByBar = new Int32Array(n);

  const defaultProb: [number, number, number] = [0.25, 0.25, 0.5];
  for (let i = 0; i < n; i++) mlProbsByBar[i] = defaultProb;

  const evalBegin = clamp(params.startIndexHint ?? warmup, warmup, Math.max(warmup, n - 1));
  const RETRAIN_INTERVAL = 48;

  let activeModel: TrainedMultinomialModel | null = null;
  let lastTrainBar = -999;
  let lastSamples = 0;
  let lastValAcc = 50;

  for (let i = evalBegin; i < n; i++) {
    if (!activeModel || i - lastTrainBar >= RETRAIN_INTERVAL) {
      if (activeModel) {
        const evalStart = Math.max(warmup, lastTrainBar - horizonBars + 1);
        const evalEnd = Math.min(i - horizonBars, n - horizonBars - 1);
        let oosTotal = 0;
        let oosCorrect = 0;
        for (let k = evalStart; k <= evalEnd; k++) {
          const fk = allFeatures[k];
          if (fk && allLabels[k] >= 0) {
            const p = predictProbabilities(activeModel, fk);
            const pred =
              p[0] >= p[1] && p[0] >= p[2] ? 0 : p[1] >= p[2] ? 1 : 2;
            if (pred === allLabels[k]) oosCorrect += 1;
            oosTotal += 1;
          }
        }
        if (oosTotal >= 12) {
          lastValAcc = Math.round((oosCorrect / oosTotal) * 100);
        }
      }
      const needInitialVal = !activeModel;
      const trained = trainModelUpTo(i, needInitialVal);
      if (trained.model) {
        activeModel = trained.model;
        lastTrainBar = i;
        lastSamples = trained.samples;
        if (needInitialVal) {
          lastValAcc = trained.validationAccuracy;
        }
      }
    }

    const feat = allFeatures[i];
    if (activeModel && feat) {
      mlProbsByBar[i] = predictProbabilities(activeModel, feat);
      hasModelByBar[i] = 1;
    }
    valAccByBar[i] = lastValAcc;
    samplesByBar[i] = lastSamples;
  }

  return {
    candlesCount: n,
    warmup,
    horizonBars,
    tl,
    mlProbsByBar,
    hasModelByBar,
    valAccByBar,
    samplesByBar,
    finalSamples: lastSamples,
    finalValAcc: lastValAcc,
  };
}

interface BarDecision {
  signal: AiSignal;
  orderType: AiOrderType;
  side: TradeSide | null;
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
  finalLongProb: number;
  finalShortProb: number;
  finalWaitProb: number;
  pctLong: number;
  pctShort: number;
  pctWait: number;
  confidence: number;
  trend: 'BULLISH' | 'BEARISH' | 'RANGING';
  htfTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  regime: 'TRENDING' | 'CHOP';
  adx: number;
  confluenceCount: number;
  filterNote: string | null;
  zone: 'DISCOUNT' | 'PREMIUM' | 'EQUILIBRIUM';
  latestStructure: string | null;
  activeZoneLabel: string | null;
  sweepLabel: string | null;
}

interface EvaluateDecisionOpts {
  pair: PairId;
  feeRate: number;
  slippageRate: number;
  strategyId: StrategyId;
  strategyParams: StrategyParams;
  mlProbs: [number, number, number];
  hasTrainedModel: boolean;
  validationAccuracy: number;
  inCooldown: boolean;
}

function finalizeSlTpWithFeeGate(params: {
  side: TradeSide;
  orderType: AiOrderType;
  entryPrice: number;
  rawSlDist: number;
  minSlAtr: number;
  maxSlAtr: number;
  curAtr: number;
  structTargetPrice: number | null;
  rrTarget: number;
  minRr: number;
  maxRr: number;
  feeRate: number;
  slippageRate: number;
  pair: PairId;
  refPrice: number;
}): {
  passed: boolean;
  stopLoss: number | null;
  takeProfit: number | null;
} {
  const {
    side,
    orderType,
    entryPrice,
    rawSlDist,
    minSlAtr,
    maxSlAtr,
    curAtr,
    structTargetPrice,
    rrTarget,
    minRr,
    maxRr,
    feeRate,
    slippageRate,
    pair,
    refPrice,
  } = params;

  const clampedSlDist = clamp(rawSlDist, curAtr * minSlAtr, curAtr * maxSlAtr);
  const rawTpDist =
    structTargetPrice != null
      ? side === 'LONG'
        ? structTargetPrice - entryPrice
        : entryPrice - structTargetPrice
      : clampedSlDist * rrTarget;

  const clampedTpDist = clamp(
    rawTpDist > clampedSlDist * minRr ? rawTpDist : clampedSlDist * rrTarget,
    clampedSlDist * minRr,
    clampedSlDist * maxRr
  );

  const entrySlip = orderType === 'LIMIT' ? 0 : slippageRate;
  const roundTripFriction = feeRate * 2 + entrySlip + slippageRate;
  const slPct = clampedSlDist / Math.max(1e-8, entryPrice);
  const tpPct = clampedTpDist / Math.max(1e-8, entryPrice);

  if (
    roundTripFriction > 0 &&
    (tpPct < roundTripFriction * 4.2 || slPct < roundTripFriction * 1.7)
  ) {
    return { passed: false, stopLoss: null, takeProfit: null };
  }

  const stopLoss =
    side === 'LONG'
      ? roundForPair(entryPrice - clampedSlDist, pair, refPrice)
      : roundForPair(entryPrice + clampedSlDist, pair, refPrice);
  const takeProfit =
    side === 'LONG'
      ? roundForPair(entryPrice + clampedTpDist, pair, refPrice)
      : roundForPair(entryPrice - clampedTpDist, pair, refPrice);

  return { passed: true, stopLoss, takeProfit };
}

/**
 * Multi-Strategy Decision Core supporting all 5 Strategy Lab engines + custom parameters.
 */
function evaluateBarDecision(
  candles: Candle[],
  tl: InternalSmcTimeline,
  i: number,
  opts: EvaluateDecisionOpts
): BarDecision {
  const {
    pair,
    feeRate,
    slippageRate,
    strategyId,
    strategyParams,
    mlProbs,
    hasTrainedModel,
    validationAccuracy,
    inCooldown,
  } = opts;
  const c = candles[i];
  const price = c.close;
  const curAtr = Math.max(tl.atr[i] ?? price * 0.0025, price * 0.0006);
  const avgAtr = Math.max(tl.avgAtr50[i] ?? curAtr, 1e-8);
  const atrRatio = curAtr / avgAtr;
  const adx = tl.adx14[i] ?? 20;
  const er = tl.er14[i] ?? 0.35;
  const rsi = tl.rsi14[i] ?? 50;
  const volRatio = c.volume / Math.max(1e-6, tl.avgVol20[i] ?? 1);

  const [pLong, pShort, pWait] = mlProbs;

  const trend: 'BULLISH' | 'BEARISH' | 'RANGING' =
    tl.trendAt[i] === 1
      ? 'BULLISH'
      : tl.trendAt[i] === -1
        ? 'BEARISH'
        : 'RANGING';

  const htfRaw = tl.htfBiasAt[i];
  const htfTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    htfRaw === 1 ? 'BULLISH' : htfRaw === -1 ? 'BEARISH' : 'NEUTRAL';

  const rPos = tl.rangePosAt[i];
  const zone: 'DISCOUNT' | 'PREMIUM' | 'EQUILIBRIUM' =
    rPos < 0.43 ? 'DISCOUNT' : rPos > 0.57 ? 'PREMIUM' : 'EQUILIBRIUM';

  const adxFloor = strategyParams.adxMin;
  const isChop =
    adx < Math.max(12, adxFloor - 4) ||
    (adx < adxFloor && er < 0.24) ||
    (atrRatio < 0.62 && adx < adxFloor + 2);
  const regime: 'TRENDING' | 'CHOP' = isChop ? 'CHOP' : 'TRENDING';

  const hasBullZone = tl.bullZoneKindAt[i] > 0;
  const bullH = tl.bullZoneHighAt[i];
  const bullL = tl.bullZoneLowAt[i];
  const bullKind = tl.bullZoneKindAt[i] === 1 ? 'Bull OB' : 'Bull FVG';

  const hasBearZone = tl.bearZoneKindAt[i] > 0;
  const bearH = tl.bearZoneHighAt[i];
  const bearL = tl.bearZoneLowAt[i];
  const bearKind = tl.bearZoneKindAt[i] === 1 ? 'Bear OB' : 'Bear FVG';

  const insideBullZone =
    hasBullZone &&
    c.low <= bullH + curAtr * 0.15 &&
    price >= bullL &&
    price <= bullH + curAtr * 0.35;
  const insideBearZone =
    hasBearZone &&
    c.high >= bearL - curAtr * 0.15 &&
    price <= bearH &&
    price >= bearL - curAtr * 0.35;

  const bullPullbackDistAtr =
    hasBullZone && bullH < price ? (price - bullH) / curAtr : Infinity;
  const bearPullbackDistAtr =
    hasBearZone && bearL > price ? (bearL - price) / curAtr : Infinity;

  const nearBullZone = insideBullZone || bullPullbackDistAtr <= 1.65;
  const nearBearZone = insideBearZone || bearPullbackDistAtr <= 1.65;

  const freshSweep = tl.freshSweepSideAt[i];
  const freshChoch = tl.lastChochDirAt[i];
  const bosRecency = tl.bosRecencyAt[i];

  const barRange = Math.max(c.high - c.low, curAtr * 0.1);
  const body = Math.abs(c.close - c.open);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperWick = c.high - Math.max(c.open, c.close);
  const closePosInBar = (c.close - c.low) / barRange;

  const bullCandleConfirm =
    ((c.close > c.open && closePosInBar >= 0.56) ||
      (lowerWick >= body * 1.05 &&
        lowerWick >= upperWick * 1.4 &&
        closePosInBar >= 0.52)) &&
    rsi < 68;

  const bearCandleConfirm =
    ((c.close < c.open && closePosInBar <= 0.44) ||
      (upperWick >= body * 1.05 &&
        upperWick >= lowerWick * 1.4 &&
        closePosInBar <= 0.48)) &&
    rsi > 32;

  // Discrete SMC Confluence Scoring (0..6)
  let bullConfluence = 0;
  if (htfRaw === 1) bullConfluence += 1;
  if (trend === 'BULLISH' || bosRecency >= 0.35) bullConfluence += 1;
  if (rPos <= 0.52) bullConfluence += 1;
  if (nearBullZone) bullConfluence += 1;
  if (freshSweep === 1) bullConfluence += 1;
  if (bullCandleConfirm) bullConfluence += 1;

  let bearConfluence = 0;
  if (htfRaw === -1) bearConfluence += 1;
  if (trend === 'BEARISH' || bosRecency <= -0.35) bearConfluence += 1;
  if (rPos >= 0.48) bearConfluence += 1;
  if (nearBearZone) bearConfluence += 1;
  if (freshSweep === -1) bearConfluence += 1;
  if (bearCandleConfirm) bearConfluence += 1;

  const smcBullStrength = bullConfluence / 6;
  const smcBearStrength = bearConfluence / 6;
  const smcWaitStrength = clamp(
    (isChop ? 0.85 : 0.72) - Math.max(smcBullStrength, smcBearStrength) * 0.72,
    0.16,
    0.95
  );

  const rawLong = clamp(pLong * 0.56 + smcBullStrength * 0.44, 0.01, 0.96);
  const rawShort = clamp(pShort * 0.56 + smcBearStrength * 0.44, 0.01, 0.96);
  const rawWait = clamp(pWait * 0.56 + smcWaitStrength * 0.44, 0.05, 0.96);
  const normSum = rawLong + rawShort + rawWait;

  const finalLongProb = rawLong / normSum;
  const finalShortProb = rawShort / normSum;
  const finalWaitProb = rawWait / normSum;

  const pctLong = Math.round(finalLongProb * 100);
  const pctShort = Math.round(finalShortProb * 100);
  const pctWait = Math.max(0, 100 - pctLong - pctShort);

  const mlReliable = hasTrainedModel && validationAccuracy >= 46;
  const mlNotOpposingLong = !hasTrainedModel || pLong >= pShort - 0.04;
  const mlNotOpposingShort = !hasTrainedModel || pShort >= pLong - 0.04;

  let signal: AiSignal = 'WAIT';
  let orderType: AiOrderType = 'NONE';
  let side: TradeSide | null = null;
  let entryPrice = price;
  let activeZoneLabel: string | null = null;
  let filterNote: string | null = null;
  let takeProfit: number | null = null;
  let stopLoss: number | null = null;

  // Determine effective engine for Regime-Adaptive Hybrid
  const effectiveStrategy: Exclude<StrategyId, 'regime_adaptive'> =
    strategyId === 'regime_adaptive'
      ? adx >= Math.max(adxFloor + 1, 20) && er >= 0.25
        ? 'smc_ml_v2'
        : 'mean_reversion'
      : strategyId;

  if (inCooldown) {
    filterNote = 'Cooldown';
  } else if (effectiveStrategy === 'trend_breakout') {
    // ─── STRATEGY 3: Trend Momentum Breakout (EMA Ribbon + Donchian + Volume) ───
    const strongTrend = adx >= Math.max(adxFloor, 18) && er >= 0.26;
    const emaBullRibbon =
      tl.ema20[i] > tl.ema50[i] &&
      tl.ema50[i] > tl.ema200[i] &&
      price > tl.ema20[i];
    const emaBearRibbon =
      tl.ema20[i] < tl.ema50[i] &&
      tl.ema50[i] < tl.ema200[i] &&
      price < tl.ema20[i];

    const donchHigh = tl.donchianHigh20[i];
    const donchLow = tl.donchianLow20[i];
    const volPass = strategyParams.strictConfluence
      ? volRatio >= 1.15
      : volRatio >= 0.95;

    const bullBreakout =
      strongTrend &&
      emaBullRibbon &&
      volPass &&
      c.close > donchHigh - curAtr * 0.15 &&
      c.close > c.open &&
      closePosInBar >= 0.6 &&
      rsi >= 52 &&
      rsi <= 75 &&
      (price - tl.ema20[i]) / curAtr <= 2.3 &&
      mlNotOpposingLong;

    const bearBreakout =
      strongTrend &&
      emaBearRibbon &&
      volPass &&
      c.close < donchLow + curAtr * 0.15 &&
      c.close < c.open &&
      closePosInBar <= 0.4 &&
      rsi <= 48 &&
      rsi >= 25 &&
      (tl.ema20[i] - price) / curAtr <= 2.3 &&
      mlNotOpposingShort;

    if (!strongTrend) {
      filterNote = 'Low ADX';
    } else if (bullBreakout) {
      const rawSl = Math.min(tl.ema20[i] - curAtr * 0.4, tl.recentSwingLowAt[i] - curAtr * 0.25);
      const res = finalizeSlTpWithFeeGate({
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: price,
        rawSlDist: price - rawSl,
        minSlAtr: 1.25,
        maxSlAtr: 2.5,
        curAtr,
        structTargetPrice: null,
        rrTarget: strategyParams.rrTarget,
        minRr: Math.max(1.5, strategyParams.rrTarget - 0.3),
        maxRr: strategyParams.rrTarget + 0.5,
        feeRate,
        slippageRate,
        pair,
        refPrice: price,
      });
      if (res.passed) {
        signal = 'LONG';
        side = 'LONG';
        orderType = 'MARKET';
        stopLoss = res.stopLoss;
        takeProfit = res.takeProfit;
        activeZoneLabel = 'Donchian Break';
      } else {
        filterNote = 'Fee/ATR gate';
      }
    } else if (bearBreakout) {
      const rawSl = Math.max(tl.ema20[i] + curAtr * 0.4, tl.recentSwingHighAt[i] + curAtr * 0.25);
      const res = finalizeSlTpWithFeeGate({
        side: 'SHORT',
        orderType: 'MARKET',
        entryPrice: price,
        rawSlDist: rawSl - price,
        minSlAtr: 1.25,
        maxSlAtr: 2.5,
        curAtr,
        structTargetPrice: null,
        rrTarget: strategyParams.rrTarget,
        minRr: Math.max(1.5, strategyParams.rrTarget - 0.3),
        maxRr: strategyParams.rrTarget + 0.5,
        feeRate,
        slippageRate,
        pair,
        refPrice: price,
      });
      if (res.passed) {
        signal = 'SHORT';
        side = 'SHORT';
        orderType = 'MARKET';
        stopLoss = res.stopLoss;
        takeProfit = res.takeProfit;
        activeZoneLabel = 'Donchian Break';
      } else {
        filterNote = 'Fee/ATR gate';
      }
    } else {
      filterNote = 'Awaiting breakout';
    }
  } else if (effectiveStrategy === 'mean_reversion') {
    // ─── STRATEGY 4: Range Mean Reversion (Bollinger Extreme + RSI + Rejection) ───
    const runawayTrend = adx > Math.max(28, adxFloor + 12) && er > 0.45;
    const bbLow = tl.bbLower20[i];
    const bbHigh = tl.bbUpper20[i];
    const bbMid = tl.bbMid20[i];

    const bullBounce =
      !runawayTrend &&
      c.low <= bbLow * 1.001 &&
      rsi <= (strategyParams.strictConfluence ? 33 : 38) &&
      (c.close > c.open || (lowerWick > body * 1.05 && closePosInBar >= 0.5)) &&
      (freshSweep === 1 || rPos <= 0.26 || nearBullZone) &&
      htfRaw !== -1;

    const bearBounce =
      !runawayTrend &&
      c.high >= bbHigh * 0.999 &&
      rsi >= (strategyParams.strictConfluence ? 67 : 62) &&
      (c.close < c.open || (upperWick > body * 1.05 && closePosInBar <= 0.5)) &&
      (freshSweep === -1 || rPos >= 0.74 || nearBearZone) &&
      htfRaw !== 1;

    if (runawayTrend) {
      filterNote = 'Trend too strong';
    } else if (bullBounce) {
      const rawSl = Math.min(c.low - curAtr * 0.45, tl.recentSwingLowAt[i] - curAtr * 0.3);
      const target = Math.max(bbMid, tl.rangeHighAt[i] * 0.5 + tl.rangeLowAt[i] * 0.5);
      const res = finalizeSlTpWithFeeGate({
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: price,
        rawSlDist: price - rawSl,
        minSlAtr: 1.05,
        maxSlAtr: 2.2,
        curAtr,
        structTargetPrice: target,
        rrTarget: strategyParams.rrTarget,
        minRr: 1.45,
        maxRr: Math.max(2.1, strategyParams.rrTarget + 0.4),
        feeRate,
        slippageRate,
        pair,
        refPrice: price,
      });
      if (res.passed) {
        signal = 'LONG';
        side = 'LONG';
        orderType = 'MARKET';
        stopLoss = res.stopLoss;
        takeProfit = res.takeProfit;
        activeZoneLabel = 'BB Lower Bounce';
      } else {
        filterNote = 'Fee/ATR gate';
      }
    } else if (bearBounce) {
      const rawSl = Math.max(c.high + curAtr * 0.45, tl.recentSwingHighAt[i] + curAtr * 0.3);
      const target = Math.min(bbMid, tl.rangeHighAt[i] * 0.5 + tl.rangeLowAt[i] * 0.5);
      const res = finalizeSlTpWithFeeGate({
        side: 'SHORT',
        orderType: 'MARKET',
        entryPrice: price,
        rawSlDist: rawSl - price,
        minSlAtr: 1.05,
        maxSlAtr: 2.2,
        curAtr,
        structTargetPrice: target,
        rrTarget: strategyParams.rrTarget,
        minRr: 1.45,
        maxRr: Math.max(2.1, strategyParams.rrTarget + 0.4),
        feeRate,
        slippageRate,
        pair,
        refPrice: price,
      });
      if (res.passed) {
        signal = 'SHORT';
        side = 'SHORT';
        orderType = 'MARKET';
        stopLoss = res.stopLoss;
        takeProfit = res.takeProfit;
        activeZoneLabel = 'BB Upper Bounce';
      } else {
        filterNote = 'Fee/ATR gate';
      }
    } else {
      filterNote = 'Awaiting extreme';
    }
  } else {
    // ─── STRATEGIES 1 & 2: SMC + ML Balanced ('smc_ml_v2') & SMC Liquidity Sniper ('smc_sniper') ───
    const isSniper = effectiveStrategy === 'smc_sniper';
    const allowLongHtf =
      htfRaw !== -1 ||
      (freshChoch === 1 && freshSweep === 1 && nearBullZone);
    const allowShortHtf =
      htfRaw !== 1 ||
      (freshChoch === -1 && freshSweep === -1 && nearBearZone);

    const longNotStretched =
      rPos <= (isSniper ? 0.55 : 0.72) &&
      rsi <= (isSniper ? 65 : 70) &&
      (price - tl.ema20[i]) / curAtr <= (isSniper ? 1.35 : 1.65);
    const shortNotStretched =
      rPos >= (isSniper ? 0.45 : 0.28) &&
      rsi >= (isSniper ? 35 : 30) &&
      (tl.ema20[i] - price) / curAtr <= (isSniper ? 1.35 : 1.65);

    const bullHasTrigger = isSniper
      ? (freshSweep === 1 && (nearBullZone || bullCandleConfirm)) ||
        (insideBullZone && bullCandleConfirm && (trend === 'BULLISH' || freshChoch === 1))
      : insideBullZone ||
        (hasBullZone && bullPullbackDistAtr <= 1.55) ||
        freshSweep === 1 ||
        bosRecency >= 0.52;

    const bearHasTrigger = isSniper
      ? (freshSweep === -1 && (nearBearZone || bearCandleConfirm)) ||
        (insideBearZone && bearCandleConfirm && (trend === 'BEARISH' || freshChoch === -1))
      : insideBearZone ||
        (hasBearZone && bearPullbackDistAtr <= 1.55) ||
        freshSweep === -1 ||
        bosRecency <= -0.52;

    const baseMinConf = isSniper || strategyParams.strictConfluence ? 4 : 3;
    const minConfluence = mlReliable ? baseMinConf : Math.min(5, baseMinConf + 1);

    const mlConfirmsLong = mlReliable
      ? pLong >= 0.26 && pLong >= pShort + 0.04
      : !hasTrainedModel || pLong >= pShort - 0.02;
    const mlConfirmsShort = mlReliable
      ? pShort >= 0.26 && pShort >= pLong + 0.04
      : !hasTrainedModel || pShort >= pLong - 0.02;

    const probFloor = isSniper ? 0.45 : 0.43;

    const longQualifies =
      !isChop &&
      allowLongHtf &&
      longNotStretched &&
      bullHasTrigger &&
      bullConfluence >= minConfluence &&
      mlConfirmsLong &&
      finalLongProb >= probFloor &&
      finalLongProb - finalShortProb >= 0.14 &&
      finalLongProb >= finalWaitProb;

    const shortQualifies =
      !isChop &&
      allowShortHtf &&
      shortNotStretched &&
      bearHasTrigger &&
      bearConfluence >= minConfluence &&
      mlConfirmsShort &&
      finalShortProb >= probFloor &&
      finalShortProb - finalLongProb >= 0.14 &&
      finalShortProb >= finalWaitProb;

    if (isChop) {
      filterNote = 'Chop filter';
    } else if (longQualifies && (!shortQualifies || finalLongProb >= finalShortProb)) {
      let chosenOrder: AiOrderType = 'NONE';
      let chosenEntry = price;
      if (
        hasBullZone &&
        !insideBullZone &&
        bullPullbackDistAtr >= 0.25 &&
        bullPullbackDistAtr <= 1.65
      ) {
        chosenOrder = 'LIMIT';
        chosenEntry = bullH;
        activeZoneLabel = bullKind;
      } else if (bullCandleConfirm || insideBullZone || freshSweep === 1) {
        chosenOrder = 'MARKET';
        chosenEntry = price;
        if (insideBullZone) activeZoneLabel = bullKind;
      } else {
        filterNote = 'Awaiting confirm';
      }

      if (chosenOrder !== 'NONE') {
        const structSl = hasBullZone
          ? Math.min(bullL - curAtr * 0.35, tl.recentSwingLowAt[i] - curAtr * 0.25)
          : tl.recentSwingLowAt[i] - curAtr * 0.35;
        const structTarget =
          hasBearZone && bearL > chosenEntry + curAtr * 2.0
            ? bearL
            : tl.rangeHighAt[i] > chosenEntry + curAtr * 2.0
              ? tl.rangeHighAt[i]
              : null;
        const res = finalizeSlTpWithFeeGate({
          side: 'LONG',
          orderType: chosenOrder,
          entryPrice: chosenEntry,
          rawSlDist: chosenEntry - structSl,
          minSlAtr: isSniper ? 1.05 : 1.15,
          maxSlAtr: isSniper ? 2.15 : 2.45,
          curAtr,
          structTargetPrice: structTarget,
          rrTarget: strategyParams.rrTarget,
          minRr: Math.max(1.6, strategyParams.rrTarget - 0.35),
          maxRr: strategyParams.rrTarget + 0.55,
          feeRate,
          slippageRate,
          pair,
          refPrice: price,
        });
        if (res.passed) {
          signal = 'LONG';
          side = 'LONG';
          orderType = chosenOrder;
          entryPrice = chosenEntry;
          stopLoss = res.stopLoss;
          takeProfit = res.takeProfit;
        } else {
          filterNote = 'Fee/ATR gate';
        }
      }
    } else if (shortQualifies) {
      let chosenOrder: AiOrderType = 'NONE';
      let chosenEntry = price;
      if (
        hasBearZone &&
        !insideBearZone &&
        bearPullbackDistAtr >= 0.25 &&
        bearPullbackDistAtr <= 1.65
      ) {
        chosenOrder = 'LIMIT';
        chosenEntry = bearL;
        activeZoneLabel = bearKind;
      } else if (bearCandleConfirm || insideBearZone || freshSweep === -1) {
        chosenOrder = 'MARKET';
        chosenEntry = price;
        if (insideBearZone) activeZoneLabel = bearKind;
      } else {
        filterNote = 'Awaiting confirm';
      }

      if (chosenOrder !== 'NONE') {
        const structSl = hasBearZone
          ? Math.max(bearH + curAtr * 0.35, tl.recentSwingHighAt[i] + curAtr * 0.25)
          : tl.recentSwingHighAt[i] + curAtr * 0.35;
        const structTarget =
          hasBullZone && bullH < chosenEntry - curAtr * 2.0
            ? bullH
            : tl.rangeLowAt[i] < chosenEntry - curAtr * 2.0
              ? tl.rangeLowAt[i]
              : null;
        const res = finalizeSlTpWithFeeGate({
          side: 'SHORT',
          orderType: chosenOrder,
          entryPrice: chosenEntry,
          rawSlDist: structSl - chosenEntry,
          minSlAtr: isSniper ? 1.05 : 1.15,
          maxSlAtr: isSniper ? 2.15 : 2.45,
          curAtr,
          structTargetPrice: structTarget,
          rrTarget: strategyParams.rrTarget,
          minRr: Math.max(1.6, strategyParams.rrTarget - 0.35),
          maxRr: strategyParams.rrTarget + 0.55,
          feeRate,
          slippageRate,
          pair,
          refPrice: price,
        });
        if (res.passed) {
          signal = 'SHORT';
          side = 'SHORT';
          orderType = chosenOrder;
          entryPrice = chosenEntry;
          stopLoss = res.stopLoss;
          takeProfit = res.takeProfit;
        } else {
          filterNote = 'Fee/ATR gate';
        }
      }
    } else {
      if (
        (bullConfluence >= minConfluence && !allowLongHtf) ||
        (bearConfluence >= minConfluence && !allowShortHtf)
      ) {
        filterNote = 'HTF bias';
      } else if (
        bullConfluence >= minConfluence ||
        bearConfluence >= minConfluence
      ) {
        filterNote = 'ML confirm';
      }
    }
  }

  const confluenceCount =
    side === 'LONG'
      ? bullConfluence
      : side === 'SHORT'
        ? bearConfluence
        : Math.max(bullConfluence, bearConfluence);

  const confidence =
    signal === 'LONG'
      ? clamp(pctLong, 40, 95)
      : signal === 'SHORT'
        ? clamp(pctShort, 40, 95)
        : clamp(Math.max(pctWait, Math.max(pctLong, pctShort)), 35, 92);

  return {
    signal,
    orderType,
    side,
    entryPrice: roundForPair(entryPrice, pair, price),
    takeProfit,
    stopLoss,
    finalLongProb,
    finalShortProb,
    finalWaitProb,
    pctLong,
    pctShort,
    pctWait,
    confidence,
    trend,
    htfTrend,
    regime,
    adx: Math.round(adx),
    confluenceCount,
    filterNote,
    zone,
    latestStructure: tl.lastStructAt[i],
    activeZoneLabel,
    sweepLabel:
      freshSweep === 1
        ? 'SSL Sweep'
        : freshSweep === -1
          ? 'BSL Sweep'
          : null,
  };
}

interface TradeEntryContext {
  entryTrendAlign: TradeTrendAlign;
  entryRegime: TradeMarketRegime;
  entryVolRegime: TradeVolRegime;
}

interface LossMemoryRecord {
  barIdx: number;
  side: TradeSide;
  trendAlign: TradeTrendAlign;
  regime: TradeMarketRegime;
  volRegime: TradeVolRegime;
  rMultiple: number;
  won: boolean;
  isShadow?: boolean;
}

interface ShadowTrade {
  side: TradeSide;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  openedBarIdx: number;
  ctx: TradeEntryContext;
}

function resolveLossMemoryMaxBars(timeframe: Timeframe): number {
  switch (timeframe) {
    case '4h':
      return 900; // ~150 days on 4h (enough to observe 3+ trades in a toxic bucket)
    case '1h':
      return 2000; // ~83 days on 1h
    case '15m':
      return 2880; // ~30 days on 15m
    case '5m':
      return 4032; // ~14 days on 5m
    default:
      return 4320; // ~3 days on 1m
  }
}

const LOSS_MEMORY_BUCKET_WINDOW = 8;

function classifyEntryContext(
  tl: InternalSmcTimeline,
  barIdx: number,
  price: number,
  side: TradeSide,
  adxMin: number
): TradeEntryContext {
  const safeIdx = Math.max(0, Math.min(barIdx, tl.ema200.length - 1));
  const ema200 = tl.ema200[safeIdx] || price;
  const entryTrendAlign: TradeTrendAlign =
    side === 'LONG'
      ? price >= ema200
        ? 'WITH_TREND'
        : 'COUNTER_TREND'
      : price <= ema200
        ? 'WITH_TREND'
        : 'COUNTER_TREND';

  const adx = tl.adx14[safeIdx] ?? 0;
  const entryRegime: TradeMarketRegime =
    adx >= Math.max(18, adxMin) ? 'TRENDING' : 'CHOP';

  const curAtr = tl.atr[safeIdx] ?? 0;
  const avgAtr = Math.max(1e-8, tl.avgAtr50[safeIdx] ?? 1e-8);
  const atrRatio = curAtr / avgAtr;
  const entryVolRegime: TradeVolRegime =
    atrRatio >= 1.35 ? 'HIGH' : atrRatio <= 0.72 ? 'LOW' : 'NORMAL';

  return { entryTrendAlign, entryRegime, entryVolRegime };
}

function summarizeBucketR(records: LossMemoryRecord[]) {
  const recent =
    records.length > LOSS_MEMORY_BUCKET_WINDOW
      ? records.slice(records.length - LOSS_MEMORY_BUCKET_WINDOW)
      : records;
  let wins = 0;
  let netR = 0;
  for (const r of recent) {
    if (r.won) wins += 1;
    netR += r.rMultiple;
  }
  const count = recent.length;
  return {
    count,
    wins,
    avgR: count > 0 ? netR / count : 0,
    netR,
  };
}

function evaluateLossMemoryBlock(
  records: LossMemoryRecord[],
  barIdx: number,
  side: TradeSide,
  ctx: TradeEntryContext,
  maxBars: number
): string | null {
  if (records.length < 3) return null;
  const active = records.filter((r) => barIdx - r.barIdx <= maxBars);
  if (active.length < 3) return null;

  // 1. Structurally toxic bucket: Counter-Trend (fighting EMA 200)
  if (ctx.entryTrendAlign === 'COUNTER_TREND') {
    const sideCtMatches = active.filter(
      (r) => r.side === side && r.trendAlign === 'COUNTER_TREND'
    );
    const st = summarizeBucketR(sideCtMatches);
    if (st.count >= 3 && st.avgR <= -0.35 && st.netR <= -1.2) {
      return `${side} · Counter-Trend`;
    }

    const allCtMatches = active.filter((r) => r.trendAlign === 'COUNTER_TREND');
    const allCt = summarizeBucketR(allCtMatches);
    if (allCt.count >= 4 && allCt.avgR <= -0.35 && allCt.netR <= -1.6) {
      return 'Counter-Trend';
    }

    const ctVolMatches = active.filter(
      (r) =>
        r.trendAlign === 'COUNTER_TREND' && r.volRegime === ctx.entryVolRegime
    );
    const cv = summarizeBucketR(ctVolMatches);
    if (cv.count >= 3 && cv.avgR <= -0.35 && cv.netR <= -1.2) {
      const volLabel =
        ctx.entryVolRegime === 'HIGH'
          ? 'High Vol'
          : ctx.entryVolRegime === 'LOW'
            ? 'Low Vol'
            : 'Normal Vol';
      return `Counter-Trend · ${volLabel}`;
    }
  }

  // 2. Structurally toxic bucket: Chop / Sideways whipsaw (low ADX)
  if (ctx.entryRegime === 'CHOP') {
    const sideChopMatches = active.filter(
      (r) => r.side === side && r.regime === 'CHOP'
    );
    const sr = summarizeBucketR(sideChopMatches);
    if (sr.count >= 3 && sr.avgR <= -0.35 && sr.netR <= -1.2) {
      return `${side} · Chop`;
    }

    const allChopMatches = active.filter((r) => r.regime === 'CHOP');
    const ac = summarizeBucketR(allChopMatches);
    if (ac.count >= 4 && ac.avgR <= -0.35 && ac.netR <= -1.6) {
      return 'Chop Regime';
    }
  }

  // 3. Core With-Trend / Direction buckets are the primary positive-EV edge:
  //    NEVER block after 3–5 normal shakeout stop-losses (that locks out breakouts).
  //    Only pause under severe sustained failure (8+ trades with deep negative expectancy).
  const sideMatches = active.filter((r) => r.side === side);
  const sm = summarizeBucketR(sideMatches);
  if (sm.count >= 8 && sm.avgR <= -0.55 && sm.netR <= -4.4) {
    return `${side} Bias`;
  }

  return null;
}

/**
 * Expectancy-Gated Drawdown Brake (Zero Reverse-Martingale Penalty):
 * Never shrinks size based purely on consecutive losses (which statistically cuts
 * right into the next rebound winner!). Instead, only trims size defensively when
 * BOTH equity is deeply underwater (>= 20% drawdown from peak) AND recent realized
 * expectancy over the last 6+ real trades is proven negative (avgR <= -0.25).
 */
function resolveBrakeSizing(
  baseSizePercent: number,
  drawdownPct: number,
  lossMemory: LossMemoryRecord[],
  barIdx: number,
  maxBars: number,
  lossLearningEnabled: boolean
): { sizePercent: number; scaledByBrake: boolean } {
  if (!lossLearningEnabled || drawdownPct < 25) {
    return { sizePercent: baseSizePercent, scaledByBrake: false };
  }
  const realRecent = lossMemory.filter(
    (r) => !r.isShadow && barIdx - r.barIdx <= maxBars
  );
  const summary = summarizeBucketR(realRecent);
  if (summary.count < 8 || summary.avgR > -0.35) {
    return { sizePercent: baseSizePercent, scaledByBrake: false };
  }
  const mult = drawdownPct >= 38 ? 0.45 : 0.6;
  return {
    sizePercent: Math.max(5, Math.round(baseSizePercent * mult * 10) / 10),
    scaledByBrake: true,
  };
}

function computeClosedTradeR(pos: OpenPosition, netPnl: number): number {
  const initSl = pos.initialStopLoss ?? pos.stopLoss;
  let riskUsd =
    initSl != null && pos.quantity > 0
      ? Math.abs(pos.entryPrice - initSl) * pos.quantity +
        pos.notional * (pos.feeRate * 2 + pos.slippageRate)
      : pos.margin * 0.04;
  if (!Number.isFinite(riskUsd) || riskUsd <= 1e-6) {
    riskUsd = Math.max(0.5, pos.margin * 0.04);
  }
  return clamp(netPnl / riskUsd, -2.5, 4.5);
}

function closeSimPosition(
  pos: OpenPosition,
  marketExitPrice: number,
  exitTime: number,
  tradeNumber: number,
  reason: ClosedTradeReason
): ClosedTrade {
  const stats = calculateUnrealizedPnl(pos, marketExitPrice);
  return {
    id: `auto-${tradeNumber}-${pos.entryTime}-${exitTime}`,
    tradeNumber,
    pair: pos.pair,
    side: pos.side,
    marketEntryPrice: pos.marketEntryPrice,
    marketExitPrice,
    entryPrice: pos.entryPrice,
    exitPrice: stats.effectiveExitPrice,
    entryTime: pos.entryTime,
    exitTime,
    margin: pos.margin,
    leverage: pos.leverage,
    notional: pos.notional,
    quantity: pos.quantity,
    grossPnl: stats.grossPnl,
    fee: stats.totalFee,
    slippageCost: stats.slippageCost,
    pnl: stats.pnl,
    pnlPercent: stats.pnlPercent,
    closedReason: reason,
    entryTrendAlign: pos.entryTrendAlign,
    entryRegime: pos.entryRegime,
    entryVolRegime: pos.entryVolRegime,
    scaledByBrake: pos.scaledByBrake,
  };
}

function createSimPosition(params: {
  id: string;
  pair: PairId;
  side: TradeSide;
  marketEntryPrice: number;
  isLimitFill: boolean;
  entryTime: number;
  balance: number;
  sizePercent: number;
  leverage: number;
  feeRate: number;
  slippageRate: number;
  takeProfit: number | null;
  stopLoss: number | null;
  entryContext?: TradeEntryContext;
  scaledByBrake?: boolean;
}): OpenPosition {
  const entryPrice = params.isLimitFill
    ? params.marketEntryPrice
    : applyEntrySlippage(
        params.marketEntryPrice,
        params.side,
        params.slippageRate
      );

  const maxMargin = Math.max(
    1,
    Math.min(params.balance, params.balance * (params.sizePercent / 100))
  );
  const maxNotional = maxMargin * params.leverage;

  let notional = maxNotional;
  if (params.stopLoss != null && entryPrice > 0) {
    const slDistPct =
      Math.abs(entryPrice - params.stopLoss) / entryPrice +
      params.feeRate * 2 +
      (params.isLimitFill ? params.slippageRate : params.slippageRate * 2);
    if (slDistPct > 0.0005) {
      const targetRiskPct = clamp(
        0.02 * (params.sizePercent / 100) * Math.sqrt(params.leverage),
        0.005,
        0.06
      );
      const riskNotional = (params.balance * targetRiskPct) / slDistPct;
      notional = Math.min(maxNotional, Math.max(params.leverage, riskNotional));
    }
  }

  const margin = clamp(
    notional / Math.max(1, params.leverage),
    Math.min(1, params.balance),
    maxMargin
  );
  const finalNotional = margin * params.leverage;
  const quantity = finalNotional / entryPrice;
  const entryFee = finalNotional * params.feeRate;

  return {
    id: params.id,
    pair: params.pair,
    side: params.side,
    marketEntryPrice: params.marketEntryPrice,
    entryPrice,
    entryTime: params.entryTime,
    margin,
    leverage: params.leverage,
    notional: finalNotional,
    quantity,
    feeRate: params.feeRate,
    slippageRate: params.slippageRate,
    entryFee,
    takeProfit: params.takeProfit,
    stopLoss: params.stopLoss,
    initialStopLoss: params.stopLoss,
    breakevenActive: false,
    trailingActive: false,
    entryTrendAlign: params.entryContext?.entryTrendAlign,
    entryRegime: params.entryContext?.entryRegime,
    entryVolRegime: params.entryContext?.entryVolRegime,
    scaledByBrake: params.scaledByBrake ?? false,
  };
}

function updatePositionProtection(
  pos: OpenPosition,
  c: Candle,
  tl: InternalSmcTimeline,
  i: number,
  pair: PairId,
  strategyParams: StrategyParams
): void {
  const initSl = pos.initialStopLoss ?? pos.stopLoss;
  if (initSl == null) return;
  const initialRisk = Math.abs(pos.entryPrice - initSl);
  if (initialRisk <= 1e-8) return;

  const curAtr = Math.max(tl.atr[i] ?? c.close * 0.0025, c.close * 0.0006);
  const feeBufferPct = pos.feeRate * 2.2 + pos.slippageRate;
  const beTrigger = strategyParams.beTriggerR;
  const trailTrigger = Math.max(1.5, beTrigger > 0 ? beTrigger + 0.5 : 1.5);

  if (pos.side === 'LONG') {
    const favorableMove = c.high - pos.entryPrice;

    if (
      beTrigger > 0 &&
      !pos.breakevenActive &&
      favorableMove >= initialRisk * beTrigger
    ) {
      const bePrice = roundForPair(
        pos.entryPrice * (1 + feeBufferPct),
        pair,
        c.close
      );
      if (
        (pos.stopLoss == null || bePrice > pos.stopLoss) &&
        bePrice < c.close
      ) {
        pos.stopLoss = bePrice;
        pos.breakevenActive = true;
      }
    }

    if (strategyParams.useTrailing && favorableMove >= initialRisk * trailTrigger) {
      const swingTrail = tl.recentSwingLowAt[i] - curAtr * 0.35;
      const atrTrail = c.close - curAtr * 1.35;
      const rawTrail = Math.max(swingTrail, atrTrail);
      const safeCap = c.close - curAtr * 0.3;
      const candidate = roundForPair(Math.min(rawTrail, safeCap), pair, c.close);

      if (
        candidate > pos.entryPrice * (1 + feeBufferPct) &&
        (pos.stopLoss == null || candidate > pos.stopLoss)
      ) {
        pos.stopLoss = candidate;
        pos.breakevenActive = true;
        pos.trailingActive = true;
      }
    }
  } else {
    const favorableMove = pos.entryPrice - c.low;

    if (
      beTrigger > 0 &&
      !pos.breakevenActive &&
      favorableMove >= initialRisk * beTrigger
    ) {
      const bePrice = roundForPair(
        pos.entryPrice * (1 - feeBufferPct),
        pair,
        c.close
      );
      if (
        (pos.stopLoss == null || bePrice < pos.stopLoss) &&
        bePrice > c.close
      ) {
        pos.stopLoss = bePrice;
        pos.breakevenActive = true;
      }
    }

    if (strategyParams.useTrailing && favorableMove >= initialRisk * trailTrigger) {
      const swingTrail = tl.recentSwingHighAt[i] + curAtr * 0.35;
      const atrTrail = c.close + curAtr * 1.35;
      const rawTrail = Math.min(swingTrail, atrTrail);
      const safeCap = c.close + curAtr * 0.3;
      const candidate = roundForPair(Math.max(rawTrail, safeCap), pair, c.close);

      if (
        candidate < pos.entryPrice * (1 - feeBufferPct) &&
        (pos.stopLoss == null || candidate < pos.stopLoss)
      ) {
        pos.stopLoss = candidate;
        pos.breakevenActive = true;
        pos.trailingActive = true;
      }
    }
  }
}

export function simulateSmcMlAutoTrade(params: {
  candles: Candle[];
  config: AutoTradeConfig;
  livePrice?: number;
  nowMs?: number;
  precomputed?: PrecomputedStrategyContext;
}): AutoTradeSimulationResult {
  const { candles, config } = params;
  const nowMs = params.nowMs ?? Date.now();
  const tfMs = TIMEFRAME_MS[config.timeframe];
  const fromTime = config.startedAt ?? nowMs;
  const toTime = config.isRunning ? nowMs : (config.stoppedAt ?? nowMs);
  const strategyId = sanitizeStrategyId(config.strategyId);
  const strategyParams = sanitizeStrategyParams(config.strategyParams, strategyId);
  const lossLearningEnabled = config.lossLearning !== false;

  const emptyLossStats: LossLearningStats = {
    enabled: lossLearningEnabled,
    skippedSignals: 0,
    brakeScaledTrades: 0,
    blockedBuckets: [],
  };

  const emptyResult: AutoTradeSimulationResult = {
    startingCapital: config.startingCapital,
    balance: config.startingCapital,
    openPosition: null,
    limitOrders: [],
    tradeHistory: [],
    nextTradeNumber: 1,
    latestSignal: null,
    evaluatedBars: 0,
    fromTime,
    toTime,
    lossLearningStats: emptyLossStats,
  };

  const n = candles.length;
  if (n < 40) return emptyResult;

  // Locate start index hint for fast ML context preparation
  let startIdxHint = Math.min(60, Math.max(20, Math.floor(n * 0.12)));
  if (config.startedAt !== null) {
    for (let i = 0; i < n; i++) {
      if (candles[i].time + tfMs > config.startedAt) {
        startIdxHint = Math.max(startIdxHint, i);
        break;
      }
    }
  } else {
    startIdxHint = n - 1;
  }

  const ctx =
    params.precomputed && params.precomputed.candlesCount === n
      ? params.precomputed
      : prepareStrategyContext({
          candles,
          timeframe: config.timeframe,
          feeRate: config.feeRate,
          slippageRate: config.slippageRate,
          startIndexHint: startIdxHint,
        });

  const { tl, warmup, horizonBars } = ctx;

  const toSignalSummary = (
    dec: BarDecision,
    samples: number,
    validationAccuracy: number,
    evaluatedAt: number
  ): AutoTradeSignalSummary => ({
    signal: dec.signal,
    orderType: dec.orderType,
    confidence: dec.confidence,
    mlProbabilities: {
      long: dec.pctLong,
      short: dec.pctShort,
      wait: dec.pctWait,
    },
    modelMetrics: {
      samples,
      validationAccuracy,
      horizonBars,
    },
    smcContext: {
      trend: dec.trend,
      htfTrend: dec.htfTrend,
      regime: dec.regime,
      adx: dec.adx,
      confluenceCount: dec.confluenceCount,
      filterNote: dec.filterNote,
      zone: dec.zone,
      latestStructure: dec.latestStructure,
      activeZoneLabel: dec.activeZoneLabel,
      sweepLabel: dec.sweepLabel,
    },
    evaluatedAt,
  });

  // Preview mode when session hasn't started
  if (config.startedAt === null) {
    const evalIdx = n - 1;
    const dec = evaluateBarDecision(candles, tl, evalIdx, {
      pair: config.pair,
      feeRate: config.feeRate,
      slippageRate: config.slippageRate,
      strategyId,
      strategyParams,
      mlProbs: ctx.mlProbsByBar[evalIdx],
      hasTrainedModel: ctx.hasModelByBar[evalIdx] === 1,
      validationAccuracy: ctx.valAccByBar[evalIdx],
      inCooldown: false,
    });
    return {
      ...emptyResult,
      latestSignal: toSignalSummary(
        dec,
        ctx.samplesByBar[evalIdx] || ctx.finalSamples,
        ctx.valAccByBar[evalIdx] || ctx.finalValAcc,
        candles[evalIdx].time
      ),
    };
  }

  let startIdx = -1;
  for (let i = 0; i < n; i++) {
    if (candles[i].time + tfMs > config.startedAt) {
      startIdx = Math.max(warmup, i);
      break;
    }
  }
  if (startIdx === -1) startIdx = n - 1;

  let lastClosedIdx = n - 2;
  if (config.isRunning) {
    lastClosedIdx =
      candles[n - 1].time + tfMs <= toTime ? n - 1 : Math.max(-1, n - 2);
  } else {
    lastClosedIdx = -1;
    for (let i = n - 1; i >= 0; i--) {
      if (candles[i].time <= toTime) {
        lastClosedIdx = i;
        break;
      }
    }
  }

  let balance = Math.max(0, config.startingCapital);
  let peakBalance = Math.max(1, balance);
  let openPosition: OpenPosition | null = null;
  let pendingLimit: LimitOrder | null = null;
  let pendingLimitBarIdx = -1;
  const closedTradesAsc: ClosedTrade[] = [];
  let nextTradeNumber = 1;
  let evaluatedBars = 0;

  let consecutiveLosses = 0;
  let cooldownUntilBar = -1;
  const lossMemory: LossMemoryRecord[] = [];
  const lossMemoryMaxBars = resolveLossMemoryMaxBars(config.timeframe);
  const shadowTrades: ShadowTrade[] = [];
  let skippedSignals = 0;
  let brakeScaledTrades = 0;
  const blockedBucketHits = new Map<string, number>();

  let lastDecision: BarDecision | null = null;
  let lastDecisionTime = candles[n - 1].time;

  const pushMemoryRecord = (rec: LossMemoryRecord) => {
    lossMemory.push(rec);
    if (lossMemory.length > 120) {
      lossMemory.shift();
    }
  };

  const trackShadowSetup = (
    barIdx: number,
    side: TradeSide,
    entryPrice: number,
    stopLoss: number | null,
    takeProfit: number | null,
    ctx: TradeEntryContext
  ) => {
    if (stopLoss == null || takeProfit == null || entryPrice <= 0) return;
    // Keep at most 1 active shadow tracker per direction+trend so skipped setups
    // can causally prove when the regime recovers without double-counting bars.
    const dup = shadowTrades.some(
      (s) => s.side === side && s.ctx.entryTrendAlign === ctx.entryTrendAlign
    );
    if (dup) return;
    if (shadowTrades.length >= 4) shadowTrades.shift();
    shadowTrades.push({
      side,
      entryPrice,
      stopLoss,
      takeProfit,
      openedBarIdx: barIdx,
      ctx,
    });
  };

  const advanceShadowTrades = (c: Candle, barIdx: number) => {
    if (shadowTrades.length === 0) return;
    for (let k = shadowTrades.length - 1; k >= 0; k--) {
      const sh = shadowTrades[k];
      if (barIdx <= sh.openedBarIdx) continue;
      const isLong = sh.side === 'LONG';
      const hitSl = isLong ? c.low <= sh.stopLoss : c.high >= sh.stopLoss;
      const hitTp = isLong ? c.high >= sh.takeProfit : c.low <= sh.takeProfit;
      const expired = barIdx - sh.openedBarIdx >= 48;

      if (hitSl) {
        pushMemoryRecord({
          barIdx,
          side: sh.side,
          trendAlign: sh.ctx.entryTrendAlign,
          regime: sh.ctx.entryRegime,
          volRegime: sh.ctx.entryVolRegime,
          rMultiple: -1.0,
          won: false,
          isShadow: true,
        });
        shadowTrades.splice(k, 1);
      } else if (hitTp) {
        const risk = Math.max(1e-8, Math.abs(sh.entryPrice - sh.stopLoss));
        const reward = Math.abs(sh.takeProfit - sh.entryPrice);
        const rr = clamp(reward / risk, 0.8, 3.5);
        pushMemoryRecord({
          barIdx,
          side: sh.side,
          trendAlign: sh.ctx.entryTrendAlign,
          regime: sh.ctx.entryRegime,
          volRegime: sh.ctx.entryVolRegime,
          rMultiple: rr,
          won: true,
          isShadow: true,
        });
        shadowTrades.splice(k, 1);
      } else if (expired) {
        shadowTrades.splice(k, 1);
      }
    }
  };

  const getCurrentDrawdownPct = (): number => {
    if (balance > peakBalance) peakBalance = balance;
    return peakBalance > 0
      ? Math.max(0, ((peakBalance - balance) / peakBalance) * 100)
      : 0;
  };

  const checkPositionExitOnCandle = (c: Candle, barIdx: number): boolean => {
    if (!openPosition) return false;
    const isLong = openPosition.side === 'LONG';
    const hitSl =
      openPosition.stopLoss != null &&
      (isLong ? c.low <= openPosition.stopLoss : c.high >= openPosition.stopLoss);
    const hitTp =
      openPosition.takeProfit != null &&
      (isLong
        ? c.high >= openPosition.takeProfit
        : c.low <= openPosition.takeProfit);

    const worstPrice = isLong ? c.low : c.high;
    const worstStats = calculateUnrealizedPnl(openPosition, worstPrice);
    const hitStopOut =
      worstStats.grossPnl - worstStats.totalFee <= -openPosition.margin;

    if (!hitSl && !hitTp && !hitStopOut) return false;

    let reason: ClosedTradeReason;
    let exitPrice: number;
    if (hitSl && openPosition.stopLoss != null) {
      if (openPosition.trailingActive) {
        reason = 'TRAILING_STOP';
      } else if (openPosition.breakevenActive) {
        reason = 'BREAKEVEN';
      } else {
        reason = 'STOP_LOSS';
      }
      exitPrice = openPosition.stopLoss;
    } else if (hitStopOut) {
      reason = 'STOP_OUT';
      exitPrice = worstPrice;
    } else {
      reason = 'TAKE_PROFIT';
      exitPrice = openPosition.takeProfit ?? c.close;
    }

    const closingPos = openPosition;
    const closed = closeSimPosition(
      closingPos,
      exitPrice,
      c.time,
      nextTradeNumber,
      reason
    );
    nextTradeNumber += 1;
    balance = Math.max(0, balance + closed.pnl);
    if (balance > peakBalance) peakBalance = balance;
    closedTradesAsc.push(closed);
    openPosition = null;

    // Zero-lookahead causal feedback: only record AFTER trade closes
    if (
      closed.entryTrendAlign &&
      closed.entryRegime &&
      closed.entryVolRegime &&
      reason !== 'BREAKEVEN'
    ) {
      pushMemoryRecord({
        barIdx,
        side: closed.side,
        trendAlign: closed.entryTrendAlign,
        regime: closed.entryRegime,
        volRegime: closed.entryVolRegime,
        rMultiple: computeClosedTradeR(closingPos, closed.pnl),
        won: closed.pnl > 0,
      });
    }

    if (reason === 'BREAKEVEN' && closed.pnl >= -balance * 0.002) {
      cooldownUntilBar = Math.max(cooldownUntilBar, barIdx + 1);
    } else if (closed.pnl < 0) {
      consecutiveLosses += 1;
      const cooldownBars =
        consecutiveLosses === 1 ? 4 : consecutiveLosses === 2 ? 8 : 14;
      cooldownUntilBar = Math.max(cooldownUntilBar, barIdx + cooldownBars);
      pendingLimit = null;
    } else if (closed.pnl > 0) {
      consecutiveLosses = 0;
    }

    return true;
  };

  for (let i = startIdx; i <= lastClosedIdx; i++) {
    const c = candles[i];
    evaluatedBars += 1;

    if (lossLearningEnabled && shadowTrades.length > 0) {
      advanceShadowTrades(c, i);
    }

    if (openPosition && c.time >= openPosition.entryTime) {
      const closedNow = checkPositionExitOnCandle(c, i);
      if (!closedNow && openPosition) {
        updatePositionProtection(
          openPosition,
          c,
          tl,
          i,
          config.pair,
          strategyParams
        );
      }
    }

    if (!openPosition && pendingLimit) {
      const htfFlippedAgainstLimit =
        (pendingLimit.side === 'LONG' && tl.htfBiasAt[i] === -1) ||
        (pendingLimit.side === 'SHORT' && tl.htfBiasAt[i] === 1);

      const limitCtx: TradeEntryContext =
        pendingLimit.entryTrendAlign &&
        pendingLimit.entryRegime &&
        pendingLimit.entryVolRegime
          ? {
              entryTrendAlign: pendingLimit.entryTrendAlign,
              entryRegime: pendingLimit.entryRegime,
              entryVolRegime: pendingLimit.entryVolRegime,
            }
          : classifyEntryContext(
              tl,
              i,
              pendingLimit.limitPrice,
              pendingLimit.side,
              strategyParams.adxMin
            );

      const limitBlockedBucket = lossLearningEnabled
        ? evaluateLossMemoryBlock(
            lossMemory,
            i,
            pendingLimit.side,
            limitCtx,
            lossMemoryMaxBars
          )
        : null;

      if (
        i - pendingLimitBarIdx > 8 ||
        i < cooldownUntilBar ||
        htfFlippedAgainstLimit ||
        limitBlockedBucket !== null
      ) {
        if (limitBlockedBucket !== null) {
          skippedSignals += 1;
          blockedBucketHits.set(
            limitBlockedBucket,
            (blockedBucketHits.get(limitBlockedBucket) ?? 0) + 1
          );
          trackShadowSetup(
            i,
            pendingLimit.side,
            pendingLimit.limitPrice,
            pendingLimit.stopLoss ?? null,
            pendingLimit.takeProfit ?? null,
            limitCtx
          );
        }
        pendingLimit = null;
      } else {
        const triggered =
          pendingLimit.side === 'LONG'
            ? c.low <= pendingLimit.limitPrice
            : c.high >= pendingLimit.limitPrice;
        if (triggered && balance >= 1) {
          const sizing = resolveBrakeSizing(
            config.sizePercent,
            getCurrentDrawdownPct(),
            lossMemory,
            i,
            lossMemoryMaxBars,
            lossLearningEnabled
          );
          if (sizing.scaledByBrake) brakeScaledTrades += 1;

          openPosition = createSimPosition({
            id: `auto-pos-${nextTradeNumber}-${c.time}`,
            pair: config.pair,
            side: pendingLimit.side,
            marketEntryPrice: pendingLimit.limitPrice,
            isLimitFill: true,
            entryTime: c.time,
            balance,
            sizePercent: sizing.sizePercent,
            leverage: config.leverage,
            feeRate: config.feeRate,
            slippageRate: config.slippageRate,
            takeProfit: pendingLimit.takeProfit ?? null,
            stopLoss: pendingLimit.stopLoss ?? null,
            entryContext: limitCtx,
            scaledByBrake: sizing.scaledByBrake,
          });
          pendingLimit = null;
          if (
            openPosition.stopLoss != null &&
            (openPosition.side === 'LONG'
              ? c.low <= openPosition.stopLoss &&
                c.close < openPosition.marketEntryPrice
              : c.high >= openPosition.stopLoss &&
                c.close > openPosition.marketEntryPrice)
          ) {
            checkPositionExitOnCandle(c, i);
          }
        }
      }
    }

    const inCooldown = i < cooldownUntilBar;
    const dec = evaluateBarDecision(candles, tl, i, {
      pair: config.pair,
      feeRate: config.feeRate,
      slippageRate: config.slippageRate,
      strategyId,
      strategyParams,
      mlProbs: ctx.mlProbsByBar[i],
      hasTrainedModel: ctx.hasModelByBar[i] === 1,
      validationAccuracy: ctx.valAccByBar[i],
      inCooldown,
    });
    lastDecision = dec;
    lastDecisionTime = c.time;

    const entryTimeNext = candles[i + 1]?.time ?? c.time + tfMs;

    if (!openPosition && balance >= 1 && !inCooldown && dec.side) {
      const candidatePrice =
        dec.orderType === 'LIMIT' ? dec.entryPrice : c.close;
      const entryCtx = classifyEntryContext(
        tl,
        i,
        candidatePrice,
        dec.side,
        strategyParams.adxMin
      );
      const blockedBucket = lossLearningEnabled
        ? evaluateLossMemoryBlock(
            lossMemory,
            i,
            dec.side,
            entryCtx,
            lossMemoryMaxBars
          )
        : null;

      if (blockedBucket !== null) {
        skippedSignals += 1;
        blockedBucketHits.set(
          blockedBucket,
          (blockedBucketHits.get(blockedBucket) ?? 0) + 1
        );
        trackShadowSetup(
          i,
          dec.side,
          candidatePrice,
          dec.stopLoss,
          dec.takeProfit,
          entryCtx
        );
        if (pendingLimit && pendingLimit.side === dec.side) {
          pendingLimit = null;
        }
      } else if (dec.orderType === 'MARKET') {
        pendingLimit = null;
        const sizing = resolveBrakeSizing(
          config.sizePercent,
          getCurrentDrawdownPct(),
          lossMemory,
          i,
          lossMemoryMaxBars,
          lossLearningEnabled
        );
        if (sizing.scaledByBrake) brakeScaledTrades += 1;

        openPosition = createSimPosition({
          id: `auto-pos-${nextTradeNumber}-${entryTimeNext}`,
          pair: config.pair,
          side: dec.side,
          marketEntryPrice: c.close,
          isLimitFill: false,
          entryTime: entryTimeNext,
          balance,
          sizePercent: sizing.sizePercent,
          leverage: config.leverage,
          feeRate: config.feeRate,
          slippageRate: config.slippageRate,
          takeProfit: dec.takeProfit,
          stopLoss: dec.stopLoss,
          entryContext: entryCtx,
          scaledByBrake: sizing.scaledByBrake,
        });
      } else if (dec.orderType === 'LIMIT') {
        const validLimit =
          dec.side === 'LONG'
            ? dec.entryPrice < c.close
            : dec.entryPrice > c.close;
        if (
          validLimit &&
          (!pendingLimit ||
            pendingLimit.side !== dec.side ||
            i - pendingLimitBarIdx >= 3)
        ) {
          pendingLimit = {
            id: `auto-lim-${i}-${c.time}`,
            pair: config.pair,
            side: dec.side,
            limitPrice: dec.entryPrice,
            takeProfit: dec.takeProfit,
            stopLoss: dec.stopLoss,
            sizePercent: config.sizePercent,
            leverage: config.leverage,
            feeRate: config.feeRate,
            slippageRate: config.slippageRate,
            createdAt: c.time,
            entryTrendAlign: entryCtx.entryTrendAlign,
            entryRegime: entryCtx.entryRegime,
            entryVolRegime: entryCtx.entryVolRegime,
          };
          pendingLimitBarIdx = i;
        }
      }
    }
  }

  if (config.isRunning && n > 0) {
    const liveBar = candles[n - 1];
    const mark =
      params.livePrice && params.livePrice > 0
        ? params.livePrice
        : liveBar.close;
    const formingBar: Candle = {
      ...liveBar,
      close: mark,
      high: Math.max(liveBar.high, mark),
      low: Math.min(liveBar.low, mark),
    };

    if (openPosition && formingBar.time >= openPosition.entryTime) {
      const closedLive = checkPositionExitOnCandle(formingBar, n - 1);
      if (!closedLive && openPosition) {
        updatePositionProtection(
          openPosition,
          formingBar,
          tl,
          n - 1,
          config.pair,
          strategyParams
        );
      }
    }

    if (
      !openPosition &&
      pendingLimit &&
      balance >= 1 &&
      n - 1 >= cooldownUntilBar
    ) {
      const triggered =
        pendingLimit.side === 'LONG'
          ? formingBar.low <= pendingLimit.limitPrice
          : formingBar.high >= pendingLimit.limitPrice;
      if (triggered) {
        const limitCtx: TradeEntryContext =
          pendingLimit.entryTrendAlign &&
          pendingLimit.entryRegime &&
          pendingLimit.entryVolRegime
            ? {
                entryTrendAlign: pendingLimit.entryTrendAlign,
                entryRegime: pendingLimit.entryRegime,
                entryVolRegime: pendingLimit.entryVolRegime,
              }
            : classifyEntryContext(
                tl,
                n - 1,
                pendingLimit.limitPrice,
                pendingLimit.side,
                strategyParams.adxMin
              );
        const sizing = resolveBrakeSizing(
          config.sizePercent,
          getCurrentDrawdownPct(),
          lossMemory,
          n - 1,
          lossMemoryMaxBars,
          lossLearningEnabled
        );
        if (sizing.scaledByBrake) brakeScaledTrades += 1;

        openPosition = createSimPosition({
          id: `auto-pos-${nextTradeNumber}-${formingBar.time}`,
          pair: config.pair,
          side: pendingLimit.side,
          marketEntryPrice: pendingLimit.limitPrice,
          isLimitFill: true,
          entryTime: formingBar.time,
          balance,
          sizePercent: sizing.sizePercent,
          leverage: config.leverage,
          feeRate: config.feeRate,
          slippageRate: config.slippageRate,
          takeProfit: pendingLimit.takeProfit ?? null,
          stopLoss: pendingLimit.stopLoss ?? null,
          entryContext: limitCtx,
          scaledByBrake: sizing.scaledByBrake,
        });
        pendingLimit = null;
      }
    }

    if (
      evaluatedBars === 0 &&
      !openPosition &&
      !pendingLimit &&
      balance >= 1 &&
      n >= 2
    ) {
      const initIdx = n - 2;
      const dec = evaluateBarDecision(candles, tl, initIdx, {
        pair: config.pair,
        feeRate: config.feeRate,
        slippageRate: config.slippageRate,
        strategyId,
        strategyParams,
        mlProbs: ctx.mlProbsByBar[initIdx],
        hasTrainedModel: ctx.hasModelByBar[initIdx] === 1,
        validationAccuracy: ctx.valAccByBar[initIdx],
        inCooldown: false,
      });
      lastDecision = dec;
      lastDecisionTime = candles[initIdx].time;

      if (dec.orderType === 'MARKET' && dec.side) {
        const entryCtx = classifyEntryContext(
          tl,
          initIdx,
          formingBar.open,
          dec.side,
          strategyParams.adxMin
        );
        openPosition = createSimPosition({
          id: `auto-pos-${nextTradeNumber}-${formingBar.time}`,
          pair: config.pair,
          side: dec.side,
          marketEntryPrice: formingBar.open,
          isLimitFill: false,
          entryTime: formingBar.time,
          balance,
          sizePercent: config.sizePercent,
          leverage: config.leverage,
          feeRate: config.feeRate,
          slippageRate: config.slippageRate,
          takeProfit: dec.takeProfit,
          stopLoss: dec.stopLoss,
          entryContext: entryCtx,
          scaledByBrake: false,
        });
      } else if (dec.orderType === 'LIMIT' && dec.side) {
        const validLimit =
          dec.side === 'LONG'
            ? dec.entryPrice < mark
            : dec.entryPrice > mark;
        if (validLimit) {
          const entryCtx = classifyEntryContext(
            tl,
            initIdx,
            dec.entryPrice,
            dec.side,
            strategyParams.adxMin
          );
          pendingLimit = {
            id: `auto-lim-now-${formingBar.time}`,
            pair: config.pair,
            side: dec.side,
            limitPrice: dec.entryPrice,
            takeProfit: dec.takeProfit,
            stopLoss: dec.stopLoss,
            sizePercent: config.sizePercent,
            leverage: config.leverage,
            feeRate: config.feeRate,
            slippageRate: config.slippageRate,
            createdAt: formingBar.time,
            entryTrendAlign: entryCtx.entryTrendAlign,
            entryRegime: entryCtx.entryRegime,
            entryVolRegime: entryCtx.entryVolRegime,
          };
        }
      }
    }
  } else if (!config.isRunning && openPosition) {
    const stopBar = candles[Math.max(0, lastClosedIdx)];
    if (stopBar) {
      const closed = closeSimPosition(
        openPosition,
        stopBar.close,
        stopBar.time,
        nextTradeNumber,
        'SESSION_STOP'
      );
      nextTradeNumber += 1;
      balance = Math.max(0, balance + closed.pnl);
      closedTradesAsc.push(closed);
      openPosition = null;
    }
    pendingLimit = null;
  }

  const finalEvalIdx = config.isRunning ? n - 1 : Math.max(warmup, lastClosedIdx);
  if (!lastDecision || config.isRunning) {
    lastDecision = evaluateBarDecision(candles, tl, finalEvalIdx, {
      pair: config.pair,
      feeRate: config.feeRate,
      slippageRate: config.slippageRate,
      strategyId,
      strategyParams,
      mlProbs: ctx.mlProbsByBar[finalEvalIdx],
      hasTrainedModel: ctx.hasModelByBar[finalEvalIdx] === 1,
      validationAccuracy: ctx.valAccByBar[finalEvalIdx],
      inCooldown: finalEvalIdx < cooldownUntilBar,
    });
    lastDecisionTime = candles[finalEvalIdx].time;
  }

  const latestSignal: AutoTradeSignalSummary | null = lastDecision
    ? toSignalSummary(
        lastDecision,
        ctx.samplesByBar[finalEvalIdx] || ctx.finalSamples,
        ctx.valAccByBar[finalEvalIdx] || ctx.finalValAcc,
        lastDecisionTime
      )
    : null;

  const blockedBuckets = Array.from(blockedBucketHits.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([label]) => label);

  return {
    startingCapital: config.startingCapital,
    balance,
    openPosition,
    limitOrders: pendingLimit ? [pendingLimit] : [],
    tradeHistory: closedTradesAsc.reverse(),
    nextTradeNumber,
    latestSignal,
    evaluatedBars,
    fromTime,
    toTime,
    lossLearningStats: {
      enabled: lossLearningEnabled,
      skippedSignals,
      brakeScaledTrades,
      blockedBuckets,
    },
  };
}

/**
 * Generates authentic, strategy-specific chart analysis overlays so switching
 * strategies immediately updates what is drawn on the candlestick chart.
 */
export function computeStrategyChartOverlay(
  candles: Candle[],
  strategyId: StrategyId,
  params?: StrategyParams
): StrategyChartOverlayData {
  const n = candles.length;
  const resolvedParams = sanitizeStrategyParams(params, strategyId);
  const closes = candles.map((c) => c.close);

  const adx = computeAdxSeries(candles, 14);
  const currentAdx = n > 0 ? Math.round(adx[n - 1]) : 0;
  const adxThreshold = resolvedParams.adxMin;
  const currentRegime: 'TRENDING' | 'RANGING' =
    currentAdx >= adxThreshold ? 'TRENDING' : 'RANGING';

  const needsSmc =
    strategyId === 'smc_ml_v2' ||
    strategyId === 'smc_sniper' ||
    strategyId === 'mean_reversion' ||
    strategyId === 'regime_adaptive';
  const smc = needsSmc && n > 0 ? detectSmcOverlay(candles) : null;

  const needsEma =
    strategyId === 'smc_ml_v2' ||
    strategyId === 'trend_breakout' ||
    strategyId === 'regime_adaptive';
  const ema20 = needsEma ? computeEmaSeries(closes, 20) : [];
  const ema50 = needsEma ? computeEmaSeries(closes, 50) : [];

  const needsDonchian = strategyId === 'trend_breakout';
  const dc = needsDonchian
    ? computePriorDonchianSeries(candles, 20)
    : { high: [], low: [] };

  const needsBollinger =
    strategyId === 'mean_reversion' || strategyId === 'regime_adaptive';
  const bb = needsBollinger
    ? computeBollingerSeries(closes, 20, 2.0)
    : { upper: [], mid: [], lower: [] };

  const rsi = needsBollinger ? computeRsiSeries(closes, 14) : [];

  const markers: StrategyChartMarker[] = [];

  if (strategyId === 'trend_breakout' && n > 25) {
    // 20-bar rolling average volume for genuine volume-expansion breakout detection
    let volSum = 0;
    let lastMarkerIdx = -10;
    for (let i = 0; i < n; i++) {
      volSum += candles[i].volume;
      if (i >= 20) volSum -= candles[i - 20].volume;
      if (i < 22) continue;

      const avgVol = volSum / 20;
      const c = candles[i];
      const volBoost = avgVol > 0 ? c.volume / avgVol : 1;
      const bullBreak =
        c.close > dc.high[i] &&
        ema20[i] > ema50[i] &&
        adx[i] >= Math.max(14, adxThreshold - 2) &&
        volBoost >= 1.1;
      const bearBreak =
        c.close < dc.low[i] &&
        ema20[i] < ema50[i] &&
        adx[i] >= Math.max(14, adxThreshold - 2) &&
        volBoost >= 1.1;

      if ((bullBreak || bearBreak) && i - lastMarkerIdx >= 6) {
        markers.push({
          index: i,
          time: c.time,
          price: bullBreak ? c.low : c.high,
          side: bullBreak ? 'BULL' : 'BEAR',
          label: bullBreak ? '▲ BRK' : '▼ BRK',
        });
        lastMarkerIdx = i;
      }
    }
  } else if (
    (strategyId === 'mean_reversion' || strategyId === 'regime_adaptive') &&
    n > 22
  ) {
    let lastMarkerIdx = -10;
    for (let i = 21; i < n; i++) {
      // In adaptive mode, only show range bounce markers on ranging bars
      if (strategyId === 'regime_adaptive' && adx[i] >= adxThreshold) continue;
      const c = candles[i];
      const bullBounce =
        c.low <= bb.lower[i] * 1.0015 &&
        rsi[i] <= 36 &&
        c.close >= c.open;
      const bearReject =
        c.high >= bb.upper[i] * 0.9985 &&
        rsi[i] >= 64 &&
        c.close <= c.open;

      if ((bullBounce || bearReject) && i - lastMarkerIdx >= 5) {
        markers.push({
          index: i,
          time: c.time,
          price: bullBounce ? c.low : c.high,
          side: bullBounce ? 'BULL' : 'BEAR',
          label: bullBounce ? '▲ OS' : '▼ OB',
        });
        lastMarkerIdx = i;
      }
    }
  }

  return {
    strategyId,
    smc,
    ema20,
    ema50,
    donchianHigh: dc.high,
    donchianLow: dc.low,
    bbUpper: bb.upper,
    bbMid: bb.mid,
    bbLower: bb.lower,
    rsi,
    adx,
    currentRegime,
    currentAdx,
    adxThreshold,
    markers: markers.slice(-18),
  };
}

