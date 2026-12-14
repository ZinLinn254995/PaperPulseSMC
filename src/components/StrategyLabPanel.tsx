import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  ListOrdered,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  AutoTradeConfig,
  Candle,
  CandleRangeOption,
  LabRobustness,
  StrategyId,
  StrategyLabBenchmarkRow,
  StrategyParams,
} from '../types/trading';
import {
  TIMEFRAMES,
  TIMEFRAME_MS,
  formatCurrency,
  formatPercent,
} from '../engine/marketEngine';
import {
  StrategyLabRunOutput,
  runSmartStrategyLab,
} from '../engine/strategyLab';
import { fetchCandlesInRange } from '../services/liveMarketFeed';
import { Translations } from '../i18n/translations';

interface StrategyLabPanelProps {
  candles: Candle[];
  livePrice: number;
  config: AutoTradeConfig;
  candleRange: CandleRangeOption;
  onSelectStrategy: (
    strategyId: StrategyId,
    params: StrategyParams,
    scrollToHistory?: boolean
  ) => void;
  onLabResultsChange?: (rows: StrategyLabBenchmarkRow[]) => void;
  t: Translations;
}

const STRATEGY_DESCRIPTIONS: Record<StrategyId, string> = {
  smc_ml_v2: 'Follows main trend using Order Blocks & AI confirmation',
  smc_sniper: 'Waits for stop-loss sweeps before entering reversals',
  trend_breakout: 'Enters when price breaks out with strong volume momentum',
  mean_reversion: 'Buys dips and sells bounces inside sideways ranges',
  regime_adaptive: 'Automatically switches between Trend and Range styles',
};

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
    return {
      text: 'No trades',
      colorClass: 'text-slate-500',
    };
  }
  if (robustness === 'Strong') {
    return {
      text: 'Recommended',
      colorClass: 'text-emerald-400',
    };
  }
  if (robustness === 'Mixed' && totalReturnPct >= 0) {
    return {
      text: 'Okay',
      colorClass: 'text-amber-300',
    };
  }
  return {
    text: 'Risky',
    colorClass: 'text-rose-400',
  };
}

function getWinnerVerdict(topRow: StrategyLabBenchmarkRow): string {
  if (topRow.totalTrades === 0) {
    return 'Market was quiet in this window. Pick a larger Test Window in the sidebar to evaluate more history.';
  }
  if (topRow.robustness === 'Strong') {
    return 'Profitable across both earlier and recent candles with controlled drawdown.';
  }
  if (topRow.totalReturnPct > 0) {
    return 'Net profitable overall, though trade sample or consistency is moderate.';
  }
  return 'Challenging market conditions — none were profitable yet; this lost the least.';
}

