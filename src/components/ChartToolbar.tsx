import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { AutoTradeConfig, AutoTradeSignalSummary } from '../types/trading';
import { STRATEGY_CATALOG, STRATEGY_MAP } from '../engine/smcMlEngine';
import { Translations } from '../i18n/translations';

interface ChartToolbarProps {
  config: AutoTradeConfig;
  latestSignal: AutoTradeSignalSummary | null;
  showSmc: boolean;
  onToggleSmc: () => void;
  showHistory: boolean;
  onToggleHistory: () => void;
  showEma: boolean;
  onToggleEma: () => void;
  t: Translations;
}

export const ChartToolbar: React.FC<ChartToolbarProps> = ({
  config,
  latestSignal,
  showSmc,
  onToggleSmc,
  showHistory,
  onToggleHistory,
  showEma,
  onToggleEma,
  t,
}) => {
  const activeStrategyDef =
    STRATEGY_MAP[config.strategyId] ?? STRATEGY_CATALOG[0];

  const signalColorClass =
    latestSignal?.signal === 'LONG'
      ? 'text-emerald-400'
      : latestSignal?.signal === 'SHORT'
        ? 'text-rose-400'
        : 'text-slate-300';

  const signalText =
    latestSignal?.signal === 'LONG'
      ? t.longLabel
      : latestSignal?.signal === 'SHORT'
        ? t.shortLabel
        : t.waitLabel;

  const signalProb =
    latestSignal?.signal === 'LONG'
      ? latestSignal.mlProbabilities.long
      : latestSignal?.signal === 'SHORT'
        ? latestSignal.mlProbabilities.short
        : latestSignal?.mlProbabilities.wait;

  const strategyOverlayLabel =
    config.strategyId === 'smc_ml_v2'
      ? 'SMC'
      : config.strategyId === 'smc_sniper'
        ? 'Sniper'
        : config.strategyId === 'trend_breakout'
          ? 'Breakout'
          : config.strategyId === 'mean_reversion'
            ? 'Bands'
            : 'Adaptive';

  return (
    <div className="shrink-0 min-h-[44px] px-4 py-2 bg-[#0E1420] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
      {/* Left: Active Strategy + Live Signal directly above chart */}
      <div className="flex items-center gap-2 text-xs min-w-0">
        <span className="font-semibold text-slate-200 whitespace-nowrap">
          {activeStrategyDef.shortName}
        </span>

        {latestSignal && (
          <>
            <span aria-hidden="true" className="text-slate-700">
              ·
            </span>
            <div className="flex items-center gap-2 font-mono tabular-nums min-w-0">
              <span className={`font-semibold whitespace-nowrap ${signalColorClass}`}>
                {signalText}
                {signalProb != null ? ` ${signalProb}%` : ''}
              </span>
              {latestSignal.smcContext.htfTrend && (
                <>
                  <span aria-hidden="true" className="text-slate-700">
                    ·
                  </span>
                  <span className="text-slate-400 whitespace-nowrap">
                    HTF {latestSignal.smcContext.htfTrend}
                  </span>
                </>
              )}
              {latestSignal.smcContext.filterNote &&
                latestSignal.signal === 'WAIT' && (
                  <>
                    <span
                      aria-hidden="true"
                      className="hidden sm:inline text-slate-700"
                    >
                      ·
                    </span>
                    <span className="hidden sm:inline text-amber-300/85 font-sans truncate">
                      {latestSignal.smcContext.filterNote}
                    </span>
                  </>
                )}
            </div>
          </>
        )}
      </div>

      {/* Right: Clean Chart Overlay Toggles */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleSmc}
          title={`Toggle ${activeStrategyDef.name} chart overlay`}
          className={`h-7 px-2.5 flex items-center text-xs font-mono font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showSmc
              ? 'bg-[#161F31] border-sky-500/45 text-sky-300'
              : 'bg-transparent border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          {strategyOverlayLabel}
        </button>

        <button
          type="button"
          onClick={onToggleHistory}
          className={`h-7 px-2.5 flex items-center gap-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showHistory
              ? 'bg-[#161F31] border-slate-700 text-slate-100'
              : 'bg-transparent border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          {showHistory ? (
            <Eye className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <EyeOff className="w-3.5 h-3.5" />
          )}
          <span>Trades</span>
        </button>

        <button
          type="button"
          onClick={onToggleEma}
          className={`h-7 px-2.5 flex items-center text-xs font-mono font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showEma
              ? 'bg-[#161F31] border-amber-500/40 text-amber-300'
              : 'bg-transparent border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          {t.emaLabel}
        </button>
      </div>
    </div>
  );
};
