import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, FlaskConical } from 'lucide-react';
import {
  AutoTradeConfig,
  CandleRangeOption,
  ClosedTrade,
  OpenPosition,
} from '../types/trading';
import {
  TIMEFRAMES,
  TIMEFRAME_MS,
  calculateUnrealizedPnl,
  formatCurrency,
  formatPercent,
  formatPrice,
} from '../engine/marketEngine';
import { Translations } from '../i18n/translations';
import { StrategySelector } from './StrategySelector';

interface StrategyDeckProps {
  config: AutoTradeConfig;
  positionMarkPrice: number;
  startingCapital: number;
  balance: number;
  openPosition: OpenPosition | null;
  tradeHistory: ClosedTrade[];
  lastClosedFlash: { pnl: number; seq: number } | null;
  candleRange: CandleRangeOption;
  onChangeCandleRange: (bars: CandleRangeOption) => void;
  onUpdateConfig: (patch: Partial<AutoTradeConfig>) => void;
  onJumpToLab: () => void;
  t: Translations;
}

const CAPITAL_PRESETS = [
  { label: '$100', value: 100 },
  { label: '$500', value: 500 },
  { label: '$1K', value: 1000 },
];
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
const CANDLE_RANGE_OPTIONS: CandleRangeOption[] = [100, 300, 500, 1000];

