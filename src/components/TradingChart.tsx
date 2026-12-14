import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import {
  Candle,
  ClosedTrade,
  LimitOrder,
  OpenPosition,
  PairId,
  StrategyId,
  StrategyParams,
  Timeframe,
} from '../types/trading';
import {
  TIMEFRAME_MS,
  calculateUnrealizedPnl,
  computeEma,
  findCandleIndexForTime,
  formatChartTime,
  formatClockTime,
  formatCurrency,
  formatPercent,
  formatPrice,
} from '../engine/marketEngine';
import {
  STRATEGY_MAP,
  computeStrategyChartOverlay,
} from '../engine/smcMlEngine';
import { Translations } from '../i18n/translations';

interface TradingChartProps {
  marketKey: string;
  pair: PairId;
  timeframe: Timeframe;
  strategyId: StrategyId;
  strategyParams: StrategyParams;
  candles: Candle[];
  livePrice: number;
  showSmc: boolean;
  showHistory: boolean;
  showEma: boolean;
  isLoading: boolean;
  isSwitching: boolean;
  isLoadingMoreHistory: boolean;
  onLoadMoreHistory: () => void;
  errorMessage: string | null;
  onRetryFeed: () => void;
  autoStartTime: number | null;
  openPosition: OpenPosition | null;
  limitOrders: LimitOrder[];
  closedTrades: ClosedTrade[];
  selectedTradeId: string | null;
  focusRequest: { trade: ClosedTrade; seq: number } | null;
  onSelectTrade: (tradeId: string | null) => void;
  t: Translations;
}

interface HoveredTradeHit {
  trade: ClosedTrade;
  x: number;
  y: number;
}

interface YRange {
  min: number;
  max: number;
}

interface LimitTagHitTarget {
  orderId: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

type DragMode = 'none' | 'pan' | 'scaleY' | 'scaleX';

const RIGHT_AXIS_WIDTH = 86;
const BOTTOM_AXIS_HEIGHT = 28;
const TOP_PADDING = 20;
const BOTTOM_PLOT_PADDING = 18;
const DEFAULT_BAR_SPACING = 11;
const DEFAULT_RIGHT_OFFSET = 7;
const MIN_BAR_SPACING = 0.4;
const MAX_BAR_SPACING = 220;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeNicePriceTicks(
  min: number,
  max: number,
  targetCount: number
): number[] {
  const span = max - min;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  const rawStep = span / Math.max(2, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let niceNorm = 1;
  if (norm <= 1.2) niceNorm = 1;
  else if (norm <= 2.2) niceNorm = 2;
  else if (norm <= 3.5) niceNorm = 2.5;
  else if (norm <= 7) niceNorm = 5;
  else niceNorm = 10;

  const step = niceNorm * mag;
  const firstTick = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let p = firstTick; p <= max + step * 0.001 && ticks.length < 24; p += step) {
    ticks.push(p);
  }
  return ticks;
}

export const TradingChart: React.FC<TradingChartProps> = ({
  marketKey,
  pair,
  timeframe,
  strategyId,
  strategyParams,
  candles,
  livePrice,
  showSmc,
  showHistory,
  showEma,
  isLoading,
  isSwitching,
  isLoadingMoreHistory,
  onLoadMoreHistory,
  errorMessage,
  onRetryFeed,
  autoStartTime,
  openPosition,
  limitOrders,
  closedTrades,
  selectedTradeId,
  focusRequest,
  onSelectTrade,
  t,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState({ width: 900, height: 480 });
  const [viewportMarketKey, setViewportMarketKey] = useState<string>(marketKey);
  const [barSpacing, setBarSpacing] = useState<number>(DEFAULT_BAR_SPACING);
  const [rightOffset, setRightOffset] = useState<number>(DEFAULT_RIGHT_OFFSET);
  const [manualYRange, setManualYRange] = useState<YRange | null>(null);

  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const [hoveredTrade, setHoveredTrade] = useState<HoveredTradeHit | null>(null);
  const [selectedLimitOrderId, setSelectedLimitOrderId] = useState<string | null>(
    null
  );
  const [hoveredAxis, setHoveredAxis] = useState<'none' | 'y' | 'x'>('none');
  const [cursorStyle, setCursorStyle] = useState<string>('crosshair');

  // Synchronously reset viewport scale & hover state in the exact same render as a marketKey swap
  // so the canvas NEVER renders a single frame with stale Y-axis bounds from another coin pair.
  if (viewportMarketKey !== marketKey) {
    setViewportMarketKey(marketKey);
    setBarSpacing(DEFAULT_BAR_SPACING);
    setRightOffset(DEFAULT_RIGHT_OFFSET);
    setManualYRange(null);
    setHoveredCandle(null);
    setHoveredTrade(null);
    setSelectedLimitOrderId(null);
  }

  const barSpacingRef = useRef(barSpacing);
  barSpacingRef.current = barSpacing;

  const rightOffsetRef = useRef(rightOffset);
  rightOffsetRef.current = rightOffset;

  const manualYRangeRef = useRef(manualYRange);
  manualYRangeRef.current = manualYRange;

  const renderedYRangeRef = useRef<YRange | null>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const candlesRef = useRef(candles);
  candlesRef.current = candles;

  const prevLastCandleTimeRef = useRef<number | null>(null);
  const lastHandledFocusSeqRef = useRef<number | null>(null);
  const inertiaRafRef = useRef<number | null>(null);

  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    velocityBarsPerMs: number;
    startOffset: number;
    startBarSpacing: number;
    startYRange: YRange | null;
    unlockedY: boolean;
    moved: boolean;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocityBarsPerMs: 0,
    startOffset: DEFAULT_RIGHT_OFFSET,
    startBarSpacing: DEFAULT_BAR_SPACING,
    startYRange: null,
    unlockedY: false,
    moved: false,
  });

  const pinchRef = useRef<{
    active: boolean;
    startDistX: number;
    startDistY: number;
    startDist: number;
    startSpacing: number;
    startOffset: number;
    startYRange: YRange | null;
    midX: number;
  }>({
    active: false,
    startDistX: 0,
    startDistY: 0,
    startDist: 0,
    startSpacing: DEFAULT_BAR_SPACING,
    startOffset: DEFAULT_RIGHT_OFFSET,
    startYRange: null,
    midX: 0,
  });

  const tradeHitTargetsRef = useRef<
    Array<{
      trade: ClosedTrade;
      left: number;
      top: number;
      right: number;
      bottom: number;
    }>
  >([]);

  const limitTagTargetsRef = useRef<LimitTagHitTarget[]>([]);

