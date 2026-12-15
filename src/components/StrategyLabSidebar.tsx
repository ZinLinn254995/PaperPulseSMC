import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  History,
  ListOrdered,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  AutoTradeConfig,
  BacktestBot,
  Candle,
  CandleRangeOption,
  ClosedTrade,
  LabRobustness,
  LiveTestBot,
  OpenPosition,
  StrategyId,
  StrategyLabBenchmarkRow,
  StrategyParams,
  Timeframe,
} from '../types/trading';
import {
  TIMEFRAMES,
  TIMEFRAME_MS,
  calculateUnrealizedPnl,
  formatCurrency,
  formatPercent,
  formatPrice,
} from '../engine/marketEngine';
import {
  StrategyLabRunOutput,
  runSmartStrategyLab,
} from '../engine/strategyLab';
import { Translations } from '../i18n/translations';

interface StrategyLabSidebarProps {
  marketKey: string;
  expectedMarketKey: string;
  isMarketLoading?: boolean;
  candles: Candle[];
  livePrice: number;
  config: AutoTradeConfig;
  displayedConfig: AutoTradeConfig;
  startingCapital: number;
  balance: number;
  openPosition: OpenPosition | null;
  tradeHistory: ClosedTrade[];
  lastClosedFlash: { pnl: number; seq: number } | null;
  activeTimeframe: Timeframe;
  onSelectTimeframe: (tf: Timeframe) => void;
  candleRange: CandleRangeOption;
  onChangeCandleRange: (bars: CandleRangeOption) => void;
  onUpdateConfig: (patch: Partial<AutoTradeConfig>) => void;
  onSelectStrategy: (
    strategyId: StrategyId,
    params: StrategyParams,
    scrollToHistory?: boolean
  ) => void;
  liveTestBots: LiveTestBot[];
  onAddToLiveTest: (
    strategyId: StrategyId,
    params: StrategyParams,
    wasTuned?: boolean
  ) => void;
  backtestBots: BacktestBot[];
  onAddToBacktest: (
    strategyId: StrategyId,
    params: StrategyParams,
    wasTuned?: boolean
  ) => void;
  onLabResultsChange?: (
    rows: StrategyLabBenchmarkRow[],
    marketKey: string
  ) => void;
  t: Translations;
}

const SIZE_OPTIONS = [25, 50, 100];
const LEVERAGE_OPTIONS = [1, 5, 10];
const FEE_OPTIONS = [
  { label: '0%', value: 0 },
  { label: '0.05%', value: 0.0005 },
  { label: '0.1%', value: 0.001 },
];
const SLIPPAGE_OPTIONS = [
  { label: '0%', value: 0 },
  { label: '0.02%', value: 0.0002 },
  { label: '0.05%', value: 0.0005 },
];
const CANDLE_RANGE_OPTIONS: CandleRangeOption[] = [
  100, 300, 500, 1000, 2000, 5000,
];