function formatDurationFromMs(ms: number): string {
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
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
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export const StrategyDeck: React.FC<StrategyDeckProps> = ({
  config,
  positionMarkPrice,
  startingCapital,
  balance,
  openPosition,
  tradeHistory,
  lastClosedFlash,
  candleRange,
  onChangeCandleRange,
  onUpdateConfig,
  onJumpToLab,
  t,
}) => {
  const [capitalText, setCapitalText] = useState<string>(
    String(config.startingCapital)
  );
  const [showCosts, setShowCosts] = useState<boolean>(false);

  useEffect(() => {
    setCapitalText(String(config.startingCapital));
  }, [config.startingCapital, config.pair, config.timeframe]);

  const liveStats = useMemo(() => {
    if (!openPosition || positionMarkPrice <= 0) {
      return {
        pnl: 0,
        pnlPercent: 0,
        priceDiffPercent: 0,
        totalFee: 0,
        slippageCost: 0,
      };
    }
    return calculateUnrealizedPnl(openPosition, positionMarkPrice);
  }, [openPosition, positionMarkPrice]);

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
      if (runningEquity > peakEquity) {
        peakEquity = runningEquity;
      }
      const ddAbs = peakEquity - runningEquity;
      const ddPct = peakEquity > 0 ? (ddAbs / peakEquity) * 100 : 0;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
    }

    if (liveEquity > peakEquity) {
      peakEquity = liveEquity;
    }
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

  const isOpenInProfit = liveStats.pnl >= 0;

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

  const tfMs = TIMEFRAME_MS[config.timeframe];
  const tfLabel =
    TIMEFRAMES.find((item) => item.id === config.timeframe)?.label ??
    config.timeframe;

  const effectiveRange = candleRange > 0 ? candleRange : 300;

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

  return (
    <aside
      aria-label="Strategy Settings and Performance"
      className="bg-[#0E1420] border border-slate-800/80 rounded-xl flex flex-col"
    >
      {/* Compact 2x2 Live Performance Grid */}
      <div className="grid grid-cols-2 gap-px bg-slate-800/70 border-b border-slate-800/80 rounded-t-xl overflow-hidden">
        {/* 1. Equity */}
        <div className="bg-[#0E1420] px-4 py-3 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            {t.equityLabel}
          </div>
          <div
            key={lastClosedFlash?.seq ?? 0}
            className={`mt-0.5 font-mono text-base font-bold tracking-tight tabular-nums whitespace-nowrap ${
              openPosition
                ? isOpenInProfit
                  ? 'text-emerald-300'
                  : 'text-rose-300'
                : 'text-slate-50'
            }`}
          >
            {formatCurrency(liveEquity)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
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

        {/* 2. Net Profit */}
        <div className="bg-[#0E1420] px-4 py-3 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            {t.netProfitLabel}
          </div>
          <div
            className={`mt-0.5 font-mono text-base font-bold tracking-tight tabular-nums whitespace-nowrap ${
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
            className={`mt-0.5 text-[11px] font-mono tabular-nums whitespace-nowrap ${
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

        {/* 3. Win Rate */}
        <div className="bg-[#0E1420] px-4 py-3 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            {t.winRate}
          </div>
          <div className="mt-0.5 font-mono text-base font-bold tracking-tight tabular-nums text-slate-100 whitespace-nowrap">
            {metrics.totalClosed > 0 ? `${metrics.winRate.toFixed(1)}%` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
            {metrics.totalClosed > 0
              ? `${metrics.wins}W / ${metrics.losses}L`
              : '0 trades'}
          </div>
        </div>

        {/* 4. Max Drawdown & Profit Factor */}
        <div className="bg-[#0E1420] px-4 py-3 min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            Max Drop
          </div>
          <div
            className={`mt-0.5 font-mono text-base font-bold tracking-tight tabular-nums whitespace-nowrap ${
              metrics.maxDdPct >= 10
                ? 'text-rose-400'
                : metrics.maxDdPct > 0
                  ? 'text-amber-300'
                  : 'text-slate-200'
            }`}
          >
            {metrics.maxDdPct > 0 ? `-${metrics.maxDdPct.toFixed(1)}%` : '0.0%'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
            PF {profitFactorDisplay}
            {metrics.totalCosts > 0
              ? ` · Fee ${formatCurrency(-metrics.totalCosts)}`
              : ''}
          </div>
        </div>
      </div>

      {/* Live Editable Simulation Settings */}
      <div className="p-4 space-y-4 flex-1 flex flex-col">
        {/* 1. Active Strategy Selector */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="auto-strategy-select"
              className="text-xs font-medium text-slate-300"
            >
              Active Strategy
            </label>
            <button
              type="button"
              onClick={onJumpToLab}
              className="flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors cursor-pointer"
            >
              <FlaskConical className="w-3 h-3" />
              <span>Find best</span>
            </button>
          </div>
          <StrategySelector
            fullWidth
            strategyId={config.strategyId}
            onSelectStrategy={(strategyId, strategyParams) =>
              onUpdateConfig({ strategyId, strategyParams })
            }
          />
        </div>

        {/* 2. Capital Input + Quick Presets */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="auto-capital-input"
              className="text-xs font-medium text-slate-300"
            >
              {t.capitalAmount}
            </label>
            <div className="flex items-center gap-1">
              {CAPITAL_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => {
                    setCapitalText(String(preset.value));
                    onUpdateConfig({ startingCapital: preset.value });
                  }}
                  className={`px-1.5 py-0.5 text-[11px] font-mono rounded transition-colors cursor-pointer ${
                    config.startingCapital === preset.value
                      ? 'bg-slate-700/80 text-slate-100'
                      : 'text-slate-500 hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="relative flex items-center">
            <span className="pointer-events-none absolute left-3 text-sm font-mono text-slate-500">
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
              className="w-full h-10 pl-7 pr-3 text-sm font-mono tabular-nums text-slate-100 bg-[#090D16] border border-slate-800 rounded-lg focus:outline-none focus:border-emerald-500/60"
            />
          </div>
        </div>

        {/* 3. Position Size & Leverage Side-by-Side */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-300">
              {t.positionSize}
            </div>
            <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-lg p-0.5">
              {SIZE_OPTIONS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => onUpdateConfig({ sizePercent: pct })}
                  className={`h-8 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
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

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-300">
              {t.leverage}
            </div>
            <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-lg p-0.5">
              {LEVERAGE_OPTIONS.map((lev) => (
                <button
                  key={lev}
                  type="button"
                  onClick={() => onUpdateConfig({ leverage: lev })}
                  className={`h-8 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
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

        {/* 4. Test Window (Candles) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">
              Test Window
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              ≈ {formatDurationFromMs(effectiveRange * tfMs)}
            </span>
          </div>

          <div className="grid grid-cols-4 bg-[#090D16] border border-slate-800 rounded-lg p-0.5">
            {CANDLE_RANGE_OPTIONS.map((bars) => {
              const durText = `${bars} × ${tfLabel} = ${formatDurationFromMs(bars * tfMs)}`;
              return (
                <button
                  key={bars}
                  type="button"
                  title={durText}
                  onClick={() => onChangeCandleRange(bars)}
                  className={`h-8 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                    effectiveRange === bars
                      ? 'bg-slate-700/90 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {bars}
                </button>
              );
            })}
          </div>
        </div>

        {/* 5. Quiet Inline Collapsible Fee & Slippage */}
        <div className="pt-1 border-t border-slate-800/70">
          <button
            type="button"
            onClick={() => setShowCosts((v) => !v)}
            className="w-full py-1.5 flex items-center justify-between text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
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
            <div className="mt-2 grid grid-cols-2 gap-3 pb-1">
              <div className="space-y-1">
                <div className="text-[11px] text-slate-400">{t.feeLabel}</div>
                <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-lg p-0.5">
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
                <div className="text-[11px] text-slate-400">
                  {t.slippageLabel}
                </div>
                <div className="grid grid-cols-3 bg-[#090D16] border border-slate-800 rounded-lg p-0.5">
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

        {/* Live Open Position Summary (only shown while the selected strategy has an active open trade) */}
        {openPosition && (
          <div className="mt-auto px-3 py-2.5 rounded-lg bg-[#131C2E] border border-slate-700/70 flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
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
              <div className="mt-0.5 text-[11px] text-slate-400 truncate">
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
      </div>
    </aside>
  );
};