  const stopInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      window.cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
  }, []);

  const clampRightOffset = useCallback((offset: number, spacing: number): number => {
    const count = candlesRef.current.length;
    const plotW = Math.max(100, sizeRef.current.width - RIGHT_AXIS_WIDTH);
    const visibleSlots = plotW / spacing;
    const minOffset = -Math.max(0, count - 3);
    const maxOffset = Math.max(20, visibleSlots * 0.85);
    return clamp(offset, minOffset, maxOffset);
  }, []);

  useEffect(() => {
    stopInertia();
    prevLastCandleTimeRef.current = null;
  }, [marketKey, stopInertia]);

  useEffect(() => {
    if (candles.length === 0) return;
    const newestTime = candles[candles.length - 1].time;
    const prevTime = prevLastCandleTimeRef.current;
    prevLastCandleTimeRef.current = newestTime;

    if (prevTime !== null && newestTime > prevTime) {
      if (rightOffsetRef.current < -1.5) {
        setRightOffset((prev) => prev - 1);
      }
    }
  }, [candles]);

  useEffect(() => {
    if (candles.length === 0 || isLoading || isSwitching || isLoadingMoreHistory)
      return;
    const plotW = Math.max(100, size.width - RIGHT_AXIS_WIDTH);
    const visibleSlots = plotW / barSpacing;
    const lastIdx = candles.length - 1;
    const firstVisibleIdx = lastIdx + rightOffset - visibleSlots;

    if (firstVisibleIdx < 60) {
      onLoadMoreHistory();
    }
  }, [
    candles.length,
    rightOffset,
    barSpacing,
    size.width,
    isLoading,
    isSwitching,
    isLoadingMoreHistory,
    onLoadMoreHistory,
  ]);

  const applyVerticalZoom = useCallback(
    (baseRange: YRange | null, factor: number) => {
      if (!baseRange) return;
      const center = (baseRange.min + baseRange.max) / 2;
      const baseHalf = (baseRange.max - baseRange.min) / 2;
      const minHalf = Math.max(Math.abs(center) * 0.00012, 0.005);
      const maxHalf = Math.max(Math.abs(center) * 3.5, 50);
      const nextHalf = clamp(baseHalf * factor, minHalf, maxHalf);
      if (Number.isFinite(nextHalf) && nextHalf > 0) {
        setManualYRange({ min: center - nextHalf, max: center + nextHalf });
      }
    },
    []
  );

  // Center chart on a clicked trade from Trade History (never depend on `candles`)
  useEffect(() => {
    if (
      !focusRequest ||
      focusRequest.trade.pair !== pair ||
      candlesRef.current.length === 0 ||
      lastHandledFocusSeqRef.current === focusRequest.seq
    ) {
      return;
    }
    lastHandledFocusSeqRef.current = focusRequest.seq;
    stopInertia();
    const list = candlesRef.current;
    const { trade } = focusRequest;
    const midTime = Math.round((trade.entryTime + trade.exitTime) / 2);
    const midIndex = findCandleIndexForTime(list, midTime);
    if (midIndex === -1) return;

    const plotW = Math.max(200, sizeRef.current.width - RIGHT_AXIS_WIDTH);
    const visibleSlots = plotW / barSpacingRef.current;
    const lastIdx = list.length - 1;
    const desiredOffset = visibleSlots * 0.5 - (lastIdx - midIndex);

    setManualYRange(null);
    setRightOffset(clampRightOffset(desiredOffset, barSpacingRef.current));
  }, [focusRequest, pair, candles.length, clampRightOffset, stopInertia]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setSize({ width: Math.floor(width), height: Math.floor(height) });
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => stopInertia(), [stopInertia]);

  // Non-passive wheel listener for smooth cursor-anchored zoom & trackpad pan
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleNativeWheel = (e: WheelEvent) => {
      if (candlesRef.current.length === 0) return;
      e.preventDefault();
      stopInertia();

      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const plotW = Math.max(100, sizeRef.current.width - RIGHT_AXIS_WIDTH);
      const plotH = Math.max(100, sizeRef.current.height - BOTTOM_AXIS_HEIGHT);

      if (
        (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0.5) ||
        (e.shiftKey && Math.abs(e.deltaY) > 0)
      ) {
        const deltaPx =
          Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const nextOffset = clampRightOffset(
          rightOffsetRef.current + deltaPx / barSpacingRef.current,
          barSpacingRef.current
        );
        setRightOffset(nextOffset);
        return;
      }

      if ((x >= plotW - 6 && y < plotH) || e.altKey) {
        const curRange = manualYRangeRef.current ?? renderedYRangeRef.current;
        const factor = Math.exp(e.deltaY * 0.0028);
        applyVerticalZoom(curRange, factor);
        return;
      }

      const zoomIntensity = e.ctrlKey ? 0.007 : 0.0018;
      const zoomFactor = Math.exp(-e.deltaY * zoomIntensity);
      const oldSpacing = barSpacingRef.current;
      const newSpacing = clamp(
        oldSpacing * zoomFactor,
        MIN_BAR_SPACING,
        MAX_BAR_SPACING
      );
      if (Math.abs(newSpacing - oldSpacing) < 0.0001) return;

      const anchorX = clamp(x, 0, plotW);
      const distFromLast = (plotW - anchorX) / oldSpacing - rightOffsetRef.current;
      const newOffset = clampRightOffset(
        (plotW - anchorX) / newSpacing - distFromLast,
        newSpacing
      );

      setBarSpacing(newSpacing);
      setRightOffset(newOffset);
    };

    canvas.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleNativeWheel);
  }, [clampRightOffset, stopInertia, applyVerticalZoom]);

  const pairClosedTrades = useMemo(
    () => closedTrades.filter((tr) => tr.pair === pair),
    [closedTrades, pair]
  );

  const activePairPosition =
    openPosition && openPosition.pair === pair ? openPosition : null;

  const pairLimitOrders = useMemo(
    () => limitOrders.filter((o) => o.pair === pair),
    [limitOrders, pair]
  );

  const ema20 = useMemo(() => computeEma(candles, 20), [candles]);

  const latestCandle = candles[candles.length - 1] ?? null;
  const smcCacheKey =
    candles.length > 0 && latestCandle
      ? `${marketKey}:${candles.length}:${candles[0].time}:${latestCandle.time}:${latestCandle.high}:${latestCandle.low}:${latestCandle.close}`
      : '';
  const strategyOverlay = useMemo(
    () =>
      showSmc && candles.length > 0
        ? computeStrategyChartOverlay(candles, strategyId, strategyParams)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showSmc, strategyId, strategyParams.adxMin, smcCacheKey]
  );

  const currentPrice = livePrice > 0 ? livePrice : (latestCandle?.close ?? 0);

  // Main Canvas Render Effect (useLayoutEffect ensures pixel-accurate paint on the exact same frame as DOM updates)
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || candles.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = size;

    if (
      canvas.width !== Math.floor(width * dpr) ||
      canvas.height !== Math.floor(height * dpr)
    ) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0B0F17';
    ctx.fillRect(0, 0, width, height);

    const plotW = Math.max(100, width - RIGHT_AXIS_WIDTH);
    const plotH = Math.max(100, height - BOTTOM_AXIS_HEIGHT);
    const priceTop = TOP_PADDING;
    const priceBottom = plotH - BOTTOM_PLOT_PADDING;
    const priceHeight = Math.max(40, priceBottom - priceTop);

    const lastIdx = candles.length - 1;

    const indexToX = (idx: number) =>
      plotW - (lastIdx - idx + rightOffset) * barSpacing;

    const xToIndex = (x: number) =>
      Math.round(lastIdx + rightOffset - (plotW - x) / barSpacing);

    const firstVisibleIdx = Math.max(
      0,
      Math.floor(lastIdx + rightOffset - plotW / barSpacing) - 2
    );
    const lastVisibleIdx = Math.min(
      lastIdx,
      Math.ceil(lastIdx + rightOffset) + 2
    );

    let minPrice = Infinity;
    let maxPrice = -Infinity;
    let maxVol = 0;

    for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
      const c = candles[i];
      if (!c) continue;
      if (c.low < minPrice) minPrice = c.low;
      if (c.high > maxPrice) maxPrice = c.high;
      if (c.volume > maxVol) maxVol = c.volume;
    }

    if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) {
      const refC = latestCandle;
      if (!refC) return;
      minPrice = refC.low;
      maxPrice = refC.high;
    }

    if (currentPrice > 0 && lastVisibleIdx >= lastIdx - 1) {
      if (currentPrice < minPrice) minPrice = currentPrice;
      if (currentPrice > maxPrice) maxPrice = currentPrice;
    }

    if (lastVisibleIdx >= lastIdx - 3 && currentPrice > 0) {
      const includeNearbyLevel = (lvl: number | null | undefined) => {
        if (!lvl || !Number.isFinite(lvl) || lvl <= 0) return;
        if (Math.abs(lvl - currentPrice) / currentPrice > 0.15) return;
        if (lvl < minPrice) minPrice = lvl;
        if (lvl > maxPrice) maxPrice = lvl;
      };

      if (activePairPosition) {
        includeNearbyLevel(
          activePairPosition.marketEntryPrice ?? activePairPosition.entryPrice
        );
        includeNearbyLevel(activePairPosition.takeProfit);
        includeNearbyLevel(activePairPosition.stopLoss);
      }

      for (const order of pairLimitOrders) {
        includeNearbyLevel(order.limitPrice);
        if (selectedLimitOrderId === order.id) {
          includeNearbyLevel(order.takeProfit);
          includeNearbyLevel(order.stopLoss);
        }
      }
    }

    let domainMin: number;
    let domainMax: number;

    if (manualYRange) {
      domainMin = manualYRange.min;
      domainMax = manualYRange.max;
    } else {
      const rawRange = Math.max(
        maxPrice - minPrice,
        Math.max(currentPrice, 1) * 0.001
      );
      const padRange = rawRange * 0.14;
      domainMin = minPrice - padRange;
      domainMax = maxPrice + padRange;
    }

    const domainSpan = Math.max(1e-8, domainMax - domainMin);
    renderedYRangeRef.current = { min: domainMin, max: domainMax };

    const priceToY = (p: number) =>
      priceTop + ((domainMax - p) / domainSpan) * priceHeight;
    const yToPrice = (y: number) =>
      domainMax - ((y - priceTop) / priceHeight) * domainSpan;

    if (hoveredAxis === 'y' || dragRef.current.mode === 'scaleY') {
      ctx.fillStyle =
        dragRef.current.mode === 'scaleY'
          ? 'rgba(16, 185, 129, 0.09)'
          : 'rgba(148, 163, 184, 0.06)';
      ctx.fillRect(plotW + 1, 0, RIGHT_AXIS_WIDTH - 1, plotH);
    } else if (hoveredAxis === 'x' || dragRef.current.mode === 'scaleX') {
      ctx.fillStyle =
        dragRef.current.mode === 'scaleX'
          ? 'rgba(16, 185, 129, 0.09)'
          : 'rgba(148, 163, 184, 0.06)';
      ctx.fillRect(0, plotH + 1, plotW, BOTTOM_AXIS_HEIGHT - 1);
    }

    // 1. Horizontal Grid & Price Axis
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.075)';
    ctx.lineWidth = 1;

    const targetTicks = Math.max(4, Math.min(9, Math.floor(priceHeight / 58)));
    const priceTicks = computeNicePriceTicks(domainMin, domainMax, targetTicks);

    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const p of priceTicks) {
      const y = Math.round(priceToY(p)) + 0.5;
      if (y < 8 || y > plotH - 6) continue;

      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();

      ctx.fillStyle =
        hoveredAxis === 'y' || dragRef.current.mode === 'scaleY'
          ? '#CBD5E1'
          : '#64748B';
      ctx.fillText(formatPrice(p, pair), plotW + 8, y);
    }

    // Vertical Grid & Bottom Time Axis
    const isLongTf = timeframe === '1h' || timeframe === '4h' || timeframe === '1d';
    const minLabelGapPx = isLongTf ? 116 : 90;
    const rawStride = Math.max(1, Math.ceil(minLabelGapPx / barSpacing));
    const niceStrides = [1, 2, 5, 10, 15, 20, 30, 60, 120, 240, 480, 720, 1440];
    const candleStride =
      niceStrides.find((s) => s >= rawStride) ?? rawStride;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const tfMinutes = Math.max(1, Math.round(TIMEFRAME_MS[timeframe] / 60_000));

    for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
      const c = candles[i];
      if (!c) continue;
      const bucketIdx = Math.round(c.time / 60_000);
      if (Math.round(bucketIdx / tfMinutes) % candleStride !== 0) continue;

      const x = Math.round(indexToX(i)) + 0.5;
      if (x < 34 || x > plotW - 24) continue;

      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, plotH);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.fillText(
        formatChartTime(c.time, timeframe),
        x,
        plotH + BOTTOM_AXIS_HEIGHT / 2
      );
    }

    // Clip plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();

    // 1b. Subtle Start Date vertical hairline
    if (autoStartTime !== null) {
      const startIdx = findCandleIndexForTime(candles, autoStartTime);
      if (startIdx >= 0) {
        const sx = Math.round(indexToX(startIdx)) + 0.5;
        if (sx >= 2 && sx <= plotW - 2) {
          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([4, 4]);
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, plotH);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '600 9.5px "IBM Plex Mono", monospace';
          const label = 'Start';
          const tw = ctx.measureText(label).width + 10;
          const tx = clamp(sx - tw / 2, 4, plotW - tw - 4);
          ctx.fillStyle = 'rgba(14, 19, 30, 0.9)';
          ctx.fillRect(tx, 6, tw, 17);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
          ctx.strokeRect(tx + 0.5, 6.5, tw - 1, 16);
          ctx.fillStyle = '#7DD3FC';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, tx + tw / 2, 15);
          ctx.restore();
        }
      }
    }

    // 2. Volume Histogram
    const volHeightMax = plotH * 0.14;
    const barW = Math.max(1, Math.min(160, barSpacing * 0.7));

    if (maxVol > 0) {
      for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
        const c = candles[i];
        if (!c) continue;
        const x = indexToX(i);
        const h = Math.max(1, (c.volume / maxVol) * volHeightMax);
        const isUp = c.close >= c.open;
        ctx.fillStyle = isUp
          ? 'rgba(16, 185, 129, 0.13)'
          : 'rgba(239, 68, 68, 0.13)';
        ctx.fillRect(x - barW / 2, plotH - h, barW, h);
      }
    }

    // 2b. Strategy-Specific Chart Analysis Overlay
    if (showSmc && strategyOverlay) {
      const activeSmc = strategyOverlay.smc;
      const isAdaptive = strategyOverlay.strategyId === 'regime_adaptive';
      const isAdaptiveTrending =
        isAdaptive && strategyOverlay.currentRegime === 'TRENDING';
      const isAdaptiveRanging =
        isAdaptive && strategyOverlay.currentRegime === 'RANGING';

      const drawCurve = (
        series: number[],
        strokeStyle: string,
        lineWidth = 1.25,
        dash: number[] = [],
        rightLabel?: string
      ) => {
        if (series.length !== candles.length) return;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash(dash);
        let started = false;
        let lastX = 0;
        let lastY = 0;
        for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
          const val = series[i];
          if (!(val > 0) || !Number.isFinite(val)) continue;
          const x = indexToX(i);
          const y = priceToY(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
          lastX = x;
          lastY = y;
        }
        if (started) {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.stroke();
          ctx.setLineDash([]);
          if (rightLabel && lastY > 12 && lastY < plotH - 12) {
            ctx.font = '600 9px "IBM Plex Mono", monospace';
            ctx.fillStyle = strokeStyle;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const lx = Math.min(plotW - 52, lastX + 6);
            ctx.fillText(rightLabel, Math.max(6, lx), lastY);
          }
        }
        ctx.restore();
      };

      const drawBandFill = (
        upper: number[],
        lower: number[],
        fillStyle: string
      ) => {
        if (upper.length !== candles.length || lower.length !== candles.length) {
          return;
        }
        const ptsUpper: Array<[number, number]> = [];
        const ptsLower: Array<[number, number]> = [];
        for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
          const u = upper[i];
          const l = lower[i];
          if (!(u > 0) || !(l > 0)) continue;
          const x = indexToX(i);
          ptsUpper.push([x, priceToY(u)]);
          ptsLower.push([x, priceToY(l)]);
        }
        if (ptsUpper.length < 2) return;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(ptsUpper[0][0], ptsUpper[0][1]);
        for (let i = 1; i < ptsUpper.length; i++) {
          ctx.lineTo(ptsUpper[i][0], ptsUpper[i][1]);
        }
        for (let i = ptsLower.length - 1; i >= 0; i--) {
          ctx.lineTo(ptsLower[i][0], ptsLower[i][1]);
        }
        ctx.closePath();
        ctx.fillStyle = fillStyle;
        ctx.fill();
        ctx.restore();
      };

      // --- A. Regime-Adaptive bottom regime strip (3px visual band) ---
      if (isAdaptive && strategyOverlay.adx.length === candles.length) {
        const segW = Math.max(1.5, barSpacing);
        for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
          const x = indexToX(i);
          const trendingBar =
            strategyOverlay.adx[i] >= strategyOverlay.adxThreshold;
          ctx.fillStyle = trendingBar
            ? 'rgba(56, 189, 248, 0.55)'
            : 'rgba(167, 139, 250, 0.5)';
          ctx.fillRect(x - segW / 2, plotH - 3, segW + 0.5, 3);
        }
      }

      // --- B. Trend Momentum Breakout: 20-bar Donchian Channel + EMA 20/50 Ribbon ---
      if (strategyOverlay.strategyId === 'trend_breakout') {
        drawBandFill(
          strategyOverlay.donchianHigh,
          strategyOverlay.donchianLow,
          'rgba(56, 189, 248, 0.045)'
        );
        drawCurve(
          strategyOverlay.donchianHigh,
          'rgba(52, 211, 153, 0.72)',
          1.2,
          [4, 3],
          'DC High'
        );
        drawCurve(
          strategyOverlay.donchianLow,
          'rgba(251, 113, 133, 0.72)',
          1.2,
          [4, 3],
          'DC Low'
        );

        // Directional EMA 20 / EMA 50 ribbon fill
        if (
          strategyOverlay.ema20.length === candles.length &&
          strategyOverlay.ema50.length === candles.length
        ) {
          for (let i = firstVisibleIdx; i < lastVisibleIdx; i++) {
            const e20a = strategyOverlay.ema20[i];
            const e50a = strategyOverlay.ema50[i];
            const e20b = strategyOverlay.ema20[i + 1];
            const e50b = strategyOverlay.ema50[i + 1];
            if (!(e20a > 0) || !(e50a > 0) || !(e20b > 0) || !(e50b > 0)) continue;
            const x1 = indexToX(i);
            const x2 = indexToX(i + 1);
            const bull = (e20a + e20b) >= (e50a + e50b);
            ctx.beginPath();
            ctx.moveTo(x1, priceToY(e20a));
            ctx.lineTo(x2, priceToY(e20b));
            ctx.lineTo(x2, priceToY(e50b));
            ctx.lineTo(x1, priceToY(e50a));
            ctx.closePath();
            ctx.fillStyle = bull
              ? 'rgba(16, 185, 129, 0.09)'
              : 'rgba(244, 63, 94, 0.09)';
            ctx.fill();
          }
        }
        drawCurve(
          strategyOverlay.ema50,
          'rgba(56, 189, 248, 0.82)',
          1.5,
          [],
          'EMA 50'
        );
        if (!showEma) {
          drawCurve(
            strategyOverlay.ema20,
            'rgba(245, 158, 11, 0.78)',
            1.35,
            [],
            'EMA 20'
          );
        }
      }

      // --- C. Range Mean Reversion & Adaptive Range Mode: Bollinger Bands (20, 2σ) ---
      if (
        strategyOverlay.strategyId === 'mean_reversion' ||
        isAdaptiveRanging ||
        isAdaptiveTrending
      ) {
        const faint = isAdaptiveTrending;
        drawBandFill(
          strategyOverlay.bbUpper,
          strategyOverlay.bbLower,
          faint ? 'rgba(167, 139, 250, 0.025)' : 'rgba(167, 139, 250, 0.07)'
        );
        drawCurve(
          strategyOverlay.bbUpper,
          faint ? 'rgba(251, 113, 133, 0.25)' : 'rgba(251, 113, 133, 0.72)',
          faint ? 1 : 1.3,
          faint ? [3, 4] : [],
          faint ? undefined : 'BB Upper'
        );
        drawCurve(
          strategyOverlay.bbMid,
          faint ? 'rgba(148, 163, 184, 0.22)' : 'rgba(167, 139, 250, 0.72)',
          1.15,
          [4, 4],
          faint ? undefined : 'Mean'
        );
        drawCurve(
          strategyOverlay.bbLower,
          faint ? 'rgba(52, 211, 153, 0.25)' : 'rgba(52, 211, 153, 0.72)',
          faint ? 1 : 1.3,
          faint ? [3, 4] : [],
          faint ? undefined : 'BB Lower'
        );
      }

      // --- D. HTF Trend Guide EMA 50 for SMC+ML & Adaptive Trending ---
      if (
        strategyOverlay.strategyId === 'smc_ml_v2' ||
        isAdaptiveTrending
      ) {
        drawCurve(
          strategyOverlay.ema50,
          'rgba(129, 140, 248, 0.72)',
          1.35,
          [5, 4],
          'EMA 50'
        );
      }

      // --- E. SMC Zones, Structure, Equilibrium & Sweeps ---
      const drawFullSmc =
        activeSmc &&
        (strategyOverlay.strategyId === 'smc_ml_v2' ||
          strategyOverlay.strategyId === 'smc_sniper' ||
          isAdaptiveTrending);

      if (drawFullSmc && activeSmc) {
        // Subtle Equilibrium 50% horizontal guide (Discount vs Premium boundary)
        if (activeSmc.equilibrium > 0) {
          const eqY = Math.round(priceToY(activeSmc.equilibrium)) + 0.5;
          if (eqY > 14 && eqY < plotH - 14) {
            ctx.save();
            ctx.beginPath();
            ctx.setLineDash([2, 4]);
            ctx.moveTo(0, eqY);
            ctx.lineTo(plotW, eqY);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.font = '600 9px "IBM Plex Mono", monospace';
            ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'bottom';
            ctx.fillText('EQ 50%', plotW - 8, eqY - 3);
            ctx.restore();
          }
        }

        for (const ob of activeSmc.orderBlocks) {
          const idx = findCandleIndexForTime(candles, ob.startTime);
          if (idx === -1) continue;
          const startX = Math.max(0, indexToX(idx));
          if (startX > plotW) continue;
          const topY = priceToY(ob.high);
          const botY = priceToY(ob.low);
          const rectH = Math.max(3, botY - topY);
          if (botY < 0 || topY > plotH) continue;

          const isBull = ob.direction === 'BULLISH';
          ctx.save();
          ctx.fillStyle = isBull
            ? 'rgba(16, 185, 129, 0.11)'
            : 'rgba(244, 63, 94, 0.11)';
          ctx.fillRect(startX, topY, plotW - startX, rectH);

          ctx.strokeStyle = isBull
            ? 'rgba(16, 185, 129, 0.34)'
            : 'rgba(244, 63, 94, 0.34)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(startX, Math.round(topY) + 0.5);
          ctx.lineTo(plotW, Math.round(topY) + 0.5);
          ctx.moveTo(startX, Math.round(botY) + 0.5);
          ctx.lineTo(plotW, Math.round(botY) + 0.5);
          ctx.stroke();

          ctx.font = '600 9.5px "IBM Plex Mono", monospace';
          ctx.fillStyle = isBull
            ? 'rgba(52, 211, 153, 0.85)'
            : 'rgba(251, 113, 133, 0.85)';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            isBull ? 'Bull OB' : 'Bear OB',
            plotW - 8,
            topY + rectH / 2
          );
          ctx.restore();
        }

        for (const fvg of activeSmc.fairValueGaps) {
          const idx = findCandleIndexForTime(candles, fvg.startTime);
          if (idx === -1) continue;
          const startX = Math.max(0, indexToX(idx));
          if (startX > plotW) continue;
          const topY = priceToY(fvg.high);
          const botY = priceToY(fvg.low);
          const rectH = Math.max(2, botY - topY);
          if (botY < 0 || topY > plotH) continue;

          const isBull = fvg.direction === 'BULLISH';
          ctx.save();
          ctx.fillStyle = isBull
            ? 'rgba(56, 189, 248, 0.085)'
            : 'rgba(251, 191, 36, 0.085)';
          ctx.fillRect(startX, topY, plotW - startX, rectH);

          ctx.font = '600 9px "IBM Plex Mono", monospace';
          ctx.fillStyle = isBull
            ? 'rgba(56, 189, 248, 0.78)'
            : 'rgba(251, 191, 36, 0.78)';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          if (plotW - startX > 42) {
            ctx.fillText('FVG', startX + 5, topY + rectH / 2);
          }
          ctx.restore();
        }

        for (const ev of activeSmc.structureEvents) {
          // In SMC Sniper mode, focus structure lines on CHoCH reversals + latest BOS
          if (
            strategyOverlay.strategyId === 'smc_sniper' &&
            ev.type !== 'CHOCH'
          ) {
            continue;
          }
          const idx1 = findCandleIndexForTime(candles, ev.fromTime);
          const idx2 = findCandleIndexForTime(candles, ev.toTime);
          if (idx1 === -1 || idx2 === -1) continue;
          const x1 = indexToX(idx1);
          const x2 = indexToX(idx2);
          if (x2 < 0 || x1 > plotW) continue;
          const y = Math.round(priceToY(ev.price)) + 0.5;
          if (y < 6 || y > plotH - 6) continue;

          const isBull = ev.direction === 'BULLISH';
          const color =
            ev.type === 'CHOCH'
              ? isBull
                ? 'rgba(56, 189, 248, 0.85)'
                : 'rgba(251, 146, 60, 0.85)'
              : isBull
                ? 'rgba(52, 211, 153, 0.78)'
                : 'rgba(248, 113, 113, 0.78)';

          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([3, 3]);
          ctx.moveTo(Math.max(0, x1), y);
          ctx.lineTo(Math.min(plotW, x2), y);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.setLineDash([]);

          const midX = clamp(
            (Math.max(0, x1) + Math.min(plotW, x2)) / 2,
            24,
            plotW - 24
          );
          ctx.font = '600 9px "IBM Plex Mono", monospace';
          ctx.fillStyle = color;
          ctx.textAlign = 'center';
          ctx.textBaseline = isBull ? 'bottom' : 'top';
          ctx.fillText(
            ev.type === 'CHOCH' ? 'CHoCH' : 'BOS',
            midX,
            isBull ? y - 3 : y + 3
          );
          ctx.restore();
        }
      }

      // Liquidity Sweeps (Shown for SMC+ML, emphasized with extended sweep rays in Sniper, and subtle in Mean Reversion/Adaptive)
      if (activeSmc && strategyOverlay.strategyId !== 'trend_breakout') {
        const isSniper = strategyOverlay.strategyId === 'smc_sniper';
        for (const sw of activeSmc.liquiditySweeps) {
          const idx = findCandleIndexForTime(candles, sw.time);
          if (idx === -1) continue;
          const sx = indexToX(idx);
          if (sx < 0 || sx > plotW) continue;
          const sy = priceToY(sw.price);
          if (sy < 10 || sy > plotH - 10) continue;

          const isSsl = sw.side === 'SSL';
          ctx.save();
          if (isSniper) {
            // Extended horizontal liquidity sweep ray for Sniper stop-hunt visibility
            const ry = Math.round(sy) + 0.5;
            ctx.beginPath();
            ctx.setLineDash([2, 3]);
            ctx.moveTo(sx, ry);
            ctx.lineTo(Math.min(plotW, sx + 140), ry);
            ctx.strokeStyle = isSsl
              ? 'rgba(52, 211, 153, 0.52)'
              : 'rgba(248, 113, 113, 0.52)';
            ctx.lineWidth = 1.1;
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.fillStyle = isSsl
            ? 'rgba(52, 211, 153, 0.92)'
            : 'rgba(248, 113, 113, 0.92)';
          ctx.font = isSniper
            ? '700 9.5px "IBM Plex Mono", monospace'
            : '700 9px "IBM Plex Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = isSsl ? 'top' : 'bottom';
          ctx.fillText(isSsl ? '▲ SSL' : '▼ BSL', sx, isSsl ? sy + 5 : sy - 5);
          ctx.restore();
        }
      }

      // --- F. Strategy-Specific Signal Markers (Breakout ▲BRK/▼BRK, Mean Reversion ▲OS/▼OB) ---
      if (strategyOverlay.markers.length > 0) {
        for (const mk of strategyOverlay.markers) {
          const mx = indexToX(mk.index);
          if (mx < 8 || mx > plotW - 8) continue;
          const my = priceToY(mk.price);
          if (my < 14 || my > plotH - 14) continue;
          const isBull = mk.side === 'BULL';
          ctx.save();
          ctx.font = '700 9.5px "IBM Plex Mono", monospace';
          ctx.fillStyle = isBull
            ? 'rgba(52, 211, 153, 0.95)'
            : 'rgba(251, 113, 133, 0.95)';
          ctx.textAlign = 'center';
          ctx.textBaseline = isBull ? 'top' : 'bottom';
          ctx.fillText(mk.label, mx, isBull ? my + 6 : my - 6);
          ctx.restore();
        }
      }
    }

    // 3a. Closed Trade History Shaded Boxes (behind candlesticks)
    const computedTradeBoxes: Array<{
      trade: ClosedTrade;
      left: number;
      right: number;
      top: number;
      bottom: number;
      isProfit: boolean;
      isSelected: boolean;
    }> = [];

    if (showHistory && pairClosedTrades.length > 0) {
      for (const tr of pairClosedTrades) {
        const idx1 = findCandleIndexForTime(candles, tr.entryTime);
        const idx2 = findCandleIndexForTime(candles, tr.exitTime);
        if (idx1 === -1 && idx2 === -1) continue;

        const safeIdx1 = idx1 >= 0 ? idx1 : 0;
        const safeIdx2 = idx2 >= 0 ? idx2 : safeIdx1;

        const rawX1 = indexToX(safeIdx1);
        const rawX2 = indexToX(safeIdx2);
        const chartEntryPrice = tr.marketEntryPrice ?? tr.entryPrice;
        const chartExitPrice = tr.marketExitPrice ?? tr.exitPrice;
        const entryY = priceToY(chartEntryPrice);
        const exitY = priceToY(chartExitPrice);

        let left: number;
        let right: number;
        if (safeIdx1 === safeIdx2) {
          const halfW = Math.max(barSpacing * 0.48, 6);
          left = rawX1 - halfW;
          right = rawX1 + halfW;
        } else {
          left = Math.min(rawX1, rawX2);
          right = Math.max(rawX1, rawX2);
          if (right - left < 8) {
            const mid = (left + right) / 2;
            left = mid - 4;
            right = mid + 4;
          }
        }

        if (right < -20 || left > plotW + 20) continue;

        let top = Math.min(entryY, exitY);
        let bottom = Math.max(entryY, exitY);
        if (bottom - top < 4) {
          const midY = (top + bottom) / 2;
          top = midY - 2;
          bottom = midY + 2;
        }

        const isProfit = tr.pnl >= 0;
        const isSelected =
          selectedTradeId === tr.id || hoveredTrade?.trade.id === tr.id;

        computedTradeBoxes.push({
          trade: tr,
          left,
          right,
          top,
          bottom,
          isProfit,
          isSelected,
        });

        const visLeft = Math.max(0, left);
        const visRight = Math.min(plotW, right);
        const visW = Math.max(0, visRight - visLeft);
        const boxH = bottom - top;

        if (visW > 0 && boxH > 0) {
          ctx.fillStyle = isProfit
            ? isSelected
              ? 'rgba(16, 185, 129, 0.28)'
              : 'rgba(16, 185, 129, 0.16)'
            : isSelected
              ? 'rgba(239, 68, 68, 0.28)'
              : 'rgba(239, 68, 68, 0.16)';
          ctx.fillRect(visLeft, top, visW, boxH);
        }
      }
    }

    // 3b. Active Open Position Shaded P&L Zone
    if (activePairPosition) {
      const openChartEntry =
        activePairPosition.marketEntryPrice ?? activePairPosition.entryPrice;
      const entryY = priceToY(openChartEntry);
      const currY = priceToY(currentPrice);
      const entryIdx = findCandleIndexForTime(
        candles,
        activePairPosition.entryTime
      );
      const bandStartX = entryIdx >= 0 ? Math.max(0, indexToX(entryIdx)) : 0;

      const { pnl } = calculateUnrealizedPnl(activePairPosition, currentPrice);
      const inProfit = pnl >= 0;

      const topY = Math.min(entryY, currY);
      const bandH = Math.abs(currY - entryY);
      if (bandStartX < plotW) {
        ctx.fillStyle = inProfit
          ? 'rgba(16, 185, 129, 0.10)'
          : 'rgba(239, 68, 68, 0.10)';
        ctx.fillRect(bandStartX, topY, plotW - bandStartX, bandH);
      }
    }

    // 4. EMA 20 Curve
    if (showEma) {
      ctx.beginPath();
      let started = false;
      for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
        const val = ema20[i];
        if (val === null || val === undefined) continue;
        const x = indexToX(i);
        const y = priceToY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 5. Real OHLC Candlesticks
    const bodyW = Math.max(1, Math.min(160, barSpacing * 0.72));
    const wickW = barSpacing >= 32 ? 2 : barSpacing >= 8 ? 1.25 : 1;

    for (let i = firstVisibleIdx; i <= lastVisibleIdx; i++) {
      const c = candles[i];
      if (!c) continue;
      const x = indexToX(i);
      const openY = priceToY(c.open);
      const closeY = priceToY(c.close);
      const highY = priceToY(c.high);
      const lowY = priceToY(c.low);
      const isUp = c.close >= c.open;
      const color = isUp ? '#10B981' : '#EF4444';

      ctx.strokeStyle = color;
      ctx.lineWidth = wickW;
      ctx.beginPath();
      const crispX = Math.round(x) + 0.5;
      ctx.moveTo(crispX, highY);
      ctx.lineTo(crispX, lowY);
      ctx.stroke();

      const bodyTop = Math.min(openY, closeY);
      const bodyH = Math.max(1.25, Math.abs(closeY - openY));
      ctx.fillStyle = color;
      ctx.fillRect(x - bodyW / 2, bodyTop, bodyW, bodyH);
    }

    // 6. Closed Trade History Labels & Hit Targets
    const nextHitTargets: Array<{
      trade: ClosedTrade;
      left: number;
      top: number;
      right: number;
      bottom: number;
    }> = [];

    if (showHistory && computedTradeBoxes.length > 0) {
      const orderedBoxes = [...computedTradeBoxes].sort(
        (a, b) => Number(a.isSelected) - Number(b.isSelected)
      );

      for (const box of orderedBoxes) {
        const { trade: tr, left, right, top, bottom, isProfit, isSelected } = box;
        nextHitTargets.push({ trade: tr, left, top, right, bottom });

        const boxW = right - left;
        const boxH = bottom - top;
        const accentColor = isProfit ? '#10B981' : '#EF4444';

        const showLabel = isSelected || (boxW >= 46 && boxH >= 14);
        if (showLabel) {
          ctx.save();
          const dirPrefix = tr.side === 'LONG' ? 'L' : 'S';
          const pnlShort = `${tr.pnl >= 0 ? '+' : '-'}$${Math.abs(tr.pnl).toFixed(
            Math.abs(tr.pnl) >= 100 ? 0 : 2
          )}`;
          const showPct = isSelected || boxW >= 108;
          const labelText = showPct
            ? `${dirPrefix} ${pnlShort} (${formatPercent(tr.pnlPercent)})`
            : `${dirPrefix} ${pnlShort}`;

          ctx.font = '600 10px "IBM Plex Mono", monospace';
          const textW = ctx.measureText(labelText).width;
          const pillW = textW + 10;
          const pillH = 17;

          const fitsInside = boxW >= pillW + 6 && boxH >= pillH + 6;
          const labelX = fitsInside
            ? clamp(left + 5, 4, plotW - pillW - 4)
            : clamp((left + right) / 2 - pillW / 2, 4, plotW - pillW - 4);
          const labelY = fitsInside
            ? top + 3
            : top - pillH - 4 >= 4
              ? top - pillH - 4
              : Math.min(plotH - pillH - 4, bottom + 4);

          ctx.fillStyle = isSelected
            ? 'rgba(15, 23, 42, 0.96)'
            : 'rgba(11, 15, 23, 0.84)';
          ctx.fillRect(labelX, labelY, pillW, pillH);
          ctx.strokeStyle = isSelected
            ? accentColor
            : isProfit
              ? 'rgba(16, 185, 129, 0.5)'
              : 'rgba(239, 68, 68, 0.5)';
          ctx.lineWidth = 1;
          ctx.strokeRect(labelX + 0.5, labelY + 0.5, pillW - 1, pillH - 1);

          ctx.fillStyle = isProfit ? '#34D399' : '#F87171';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(labelText, labelX + pillW / 2, labelY + pillH / 2 + 0.5);
          ctx.restore();
        }
      }
    }
    tradeHitTargetsRef.current = nextHitTargets;

    // 7. Auto Open Position Lines (Anchored from entry candle forward)
    if (activePairPosition) {
      const openChartEntry =
        activePairPosition.marketEntryPrice ?? activePairPosition.entryPrice;
      const entryY = priceToY(openChartEntry);
      const isLong = activePairPosition.side === 'LONG';
      const sideColor = isLong ? '#10B981' : '#EF4444';
      const { pnl, pnlPercent } = calculateUnrealizedPnl(
        activePairPosition,
        currentPrice
      );
      const inProfit = pnl >= 0;

      const entryIdx = findCandleIndexForTime(
        candles,
        activePairPosition.entryTime
      );
      const rawEntryX = entryIdx >= 0 ? indexToX(entryIdx) : 0;
      const posLineStartX =
        entryIdx >= 0 ? clamp(rawEntryX, 0, Math.max(0, plotW - 210)) : 0;

      if (entryY >= -20 && entryY <= plotH + 20) {
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([6, 4]);
        ctx.moveTo(posLineStartX, Math.round(entryY) + 0.5);
        ctx.lineTo(plotW, Math.round(entryY) + 0.5);
        ctx.strokeStyle = sideColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }

      if (entryIdx >= 0) {
        const ex = rawEntryX;
        if (ex >= -12 && ex <= plotW + 12 && entryY >= -12 && entryY <= plotH + 12) {
          const tri = 7.5;
          ctx.save();
          ctx.beginPath();
          if (isLong) {
            ctx.moveTo(ex, entryY - tri);
            ctx.lineTo(ex - tri * 0.88, entryY + tri * 0.8);
            ctx.lineTo(ex + tri * 0.88, entryY + tri * 0.8);
          } else {
            ctx.moveTo(ex, entryY + tri);
            ctx.lineTo(ex - tri * 0.88, entryY - tri * 0.8);
            ctx.lineTo(ex + tri * 0.88, entryY - tri * 0.8);
          }
          ctx.closePath();
          ctx.fillStyle = sideColor;
          ctx.fill();
          ctx.lineWidth = 1.75;
          ctx.strokeStyle = '#0B0F17';
          ctx.stroke();
          ctx.restore();
        }
      }

      const dirLabel = isLong ? '▲ LONG' : '▼ SHORT';
      const pnlStr = `${formatCurrency(pnl, true)} (${formatPercent(pnlPercent)})`;
      ctx.font = '600 10.5px "IBM Plex Mono", monospace';
      const leftW = ctx.measureText(dirLabel).width + 12;
      const rightW = ctx.measureText(pnlStr).width + 12;
      const boxH = 21;
      const clampedY = clamp(entryY - boxH / 2, 8, plotH - boxH - 8);
      const boxX = clamp(
        posLineStartX,
        10,
        Math.max(10, plotW - leftW - rightW - 10)
      );

      ctx.fillStyle = sideColor;
      ctx.fillRect(boxX, clampedY, leftW, boxH);
      ctx.fillStyle = '#05080F';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(dirLabel, boxX + leftW / 2, clampedY + boxH / 2 + 0.5);

      ctx.fillStyle = '#0F172A';
      ctx.fillRect(boxX + leftW, clampedY, rightW, boxH);
      ctx.strokeStyle = inProfit ? '#10B981' : '#EF4444';
      ctx.lineWidth = 1;
      ctx.strokeRect(boxX + leftW + 0.5, clampedY + 0.5, rightW - 1, boxH - 1);
      ctx.fillStyle = inProfit ? '#34D399' : '#F87171';
      ctx.fillText(pnlStr, boxX + leftW + rightW / 2, clampedY + boxH / 2 + 0.5);

      const drawReadOnlyTpSl = (
        priceVal: number | null | undefined,
        label: 'TP' | 'SL',
        color: string,
        bgFill: string
      ) => {
        if (!priceVal || !Number.isFinite(priceVal)) return;
        const y = priceToY(priceVal);
        if (y < -12 || y > plotH + 12) return;

        const proj = calculateUnrealizedPnl(activePairPosition, priceVal);
        const tagText = `${label} ${formatPrice(priceVal, pair)} (${formatCurrency(
          proj.pnl,
          true
        )})`;

        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([5, 4]);
        ctx.moveTo(posLineStartX, Math.round(y) + 0.5);
        ctx.lineTo(plotW, Math.round(y) + 0.5);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '600 10px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(tagText).width + 12;
        const th = 19;
        const ty = clamp(y - th / 2, 4, plotH - th - 4);
        const tx = plotW - tw - 8;
        ctx.fillStyle = bgFill;
        ctx.fillRect(tx, ty, tw, th);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(tx + 0.5, ty + 0.5, tw - 1, th - 1);
        ctx.fillStyle = label === 'TP' ? '#34D399' : '#FCA5A5';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagText, tx + tw / 2, ty + th / 2 + 0.5);
        ctx.restore();
      };

      drawReadOnlyTpSl(activePairPosition.takeProfit, 'TP', '#10B981', '#07221B');
      drawReadOnlyTpSl(activePairPosition.stopLoss, 'SL', '#EF4444', '#281014');
    }

    // 7b. Pending Auto Limit Orders (cleanly anchored on right side; click Limit tag to reveal L-TP / L-SL)
    const nextLimitTags: LimitTagHitTarget[] = [];
    const pendingLineStartX = clamp(
      indexToX(lastIdx) - 16,
      0,
      Math.max(0, plotW - 190)
    );

    const drawLimitLine = (
      priceVal: number | null | undefined,
      label: string,
      color: string,
      bgFill: string,
      dash: number[],
      orderIdForClick?: string
    ) => {
      if (!priceVal || !Number.isFinite(priceVal)) return;
      const py = priceToY(priceVal);
      if (py < -12 || py > plotH + 12) return;

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash(dash);
      ctx.moveTo(pendingLineStartX, Math.round(py) + 0.5);
      ctx.lineTo(plotW, Math.round(py) + 0.5);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.setLineDash([]);

      const tagText = `${label} ${formatPrice(priceVal, pair)}`;
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(tagText).width + 12;
      const th = 19;
      const ty = clamp(py - th / 2, 4, plotH - th - 4);
      const tx = plotW - tw - 8;
      ctx.fillStyle = bgFill;
      ctx.fillRect(tx, ty, tw, th);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(tx + 0.5, ty + 0.5, tw - 1, th - 1);
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tagText, tx + tw / 2, ty + th / 2 + 0.5);
      ctx.restore();

      if (orderIdForClick) {
        nextLimitTags.push({
          orderId: orderIdForClick,
          left: tx,
          right: tx + tw,
          top: ty,
          bottom: ty + th,
        });
      }
    };

    for (const order of pairLimitOrders) {
      const isLong = order.side === 'LONG';
      const isExpanded = selectedLimitOrderId === order.id;
      const hasBrackets = Boolean(order.takeProfit || order.stopLoss);

      drawLimitLine(
        order.limitPrice,
        `${isLong ? 'LIMIT ▲' : 'LIMIT ▼'}${
          hasBrackets && !isExpanded ? ' · TP/SL' : ''
        }`,
        isExpanded ? '#F59E0B' : 'rgba(245, 158, 11, 0.85)',
        '#1E1B12',
        [5, 4],
        order.id
      );

      if (isExpanded) {
        drawLimitLine(
          order.takeProfit,
          'L-TP',
          'rgba(16, 185, 129, 0.9)',
          'rgba(7, 34, 27, 0.94)',
          [3, 4]
        );
        drawLimitLine(
          order.stopLoss,
          'L-SL',
          'rgba(239, 68, 68, 0.9)',
          'rgba(40, 16, 20, 0.94)',
          [3, 4]
        );
      }
    }
    limitTagTargetsRef.current = nextLimitTags;

    // 8. Live Current Market Price Dotted Line
    const liveY = priceToY(currentPrice);
    const liveIsUp = latestCandle ? currentPrice >= latestCandle.open : true;
    const liveColor = liveIsUp ? '#10B981' : '#EF4444';

    if (liveY >= -10 && liveY <= plotH + 10) {
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([2, 3]);
      ctx.moveTo(0, Math.round(liveY) + 0.5);
      ctx.lineTo(plotW, Math.round(liveY) + 0.5);
      ctx.strokeStyle = liveIsUp
        ? 'rgba(16, 185, 129, 0.7)'
        : 'rgba(239, 68, 68, 0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // 9. Crosshair
    if (
      pointer &&
      dragRef.current.mode === 'none' &&
      pointer.x >= 0 &&
      pointer.x <= plotW &&
      pointer.y >= 0 &&
      pointer.y <= plotH
    ) {
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
      ctx.lineWidth = 1;

      const hoverIdx = xToIndex(pointer.x);
      const snapX =
        hoverIdx >= 0 && hoverIdx <= lastIdx
          ? Math.round(indexToX(hoverIdx)) + 0.5
          : Math.round(pointer.x) + 0.5;

      ctx.moveTo(snapX, 0);
      ctx.lineTo(snapX, plotH);
      ctx.moveTo(0, Math.round(pointer.y) + 0.5);
      ctx.lineTo(plotW, Math.round(pointer.y) + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // End plot clip

    // Axis hairlines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, plotH);
    ctx.moveTo(0, plotH + 0.5);
    ctx.lineTo(width, plotH + 0.5);
    ctx.stroke();

    const drawRightAxisTag = (
      priceVal: number | null | undefined,
      bg: string,
      border: string,
      textColor: string
    ) => {
      if (!priceVal || !Number.isFinite(priceVal)) return;
      const y = priceToY(priceVal);
      if (y < 0 || y > plotH) return;
      const tagH = 19;
      const clampedY = clamp(y - tagH / 2, 2, plotH - tagH - 2);
      ctx.fillStyle = bg;
      ctx.fillRect(plotW + 1, clampedY, RIGHT_AXIS_WIDTH - 2, tagH);
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.strokeRect(
        plotW + 1.5,
        clampedY + 0.5,
        RIGHT_AXIS_WIDTH - 3,
        tagH - 1
      );
      ctx.fillStyle = textColor;
      ctx.font = '600 10.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatPrice(priceVal, pair),
        plotW + 7,
        clampedY + tagH / 2 + 0.5
      );
    };

    if (activePairPosition) {
      const openChartEntry =
        activePairPosition.marketEntryPrice ?? activePairPosition.entryPrice;
      drawRightAxisTag(
        openChartEntry,
        activePairPosition.side === 'LONG' ? '#064E3B' : '#7F1D1D',
        activePairPosition.side === 'LONG' ? '#10B981' : '#EF4444',
        '#F8FAFC'
      );
      drawRightAxisTag(
        activePairPosition.takeProfit,
        '#064E3B',
        '#10B981',
        '#A7F3D0'
      );
      drawRightAxisTag(
        activePairPosition.stopLoss,
        '#7F1D1D',
        '#EF4444',
        '#FECACA'
      );
    }

    for (const order of pairLimitOrders) {
      const isExpanded = selectedLimitOrderId === order.id;
      drawRightAxisTag(
        order.limitPrice,
        '#451A03',
        isExpanded ? '#F8FAFC' : '#F59E0B',
        '#FDE68A'
      );
      if (isExpanded) {
        drawRightAxisTag(order.takeProfit, '#052E24', '#10B981', '#6EE7B7');
        drawRightAxisTag(order.stopLoss, '#450A0A', '#EF4444', '#FCA5A5');
      }
    }

    // Right-axis Live Price Tag
    if (liveY >= -4 && liveY <= plotH + 4) {
      const tagH = 21;
      const clampedY = clamp(liveY - tagH / 2, 2, plotH - tagH - 2);
      ctx.fillStyle = liveColor;
      ctx.fillRect(plotW + 1, clampedY, RIGHT_AXIS_WIDTH - 2, tagH);
      ctx.fillStyle = '#05080F';
      ctx.font = '700 11px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatPrice(currentPrice, pair),
        plotW + 7,
        clampedY + tagH / 2 + 0.5
      );
    }

    // Crosshair Price & Time Axis Labels
    if (
      pointer &&
      dragRef.current.mode === 'none' &&
      pointer.x >= 0 &&
      pointer.x <= plotW &&
      pointer.y >= 0 &&
      pointer.y <= plotH
    ) {
      const hoverPrice = yToPrice(pointer.y);
      const tagH = 20;
      const clampedY = clamp(pointer.y - tagH / 2, 2, plotH - tagH - 2);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(plotW + 1, clampedY, RIGHT_AXIS_WIDTH - 2, tagH);
      ctx.fillStyle = '#F1F5F9';
      ctx.font = '500 11px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatPrice(hoverPrice, pair),
        plotW + 7,
        clampedY + tagH / 2 + 0.5
      );

      const hoverIdx = xToIndex(pointer.x);
      if (hoverIdx >= 0 && hoverIdx <= lastIdx) {
        const c = candles[hoverIdx];
        const snapX = indexToX(hoverIdx);
        const timeStr = formatChartTime(c.time, timeframe);
        const tw = isLongTf ? 92 : 56;
        const tx = clamp(snapX - tw / 2, 2, plotW - tw - 2);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(tx, plotH + 4, tw, BOTTOM_AXIS_HEIGHT - 8);
        ctx.fillStyle = '#F1F5F9';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(timeStr, tx + tw / 2, plotH + BOTTOM_AXIS_HEIGHT / 2);
      }
    }
  }, [
    candles,
    size,
    barSpacing,
    rightOffset,
    manualYRange,
    pair,
    timeframe,
    autoStartTime,
    showHistory,
    showEma,
    showSmc,
    ema20,
    strategyOverlay,
    activePairPosition,
    pairLimitOrders,
    pairClosedTrades,
    selectedTradeId,
    selectedLimitOrderId,
    hoveredTrade,
    hoveredAxis,
    pointer,
    currentPrice,
    latestCandle,
  ]);

  const handlePointerDragMove = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const drag = dragRef.current;

      if (drag.mode === 'pan') {
        const dx = x - drag.startX;
        const dy = y - drag.startY;
        if (Math.hypot(dx, dy) > 3) drag.moved = true;

        const now = performance.now();
        const dt = Math.max(1, now - drag.lastTime);
        const stepDx = x - drag.lastX;
        const instantVel = -(stepDx / barSpacingRef.current) / dt;
        drag.velocityBarsPerMs = drag.velocityBarsPerMs * 0.55 + instantVel * 0.45;
        drag.lastX = x;
        drag.lastTime = now;

        const nextOffset = clampRightOffset(
          drag.startOffset - dx / barSpacingRef.current,
          barSpacingRef.current
        );
        setRightOffset(nextOffset);

        if (!drag.unlockedY && Math.abs(dy) > 8 && drag.startYRange) {
          drag.unlockedY = true;
        }
        if (drag.unlockedY && drag.startYRange) {
          const plotH = Math.max(100, sizeRef.current.height - BOTTOM_AXIS_HEIGHT);
          const priceHeight = Math.max(
            40,
            plotH - TOP_PADDING - BOTTOM_PLOT_PADDING
          );
          const span = drag.startYRange.max - drag.startYRange.min;
          const deltaPrice = (dy / priceHeight) * span;
          setManualYRange({
            min: drag.startYRange.min + deltaPrice,
            max: drag.startYRange.max + deltaPrice,
          });
        }
        setHoveredTrade(null);
      } else if (drag.mode === 'scaleY' && drag.startYRange) {
        const dy = y - drag.startY;
        if (Math.abs(dy) > 1) drag.moved = true;
        const factor = Math.exp(dy * 0.008);
        applyVerticalZoom(drag.startYRange, factor);
      } else if (drag.mode === 'scaleX') {
        const dx = x - drag.startX;
        if (Math.abs(dx) > 1) drag.moved = true;
        const factor = Math.exp(dx * 0.0075);
        const nextSpacing = clamp(
          drag.startBarSpacing * factor,
          MIN_BAR_SPACING,
          MAX_BAR_SPACING
        );
        setBarSpacing(nextSpacing);
      }
    },
    [clampRightOffset, applyVerticalZoom]
  );

  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    const prevMode = drag.mode;
    const wasMoved = drag.moved;
    const releaseVel = drag.velocityBarsPerMs;
    const clickX = drag.startX;
    const clickY = drag.startY;

    drag.mode = 'none';
    drag.moved = false;
    setHoveredAxis('none');
    setCursorStyle('crosshair');

    if (prevMode === 'pan' && wasMoved && Math.abs(releaseVel) > 0.015) {
      let velocity = releaseVel * 16;
      const step = () => {
        velocity *= 0.9;
        if (Math.abs(velocity) < 0.025) {
          inertiaRafRef.current = null;
          return;
        }
        const nextOffset = clampRightOffset(
          rightOffsetRef.current + velocity,
          barSpacingRef.current
        );
        if (Math.abs(nextOffset - rightOffsetRef.current) < 0.001) {
          inertiaRafRef.current = null;
          return;
        }
        setRightOffset(nextOffset);
        inertiaRafRef.current = window.requestAnimationFrame(step);
      };
      inertiaRafRef.current = window.requestAnimationFrame(step);
    }

    if (!wasMoved && prevMode === 'pan') {
      const hitLimit = limitTagTargetsRef.current.find(
        (tag) =>
          clickX >= tag.left - 4 &&
          clickX <= tag.right + 4 &&
          clickY >= tag.top - 4 &&
          clickY <= tag.bottom + 4
      );
      if (hitLimit) {
        setSelectedLimitOrderId((prev) =>
          prev === hitLimit.orderId ? null : hitLimit.orderId
        );
        return;
      }

      setSelectedLimitOrderId(null);
      if (hoveredTrade) {
        onSelectTrade(
          selectedTradeId === hoveredTrade.trade.id ? null : hoveredTrade.trade.id
        );
      } else if (selectedTradeId) {
        onSelectTrade(null);
      }
    }
  }, [clampRightOffset, hoveredTrade, onSelectTrade, selectedTradeId]);

  useEffect(() => {
    const onWinMouseMove = (e: MouseEvent) => {
      if (dragRef.current.mode === 'none') return;
      handlePointerDragMove(e.clientX, e.clientY);
    };
    const onWinMouseUp = () => {
      if (dragRef.current.mode === 'none') return;
      finishDrag();
    };
    window.addEventListener('mousemove', onWinMouseMove);
    window.addEventListener('mouseup', onWinMouseUp);
    return () => {
      window.removeEventListener('mousemove', onWinMouseMove);
      window.removeEventListener('mouseup', onWinMouseUp);
    };
  }, [handlePointerDragMove, finishDrag]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (candles.length === 0 || dragRef.current.mode !== 'none') return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const plotW = Math.max(100, size.width - RIGHT_AXIS_WIDTH);
    const plotH = Math.max(100, size.height - BOTTOM_AXIS_HEIGHT);

    if (x >= plotW - 6 && y < plotH) {
      setCursorStyle('ns-resize');
      setHoveredAxis('y');
      setPointer(null);
      setHoveredCandle(null);
      setHoveredTrade(null);
      return;
    }
    if (y >= plotH - 4 && x < plotW) {
      setCursorStyle('ew-resize');
      setHoveredAxis('x');
      setPointer(null);
      setHoveredCandle(null);
      setHoveredTrade(null);
      return;
    }

    if (hoveredAxis !== 'none') setHoveredAxis('none');
    setPointer({ x, y });

    const lastIdx = candles.length - 1;
    const idx = Math.round(lastIdx + rightOffset - (plotW - x) / barSpacing);
    if (idx >= 0 && idx <= lastIdx && x <= plotW) {
      setHoveredCandle(candles[idx]);
    } else {
      setHoveredCandle(null);
    }

    const overLimitTag = limitTagTargetsRef.current.some(
      (tag) =>
        x >= tag.left - 4 &&
        x <= tag.right + 4 &&
        y >= tag.top - 4 &&
        y <= tag.bottom + 4
    );
    if (overLimitTag) {
      setHoveredTrade(null);
      setCursorStyle('pointer');
      return;
    }

    if (showHistory) {
      let bestHit: HoveredTradeHit | null = null;
      let bestArea = Infinity;
      const hitPad = 6;
      for (const item of tradeHitTargetsRef.current) {
        if (
          x >= item.left - hitPad &&
          x <= item.right + hitPad &&
          y >= item.top - hitPad &&
          y <= item.bottom + hitPad
        ) {
          const area = Math.max(
            1,
            (item.right - item.left) * (item.bottom - item.top)
          );
          if (area <= bestArea) {
            bestArea = area;
            bestHit = {
              trade: item.trade,
              x: item.right,
              y: (item.top + item.bottom) / 2,
            };
          }
        }
      }
      setHoveredTrade(bestHit);
      setCursorStyle(bestHit ? 'pointer' : 'crosshair');
    } else {
      setHoveredTrade(null);
      setCursorStyle('crosshair');
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || candles.length === 0) return;
    e.preventDefault();
    stopInertia();

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const plotW = Math.max(100, size.width - RIGHT_AXIS_WIDTH);
    const plotH = Math.max(100, size.height - BOTTOM_AXIS_HEIGHT);
    const currentYRange = manualYRangeRef.current ?? renderedYRangeRef.current;

    let mode: DragMode = 'pan';

    if (x >= plotW - 6 && y < plotH) {
      mode = 'scaleY';
      setHoveredAxis('y');
      setCursorStyle('ns-resize');
    } else if (y >= plotH - 4 && x < plotW) {
      mode = 'scaleX';
      setHoveredAxis('x');
      setCursorStyle('ew-resize');
    } else if (x < plotW && y < plotH) {
      mode = 'pan';
      setCursorStyle('grabbing');
    } else {
      return;
    }

    dragRef.current = {
      mode,
      startX: x,
      startY: y,
      lastX: x,
      lastTime: performance.now(),
      velocityBarsPerMs: 0,
      startOffset: rightOffsetRef.current,
      startBarSpacing: barSpacingRef.current,
      startYRange: currentYRange ? { ...currentYRange } : null,
      unlockedY: manualYRangeRef.current !== null,
      moved: false,
    };
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    stopInertia();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const plotW = Math.max(100, size.width - RIGHT_AXIS_WIDTH);
    const plotH = Math.max(100, size.height - BOTTOM_AXIS_HEIGHT);

    if (x >= plotW - 6 && y < plotH) {
      setManualYRange(null);
    } else if (y >= plotH - 4 && x < plotW) {
      setBarSpacing(DEFAULT_BAR_SPACING);
      setRightOffset(DEFAULT_RIGHT_OFFSET);
    } else {
      setManualYRange(null);
      setBarSpacing(DEFAULT_BAR_SPACING);
      setRightOffset(DEFAULT_RIGHT_OFFSET);
    }
  };

  const handleMouseLeave = () => {
    if (dragRef.current.mode === 'none') {
      setPointer(null);
      setHoveredCandle(null);
      setHoveredTrade(null);
      setHoveredAxis('none');
      setCursorStyle('crosshair');
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (candles.length === 0) return;
    stopInertia();
    const rect = e.currentTarget.getBoundingClientRect();
    const plotW = Math.max(100, sizeRef.current.width - RIGHT_AXIS_WIDTH);
    const plotH = Math.max(100, sizeRef.current.height - BOTTOM_AXIS_HEIGHT);
    const currentYRange = manualYRangeRef.current ?? renderedYRangeRef.current;

    if (e.touches.length === 2) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dx = Math.abs(t2.clientX - t1.clientX);
      const dy = Math.abs(t2.clientY - t1.clientY);
      const dist = Math.hypot(dx, dy);
      const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
      dragRef.current.mode = 'none';
      pinchRef.current = {
        active: true,
        startDistX: Math.max(12, dx),
        startDistY: Math.max(12, dy),
        startDist: Math.max(12, dist),
        startSpacing: barSpacingRef.current,
        startOffset: rightOffsetRef.current,
        startYRange: currentYRange ? { ...currentYRange } : null,
        midX,
      };
    } else if (e.touches.length === 1) {
      pinchRef.current.active = false;
      const touch = e.touches[0];
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;

      let mode: DragMode = 'pan';
      if (x >= plotW - 10 && y < plotH) {
        mode = 'scaleY';
        setHoveredAxis('y');
      } else if (y >= plotH - 6 && x < plotW) {
        mode = 'scaleX';
        setHoveredAxis('x');
      }

      dragRef.current = {
        mode,
        startX: x,
        startY: y,
        lastX: x,
        lastTime: performance.now(),
        velocityBarsPerMs: 0,
        startOffset: rightOffsetRef.current,
        startBarSpacing: barSpacingRef.current,
        startYRange: currentYRange ? { ...currentYRange } : null,
        unlockedY: manualYRangeRef.current !== null,
        moved: false,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2 && pinchRef.current.active) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dx = Math.abs(t2.clientX - t1.clientX);
      const dy = Math.abs(t2.clientY - t1.clientY);
      const plotW = Math.max(100, sizeRef.current.width - RIGHT_AXIS_WIDTH);

      const isMostlyVertical = dy > dx * 1.25 && pinchRef.current.startDistY >= 16;
      const isMostlyHorizontal =
        dx > dy * 1.25 && pinchRef.current.startDistX >= 16;

      if (!isMostlyHorizontal && pinchRef.current.startYRange) {
        const yScale = pinchRef.current.startDistY / Math.max(12, dy);
        applyVerticalZoom(pinchRef.current.startYRange, yScale);
      }

      if (!isMostlyVertical) {
        const dist = Math.hypot(dx, dy);
        const xScale = isMostlyHorizontal
          ? Math.max(12, dx) / pinchRef.current.startDistX
          : dist / pinchRef.current.startDist;
        const newSpacing = clamp(
          pinchRef.current.startSpacing * xScale,
          MIN_BAR_SPACING,
          MAX_BAR_SPACING
        );
        const anchorX = clamp(pinchRef.current.midX, 0, plotW);
        const distFromLast =
          (plotW - anchorX) / pinchRef.current.startSpacing -
          pinchRef.current.startOffset;
        const newOffset = clampRightOffset(
          (plotW - anchorX) / newSpacing - distFromLast,
          newSpacing
        );
        setBarSpacing(newSpacing);
        setRightOffset(newOffset);
      }
      return;
    }

    if (e.touches.length === 1 && dragRef.current.mode !== 'none') {
      const touch = e.touches[0];
      handlePointerDragMove(touch.clientX, touch.clientY);
    }
  };

  const handleTouchEnd = () => {
    if (pinchRef.current.active) {
      pinchRef.current.active = false;
    }
    if (dragRef.current.mode !== 'none') {
      setHoveredAxis('none');
      finishDrag();
    }
  };

  const resetFullView = () => {
    stopInertia();
    setManualYRange(null);
    setBarSpacing(DEFAULT_BAR_SPACING);
    setRightOffset(DEFAULT_RIGHT_OFFSET);
  };

  const displayCandle = hoveredCandle ?? latestCandle;
  const displayCandleUp = displayCandle
    ? displayCandle.close >= displayCandle.open
    : true;

  const isAutoY = manualYRange === null;
  const isPannedAwayFromLive = rightOffset < -3 || rightOffset > 26 || !isAutoY;

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#0B0F17]">
      {/* Interactive Canvas Viewport */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-[280px] w-full overflow-hidden select-none"
      >
        <canvas
          ref={canvasRef}
          style={{
            width: size.width,
            height: size.height,
            cursor: cursorStyle,
          }}
          className="block touch-none"
          onMouseMove={handleMouseMove}
          onMouseDown={handleMouseDown}
          onDoubleClick={handleDoubleClick}
          onMouseLeave={handleMouseLeave}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        />

        {/* Subtle Top-Left OHLC + Active Strategy Analysis Legend */}
        {(displayCandle || (showSmc && strategyOverlay)) && (
          <div className="pointer-events-none absolute top-2.5 left-3.5 z-10 hidden sm:flex flex-col gap-1 text-[11px] font-mono tabular-nums">
            {displayCandle && (
              <div className="flex items-center gap-3 text-slate-400/90">
                <span>
                  O{' '}
                  <span
                    className={
                      displayCandleUp ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {formatPrice(displayCandle.open, pair)}
                  </span>
                </span>
                <span>
                  H{' '}
                  <span
                    className={
                      displayCandleUp ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {formatPrice(displayCandle.high, pair)}
                  </span>
                </span>
                <span>
                  L{' '}
                  <span
                    className={
                      displayCandleUp ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {formatPrice(displayCandle.low, pair)}
                  </span>
                </span>
                <span>
                  C{' '}
                  <span
                    className={
                      displayCandleUp ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {formatPrice(displayCandle.close, pair)}
                  </span>
                </span>
              </div>
            )}

            {showSmc && strategyOverlay && (
              <div className="flex items-center gap-2 text-[10.5px] text-slate-400/85">
                <span className="font-sans font-semibold text-sky-300/95">
                  {STRATEGY_MAP[strategyId]?.shortName ?? strategyId}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                {strategyId === 'smc_ml_v2' && (
                  <span>OB · FVG · BOS/CHoCH · EQ · EMA 50</span>
                )}
                {strategyId === 'smc_sniper' && (
                  <span>SSL/BSL Sweeps · OB/FVG Retest · CHoCH · EQ</span>
                )}
                {strategyId === 'trend_breakout' && (
                  <span>
                    Donchian 20 · EMA 20/50 Ribbon · Vol Breakout (ADX{' '}
                    {strategyOverlay.currentAdx})
                  </span>
                )}
                {strategyId === 'mean_reversion' && (
                  <span>
                    Bollinger (20, 2σ) · RSI{' '}
                    {strategyOverlay.rsi.length > 0
                      ? Math.round(
                          strategyOverlay.rsi[strategyOverlay.rsi.length - 1]
                        )
                      : 50}{' '}
                    · OS/OB Bounces
                  </span>
                )}
                {strategyId === 'regime_adaptive' && (
                  <span>
                    <span
                      className={
                        strategyOverlay.currentRegime === 'TRENDING'
                          ? 'text-sky-400'
                          : 'text-violet-400'
                      }
                    >
                      {strategyOverlay.currentRegime === 'TRENDING'
                        ? 'Trend Mode'
                        : 'Range Mode'}
                    </span>{' '}
                    (ADX {strategyOverlay.currentAdx}) ·{' '}
                    {strategyOverlay.currentRegime === 'TRENDING'
                      ? 'SMC + EMA 50'
                      : 'Bollinger Bands'}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {isSwitching && candles.length > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] z-20 overflow-hidden bg-slate-800/40"
          >
            <div className="h-full w-1/3 bg-gradient-to-r from-transparent via-emerald-400/85 to-transparent chart-loading-bar" />
          </div>
        )}

        {isLoadingMoreHistory && candles.length > 0 && (
          <div className="pointer-events-none absolute top-12 left-3.5 flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono text-slate-300 bg-[#111824]/90 border border-slate-800 rounded">
            <RefreshCw className="w-3 h-3 animate-spin text-slate-400" />
            <span>History</span>
          </div>
        )}

        {isLoading && candles.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0F17]/90 gap-3">
            <RefreshCw className="w-5 h-5 text-slate-400 animate-spin" />
            <span className="text-xs font-medium text-slate-300">
              {t.loadingChart}
            </span>
          </div>
        )}

        {errorMessage && candles.length === 0 && !isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0F17]/95 px-6 text-center gap-2">
            <div className="text-sm font-semibold text-slate-100">
              {t.feedErrorTitle}
            </div>
            <p className="text-xs text-slate-400 max-w-sm">{t.feedErrorDesc}</p>
            <button
              type="button"
              onClick={onRetryFeed}
              className="mt-2 flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-100 hover:bg-white text-slate-950 rounded-md transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.retry}</span>
            </button>
          </div>
        )}

        {isPannedAwayFromLive && candles.length > 0 && (
          <button
            type="button"
            onClick={resetFullView}
            className="absolute bottom-9 right-[98px] flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#151D2B]/95 hover:bg-slate-800 text-slate-100 border border-slate-700 rounded-md transition-colors cursor-pointer"
          >
            <span>{t.jumpToLive}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}

        {candles.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (isAutoY && renderedYRangeRef.current) {
                setManualYRange({ ...renderedYRangeRef.current });
              } else {
                setManualYRange(null);
              }
            }}
            title="Toggle Auto Price Scale"
            style={{
              width: RIGHT_AXIS_WIDTH - 1,
              height: BOTTOM_AXIS_HEIGHT - 1,
            }}
            className={`absolute bottom-0 right-0 flex items-center justify-center text-[11px] font-mono font-semibold bg-[#0B0F17] transition-colors cursor-pointer ${
              isAutoY
                ? 'text-emerald-400 hover:text-emerald-300'
                : 'text-slate-500 hover:text-slate-200'
            }`}
          >
            Auto
          </button>
        )}

        {/* Hovered Historical Trade Inspection Tooltip */}
        {hoveredTrade && (
          <div
            className="pointer-events-none absolute z-20 w-56 bg-[#111824]/95 border border-slate-700/90 rounded-md p-3 text-xs shadow-lg"
            style={{
              left: Math.min(
                Math.max(12, hoveredTrade.x + 14),
                Math.max(12, size.width - RIGHT_AXIS_WIDTH - 236)
              ),
              top: Math.min(
                Math.max(12, hoveredTrade.y - 36),
                Math.max(12, size.height - 170)
              ),
            }}
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
              <span className="font-mono font-semibold text-slate-200">
                #{hoveredTrade.trade.tradeNumber} ·{' '}
                <span
                  className={
                    hoveredTrade.trade.side === 'LONG'
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }
                >
                  {hoveredTrade.trade.side === 'LONG' ? '▲ Long' : '▼ Short'}
                </span>
              </span>
              <span className="font-mono text-slate-400">
                {hoveredTrade.trade.leverage}x
              </span>
            </div>

            <div className="space-y-1 font-mono tabular-nums">
              <div className="flex justify-between text-slate-400">
                <span>{t.colEntry}</span>
                <span className="text-slate-100">
                  {formatPrice(
                    hoveredTrade.trade.marketEntryPrice ??
                      hoveredTrade.trade.entryPrice,
                    pair
                  )}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>{t.colExit}</span>
                <span className="text-slate-100">
                  {formatPrice(
                    hoveredTrade.trade.marketExitPrice ??
                      hoveredTrade.trade.exitPrice,
                    pair
                  )}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>{t.colFee}</span>
                <span className="text-slate-300">
                  {(hoveredTrade.trade.fee ?? 0) > 0
                    ? formatCurrency(-(hoveredTrade.trade.fee ?? 0))
                    : '$0.00'}
                </span>
              </div>
              {(hoveredTrade.trade.slippageCost ?? 0) > 0.005 && (
                <div className="flex justify-between text-slate-400">
                  <span>{t.slippageLabel}</span>
                  <span className="text-slate-300">
                    {formatCurrency(-(hoveredTrade.trade.slippageCost ?? 0))}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-1 border-t border-slate-800/80">
                <span className="text-slate-400">{t.colPnl}</span>
                <span
                  className={`font-semibold ${
                    hoveredTrade.trade.pnl >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  {formatCurrency(hoveredTrade.trade.pnl, true)} (
                  {formatPercent(hoveredTrade.trade.pnlPercent)})
                </span>
              </div>
              <div className="flex justify-between text-slate-500 text-[11px] pt-0.5">
                <span>{t.colTime}</span>
                <span>{formatClockTime(hoveredTrade.trade.exitTime)}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