function formatCompactDuration(ms: number): string {
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  if (days >= 365) {
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    return months > 0 ? `${years}y ${months}mo` : `${years}y`;
  }
  if (days >= 60) {
    const months = Math.floor(days / 30);
    const remDays = days % 30;
    return remDays > 0 ? `${months}mo ${remDays}d` : `${months}mo`;
  }
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function paramsEqual(a: StrategyParams, b: StrategyParams): boolean {
  return (
    Math.abs(a.rrTarget - b.rrTarget) < 0.01 &&
    Math.abs(a.beTriggerR - b.beTriggerR) < 0.01 &&
    a.useTrailing === b.useTrailing &&
    a.adxMin === b.adxMin &&
    a.strictConfluence === b.strictConfluence
  );
}

function getRatingInfo(
  robustness: LabRobustness,
  totalReturnPct: number,
  totalTrades: number
): { text: string; colorClass: string } {
  if (totalTrades === 0) {
    return { text: 'No trades', colorClass: 'text-slate-500' };
  }
  if (robustness === 'Strong') {
    return { text: 'Best', colorClass: 'text-emerald-400' };
  }
  if (robustness === 'Mixed' && totalReturnPct >= 0) {
    return { text: 'Okay', colorClass: 'text-amber-300' };
  }
  return { text: 'Risky', colorClass: 'text-rose-400' };
}

export const StrategyLabSidebar: React.FC<StrategyLabSidebarProps> = ({
  marketKey,
  expectedMarketKey,
  isMarketLoading = false,
  candles,
  livePrice,
  config,
  displayedConfig,
  startingCapital,
  balance,
  openPosition,
  tradeHistory,
  lastClosedFlash,
  activeTimeframe,
  onSelectTimeframe,
  candleRange,
  onChangeCandleRange,
  onUpdateConfig,
  onSelectStrategy,
  liveTestBots,
  onAddToLiveTest,
  backtestBots,
  onAddToBacktest,
  onLabResultsChange,
  t,
}) => {
  const [capitalText, setCapitalText] = useState<string>(
    String(config.startingCapital)
  );
  const [showCosts, setShowCosts] = useState<boolean>(false);
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lossLearning = config.lossLearning !== false;
  const displayedLossLearning = displayedConfig.lossLearning !== false;
  const [labState, setLabState] = useState<{
    marketKey: string;
    output: StrategyLabRunOutput;
  } | null>(null);
  const runIdRef = useRef<number>(0);

  const isMarketSynced = Boolean(marketKey) && marketKey === expectedMarketKey;
  const result =
    labState && isMarketSynced && labState.marketKey === marketKey
      ? labState.output
      : null;

  useEffect(() => {
    setCapitalText(String(config.startingCapital));
  }, [config.startingCapital, config.pair, config.timeframe]);

  const tfMs = TIMEFRAME_MS[config.timeframe];
  const tfLabel =
    TIMEFRAMES.find((item) => item.id === config.timeframe)?.label ??
    config.timeframe;
  const effectiveRange = candleRange > 0 ? candleRange : 300;
  const firstCandleTime = candles[0]?.time ?? 0;
  const lastCandleTime = candles[candles.length - 1]?.time ?? 0;

  // Live performance KPIs for the currently selected strategy
  const liveStats = useMemo(() => {
    if (!openPosition || livePrice <= 0) {
      return {
        pnl: 0,
        pnlPercent: 0,
        priceDiffPercent: 0,
        totalFee: 0,
        slippageCost: 0,
      };
    }
    return calculateUnrealizedPnl(openPosition, livePrice);
  }, [openPosition, livePrice]);

  const liveEquity = Math.max(0, balance + liveStats.pnl);

  const metrics = useMemo(() => {
    const netProfit = liveEquity - startingCapital;
    const netProfitPct =
      startingCapital > 0 ? (netProfit / startingCapital) * 100 : 0;

    let wins = 0;
    let losses = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    let totalCosts = openPosition ? (openPosition.entryFee ?? 0) : 0;

    const chronological = [...tradeHistory].sort(
      (a, b) => a.tradeNumber - b.tradeNumber
    );

    let runningEquity = startingCapital;
    let peakEquity = startingCapital;
    let maxDdPct = 0;

    for (const tr of chronological) {
      if (tr.pnl > 0) {
        wins += 1;
        grossProfit += tr.pnl;
      } else {
        losses += 1;
        grossLoss += Math.abs(tr.pnl);
      }

      totalCosts += (tr.fee ?? 0) + (tr.slippageCost ?? 0);

      runningEquity = Math.max(0, runningEquity + tr.pnl);
      if (runningEquity > peakEquity) peakEquity = runningEquity;
      const ddAbs = peakEquity - runningEquity;
      const ddPct = peakEquity > 0 ? (ddAbs / peakEquity) * 100 : 0;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
    }

    if (liveEquity > peakEquity) peakEquity = liveEquity;
    const liveDdAbs = Math.max(0, peakEquity - liveEquity);
    const liveDdPct = peakEquity > 0 ? (liveDdAbs / peakEquity) * 100 : 0;
    if (liveDdPct > maxDdPct) maxDdPct = liveDdPct;

    const totalClosed = tradeHistory.length;
    const winRate = totalClosed > 0 ? (wins / totalClosed) * 100 : 0;
    const profitFactor =
      totalClosed === 0
        ? null
        : grossLoss === 0
          ? grossProfit > 0
            ? Infinity
            : 0
          : grossProfit / grossLoss;

    return {
      netProfit,
      netProfitPct,
      wins,
      losses,
      totalClosed,
      winRate,
      maxDdPct,
      profitFactor,
      totalCosts,
    };
  }, [tradeHistory, startingCapital, liveEquity, openPosition]);

  // Strategy Lab live benchmark runner (all 5 strategies on the exact displayed candles)
  const executeLab = useCallback(
    (nextLossLearning: boolean) => {
      if (!isMarketSynced || candles.length < 45) {
        setIsRunning(false);
        return;
      }
      const thisRunId = ++runIdRef.current;
      setIsRunning(true);
      setErrorMsg(null);
      try {
        const mark =
          livePrice > 0
            ? livePrice
            : (candles[candles.length - 1]?.close ?? 0);

        const out = runSmartStrategyLab({
          candles,
          baseConfig: displayedConfig,
          testBars: effectiveRange,
          exactStartTime: null,
          livePrice: mark,
          lossLearning: nextLossLearning,
        });

        if (runIdRef.current !== thisRunId) return;
        setLabState({ marketKey, output: out });
        onLabResultsChange?.(out.rows, marketKey);
      } catch (err) {
        if (runIdRef.current !== thisRunId) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'Failed to run Strategy Lab'
        );
      } finally {
        if (runIdRef.current === thisRunId) {
          setIsRunning(false);
        }
      }
    },
    [
      isMarketSynced,
      marketKey,
      candles,
      displayedConfig,
      livePrice,
      effectiveRange,
      onLabResultsChange,
    ]
  );

  useEffect(() => {
    if (!isMarketSynced || candles.length < 45) {
      return;
    }
    const timer = window.setTimeout(() => {
      executeLab(displayedLossLearning);
    }, 35);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isMarketSynced,
    marketKey,
    displayedConfig.pair,
    displayedConfig.timeframe,
    displayedConfig.startingCapital,
    displayedConfig.sizePercent,
    displayedConfig.leverage,
    displayedConfig.feeRate,
    displayedConfig.slippageRate,
    displayedLossLearning,
    candleRange,
    candles.length,
    firstCandleTime,
    lastCandleTime,
  ]);

  const handleCapitalChange = (raw: string) => {
    setCapitalText(raw);
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 10_000_000) {
      onUpdateConfig({ startingCapital: parsed });
    }
  };

  const handleCapitalBlur = () => {
    const parsed = Number(capitalText);
    if (!Number.isFinite(parsed) || parsed < 10) {
      setCapitalText(String(config.startingCapital));
    } else {
      const clamped = Math.min(10_000_000, Math.round(parsed * 100) / 100);
      setCapitalText(String(clamped));
      onUpdateConfig({ startingCapital: clamped });
    }
  };

  const isOpenInProfit = liveStats.pnl >= 0;

  const feeLabelText =
    FEE_OPTIONS.find((o) => o.value === config.feeRate)?.label ??
    `${(config.feeRate * 100).toFixed(2)}%`;
  const slippageLabelText =
    SLIPPAGE_OPTIONS.find((o) => o.value === config.slippageRate)?.label ??
    `${(config.slippageRate * 100).toFixed(2)}%`;

  const profitFactorDisplay =
    metrics.profitFactor === null
      ? '—'
      : !Number.isFinite(metrics.profitFactor)
        ? '∞'
        : metrics.profitFactor.toFixed(2);

  const maxAbsReturn = result
    ? Math.max(1, ...result.rows.map((r) => Math.abs(r.totalReturnPct)))
    : 1;

  const isRowActive = (row: StrategyLabBenchmarkRow): boolean =>
    displayedConfig.strategyId === row.strategyId &&
    paramsEqual(displayedConfig.strategyParams, row.params);

  return (
    <aside
      id="strategy-lab-section"
      aria-label="Strategy Lab and Settings"
      className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden flex flex-col scroll-mt-20"
    >
      {/* 1. Unified Panel Header */}
      <div className="px-4 py-2.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FlaskConical className="w-4 h-4 text-sky-400 shrink-0" />
          <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
            {t.strategyLabLabel}
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onUpdateConfig({ lossLearning: !lossLearning })}
            title="Zero-lookahead Loss-Feedback Learning: skips losing context patterns and trims size on loss streaks"
            className={`h-7 px-2 flex items-center gap-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              lossLearning
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            <span>Loss Learn{lossLearning ? ' On' : ' Off'}</span>
          </button>

          <button
            type="button"
            disabled={isRunning || !isMarketSynced}
            onClick={() => executeLab(displayedLossLearning)}
            title={t.runLabLabel}
            aria-label={t.runLabLabel}
            className="h-7 w-7 flex items-center justify-center text-slate-300 bg-[#151D2B] hover:bg-slate-800 border border-slate-700 rounded-md transition-colors shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRunning || isMarketLoading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {/* 2. Compact 2x2 Active Strategy KPIs */}
      <div className="grid grid-cols-2 gap-px bg-slate-800/70 border-b border-slate-800/80">
        <div className="bg-[#0E1420] px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            {t.equityLabel}
          </div>
          <div
            key={lastClosedFlash?.seq ?? 0}
            className={`mt-0.5 font-mono text-sm font-bold tracking-tight tabular-nums whitespace-nowrap ${
              openPosition
                ? isOpenInProfit
                  ? 'text-emerald-300'
                  : 'text-rose-300'
                : 'text-slate-50'
            }`}
          >
            {formatCurrency(liveEquity)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
            {openPosition ? (
              <>
                Open{' '}
                <span
                  className={
                    isOpenInProfit ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {formatCurrency(liveStats.pnl, true)}
                </span>
              </>
            ) : (
              `Start ${formatCurrency(startingCapital)}`
            )}
          </div>
        </div>

        <div className="bg-[#0E1420] px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            {t.netProfitLabel}
          </div>
          <div
            className={`mt-0.5 font-mono text-sm font-bold tracking-tight tabular-nums whitespace-nowrap ${
              metrics.netProfit > 0
                ? 'text-emerald-400'
                : metrics.netProfit < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
            }`}
          >
            {formatCurrency(metrics.netProfit, true)}
          </div>
          <div
            className={`text-[11px] font-mono tabular-nums whitespace-nowrap ${
              metrics.netProfit > 0
                ? 'text-emerald-400/80'
                : metrics.netProfit < 0
                  ? 'text-rose-400/80'
                  : 'text-slate-500'
            }`}
          >
            {formatPercent(metrics.netProfitPct)} ROE
          </div>
        </div>

        <div className="bg-[#0E1420] px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            {t.winRate}
          </div>
          <div className="mt-0.5 font-mono text-sm font-bold tracking-tight tabular-nums text-slate-100 whitespace-nowrap">
            {metrics.totalClosed > 0 ? `${metrics.winRate.toFixed(1)}%` : '—'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
            {metrics.totalClosed > 0
              ? `${metrics.wins}W / ${metrics.losses}L`
              : '0 trades'}
          </div>
        </div>

        <div className="bg-[#0E1420] px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            {t.maxDrawdownLabel}
          </div>
          <div
            className={`mt-0.5 font-mono text-sm font-bold tracking-tight tabular-nums whitespace-nowrap ${
              metrics.maxDdPct >= 10
                ? 'text-rose-400'
                : metrics.maxDdPct > 0
                  ? 'text-amber-300'
                  : 'text-slate-200'
            }`}
          >
            {metrics.maxDdPct > 0 ? `-${metrics.maxDdPct.toFixed(1)}%` : '0.0%'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
            PF {profitFactorDisplay}
            {metrics.totalCosts > 0
              ? ` · Fee ${formatCurrency(-metrics.totalCosts)}`
              : ''}
          </div>
        </div>
      </div>

      {/* 3. Compact Live Simulation Settings */}
      <div className="px-3.5 py-3 bg-[#0B101B]/70 border-b border-slate-800/80 space-y-2.5">
        {/* Row 1: Full-Width Timeframe Switcher */}
        <div className="space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px]">
            <span className="font-medium text-slate-400">Timeframe</span>
            <span className="font-mono tabular-nums text-slate-500">
              {tfLabel}
            </span>
          </div>
          <div
            role="group"
            aria-label="Timeframe"
            className="grid grid-cols-6 w-full bg-[#090D16] border border-slate-800 rounded-md p-0.5"
          >
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => onSelectTimeframe(tf.id)}
                className={`h-7 w-full text-[11px] font-mono font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  activeTimeframe === tf.id
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Full-Width Candle Range (100 to 5000) */}
        <div className="space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px]">
            <span className="font-medium text-slate-400">Candles</span>
            <span className="font-mono tabular-nums text-slate-500 truncate">
              ≈ {formatCompactDuration(effectiveRange * tfMs)}
            </span>
          </div>
          <div className="grid grid-cols-6 w-full bg-[#090D16] border border-slate-800 rounded-md p-0.5">
            {CANDLE_RANGE_OPTIONS.map((bars) => (
              <button
                key={bars}
                type="button"
                title={`${bars} × ${tfLabel}`}
                onClick={() => onChangeCandleRange(bars)}
                className={`h-7 w-full text-[11px] font-mono font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  effectiveRange === bars
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {bars}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Capital + Position Size + Leverage */}
        <div className="grid grid-cols-2 sm:grid-cols-[92px_minmax(0,1.15fr)_minmax(0,1fr)] gap-2">
          <div className="space-y-1 col-span-2 sm:col-span-1">
            <label
              htmlFor="auto-capital-input"
              className="block text-[11px] font-medium text-slate-400"
            >
              {t.capitalAmount}
            </label>
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute left-2 text-xs font-mono text-slate-500">
                $
              </span>
              <input
                id="auto-capital-input"
                type="number"
                min={10}
                max={10000000}
                step="any"
                value={capitalText}
                onChange={(e) => handleCapitalChange(e.target.value)}
                onBlur={handleCapitalBlur}
                className="w-full h-8 pl-5 pr-1.5 text-xs font-mono tabular-nums text-slate-100 bg-[#090D16] border border-slate-800 rounded-md focus:outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          <div className="space-y-1 min-w-0">
            <div className="text-[11px] font-medium text-slate-400">
              {t.positionSize}
            </div>
            <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-md p-0.5">
              {SIZE_OPTIONS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => onUpdateConfig({ sizePercent: pct })}
                  className={`h-7 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer ${
                    config.sizePercent === pct
                      ? 'bg-slate-700/90 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1 min-w-0">
            <div className="text-[11px] font-medium text-slate-400">
              {t.leverage}
            </div>
            <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-md p-0.5">
              {LEVERAGE_OPTIONS.map((lev) => (
                <button
                  key={lev}
                  type="button"
                  onClick={() => onUpdateConfig({ leverage: lev })}
                  className={`h-7 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer ${
                    config.leverage === lev
                      ? 'bg-slate-700/90 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lev}x
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Row 3: Quiet Inline Collapsible Fee & Slippage */}
        <div>
          <button
            type="button"
            onClick={() => setShowCosts((v) => !v)}
            className="w-full py-0.5 flex items-center justify-between text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
          >
            <span className="font-mono tabular-nums">
              Fee {feeLabelText} · Slippage {slippageLabelText}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                showCosts ? 'rotate-180 text-slate-200' : 'text-slate-500'
              }`}
            />
          </button>

          {showCosts && (
            <div className="mt-2 grid grid-cols-2 gap-2.5 pt-1">
              <div className="space-y-1">
                <div className="text-[11px] text-slate-500">{t.feeLabel}</div>
                <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-md p-0.5">
                  {FEE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => onUpdateConfig({ feeRate: opt.value })}
                      className={`py-1 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer ${
                        config.feeRate === opt.value
                          ? 'bg-slate-700/90 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] text-slate-500">
                  {t.slippageLabel}
                </div>
                <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-md p-0.5">
                  {SLIPPAGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => onUpdateConfig({ slippageRate: opt.value })}
                      className={`py-1 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer ${
                        config.slippageRate === opt.value
                          ? 'bg-slate-700/90 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 4. Ranked 5-Strategy Selector & Comparison List */}
      <div className="flex-1 flex flex-col min-h-0">
        {errorMsg ? (
          <div className="py-8 px-4 text-center text-xs text-rose-400">
            {errorMsg}
          </div>
        ) : (!isMarketSynced || isRunning || isMarketLoading) && !result ? (
          <div className="py-8 px-4 text-center text-xs text-slate-400">
            Comparing all 5 strategies for {config.pair}...
          </div>
        ) : result && result.rows.length > 0 ? (
          <div
            className={`divide-y divide-slate-800/60 transition-opacity duration-150 ${
              isRunning || isMarketLoading ? 'opacity-55' : 'opacity-100'
            }`}
          >
            {result.rows.map((row, idx) => {
              const active = isRowActive(row);
              const rating = getRatingInfo(
                row.robustness,
                row.totalReturnPct,
                row.totalTrades
              );
              const barPct = Math.min(
                100,
                Math.max(
                  4,
                  (Math.abs(row.totalReturnPct) / maxAbsReturn) * 100
                )
              );
              const pfText =
                row.profitFactor === null
                  ? '—'
                  : row.profitFactor >= 99
                    ? '∞'
                    : row.profitFactor.toFixed(2);

              return (
                <div
                  key={row.id}
                  onClick={() => onSelectStrategy(row.strategyId, row.params, false)}
                  className={`px-3.5 py-2.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500/[0.09]'
                      : idx === 0
                        ? 'bg-sky-500/[0.04] hover:bg-slate-800/35'
                        : 'hover:bg-slate-800/35'
                  }`}
                >
                  {/* Line 1: Rank + Name + Rating | Return % + Net USD */}
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                          idx === 0 ? 'text-sky-400' : 'text-slate-500'
                        }`}
                      >
                        {idx + 1}.
                      </span>
                      <span
                        className={`text-xs font-semibold truncate ${
                          active ? 'text-white' : 'text-slate-100'
                        }`}
                      >
                        {row.label}
                      </span>
                      <span
                        aria-hidden="true"
                        className="text-slate-700 text-[11px] shrink-0"
                      >
                        ·
                      </span>
                      <span
                        className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${rating.colorClass}`}
                      >
                        {rating.text}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-1.5 font-mono tabular-nums shrink-0">
                      <span
                        className={`text-xs font-bold whitespace-nowrap ${
                          row.totalReturnPct > 0
                            ? 'text-emerald-400'
                            : row.totalReturnPct < 0
                              ? 'text-rose-400'
                              : 'text-slate-300'
                        }`}
                      >
                        {formatPercent(row.totalReturnPct)}
                      </span>
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">
                        {formatCurrency(row.netProfitUsd, true)}
                      </span>
                    </div>
                  </div>

                  {/* Line 2: Visual Return Bar */}
                  <div
                    aria-hidden="true"
                    className="mt-1.5 h-1 w-full bg-slate-800/90 rounded-full overflow-hidden"
                  >
                    <div
                      className={`h-full rounded-full ${
                        row.totalReturnPct > 0
                          ? 'bg-emerald-400'
                          : row.totalReturnPct < 0
                            ? 'bg-rose-500/80'
                            : 'bg-slate-600'
                      }`}
                      style={{
                        width: `${row.totalTrades === 0 ? 0 : barPct}%`,
                      }}
                    />
                  </div>

                  {/* Line 3: Compact Metrics + View Trades & Live Test Triggers */}
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 font-mono tabular-nums text-slate-400 min-w-0 truncate">
                      <span>
                        Win{' '}
                        {row.totalTrades > 0
                          ? `${row.winRate.toFixed(0)}%`
                          : '—'}
                      </span>
                      <span aria-hidden="true" className="text-slate-700">
                        ·
                      </span>
                      <span>{row.totalTrades} trades</span>
                      <span aria-hidden="true" className="text-slate-700">
                        ·
                      </span>
                      <span
                        className={
                          row.maxDrawdownPct >= 10
                            ? 'text-rose-400'
                            : row.maxDrawdownPct > 0
                              ? 'text-amber-300/90'
                              : 'text-slate-500'
                        }
                      >
                        {row.maxDrawdownPct > 0
                          ? `-${row.maxDrawdownPct.toFixed(1)}%`
                          : '0%'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectStrategy(row.strategyId, row.params, true);
                        }}
                        className={`flex items-center gap-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer mr-0.5 ${
                          active
                            ? 'text-emerald-400'
                            : 'text-slate-400 hover:text-sky-300'
                        }`}
                      >
                        {active ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <ListOrdered className="w-3 h-3" />
                        )}
                        <span>{active ? 'Viewing' : 'Trades'}</span>
                      </button>

                      {(() => {
                        const existingBacktest = backtestBots.find(
                          (b) =>
                            b.pair === config.pair &&
                            b.timeframe === config.timeframe &&
                            b.strategyId === row.strategyId
                        );
                        const isQueued = Boolean(existingBacktest);
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddToBacktest(
                                row.strategyId,
                                row.params,
                                row.wasTuned
                              );
                            }}
                            title={
                              isQueued
                                ? 'Already queued in Backtest'
                                : `Add ${config.pair} (${config.timeframe}) ${row.label} to Backtest`
                            }
                            className={`h-6 px-1.5 sm:px-2 flex items-center gap-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              isQueued
                                ? 'bg-sky-500/15 border-sky-500/40 text-sky-300 hover:bg-sky-500/25'
                                : 'bg-[#090D16] border-slate-700/90 text-slate-200 hover:border-sky-500/50 hover:text-sky-300'
                            }`}
                          >
                            {isQueued ? (
                              <History className="w-3 h-3 text-sky-400" />
                            ) : (
                              <Plus className="w-3 h-3 text-sky-400" />
                            )}
                            <span>{isQueued ? 'In BT' : 'Backtest'}</span>
                          </button>
                        );
                      })()}

                      {(() => {
                        const existingBot = liveTestBots.find(
                          (b) =>
                            b.pair === config.pair &&
                            b.timeframe === config.timeframe &&
                            b.strategyId === row.strategyId
                        );
                        const isLive = Boolean(existingBot);
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddToLiveTest(
                                row.strategyId,
                                row.params,
                                row.wasTuned
                              );
                            }}
                            title={
                              isLive
                                ? 'Already added to Live Test'
                                : `Add ${config.pair} (${config.timeframe}) ${row.label} to Live Test`
                            }
                            className={`h-6 px-1.5 sm:px-2 flex items-center gap-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              isLive
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                                : 'bg-[#090D16] border-slate-700/90 text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300'
                            }`}
                          >
                            {isLive ? (
                              <Radio className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Plus className="w-3 h-3 text-emerald-400" />
                            )}
                            <span>{isLive ? 'In Live' : 'Live Test'}</span>
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Optional Technical Details */}
                  {showDetails && (
                    <div className="mt-2 pt-1.5 border-t border-slate-800/50 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] font-mono tabular-nums text-slate-400">
                      <span>
                        Train{' '}
                        <span
                          className={
                            row.inSampleReturnPct >= 0
                              ? 'text-emerald-400/90'
                              : 'text-rose-400/90'
                          }
                        >
                          {formatPercent(row.inSampleReturnPct)}
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-slate-700">
                        ·
                      </span>
                      <span>
                        Fwd{' '}
                        <span
                          className={
                            row.outOfSampleReturnPct >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }
                        >
                          {formatPercent(row.outOfSampleReturnPct)}
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-slate-700">
                        ·
                      </span>
                      <span>PF {pfText}</span>
                      {displayedLossLearning && (row.skippedSignals ?? 0) > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-700">
                            ·
                          </span>
                          <span className="text-emerald-400/90">
                            Skipped {row.skippedSignals}
                          </span>
                        </>
                      )}
                      {displayedLossLearning && (row.brakeScaledTrades ?? 0) > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-700">
                            ·
                          </span>
                          <span className="text-amber-300/90">
                            Braked {row.brakeScaledTrades}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* 5. Live Open Position Strip (when active strategy has an open trade) */}
      {openPosition && (
        <div className="px-3.5 py-2.5 bg-[#131C2E] border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`font-semibold ${
                  openPosition.side === 'LONG'
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {openPosition.side === 'LONG' ? '▲ LONG' : '▼ SHORT'}
              </span>
              <span className="text-slate-400">{openPosition.leverage}x</span>
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              Entry{' '}
              {formatPrice(
                openPosition.marketEntryPrice ?? openPosition.entryPrice,
                openPosition.pair
              )}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div
              className={`font-bold ${
                isOpenInProfit ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatCurrency(liveStats.pnl, true)}
            </div>
            <div
              className={`text-[11px] ${
                isOpenInProfit ? 'text-emerald-400/80' : 'text-rose-400/80'
              }`}
            >
              {formatPercent(liveStats.pnlPercent)}
            </div>
          </div>
        </div>
      )}

      {/* 6. Quiet Footer */}
      {result && result.rows.length > 0 && !errorMsg && (
        <div className="px-3.5 py-2 bg-[#0B101B] border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="truncate">
            Click a strategy to view · + Backtest or + Live Test
          </span>
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="flex items-center gap-1 font-medium text-slate-400 hover:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{showDetails ? 'Less' : 'Details'}</span>
            {showDetails ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        </div>
      )}
    </aside>
  );
};
