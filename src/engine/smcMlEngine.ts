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
  OpenPosition,
  PairId,
  SmcFairValueGap,
  SmcLiquiditySweep,
  SmcOrderBlock,
  SmcOverlayData,
  SmcStructureEvent,
  TradeSide,
} from '../types/trading';
import {
  PAIR_MAP,
  TIMEFRAME_MS,
  applyEntrySlippage,
  calculateUnrealizedPnl,
} from './marketEngine';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function roundForPair(value: number, pair: PairId, refPrice: number): number {
  const decimals = PAIR_MAP[pair]?.decimals ?? (refPrice >= 1 ? 2 : 4);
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

interface SwingPoint {
  index: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
  broken: boolean;
}

interface InternalSmcTimeline {
  overlay: SmcOverlayData;
  trendAt: Int8Array; // +1 bullish, -1 bearish, 0 ranging
  bosRecencyAt: Float32Array; // signed decaying impulse after BOS/CHoCH
  sweepAt: Float32Array; // +1 SSL sweep (bullish), -1 BSL sweep (bearish), decaying
  freshSweepSideAt: Int8Array; // +1 SSL within 8 bars, -1 BSL within 8 bars, 0 none
  rangePosAt: Float32Array; // 0 = discount, 1 = premium
  rangeHighAt: Float64Array;
  rangeLowAt: Float64Array;
  bullZoneProxAt: Float32Array;
  bearZoneProxAt: Float32Array;
  bullZoneHighAt: Float64Array;
  bullZoneLowAt: Float64Array;
  bullZoneKindAt: Uint8Array; // 0 = none, 1 = Bull OB, 2 = Bull FVG
  bearZoneHighAt: Float64Array;
  bearZoneLowAt: Float64Array;
  bearZoneKindAt: Uint8Array; // 0 = none, 1 = Bear OB, 2 = Bear FVG
  lastStructAt: (string | null)[];
  atr: number[];
  ema20: number[];
  ema50: number[];
  rsi14: number[];
  avgVol20: number[];
}

function buildSmcTimeline(candles: Candle[]): InternalSmcTimeline {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const atr = computeAtrSeries(candles, 14);
  const ema20 = computeEmaSeries(closes, 20);
  const ema50 = computeEmaSeries(closes, 50);
  const rsi14 = computeRsiSeries(closes, 14);

  const avgVol20 = new Array<number>(n).fill(1);
  let rollingVol = 0;
  for (let i = 0; i < n; i++) {
    rollingVol += candles[i].volume;
    if (i >= 20) rollingVol -= candles[i - 20].volume;
    const count = Math.min(i + 1, 20);
    avgVol20[i] = Math.max(1e-6, rollingVol / count);
  }

  const trendAt = new Int8Array(n);
  const bosRecencyAt = new Float32Array(n);
  const sweepAt = new Float32Array(n);
  const freshSweepSideAt = new Int8Array(n);
  const rangePosAt = new Float32Array(n);
  const rangeHighAt = new Float64Array(n);
  const rangeLowAt = new Float64Array(n);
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
  const allOrderBlocks: SmcOrderBlock[] = [];
  const allFvgs: SmcFairValueGap[] = [];
  const allStructures: SmcStructureEvent[] = [];
  const allSweeps: SmcLiquiditySweep[] = [];

  let activeSwingHigh: SwingPoint | null = null;
  let activeSwingLow: SwingPoint | null = null;
  let currentTrend: 'BULLISH' | 'BEARISH' | 'RANGING' = 'RANGING';
  let bosImpulse = 0;
  let sweepSignal = 0;
  let lastSweepIdx = -999;
  let lastSweepDir: 1 | -1 | 0 = 0;
  let latestStructText: string | null = null;

  let lastRangeHigh = candles[0]?.high ?? 1;
  let lastRangeLow = candles[0]?.low ?? 1;

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const curAtr = Math.max(atr[i], c.close * 0.0005);

    bosImpulse *= 0.86;
    sweepSignal *= 0.82;

    // 1. Causal Swing Pivot Confirmation at index (i - pivotLen), confirmed strictly on bar i (zero lookahead)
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

    // 2. Fair Value Gap (3-candle ICT Imbalance)
    if (i >= 2) {
      const prev2 = candles[i - 2];
      if (c.low > prev2.high && c.low - prev2.high >= curAtr * 0.22) {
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
      if (c.high < prev2.low && prev2.low - c.high >= curAtr * 0.22) {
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

    // 3. Liquidity Sweeps (Stop Hunt: wick sweeps swing level, candle closes back inside)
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

    // 4. Market Structure Break: BOS / CHoCH + Order Block Origination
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

    // 5. Mitigate invalidated Order Blocks & FVGs + track nearest causal Bull/Bear zone at bar i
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
          if (distAtr < 2.5) {
            bestBullProx = Math.max(bestBullProx, Math.exp(-distAtr * 0.9));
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
          if (distAtr < 2.5) {
            bestBearProx = Math.max(bestBearProx, Math.exp(-distAtr * 0.9));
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
          bestBullProx = Math.max(bestBullProx, 0.85);
        } else if (c.close > fvg.high) {
          const distAtr = (c.close - fvg.high) / curAtr;
          if (distAtr < 2.0) {
            bestBullProx = Math.max(bestBullProx, 0.75 * Math.exp(-distAtr));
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
          bestBearProx = Math.max(bestBearProx, 0.85);
        } else if (c.close < fvg.low) {
          const distAtr = (fvg.low - c.close) / curAtr;
          if (distAtr < 2.0) {
            bestBearProx = Math.max(bestBearProx, 0.75 * Math.exp(-distAtr));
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

    // 6. Dealing Range (Premium / Discount)
    const lookbackStart = Math.max(0, i - 45);
    let rHigh = lastRangeHigh;
    let rLow = lastRangeLow;
    for (let k = lookbackStart; k <= i; k++) {
      if (candles[k].high > rHigh) rHigh = candles[k].high;
      if (candles[k].low < rLow) rLow = candles[k].low;
    }
    const rSpan = Math.max(rHigh - rLow, curAtr);
    const rPos = clamp((c.close - rLow) / rSpan, 0, 1);

    trendAt[i] =
      currentTrend === 'BULLISH' ? 1 : currentTrend === 'BEARISH' ? -1 : 0;
    bosRecencyAt[i] = bosImpulse;
    sweepAt[i] = sweepSignal;
    freshSweepSideAt[i] = i - lastSweepIdx <= 8 ? lastSweepDir : 0;
    rangePosAt[i] = rPos;
    rangeHighAt[i] = rHigh;
    rangeLowAt[i] = rLow;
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

  // Clean chart overlay data (freshest active zones only)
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
    bosRecencyAt,
    sweepAt,
    freshSweepSideAt,
    rangePosAt,
    rangeHighAt,
    rangeLowAt,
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
    ema20,
    ema50,
    rsi14,
    avgVol20,
  };
}

/**
 * Lightweight SMC structural detector for live chart overlay rendering.
 */
export function detectSmcOverlay(candles: Candle[]): SmcOverlayData | null {
  if (candles.length < 25) return null;
  const slice = candles.length > 320 ? candles.slice(-320) : candles;
  return buildSmcTimeline(slice).overlay;
}

const NUM_FEATURES = 12;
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
    clamp(tl.bosRecencyAt[i], -1.5, 1.5),
    tl.rangePosAt[i] - 0.5,
    tl.bullZoneProxAt[i],
    tl.bearZoneProxAt[i],
    clamp(tl.sweepAt[i], -1, 1),
    clamp((tl.ema20[i] - tl.ema50[i]) / curAtr, -4, 4),
    clamp((c.close - tl.ema20[i]) / curAtr, -4, 4),
    (tl.rsi14[i] - 50) / 50,
    clamp((c.close - c.open) / curAtr, -3, 3),
    clamp((lowerWick - upperWick) / range, -1, 1),
    clamp(Math.log(Math.max(0.1, c.volume / tl.avgVol20[i])), -2, 2),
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
  epochs = 95,
  baseLr = 0.24,
  l2 = 0.035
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
  const classWeights = counts.map((cnt) =>
    cnt > 0 ? clamp(n / (NUM_CLASSES * cnt), 0.5, 2.5) : 1
  );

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
      const wSample = classWeights[yi];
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

    const lr = baseLr * (0.3 + 0.7 * (1 - epoch / epochs));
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
  zone: 'DISCOUNT' | 'PREMIUM' | 'EQUILIBRIUM';
  latestStructure: string | null;
  activeZoneLabel: string | null;
  sweepLabel: string | null;
}

function evaluateBarDecision(
  candles: Candle[],
  tl: InternalSmcTimeline,
  i: number,
  pair: PairId,
  mlProbs: [number, number, number]
): BarDecision {
  const c = candles[i];
  const price = c.close;
  const curAtr = Math.max(tl.atr[i] ?? price * 0.0025, price * 0.0008);
  const [pLong, pShort, pWait] = mlProbs;

  const trend: 'BULLISH' | 'BEARISH' | 'RANGING' =
    tl.trendAt[i] === 1
      ? 'BULLISH'
      : tl.trendAt[i] === -1
        ? 'BEARISH'
        : 'RANGING';
  const rPos = tl.rangePosAt[i];
  const zone: 'DISCOUNT' | 'PREMIUM' | 'EQUILIBRIUM' =
    rPos < 0.43 ? 'DISCOUNT' : rPos > 0.57 ? 'PREMIUM' : 'EQUILIBRIUM';

  const hasBullZone = tl.bullZoneKindAt[i] > 0;
  const bullH = tl.bullZoneHighAt[i];
  const bullL = tl.bullZoneLowAt[i];
  const bullKind = tl.bullZoneKindAt[i] === 1 ? 'Bull OB' : 'Bull FVG';

  const hasBearZone = tl.bearZoneKindAt[i] > 0;
  const bearH = tl.bearZoneHighAt[i];
  const bearL = tl.bearZoneLowAt[i];
  const bearKind = tl.bearZoneKindAt[i] === 1 ? 'Bear OB' : 'Bear FVG';

  const insideBullZone =
    hasBullZone && price >= bullL && price <= bullH + curAtr * 0.2;
  const insideBearZone =
    hasBearZone && price <= bearH && price >= bearL - curAtr * 0.2;

  const freshSweep = tl.freshSweepSideAt[i];

  let smcBullScore = 0;
  let smcBearScore = 0;

  if (trend === 'BULLISH') smcBullScore += 0.12;
  if (trend === 'BEARISH') smcBearScore += 0.12;
  if (zone === 'DISCOUNT') smcBullScore += 0.08;
  if (zone === 'PREMIUM') smcBearScore += 0.08;
  if (insideBullZone) smcBullScore += 0.12;
  if (insideBearZone) smcBearScore += 0.12;
  if (freshSweep === 1) smcBullScore += 0.14;
  if (freshSweep === -1) smcBearScore += 0.14;

  const combinedLong = clamp(pLong * 0.72 + smcBullScore, 0.01, 0.96);
  const combinedShort = clamp(pShort * 0.72 + smcBearScore, 0.01, 0.96);
  const combinedWait = clamp(pWait * 0.72, 0.01, 0.96);
  const normSum = combinedLong + combinedShort + combinedWait;

  const finalLongProb = combinedLong / normSum;
  const finalShortProb = combinedShort / normSum;
  const finalWaitProb = combinedWait / normSum;

  const pctLong = Math.round(finalLongProb * 100);
  const pctShort = Math.round(finalShortProb * 100);
  const pctWait = Math.max(0, 100 - pctLong - pctShort);

  let signal: AiSignal = 'WAIT';
  let orderType: AiOrderType = 'NONE';
  let side: TradeSide | null = null;
  let entryPrice = price;
  let activeZoneLabel: string | null = null;

  const longEdge = finalLongProb - finalShortProb;
  const shortEdge = finalShortProb - finalLongProb;

  if (finalLongProb >= 0.44 && longEdge >= 0.11 && finalLongProb >= finalWaitProb) {
    signal = 'LONG';
    side = 'LONG';
    if (
      hasBullZone &&
      !insideBullZone &&
      bullH < price - curAtr * 0.25 &&
      price - bullH <= curAtr * 2.3
    ) {
      orderType = 'LIMIT';
      entryPrice = bullH;
      activeZoneLabel = bullKind;
    } else {
      orderType = 'MARKET';
      entryPrice = price;
      if (insideBullZone) activeZoneLabel = bullKind;
    }
  } else if (
    finalShortProb >= 0.44 &&
    shortEdge >= 0.11 &&
    finalShortProb >= finalWaitProb
  ) {
    signal = 'SHORT';
    side = 'SHORT';
    if (
      hasBearZone &&
      !insideBearZone &&
      bearL > price + curAtr * 0.25 &&
      bearL - price <= curAtr * 2.3
    ) {
      orderType = 'LIMIT';
      entryPrice = bearL;
      activeZoneLabel = bearKind;
    } else {
      orderType = 'MARKET';
      entryPrice = price;
      if (insideBearZone) activeZoneLabel = bearKind;
    }
  } else {
    signal = 'WAIT';
    // Stage an advance institutional Limit Order only when trend + zone align cleanly
    if (
      trend === 'BULLISH' &&
      finalLongProb > finalShortProb + 0.05 &&
      hasBullZone &&
      bullH < price - curAtr * 0.25 &&
      price - bullH <= curAtr * 2.2
    ) {
      orderType = 'LIMIT';
      side = 'LONG';
      entryPrice = bullH;
      activeZoneLabel = bullKind;
    } else if (
      trend === 'BEARISH' &&
      finalShortProb > finalLongProb + 0.05 &&
      hasBearZone &&
      bearL > price + curAtr * 0.25 &&
      bearL - price <= curAtr * 2.2
    ) {
      orderType = 'LIMIT';
      side = 'SHORT';
      entryPrice = bearL;
      activeZoneLabel = bearKind;
    }
  }

  let takeProfit: number | null = null;
  let stopLoss: number | null = null;

  if (side === 'LONG') {
    const rawSl = hasBullZone
      ? Math.min(bullL - curAtr * 0.3, entryPrice - curAtr * 0.9)
      : entryPrice - curAtr * 1.3;
    const clampedSlDist = clamp(entryPrice - rawSl, curAtr * 0.9, curAtr * 2.8);
    stopLoss = roundForPair(entryPrice - clampedSlDist, pair, price);

    const structTarget =
      hasBearZone && bearL > entryPrice + clampedSlDist * 1.5
        ? bearL
        : tl.rangeHighAt[i] > entryPrice + clampedSlDist * 1.5
          ? tl.rangeHighAt[i]
          : entryPrice + clampedSlDist * 2.1;
    const clampedTpDist = clamp(
      structTarget - entryPrice,
      clampedSlDist * 1.75,
      clampedSlDist * 3.3
    );
    takeProfit = roundForPair(entryPrice + clampedTpDist, pair, price);
  } else if (side === 'SHORT') {
    const rawSl = hasBearZone
      ? Math.max(bearH + curAtr * 0.3, entryPrice + curAtr * 0.9)
      : entryPrice + curAtr * 1.3;
    const clampedSlDist = clamp(rawSl - entryPrice, curAtr * 0.9, curAtr * 2.8);
    stopLoss = roundForPair(entryPrice + clampedSlDist, pair, price);

    const structTarget =
      hasBullZone && bullH < entryPrice - clampedSlDist * 1.5
        ? bullH
        : tl.rangeLowAt[i] < entryPrice - clampedSlDist * 1.5
          ? tl.rangeLowAt[i]
          : entryPrice - clampedSlDist * 2.1;
    const clampedTpDist = clamp(
      entryPrice - structTarget,
      clampedSlDist * 1.75,
      clampedSlDist * 3.3
    );
    takeProfit = roundForPair(entryPrice - clampedTpDist, pair, price);
  }

  const confidence =
    signal === 'LONG'
      ? clamp(pctLong, 35, 95)
      : signal === 'SHORT'
        ? clamp(pctShort, 35, 95)
        : clamp(Math.max(pctWait, Math.max(pctLong, pctShort)), 35, 90);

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
}): OpenPosition {
  const entryPrice = params.isLimitFill
    ? params.marketEntryPrice
    : applyEntrySlippage(
        params.marketEntryPrice,
        params.side,
        params.slippageRate
      );
  const margin = Math.max(
    1,
    Math.min(params.balance, params.balance * (params.sizePercent / 100))
  );
  const notional = margin * params.leverage;
  const quantity = notional / entryPrice;
  const entryFee = notional * params.feeRate;

  return {
    id: params.id,
    pair: params.pair,
    side: params.side,
    marketEntryPrice: params.marketEntryPrice,
    entryPrice,
    entryTime: params.entryTime,
    margin,
    leverage: params.leverage,
    notional,
    quantity,
    feeRate: params.feeRate,
    slippageRate: params.slippageRate,
    entryFee,
    takeProfit: params.takeProfit,
    stopLoss: params.stopLoss,
  };
}

/**
 * 100% Serverless, Causal, Deterministic ML + SMC Auto-Trade Simulator.
 * Given real Binance candles covering [warmup .. Start Date .. Current Date],
 * trains L2-Regularized Multinomial Logistic Regression strictly on past bars (zero lookahead),
 * fuses with causal SMC structure (BOS/CHoCH, OB, FVG, Liquidity Sweeps, Premium/Discount),
 * and executes Market/Limit entries + TP/SL/Stop-Out management bar-by-bar.
 */
export function simulateSmcMlAutoTrade(params: {
  candles: Candle[];
  config: AutoTradeConfig;
  livePrice?: number;
  nowMs?: number;
}): AutoTradeSimulationResult {
  const { candles, config } = params;
  const nowMs = params.nowMs ?? Date.now();
  const tfMs = TIMEFRAME_MS[config.timeframe];
  const fromTime = config.startedAt ?? nowMs;
  const toTime = config.isRunning ? nowMs : (config.stoppedAt ?? nowMs);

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
  };

  const n = candles.length;
  if (n < 35) return emptyResult;

  const tl = buildSmcTimeline(candles);
  const horizonBars =
    config.timeframe === '1m' ? 12 : config.timeframe === '5m' ? 10 : 8;
  const tpMult = 1.35;
  const slMult = 1.0;
  const warmup = Math.min(50, Math.max(15, Math.floor(n * 0.12)));

  // Precompute all causal features and Triple-Barrier labels once
  const allFeatures: (number[] | null)[] = new Array(n).fill(null);
  const allLabels = new Int8Array(n).fill(-1);

  for (let i = warmup; i < n; i++) {
    allFeatures[i] = extractFeatureVector(candles, tl, i);
  }

  for (let i = warmup; i < n - horizonBars; i++) {
    const entry = candles[i].close;
    const barAtr = Math.max(tl.atr[i], entry * 0.0005);
    const upTarget = entry + barAtr * tpMult;
    const upStop = entry - barAtr * slMult;
    const dnTarget = entry - barAtr * tpMult;
    const dnStop = entry + barAtr * slMult;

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

    let label = 2; // WAIT
    if (longOutcome === 1 && shortOutcome !== 1) label = 0; // LONG
    else if (shortOutcome === 1 && longOutcome !== 1) label = 1; // SHORT
    allLabels[i] = label;
  }

  const MAX_TRAIN_WINDOW = 420;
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
        85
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

    const model = trainMultinomialLogisticRegression(X, y, 95);
    return { model, samples: X.length, validationAccuracy };
  };

  // If no active/historical session has started yet, compute only the live ML+SMC preview signal
  if (config.startedAt === null) {
    const evalIdx = n - 1;
    const trained = trainModelUpTo(evalIdx, true);
    const feat = allFeatures[evalIdx];
    const probs: [number, number, number] =
      trained.model && feat
        ? predictProbabilities(trained.model, feat)
        : [0.33, 0.33, 0.34];
    const dec = evaluateBarDecision(candles, tl, evalIdx, config.pair, probs);
    return {
      ...emptyResult,
      latestSignal: {
        signal: dec.signal,
        orderType: dec.orderType,
        confidence: dec.confidence,
        mlProbabilities: {
          long: dec.pctLong,
          short: dec.pctShort,
          wait: dec.pctWait,
        },
        modelMetrics: {
          samples: trained.samples,
          validationAccuracy: trained.validationAccuracy,
          horizonBars,
        },
        smcContext: {
          trend: dec.trend,
          zone: dec.zone,
          latestStructure: dec.latestStructure,
          activeZoneLabel: dec.activeZoneLabel,
          sweepLabel: dec.sweepLabel,
        },
        evaluatedAt: candles[evalIdx].time,
      },
    };
  }

  // Locate first bar at or after config.startedAt
  let startIdx = -1;
  for (let i = 0; i < n; i++) {
    if (candles[i].time + tfMs > config.startedAt) {
      startIdx = Math.max(warmup, i);
      break;
    }
  }
  if (startIdx === -1) {
    startIdx = n - 1;
  }

  // Determine the last closed candle index up to `toTime`
  let lastClosedIdx = n - 2;
  if (config.isRunning) {
    // Keep the currently forming candle separate for live tick evaluation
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
  let openPosition: OpenPosition | null = null;
  let pendingLimit: LimitOrder | null = null;
  let pendingLimitBarIdx = -1;
  const closedTradesAsc: ClosedTrade[] = [];
  let nextTradeNumber = 1;
  let evaluatedBars = 0;

  let activeModel: TrainedMultinomialModel | null = null;
  let lastTrainBar = -999;
  let lastSamples = 0;
  let lastValAcc = 50;
  let lastDecision: BarDecision | null = null;
  let lastDecisionTime = candles[n - 1].time;

  const RETRAIN_INTERVAL = 24;

  // Helper to check intrabar TP / SL / Stop-Out on candle `c`
  const checkPositionExitOnCandle = (c: Candle): boolean => {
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
    const hitStopOut = worstStats.grossPnl - worstStats.totalFee <= -openPosition.margin;

    if (!hitSl && !hitTp && !hitStopOut) return false;

    // Conservative execution order if both touched inside same bar: SL -> STOP_OUT -> TP
    let reason: ClosedTradeReason;
    let exitPrice: number;
    if (hitSl && openPosition.stopLoss != null) {
      reason = 'STOP_LOSS';
      exitPrice = openPosition.stopLoss;
    } else if (hitStopOut) {
      reason = 'STOP_OUT';
      exitPrice = worstPrice;
    } else {
      reason = 'TAKE_PROFIT';
      exitPrice = openPosition.takeProfit ?? c.close;
    }

    const closed = closeSimPosition(
      openPosition,
      exitPrice,
      c.time,
      nextTradeNumber,
      reason
    );
    nextTradeNumber += 1;
    balance = Math.max(0, balance + closed.pnl);
    closedTradesAsc.push(closed);
    openPosition = null;
    return true;
  };

  // Run deterministic bar-by-bar simulation across closed bars from Start Date to Current Date
  for (let i = startIdx; i <= lastClosedIdx; i++) {
    const c = candles[i];
    evaluatedBars += 1;

    // Step 1: Check existing open position for TP / SL / Stop-Out
    if (openPosition && c.time >= openPosition.entryTime) {
      checkPositionExitOnCandle(c);
    }

    // Step 2: Check pending Limit Order expiry & fill
    if (!openPosition && pendingLimit) {
      if (i - pendingLimitBarIdx > 14) {
        pendingLimit = null;
      } else {
        const triggered =
          pendingLimit.side === 'LONG'
            ? c.low <= pendingLimit.limitPrice
            : c.high >= pendingLimit.limitPrice;
        if (triggered && balance >= 1) {
          openPosition = createSimPosition({
            id: `auto-pos-${nextTradeNumber}-${c.time}`,
            pair: config.pair,
            side: pendingLimit.side,
            marketEntryPrice: pendingLimit.limitPrice,
            isLimitFill: true,
            entryTime: c.time,
            balance,
            sizePercent: config.sizePercent,
            leverage: config.leverage,
            feeRate: config.feeRate,
            slippageRate: config.slippageRate,
            takeProfit: pendingLimit.takeProfit ?? null,
            stopLoss: pendingLimit.stopLoss ?? null,
          });
          pendingLimit = null;
          // Conservatively check if the fill bar itself wicked straight through stop loss
          if (
            openPosition.stopLoss != null &&
            (openPosition.side === 'LONG'
              ? c.low <= openPosition.stopLoss &&
                c.close < openPosition.marketEntryPrice
              : c.high >= openPosition.stopLoss &&
                c.close > openPosition.marketEntryPrice)
          ) {
            checkPositionExitOnCandle(c);
          }
        }
      }
    }

    // Step 3: Periodic strictly-causal ML retraining
    if (!activeModel || i - lastTrainBar >= RETRAIN_INTERVAL) {
      const trained = trainModelUpTo(i, false);
      if (trained.model) {
        activeModel = trained.model;
        lastTrainBar = i;
        lastSamples = trained.samples;
      }
    }

    const feat = allFeatures[i];
    const probs: [number, number, number] =
      activeModel && feat
        ? predictProbabilities(activeModel, feat)
        : [0.33, 0.33, 0.34];
    const dec = evaluateBarDecision(candles, tl, i, config.pair, probs);
    lastDecision = dec;
    lastDecisionTime = c.time;

    // Step 4: Execute ML + SMC entry / flip / limit order on bar close
    const entryTimeNext = candles[i + 1]?.time ?? c.time + tfMs;

    if (openPosition && balance >= 1) {
      // Flip position only on a high-conviction opposing Market signal
      const oppStrongLong =
        openPosition.side === 'SHORT' &&
        dec.signal === 'LONG' &&
        dec.orderType === 'MARKET' &&
        dec.finalLongProb >= 0.56 &&
        dec.finalLongProb - dec.finalShortProb >= 0.22;
      const oppStrongShort =
        openPosition.side === 'LONG' &&
        dec.signal === 'SHORT' &&
        dec.orderType === 'MARKET' &&
        dec.finalShortProb >= 0.56 &&
        dec.finalShortProb - dec.finalLongProb >= 0.22;

      if (oppStrongLong || oppStrongShort) {
        const closed = closeSimPosition(
          openPosition,
          c.close,
          c.time,
          nextTradeNumber,
          'REVERSE'
        );
        nextTradeNumber += 1;
        balance = Math.max(0, balance + closed.pnl);
        closedTradesAsc.push(closed);
        openPosition = null;
        pendingLimit = null;

        if (balance >= 1 && dec.side) {
          openPosition = createSimPosition({
            id: `auto-pos-${nextTradeNumber}-${entryTimeNext}`,
            pair: config.pair,
            side: dec.side,
            marketEntryPrice: c.close,
            isLimitFill: false,
            entryTime: entryTimeNext,
            balance,
            sizePercent: config.sizePercent,
            leverage: config.leverage,
            feeRate: config.feeRate,
            slippageRate: config.slippageRate,
            takeProfit: dec.takeProfit,
            stopLoss: dec.stopLoss,
          });
        }
      }
    } else if (!openPosition && balance >= 1) {
      if (dec.orderType === 'MARKET' && dec.side) {
        pendingLimit = null;
        openPosition = createSimPosition({
          id: `auto-pos-${nextTradeNumber}-${entryTimeNext}`,
          pair: config.pair,
          side: dec.side,
          marketEntryPrice: c.close,
          isLimitFill: false,
          entryTime: entryTimeNext,
          balance,
          sizePercent: config.sizePercent,
          leverage: config.leverage,
          feeRate: config.feeRate,
          slippageRate: config.slippageRate,
          takeProfit: dec.takeProfit,
          stopLoss: dec.stopLoss,
        });
      } else if (dec.orderType === 'LIMIT' && dec.side) {
        const validLimit =
          dec.side === 'LONG'
            ? dec.entryPrice < c.close
            : dec.entryPrice > c.close;
        if (
          validLimit &&
          (!pendingLimit ||
            pendingLimit.side !== dec.side ||
            i - pendingLimitBarIdx >= 4)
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
          };
          pendingLimitBarIdx = i;
        }
      }
    }
  }

  // Step 5: Handle Live Forming Candle (when running) OR Final Close (when stopped)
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
      checkPositionExitOnCandle(formingBar);
    }

    if (!openPosition && pendingLimit && balance >= 1) {
      const triggered =
        pendingLimit.side === 'LONG'
          ? formingBar.low <= pendingLimit.limitPrice
          : formingBar.high >= pendingLimit.limitPrice;
      if (triggered) {
        openPosition = createSimPosition({
          id: `auto-pos-${nextTradeNumber}-${formingBar.time}`,
          pair: config.pair,
          side: pendingLimit.side,
          marketEntryPrice: pendingLimit.limitPrice,
          isLimitFill: true,
          entryTime: formingBar.time,
          balance,
          sizePercent: config.sizePercent,
          leverage: config.leverage,
          feeRate: config.feeRate,
          slippageRate: config.slippageRate,
          takeProfit: pendingLimit.takeProfit ?? null,
          stopLoss: pendingLimit.stopLoss ?? null,
        });
        pendingLimit = null;
      }
    }

    // If user just clicked Start ("Now") and no closed bar has finished since startedAt yet,
    // evaluate the latest completed candle immediately so the bot begins actively right away!
    if (evaluatedBars === 0 && !openPosition && !pendingLimit && balance >= 1 && n >= 2) {
      const initIdx = n - 2;
      const trained = trainModelUpTo(initIdx, true);
      lastSamples = trained.samples;
      lastValAcc = trained.validationAccuracy;
      const feat = allFeatures[initIdx];
      const probs: [number, number, number] =
        trained.model && feat
          ? predictProbabilities(trained.model, feat)
          : [0.33, 0.33, 0.34];
      const dec = evaluateBarDecision(candles, tl, initIdx, config.pair, probs);
      lastDecision = dec;
      lastDecisionTime = candles[initIdx].time;

      if (dec.orderType === 'MARKET' && dec.side) {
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
        });
      } else if (dec.orderType === 'LIMIT' && dec.side) {
        const validLimit =
          dec.side === 'LONG'
            ? dec.entryPrice < mark
            : dec.entryPrice > mark;
        if (validLimit) {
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
          };
        }
      }
    }
  } else if (!config.isRunning && openPosition) {
    // Session stopped: settle open position at stop bar's close price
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

  // Compute fresh out-of-sample walk-forward validation accuracy for status display
  const finalEvalIdx = config.isRunning ? n - 1 : Math.max(warmup, lastClosedIdx);
  const finalTrained = trainModelUpTo(finalEvalIdx, true);
  if (finalTrained.samples > 0) {
    lastSamples = finalTrained.samples;
    lastValAcc = finalTrained.validationAccuracy;
  }
  if (!lastDecision || config.isRunning) {
    const feat = allFeatures[finalEvalIdx];
    const probs: [number, number, number] =
      finalTrained.model && feat
        ? predictProbabilities(finalTrained.model, feat)
        : [0.33, 0.33, 0.34];
    lastDecision = evaluateBarDecision(
      candles,
      tl,
      finalEvalIdx,
      config.pair,
      probs
    );
    lastDecisionTime = candles[finalEvalIdx].time;
  }

  const latestSignal: AutoTradeSignalSummary | null = lastDecision
    ? {
        signal: lastDecision.signal,
        orderType: lastDecision.orderType,
        confidence: lastDecision.confidence,
        mlProbabilities: {
          long: lastDecision.pctLong,
          short: lastDecision.pctShort,
          wait: lastDecision.pctWait,
        },
        modelMetrics: {
          samples: lastSamples,
          validationAccuracy: lastValAcc,
          horizonBars,
        },
        smcContext: {
          trend: lastDecision.trend,
          zone: lastDecision.zone,
          latestStructure: lastDecision.latestStructure,
          activeZoneLabel: lastDecision.activeZoneLabel,
          sweepLabel: lastDecision.sweepLabel,
        },
        evaluatedAt: lastDecisionTime,
      }
    : null;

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
  };
}