export const StrategyLabPanel: React.FC<StrategyLabPanelProps> = ({
  candles,
  livePrice,
  config,
  candleRange,
  onSelectStrategy,
  onLabResultsChange,
  t,
}) => {
  const [autoTune, setAutoTune] = useState<boolean>(true);
  const [isExpanded, setIsExpanded] = useState<boolean>(true);
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<StrategyLabRunOutput | null>(null);

  const tfMs = TIMEFRAME_MS[config.timeframe];
  const tfLabel =
    TIMEFRAMES.find((item) => item.id === config.timeframe)?.label ??
    config.timeframe;

  const targetBars = candleRange > 0 ? candleRange : 300;

  const executeLab = useCallback(
    async (nextAutoTune: boolean) => {
      setIsRunning(true);
      setErrorMsg(null);
      try {
        let dataset = candles;
        const needed = targetBars + 120;
        if (dataset.length < needed) {
          const nowMs = Date.now();
          const startMs = nowMs - needed * tfMs;
          const fetched = await fetchCandlesInRange(
            config.pair,
            config.timeframe,
            startMs,
            nowMs,
            needed + 40
          );
          if (fetched.candles.length > dataset.length) {
            dataset = fetched.candles;
          }
        }

        if (dataset.length < 45) {
          setErrorMsg('Not enough candle history loaded yet.');
          setResult(null);
          return;
        }

        const mark =
          livePrice > 0
            ? livePrice
            : (dataset[dataset.length - 1]?.close ?? 0);

        const out = runSmartStrategyLab({
          candles: dataset,
          baseConfig: config,
          testBars: targetBars,
          exactStartTime: null,
          livePrice: mark,
          autoTune: nextAutoTune,
        });
        setResult(out);
        onLabResultsChange?.(out.rows);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Failed to run Strategy Lab'
        );
      } finally {
        setIsRunning(false);
      }
    },
    [candles, config, livePrice, targetBars, tfMs, onLabResultsChange]
  );

  // Automatically re-benchmark all 5 strategies when market, candle dataset, or settings change
  useEffect(() => {
    if (candles.length < 45) return;
    const timer = window.setTimeout(() => {
      void executeLab(autoTune);
    }, 50);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    config.pair,
    config.timeframe,
    config.startingCapital,
    config.sizePercent,
    config.leverage,
    config.feeRate,
    config.slippageRate,
    candleRange,
    autoTune,
    candles.length,
  ]);

  const topRow = result?.rows[0] ?? null;
  const maxAbsReturn = result
    ? Math.max(1, ...result.rows.map((r) => Math.abs(r.totalReturnPct)))
    : 1;

  const isRowActive = (row: StrategyLabBenchmarkRow): boolean =>
    config.strategyId === row.strategyId &&
    paramsEqual(config.strategyParams, row.params);

  const evaluatedBars = result?.evaluatedBars ?? targetBars;
  const rangeSummaryText = `${evaluatedBars} bars (${formatCompactDuration(evaluatedBars * tfMs)})`;

  return (
    <section
      id="strategy-lab-section"
      aria-label="Strategy Lab"
      className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden scroll-mt-20"
    >
      {/* Clean Header Bar */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
              {t.strategyLabLabel}
            </h2>
          </div>

          <span aria-hidden="true" className="text-slate-700">
            ·
          </span>

          <span className="text-xs font-mono tabular-nums text-slate-400 truncate">
            {config.pair} · {tfLabel} · {formatCurrency(config.startingCapital)}{' '}
            · {config.leverage}x · {rangeSummaryText}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAutoTune((v) => !v)}
            title="Automatically finds the best TP & Stop settings for each strategy"
            className={`h-8 px-2.5 flex items-center gap-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoTune
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Auto-Tune{autoTune ? ' · On' : ' · Off'}</span>
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={() => void executeLab(autoTune)}
            className="h-8 px-2.5 flex items-center gap-1.5 text-xs font-medium text-slate-200 bg-[#151D2B] hover:bg-slate-800 border border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">
              {isRunning ? t.runningLabLabel : t.runLabLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            aria-expanded={isExpanded}
            className="h-8 px-2.5 flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{isExpanded ? 'Hide' : 'Compare all 5'}</span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Best Match Spotlight Strip */}
      {topRow && !errorMsg && (
        <div
          className={`px-4 sm:px-5 py-3.5 bg-[#111827]/70 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-opacity duration-150 ${
            isExpanded ? 'border-b border-slate-800/80' : ''
          } ${isRunning ? 'opacity-60' : 'opacity-100'}`}
        >
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className="text-xs font-semibold text-sky-400 whitespace-nowrap">
                Best Strategy
              </span>
              <span aria-hidden="true" className="text-slate-700">
                ·
              </span>
              <h3 className="text-sm font-semibold text-slate-50">
                {topRow.label}
              </h3>
              <span className="font-mono text-sm font-semibold tabular-nums text-slate-300 whitespace-nowrap">
                {formatCurrency(config.startingCapital)} →{' '}
                <span
                  className={
                    topRow.netProfitUsd > 0
                      ? 'text-emerald-400'
                      : topRow.netProfitUsd < 0
                        ? 'text-rose-400'
                        : 'text-slate-200'
                  }
                >
                  {formatCurrency(topRow.finalEquity)}
                </span>{' '}
                <span
                  className={
                    topRow.totalReturnPct > 0
                      ? 'text-emerald-400'
                      : topRow.totalReturnPct < 0
                        ? 'text-rose-400'
                        : 'text-slate-400'
                  }
                >
                  ({formatPercent(topRow.totalReturnPct)})
                </span>
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {getWinnerVerdict(topRow)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onSelectStrategy(topRow.strategyId, topRow.params, true)}
            className={`h-9 px-4 flex items-center justify-center gap-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isRowActive(topRow)
                ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {isRowActive(topRow) ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <ListOrdered className="w-3.5 h-3.5" />
            )}
            <span>
              {isRowActive(topRow) ? 'Viewing Best · Trades' : 'Select & View Trades'}
            </span>
          </button>
        </div>
      )}

      {/* Expandable 5-Strategy Comparison List */}
      {isExpanded && (
        <>
          {errorMsg ? (
            <div className="py-8 px-5 text-center text-xs text-rose-400">
              {errorMsg}
            </div>
          ) : isRunning && !result ? (
            <div className="py-8 px-5 text-center text-xs text-slate-400">
              Comparing all 5 strategies...
            </div>
          ) : result && result.rows.length > 0 ? (
            <div
              className={`divide-y divide-slate-800/60 transition-opacity duration-150 ${
                isRunning ? 'opacity-55' : 'opacity-100'
              }`}
            >
              {result.rows.map((row, idx) => {
                const active = isRowActive(row);
                const rating = getRatingInfo(
                  row.robustness,
                  row.totalReturnPct,
                  row.totalTrades
                );
                const desc = STRATEGY_DESCRIPTIONS[row.strategyId];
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
                    className={`px-4 sm:px-5 py-3 transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500/[0.08]'
                        : idx === 0
                          ? 'bg-sky-500/[0.03] hover:bg-slate-800/35'
                          : 'hover:bg-slate-800/35'
                    }`}
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      {/* Left: Rank + Strategy Name + 1-Line Explanation */}
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span
                          className={`mt-0.5 font-mono text-xs font-semibold tabular-nums w-4 shrink-0 ${
                            idx === 0 ? 'text-sky-400' : 'text-slate-500'
                          }`}
                        >
                          {idx + 1}.
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm font-semibold text-slate-100">
                              {row.label}
                            </span>
                            <span
                              aria-hidden="true"
                              className="text-slate-600 text-xs"
                            >
                              ·
                            </span>
                            <span
                              className={`text-xs font-medium ${rating.colorClass}`}
                            >
                              {rating.text}
                            </span>
                            {row.wasTuned && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className="text-slate-600 text-xs"
                                >
                                  ·
                                </span>
                                <span className="text-xs text-sky-400/90">
                                  Auto-Tuned
                                </span>
                              </>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-400 leading-snug">
                            {desc}
                          </p>
                        </div>
                      </div>

                      {/* Right: Return Bar + Compact Stats + View Trades Button */}
                      <div className="flex flex-wrap md:flex-nowrap items-center gap-x-6 gap-y-2 pl-7 md:pl-0 shrink-0">
                        <div className="w-36 shrink-0">
                          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                            <span
                              className={`text-sm font-bold whitespace-nowrap ${
                                row.totalReturnPct > 0
                                  ? 'text-emerald-400'
                                  : row.totalReturnPct < 0
                                    ? 'text-rose-400'
                                    : 'text-slate-300'
                              }`}
                            >
                              {formatPercent(row.totalReturnPct)}
                            </span>
                            <span className="text-xs text-slate-400 whitespace-nowrap">
                              {formatCurrency(row.netProfitUsd, true)}
                            </span>
                          </div>
                          <div
                            aria-hidden="true"
                            className="mt-1.5 h-1.5 w-full bg-slate-800/90 rounded-full overflow-hidden"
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
                        </div>

                        <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          <div className="w-14 text-right">
                            <div className="text-[11px] font-sans text-slate-500">
                              {t.winRate}
                            </div>
                            <div>
                              {row.totalTrades > 0
                                ? `${row.winRate.toFixed(0)}%`
                                : '—'}
                            </div>
                          </div>
                          <div className="w-12 text-right">
                            <div className="text-[11px] font-sans text-slate-500">
                              {t.totalTrades}
                            </div>
                            <div>{row.totalTrades}</div>
                          </div>
                          <div className="w-14 text-right">
                            <div className="text-[11px] font-sans text-slate-500">
                              Max Drop
                            </div>
                            <div
                              className={
                                row.maxDrawdownPct >= 10
                                  ? 'text-rose-400'
                                  : row.maxDrawdownPct > 0
                                    ? 'text-amber-300'
                                    : 'text-slate-400'
                              }
                            >
                              {row.maxDrawdownPct > 0
                                ? `-${row.maxDrawdownPct.toFixed(1)}%`
                                : '0%'}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectStrategy(row.strategyId, row.params, true);
                          }}
                          className={`h-8 min-w-[104px] px-3 flex items-center justify-center gap-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'text-emerald-300 bg-emerald-500/15 border border-emerald-500/40 hover:bg-emerald-500/20'
                              : 'text-slate-100 bg-[#182234] hover:bg-slate-700 border border-slate-700'
                          }`}
                        >
                          {active ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <ListOrdered className="w-3.5 h-3.5 text-slate-400" />
                          )}
                          <span>{active ? 'Viewing' : 'View Trades'}</span>
                        </button>
                      </div>
                    </div>

                    {showDetails && (
                      <div className="mt-2.5 pt-2 pl-7 border-t border-slate-800/50 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-400">
                        <span>
                          {t.trainSplitLabel}:{' '}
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
                          {t.forwardSplitLabel}:{' '}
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
                        <span>Profit Factor: {pfText}</span>
                        <span aria-hidden="true" className="text-slate-700">
                          ·
                        </span>
                        <span className="text-slate-500">{row.paramSummary}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}

          {result && result.rows.length > 0 && !errorMsg && (
            <div className="px-4 sm:px-5 py-2 bg-[#0B101B] border-t border-slate-800/80 flex items-center justify-between gap-3 text-xs text-slate-500">
              <span className="truncate">
                Click any strategy row to inspect its chart signals and individual Trade History below.
              </span>
              <button
                type="button"
                onClick={() => setShowDetails((v) => !v)}
                className="flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{showDetails ? 'Hide Details' : 'Technical Details'}</span>
                {showDetails ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
};
