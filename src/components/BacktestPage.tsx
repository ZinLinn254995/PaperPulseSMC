import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  FlaskConical,
  History,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  BacktestBot,
  BacktestBotRuntime,
  BacktestClosedTrade,
  BacktestOpenPositionItem,
  BacktestPeriod,
  ClosedTradeReason,
} from '../types/trading';
import {
  formatCurrency,
  formatPercent,
  formatPrice,
} from '../engine/marketEngine';
import { STRATEGY_MAP } from '../engine/smcMlEngine';

export interface BacktestPortfolioData {
  runtimes: BacktestBotRuntime[];
  allOpenPositions: BacktestOpenPositionItem[];
  allClosedTrades: BacktestClosedTrade[];
  totalStartingCapital: number;
  totalFinalEquity: number;
  totalAllocatedMargin: number;
  totalRealizedPnl: number;
  totalUnrealizedPnl: number;
  totalNetProfit: number;
  totalNetProfitPct: number;
  totalGrossProfit: number;
  totalGrossLoss: number;
  overallProfitFactor: number | null;
  overallMaxDrawdownPct: number;
  overallMaxDrawdownUsd: number;
  totalCosts: number;
  totalWins: number;
  totalLosses: number;
  totalClosedTrades: number;
  overallWinRate: number;
  readyBotsCount: number;
  loadingBotsCount: number;
  needsRunCount: number;
  openPositionsCount: number;
  totalSkippedSignals: number;
  totalBrakeScaledTrades: number;
  topBlockedBuckets: string[];
}

interface BacktestPageProps {
  portfolio: BacktestPortfolioData;
  period: BacktestPeriod;
  onSelectPeriod: (nextPeriod: BacktestPeriod) => void;
  lossLearning: boolean;
  onToggleLossLearning: () => void;
  isRunning: boolean;
  progress: { done: number; total: number };
  lastRunAtMs: number | null;
  highlightBotId: string | null;
  onRunBacktest: (overridePeriod?: BacktestPeriod, forceRefetch?: boolean) => void;
  onUpdateBotSettings: (
    botId: string,
    patch: {
      startingCapital?: number;
      sizePercent?: number;
      leverage?: number;
      feeRate?: number;
      slippageRate?: number;
    }
  ) => void;
  onUpdateAllBotsSettings: (patch: {
    feeRate?: number;
    slippageRate?: number;
  }) => void;
  onRemoveBot: (botId: string) => void;
  onClearAll: () => void;
  onGoToLab: () => void;
  onInspectBotOnChart: (bot: BacktestBot) => void;
}

type TradeOutcomeFilter = 'ALL' | 'WIN' | 'LOSS';

const SIZE_PERCENT_OPTIONS = [10, 20, 25, 30, 50, 75, 100];
const LEVERAGE_OPTIONS = [1, 2, 3, 5, 10, 20];
const FEE_RATE_OPTIONS = [0, 0.0002, 0.0004, 0.0005, 0.00075, 0.001, 0.0015, 0.002];
const SLIPPAGE_RATE_OPTIONS = [0, 0.0001, 0.0002, 0.0003, 0.0005, 0.001, 0.0015, 0.002];
const QUICK_RANGE_DAYS = [3, 7, 14, 30, 60, 90];
const MIN_BACKTEST_YEAR = 2020;

function formatRatePct(rate: number): string {
  const pct = rate * 100;
  if (pct === 0) return '0%';
  return `${Number(pct.toFixed(3))}%`;
}

function formatShortDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${yy}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatShortDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatProfitFactor(pf: number | null): string {
  if (pf === null) return '—';
  if (!Number.isFinite(pf)) return '∞';
  return pf.toFixed(2);
}

function formatReasonLabel(reason: ClosedTradeReason): {
  label: string;
  colorClass: string;
} {
  switch (reason) {
    case 'TAKE_PROFIT':
      return { label: 'Take Profit', colorClass: 'text-emerald-400' };
    case 'TRAILING_STOP':
      return { label: 'Trailing Stop', colorClass: 'text-sky-400' };
    case 'BREAKEVEN':
      return { label: 'Breakeven', colorClass: 'text-slate-300' };
    case 'STOP_LOSS':
      return { label: 'Stop Loss', colorClass: 'text-rose-400' };
    case 'STOP_OUT':
      return { label: 'Stop Out', colorClass: 'text-rose-500' };
    case 'REVERSE':
      return { label: 'Reverse', colorClass: 'text-amber-300' };
    case 'SESSION_STOP':
      return { label: 'Ended', colorClass: 'text-slate-400' };
    default:
      return { label: reason, colorClass: 'text-slate-400' };
  }
}

const BotCapitalInput: React.FC<{
  value: number;
  onCommit: (nextCapital: number) => void;
}> = ({ value, onCommit }) => {
  const [text, setText] = useState<string>(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  const handleChange = (raw: string) => {
    setText(raw);
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 10_000_000) {
      onCommit(parsed);
    }
  };

  const handleBlur = () => {
    const parsed = Number(text);
    if (!Number.isFinite(parsed) || parsed < 10) {
      setText(String(value));
      return;
    }
    const clamped = Math.min(10_000_000, Math.round(parsed * 100) / 100);
    setText(String(clamped));
    onCommit(clamped);
  };

  return (
    <div className="relative flex items-center w-[76px]">
      <span className="pointer-events-none absolute left-1.5 text-[11px] font-mono text-slate-500">
        $
      </span>
      <input
        type="number"
        min={10}
        max={10000000}
        step="any"
        aria-label="Bot capital in USD"
        title="Starting Capital ($)"
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
        className="w-full h-7 pl-4 pr-1.5 text-[11px] font-mono font-semibold tabular-nums text-slate-100 bg-[#090D16] border border-slate-700/90 rounded-md focus:outline-none focus:border-sky-500/70"
      />
    </div>
  );
};

interface BotOptionDropdownProps {
  value: number | null;
  options: number[];
  suffix?: string;
  formatOption?: (val: number) => string;
  placeholder?: string;
  ariaLabel: string;
  title: string;
  accent?: 'sky' | 'amber' | 'slate';
  onChange: (next: number) => void;
}

const BotOptionDropdown: React.FC<BotOptionDropdownProps> = ({
  value,
  options,
  suffix = '',
  formatOption,
  placeholder = 'Mixed',
  ariaLabel,
  title,
  accent = 'sky',
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const renderLabel = (val: number) =>
    formatOption ? formatOption(val) : `${val}${suffix}`;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !menuRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const menuEl = menuRef.current;
    const menuHeight = menuEl.offsetHeight || options.length * 28 + 10;
    const menuWidth = Math.max(rect.width + 18, 82);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < menuHeight + 12 && rect.top > menuHeight + 12;
    const top = openUpward
      ? Math.max(8, rect.top - menuHeight - 6)
      : Math.min(window.innerHeight - menuHeight - 8, rect.bottom + 6);
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - menuWidth - 8)
    );

    menuEl.style.top = `${Math.round(top)}px`;
    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.minWidth = `${Math.round(menuWidth)}px`;
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onViewportChange = () => setOpen(false);

    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('touchstart', onPointerDown, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [open]);

  const isAmber = accent === 'amber';
  const isSlate = accent === 'slate';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const curIdx = options.findIndex(
              (o) => value !== null && Math.abs(o - value) < 1e-7
            );
            const delta = e.key === 'ArrowDown' ? 1 : -1;
            const startIdx = curIdx >= 0 ? curIdx : 0;
            const nextVal =
              options[(startIdx + delta + options.length) % options.length];
            onChange(nextVal);
          }
        }}
        className={`h-7 px-2 inline-flex items-center justify-between gap-1 text-[11px] font-mono font-semibold tabular-nums rounded-md border transition-colors whitespace-nowrap cursor-pointer focus:outline-none ${
          isAmber
            ? open
              ? 'bg-[#161F31] border-amber-400/70 text-amber-300 shadow-[0_0_0_1px_rgba(251,191,36,0.2)]'
              : 'bg-[#090D16] border-slate-700/90 hover:border-slate-600 hover:bg-[#111827] text-amber-300'
            : isSlate
              ? open
                ? 'bg-[#161F31] border-sky-500/70 text-slate-100 shadow-[0_0_0_1px_rgba(56,189,248,0.2)]'
                : 'bg-[#090D16] border-slate-700/80 hover:border-slate-600 hover:bg-[#111827] text-slate-300'
              : open
                ? 'bg-[#161F31] border-sky-500/70 text-slate-50 shadow-[0_0_0_1px_rgba(56,189,248,0.2)]'
                : 'bg-[#090D16] border-slate-700/90 hover:border-slate-600 hover:bg-[#111827] text-slate-100'
        }`}
      >
        <span className={value === null ? 'text-slate-400 font-normal' : undefined}>
          {value !== null ? renderLabel(value) : placeholder}
        </span>
        <ChevronDown
          className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
            open
              ? isAmber
                ? 'rotate-180 text-amber-300'
                : 'rotate-180 text-sky-400'
              : 'text-slate-500'
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 p-1 bg-[#0F1523]/98 backdrop-blur-md border border-slate-700/90 rounded-lg shadow-[0_16px_40px_rgba(0,0,0,0.78)]"
          >
            {options.map((opt) => {
              const isSelected = value !== null && Math.abs(opt - value) < 1e-7;
              return (
                <button
                  key={opt}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt);
                    setOpen(false);
                  }}
                  className={`w-full h-7 px-2 rounded-md flex items-center justify-between gap-2.5 text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                    isSelected
                      ? isAmber
                        ? 'bg-amber-500/[0.14] text-amber-300 font-semibold'
                        : 'bg-sky-500/[0.14] text-sky-300 font-semibold'
                      : 'text-slate-200 hover:bg-[#161F32] hover:text-white'
                  }`}
                >
                  <span>{renderLabel(opt)}</span>
                  {isSelected && (
                    <Check
                      className={`w-3 h-3 shrink-0 ${
                        isAmber ? 'text-amber-300' : 'text-sky-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
};

export const BacktestPage: React.FC<BacktestPageProps> = ({
  portfolio,
  period,
  onSelectPeriod,
  lossLearning,
  onToggleLossLearning,
  isRunning,
  progress,
  lastRunAtMs,
  highlightBotId,
  onRunBacktest,
  onUpdateBotSettings,
  onUpdateAllBotsSettings,
  onRemoveBot,
  onClearAll,
  onGoToLab,
  onInspectBotOnChart,
}) => {
  const [selectedBotFilter, setSelectedBotFilter] = useState<string>('ALL');
  const [outcomeFilter, setOutcomeFilter] = useState<TradeOutcomeFilter>('ALL');
  const autoRanKeyRef = useRef<string>('');

  const currentYear = new Date().getFullYear();
  const availableYears = useMemo(() => {
    const years: number[] = [];
    for (let y = MIN_BACKTEST_YEAR; y <= currentYear; y += 1) {
      years.push(y);
    }
    return years;
  }, [currentYear]);

  const periodKey =
    period.kind === 'year' ? `year_${period.year}` : `days_${period.days}`;

  // Automatically run when entering Backtest page or when new coins are queued for the active period
  const botsSignature = useMemo(() => {
    if (portfolio.needsRunCount === 0) return '';
    return `${periodKey}__${portfolio.runtimes.map((r) => r.bot.id).join(',')}`;
  }, [portfolio.needsRunCount, portfolio.runtimes, periodKey]);

  useEffect(() => {
    if (
      !isRunning &&
      botsSignature &&
      autoRanKeyRef.current !== botsSignature
    ) {
      autoRanKeyRef.current = botsSignature;
      onRunBacktest(period, false);
    }
  }, [isRunning, botsSignature, onRunBacktest, period]);

  useEffect(() => {
    if (
      selectedBotFilter !== 'ALL' &&
      !portfolio.runtimes.some((r) => r.bot.id === selectedBotFilter)
    ) {
      setSelectedBotFilter('ALL');
    }
  }, [portfolio.runtimes, selectedBotFilter]);

  const botById = useMemo(() => {
    const map = new Map<string, BacktestBot>();
    for (const r of portfolio.runtimes) map.set(r.bot.id, r.bot);
    return map;
  }, [portfolio.runtimes]);

  const filteredOpenPositions = useMemo(() => {
    if (selectedBotFilter === 'ALL') return portfolio.allOpenPositions;
    return portfolio.allOpenPositions.filter(
      (item) => item.bot.id === selectedBotFilter
    );
  }, [portfolio.allOpenPositions, selectedBotFilter]);

  const filteredClosedTrades = useMemo(() => {
    return portfolio.allClosedTrades.filter((tr) => {
      if (selectedBotFilter !== 'ALL' && tr.botId !== selectedBotFilter) {
        return false;
      }
      if (outcomeFilter === 'WIN') return tr.pnl > 0;
      if (outcomeFilter === 'LOSS') return tr.pnl <= 0;
      return true;
    });
  }, [portfolio.allClosedTrades, selectedBotFilter, outcomeFilter]);

  const activeWindowLabel = useMemo(() => {
    if (period.kind === 'year') {
      return period.year < currentYear
        ? `${period.year}-01-01 → ${period.year}-12-31`
        : `${period.year}-01-01 → Now`;
    }
    const startMs = Date.now() - period.days * 24 * 60 * 60 * 1000;
    return `Last ${period.days}D · ${formatShortDate(startMs)} → Now`;
  }, [period, currentYear]);

  // Loss Post-Mortem Analytics (respects selectedBotFilter)
  const postMortem = useMemo(() => {
    const scopeTrades =
      selectedBotFilter === 'ALL'
        ? portfolio.allClosedTrades
        : portfolio.allClosedTrades.filter(
            (tr) => tr.botId === selectedBotFilter
          );
    const scopeRuntimes =
      selectedBotFilter === 'ALL'
        ? portfolio.runtimes
        : portfolio.runtimes.filter((r) => r.bot.id === selectedBotFilter);

    type BucketStat = {
      label: string;
      count: number;
      wins: number;
      netPnl: number;
    };
    const makeStat = (label: string): BucketStat => ({
      label,
      count: 0,
      wins: 0,
      netPnl: 0,
    });
    const addTrade = (b: BucketStat, pnl: number) => {
      b.count += 1;
      if (pnl > 0) b.wins += 1;
      b.netPnl += pnl;
    };

    const withTrend = makeStat('With Trend');
    const counterTrend = makeStat('Counter-Trend');
    const trending = makeStat('Trending');
    const chop = makeStat('Sideways / Chop');
    const longSide = makeStat('LONG');
    const shortSide = makeStat('SHORT');

    let stopLossCount = 0;
    let stopOutCount = 0;
    let totalFeesAndSlip = 0;
    let grossProfit = 0;

    for (const tr of scopeTrades) {
      if (tr.entryTrendAlign === 'WITH_TREND') addTrade(withTrend, tr.pnl);
      else if (tr.entryTrendAlign === 'COUNTER_TREND')
        addTrade(counterTrend, tr.pnl);

      if (tr.entryRegime === 'TRENDING') addTrade(trending, tr.pnl);
      else if (tr.entryRegime === 'CHOP') addTrade(chop, tr.pnl);

      if (tr.side === 'LONG') addTrade(longSide, tr.pnl);
      else addTrade(shortSide, tr.pnl);

      if (tr.closedReason === 'STOP_LOSS') stopLossCount += 1;
      if (tr.closedReason === 'STOP_OUT') stopOutCount += 1;
      totalFeesAndSlip += (tr.fee ?? 0) + (tr.slippageCost ?? 0);
      if (tr.grossPnl > 0) grossProfit += tr.grossPnl;
    }

    let skippedSignals = 0;
    let brakeScaledTrades = 0;
    const bucketFreq = new Map<string, number>();
    for (const r of scopeRuntimes) {
      skippedSignals += r.skippedSignals;
      brakeScaledTrades += r.brakeScaledTrades;
      for (const b of r.blockedBuckets) {
        bucketFreq.set(b, (bucketFreq.get(b) ?? 0) + 1);
      }
    }
    const blockedBuckets = Array.from(bucketFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([label]) => label);

    const leakCandidates = [
      withTrend,
      counterTrend,
      trending,
      chop,
      longSide,
      shortSide,
    ].filter((b) => b.count > 0 && b.netPnl < 0);
    leakCandidates.sort((a, b) => a.netPnl - b.netPnl);
    const topLeak = leakCandidates[0] ?? null;

    return {
      totalTrades: scopeTrades.length,
      withTrend,
      counterTrend,
      trending,
      chop,
      longSide,
      shortSide,
      stopLossCount,
      stopOutCount,
      totalFeesAndSlip,
      feeToGrossPct:
        grossProfit > 0 ? (totalFeesAndSlip / grossProfit) * 100 : null,
      skippedSignals,
      brakeScaledTrades,
      blockedBuckets,
      topLeak,
    };
  }, [portfolio.allClosedTrades, portfolio.runtimes, selectedBotFilter]);

  // Empty State
  if (portfolio.runtimes.length === 0) {
    return (
      <section
        aria-label="Backtest Queue Empty State"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl px-6 py-14 text-center flex flex-col items-center justify-center max-w-2xl mx-auto mt-6"
      >
        <div className="w-12 h-12 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mb-4">
          <History className="w-6 h-6 text-sky-400" />
        </div>
        <h1 className="text-lg font-semibold text-slate-100">
          Multi-Pair Historical Backtest
        </h1>
        <p className="mt-2 text-sm text-slate-400 max-w-md leading-relaxed">
          Select strategies across coin pairs in Strategy Lab and click{' '}
          <span className="text-slate-200 font-medium">+ Backtest</span> to queue
          them here, then test by Year ({MIN_BACKTEST_YEAR}–{currentYear}) or
          Last 3D–90D.
        </p>

        <button
          type="button"
          onClick={onGoToLab}
          className="mt-5 h-9 px-4 inline-flex items-center gap-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <FlaskConical className="w-3.5 h-3.5" />
          <span>Browse Strategy Lab</span>
        </button>
      </section>
    );
  }

  const totalBots = portfolio.runtimes.length;

  return (
    <div className="space-y-4">
      {/* Zone 1: Backtest Period Controls & Overall 6-KPI Summary */}
      <section
        aria-label="Backtest Summary and Controls"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        {/* Top Action & Period Control Bar */}
        <div className="px-3.5 sm:px-4 py-3 border-b border-slate-800/80 flex flex-col gap-3">
          {/* Row 1: Title, Capital Summary & Primary Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-center justify-between sm:justify-start gap-2.5 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-4 h-4 text-sky-400 shrink-0" />
                <h1 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
                  Portfolio Backtest
                </h1>
              </div>

              <span
                aria-hidden="true"
                className="hidden sm:inline text-slate-700 text-xs shrink-0"
              >
                ·
              </span>

              <span className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                Capital{' '}
                <span className="text-slate-100 font-semibold">
                  {formatCurrency(portfolio.totalStartingCapital)}
                </span>
              </span>

              {lastRunAtMs && !isRunning && (
                <>
                  <span
                    aria-hidden="true"
                    className="hidden lg:inline text-slate-700 text-xs shrink-0"
                  >
                    ·
                  </span>
                  <span className="hidden lg:inline text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                    Run {formatShortDateTime(lastRunAtMs)}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onToggleLossLearning}
                title="Zero-lookahead Loss-Feedback Learning: skips losing context patterns and trims size on loss streaks"
                className={`h-8 px-2.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  lossLearning
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                    : 'bg-[#090D16] border-slate-700/90 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Loss Learn {lossLearning ? 'On' : 'Off'}</span>
              </button>

              <button
                type="button"
                onClick={() => onRunBacktest(period, true)}
                disabled={isRunning}
                className="flex-1 sm:flex-none h-8 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                {isRunning ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>
                      Running{' '}
                      {progress.total > 0
                        ? `${progress.done}/${progress.total}`
                        : '...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 shrink-0" />
                    <span>Run Backtest</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onGoToLab}
                className="h-8 px-2.5 md:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-200 bg-[#090D16] hover:bg-slate-800 border border-slate-700/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>
                  Add<span className="hidden md:inline"> Strategy</span>
                </span>
              </button>
            </div>
          </div>

          {/* Row 2: Year Selector (2020..Current) + Rolling Last (3D..90D) */}
          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5 pt-2.5 border-t border-slate-800/60">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
              {/* Year Buttons: 2020 through Current Year */}
              <div className="flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto">
                <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                  Year
                </span>
                <div
                  role="group"
                  aria-label="Backtest Year Selector"
                  className="inline-flex items-center bg-[#090D16] border border-slate-800 rounded-lg p-0.5 shrink-0"
                >
                  {availableYears.map((yr) => {
                    const isActive =
                      period.kind === 'year' && period.year === yr;
                    return (
                      <button
                        key={yr}
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          onSelectPeriod({ kind: 'year', year: yr })
                        }
                        title={
                          yr < currentYear
                            ? `Full year ${yr} (${yr}-01-01 to ${yr}-12-31)`
                            : `${yr} YTD (${yr}-01-01 to Now)`
                        }
                        className={`h-7 px-2.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                          isActive
                            ? 'bg-sky-500/20 text-sky-300 font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {yr}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Rolling Last N Days Presets: 3D | 7D | 14D | 30D | 60D | 90D */}
              <div className="flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto">
                <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                  Last
                </span>
                <div
                  role="group"
                  aria-label="Rolling Last Days Presets"
                  className="inline-flex items-center bg-[#090D16] border border-slate-800 rounded-lg p-0.5 shrink-0"
                >
                  {QUICK_RANGE_DAYS.map((days) => {
                    const isActive =
                      period.kind === 'days' && period.days === days;
                    return (
                      <button
                        key={days}
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          onSelectPeriod({ kind: 'days', days })
                        }
                        title={`Last ${days} days up to Now`}
                        className={`h-7 px-2.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                          isActive
                            ? 'bg-sky-500/20 text-sky-300 font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {days}D
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
              {activeWindowLabel}
            </div>
          </div>
        </div>

        {/* 6-Column Overall Backtest KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px bg-slate-800/70">
          <div className="bg-[#0E1420] px-3.5 lg:px-4 py-3 lg:py-3.5 min-w-0">
            <div className="text-[11px] lg:text-xs font-medium text-slate-400 truncate">
              Final Equity
            </div>
            <div className="mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {formatCurrency(portfolio.totalFinalEquity)}
            </div>
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
              Start {formatCurrency(portfolio.totalStartingCapital)}
            </div>
          </div>

          <div className="bg-[#0E1420] px-3.5 lg:px-4 py-3 lg:py-3.5 min-w-0">
            <div className="text-[11px] lg:text-xs font-medium text-slate-400 truncate">
              Net Profit / Loss
            </div>
            <div
              className={`mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums whitespace-nowrap ${
                portfolio.totalNetProfit > 0
                  ? 'text-emerald-400'
                  : portfolio.totalNetProfit < 0
                    ? 'text-rose-400'
                    : 'text-slate-100'
              }`}
            >
              {formatCurrency(portfolio.totalNetProfit, true)}
            </div>
            <div
              className={`mt-0.5 text-[11px] font-mono tabular-nums truncate ${
                portfolio.totalNetProfit > 0
                  ? 'text-emerald-400/80'
                  : portfolio.totalNetProfit < 0
                    ? 'text-rose-400/80'
                    : 'text-slate-500'
              }`}
            >
              {formatPercent(portfolio.totalNetProfitPct)} ROE
              {portfolio.openPositionsCount > 0 ? (
                <span className="text-slate-500">
                  {' '}
                  · Open{' '}
                  <span
                    className={
                      portfolio.totalUnrealizedPnl >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }
                  >
                    {formatCurrency(portfolio.totalUnrealizedPnl, true)}
                  </span>
                </span>
              ) : portfolio.totalClosedTrades > 0 ? (
                <span className="text-slate-500">
                  {' '}
                  · Realized {formatCurrency(portfolio.totalRealizedPnl, true)}
                </span>
              ) : null}
            </div>
          </div>

          <div className="bg-[#0E1420] px-3.5 lg:px-4 py-3 lg:py-3.5 min-w-0">
            <div className="text-[11px] lg:text-xs font-medium text-slate-400 truncate">
              Overall Win Rate
            </div>
            <div className="mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {portfolio.totalClosedTrades > 0
                ? `${portfolio.overallWinRate.toFixed(1)}%`
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
              {portfolio.totalClosedTrades > 0 ? (
                <>
                  <span className="text-emerald-400/90">
                    {portfolio.totalWins}W
                  </span>{' '}
                  /{' '}
                  <span className="text-rose-400/90">
                    {portfolio.totalLosses}L
                  </span>{' '}
                  · {portfolio.totalClosedTrades} trades
                </>
              ) : (
                '0 closed trades'
              )}
            </div>
          </div>

          <div className="bg-[#0E1420] px-3.5 lg:px-4 py-3 lg:py-3.5 min-w-0">
            <div className="text-[11px] lg:text-xs font-medium text-slate-400 truncate">
              Max Drawdown
            </div>
            <div
              className={`mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums whitespace-nowrap ${
                portfolio.overallMaxDrawdownPct >= 10
                  ? 'text-rose-400'
                  : portfolio.overallMaxDrawdownPct > 0
                    ? 'text-amber-300'
                    : 'text-slate-200'
              }`}
            >
              {portfolio.overallMaxDrawdownPct > 0
                ? `-${portfolio.overallMaxDrawdownPct.toFixed(2)}%`
                : '0.00%'}
            </div>
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
              {portfolio.overallMaxDrawdownUsd > 0
                ? `-${formatCurrency(portfolio.overallMaxDrawdownUsd)} peak-to-trough`
                : 'No drawdown yet'}
            </div>
          </div>

          <div className="bg-[#0E1420] px-3.5 lg:px-4 py-3 lg:py-3.5 min-w-0">
            <div className="text-[11px] lg:text-xs font-medium text-slate-400 truncate">
              Profit Factor
            </div>
            <div
              className={`mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums whitespace-nowrap ${
                portfolio.overallProfitFactor !== null &&
                portfolio.overallProfitFactor >= 1.5
                  ? 'text-emerald-400'
                  : portfolio.overallProfitFactor !== null &&
                      portfolio.overallProfitFactor < 1
                    ? 'text-rose-400'
                    : 'text-slate-100'
              }`}
            >
              {formatProfitFactor(portfolio.overallProfitFactor)}
            </div>
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
              {portfolio.totalClosedTrades > 0 ? (
                <>
                  <span className="text-emerald-400/85">
                    +{formatCurrency(portfolio.totalGrossProfit)}
                  </span>{' '}
                  /{' '}
                  <span className="text-rose-400/85">
                    -{formatCurrency(portfolio.totalGrossLoss)}
                  </span>
                </>
              ) : (
                'Gross profit / loss'
              )}
            </div>
          </div>

          <div className="bg-[#0E1420] px-3.5 lg:px-4 py-3 lg:py-3.5 min-w-0">
            <div className="text-[11px] lg:text-xs font-medium text-slate-400 truncate">
              Tested Pairs &amp; Fees
            </div>
            <div className="mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {portfolio.readyBotsCount}
              <span className="text-xs sm:text-sm font-medium text-slate-500">
                {' '}
                / {totalBots}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
              {portfolio.openPositionsCount > 0
                ? `${portfolio.openPositionsCount} open`
                : '0 open'}
              {portfolio.totalCosts > 0
                ? ` · Fee ${formatCurrency(portfolio.totalCosts)}`
                : ''}
            </div>
          </div>
        </div>
      </section>

      {/* Zone 2: Queued Backtest Coins & Strategies Listview Table */}
      <section
        aria-label="Backtest Strategies List"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
              Backtest Queue ({totalBots})
            </h2>
            <span className="hidden xl:inline text-xs text-slate-500 truncate">
              Edit Capital, Size, Lev, Fee &amp; Slippage inline for instant recalculation
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {(() => {
              const firstFee = portfolio.runtimes[0]?.bot.feeRate ?? null;
              const sharedFee =
                firstFee !== null &&
                portfolio.runtimes.every(
                  (r) => Math.abs(r.bot.feeRate - firstFee) < 1e-7
                )
                  ? firstFee
                  : null;
              const firstSlip = portfolio.runtimes[0]?.bot.slippageRate ?? null;
              const sharedSlip =
                firstSlip !== null &&
                portfolio.runtimes.every(
                  (r) => Math.abs(r.bot.slippageRate - firstSlip) < 1e-7
                )
                  ? firstSlip
                  : null;
              return (
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                      All Fee
                    </span>
                    <BotOptionDropdown
                      value={sharedFee}
                      options={FEE_RATE_OPTIONS}
                      formatOption={formatRatePct}
                      placeholder="Mixed"
                      ariaLabel="Set trading fee for all backtest pairs"
                      title="Apply Trading Fee (%) to all backtest pairs"
                      accent="slate"
                      onChange={(feeRate) =>
                        onUpdateAllBotsSettings({ feeRate })
                      }
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                      Slip
                    </span>
                    <BotOptionDropdown
                      value={sharedSlip}
                      options={SLIPPAGE_RATE_OPTIONS}
                      formatOption={formatRatePct}
                      placeholder="Mixed"
                      ariaLabel="Set slippage for all backtest pairs"
                      title="Apply Slippage (%) to all backtest pairs"
                      accent="slate"
                      onChange={(slippageRate) =>
                        onUpdateAllBotsSettings({ slippageRate })
                      }
                    />
                  </div>
                </div>
              );
            })()}

            {selectedBotFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedBotFilter('ALL')}
                className="text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap cursor-pointer"
              >
                Show all bots
              </button>
            )}
            <button
              type="button"
              onClick={onClearAll}
              className="text-xs font-medium text-slate-400 hover:text-rose-400 transition-colors whitespace-nowrap cursor-pointer"
            >
              Clear All
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1120px]">
            <thead>
              <tr className="border-b border-slate-800/70 bg-[#0B101B]/70 text-[11px] font-medium text-slate-400">
                <th className="py-2.5 pl-4 pr-3">Pair &amp; Strategy</th>
                <th className="py-2.5 px-3">Tested Period</th>
                <th className="py-2.5 px-3">Capital · Size · Lev</th>
                <th className="py-2.5 px-3">Fee · Slip</th>
                <th className="py-2.5 px-3 text-right">Profit / Loss</th>
                <th className="py-2.5 px-3 text-right">Win Rate</th>
                <th className="py-2.5 px-3 text-right">Max Drawdown</th>
                <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {portfolio.runtimes.map((rt) => {
                const { bot } = rt;
                const strategyMeta = STRATEGY_MAP[bot.strategyId];
                const strategyName = strategyMeta?.shortName ?? bot.strategyId;
                const isSelected = selectedBotFilter === bot.id;
                const isHighlighted = highlightBotId === bot.id;
                const sizeOptions = SIZE_PERCENT_OPTIONS.includes(bot.sizePercent)
                  ? SIZE_PERCENT_OPTIONS
                  : [...SIZE_PERCENT_OPTIONS, bot.sizePercent].sort((a, b) => a - b);
                const levOptions = LEVERAGE_OPTIONS.includes(bot.leverage)
                  ? LEVERAGE_OPTIONS
                  : [...LEVERAGE_OPTIONS, bot.leverage].sort((a, b) => a - b);
                const feeOptions = FEE_RATE_OPTIONS.some(
                  (f) => Math.abs(f - bot.feeRate) < 1e-7
                )
                  ? FEE_RATE_OPTIONS
                  : [...FEE_RATE_OPTIONS, bot.feeRate].sort((a, b) => a - b);
                const slipOptions = SLIPPAGE_RATE_OPTIONS.some(
                  (s) => Math.abs(s - bot.slippageRate) < 1e-7
                )
                  ? SLIPPAGE_RATE_OPTIONS
                  : [...SLIPPAGE_RATE_OPTIONS, bot.slippageRate].sort(
                      (a, b) => a - b
                    );

                return (
                  <tr
                    key={bot.id}
                    onClick={() =>
                      setSelectedBotFilter((prev) =>
                        prev === bot.id ? 'ALL' : bot.id
                      )
                    }
                    className={`transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-sky-500/[0.08]'
                        : isHighlighted
                          ? 'bg-sky-500/[0.06]'
                          : 'hover:bg-slate-800/35'
                    }`}
                  >
                    {/* Pair & Strategy */}
                    <td className="py-3 pl-4 pr-3 align-middle">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-100 whitespace-nowrap">
                          {bot.pair}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {bot.timeframe}
                        </span>
                        <span aria-hidden="true" className="text-slate-700">
                          ·
                        </span>
                        <span className="font-medium text-slate-200 whitespace-nowrap">
                          {strategyName}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        <span>
                          {rt.status === 'loading'
                            ? 'Loading history...'
                            : rt.status === 'error'
                              ? 'Load failed'
                              : rt.status === 'ready'
                                ? `${rt.evaluatedBars.toLocaleString()} bars`
                                : 'Pending run'}
                        </span>
                        {lossLearning && rt.skippedSignals > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-emerald-400/90">
                              Skipped {rt.skippedSignals}
                            </span>
                          </>
                        )}
                        {rt.openPosition && (
                          <>
                            <span>·</span>
                            <span
                              className={
                                rt.openPosition.side === 'LONG'
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }
                            >
                              Open {rt.openPosition.side}
                            </span>
                          </>
                        )}
                      </div>
                    </td>

                    {/* Tested Period */}
                    <td className="py-3 px-3 align-middle font-mono tabular-nums whitespace-nowrap">
                      {rt.status === 'loading' ? (
                        <span className="text-sky-400 text-[11px]">
                          Fetching candles...
                        </span>
                      ) : rt.status === 'error' ? (
                        <span className="text-rose-400 text-[11px]">
                          {rt.error ?? 'Feed error'}
                        </span>
                      ) : rt.actualFromTime && rt.actualToTime ? (
                        <div>
                          <div className="text-slate-200 font-medium">
                            {formatShortDate(rt.actualFromTime)}{' '}
                            <span className="text-slate-600">→</span>{' '}
                            {formatShortDate(rt.actualToTime)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Mark{' '}
                            {rt.markPrice > 0
                              ? formatPrice(rt.markPrice, bot.pair)
                              : '—'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-500 text-[11px]">
                          Click Run Backtest
                        </span>
                      )}
                    </td>

                    {/* Editable Capital ($), Size (%), Leverage (x) */}
                    <td
                      className="py-3 px-3 align-middle whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-1.5">
                        <BotCapitalInput
                          value={bot.startingCapital}
                          onCommit={(startingCapital) =>
                            onUpdateBotSettings(bot.id, { startingCapital })
                          }
                        />
                        <BotOptionDropdown
                          value={bot.sizePercent}
                          options={sizeOptions}
                          suffix="%"
                          ariaLabel="Position size percentage"
                          title="Position Size (%)"
                          accent="sky"
                          onChange={(sizePercent) =>
                            onUpdateBotSettings(bot.id, { sizePercent })
                          }
                        />
                        <BotOptionDropdown
                          value={bot.leverage}
                          options={levOptions}
                          suffix="x"
                          ariaLabel="Leverage multiplier"
                          title="Leverage"
                          accent="amber"
                          onChange={(leverage) =>
                            onUpdateBotSettings(bot.id, { leverage })
                          }
                        />
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500">
                        Eq{' '}
                        <span className="text-slate-300">
                          {formatCurrency(rt.finalEquity)}
                        </span>
                      </div>
                    </td>

                    {/* Editable Fee (%) & Slippage (%) */}
                    <td
                      className="py-3 px-3 align-middle whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-1.5">
                        <BotOptionDropdown
                          value={bot.feeRate}
                          options={feeOptions}
                          formatOption={formatRatePct}
                          ariaLabel="Trading fee percentage"
                          title="Trading Fee (%)"
                          accent="slate"
                          onChange={(feeRate) =>
                            onUpdateBotSettings(bot.id, { feeRate })
                          }
                        />
                        <BotOptionDropdown
                          value={bot.slippageRate}
                          options={slipOptions}
                          formatOption={formatRatePct}
                          ariaLabel="Slippage percentage"
                          title="Slippage (%)"
                          accent="slate"
                          onChange={(slippageRate) =>
                            onUpdateBotSettings(bot.id, { slippageRate })
                          }
                        />
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500">
                        {rt.totalCosts > 0
                          ? `Paid ${formatCurrency(rt.totalCosts)}`
                          : 'No fees yet'}
                      </div>
                    </td>

                    {/* Profit / Loss */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
                      {rt.status === 'ready' ? (
                        <>
                          <div
                            className={`font-bold ${
                              rt.netProfit > 0
                                ? 'text-emerald-400'
                                : rt.netProfit < 0
                                  ? 'text-rose-400'
                                  : 'text-slate-300'
                            }`}
                          >
                            {formatCurrency(rt.netProfit, true)}{' '}
                            <span className="text-[11px] font-normal opacity-80">
                              ({formatPercent(rt.netProfitPct)})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rt.tradeHistory.length > 0 ? (
                              <>
                                <span className="text-emerald-400/80">
                                  +{formatCurrency(rt.grossProfit)}
                                </span>
                                {' / '}
                                <span className="text-rose-400/80">
                                  -{formatCurrency(rt.grossLoss)}
                                </span>
                              </>
                            ) : (
                              '0 closed'
                            )}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>

                    {/* Win Rate & Profit Factor */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
                      {rt.status === 'ready' ? (
                        <>
                          <div className="text-slate-100 font-semibold">
                            {rt.tradeHistory.length > 0
                              ? `${rt.winRate.toFixed(1)}%`
                              : '—'}
                            {rt.profitFactor !== null && (
                              <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                                PF {formatProfitFactor(rt.profitFactor)}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rt.tradeHistory.length > 0 ? (
                              <>
                                <span className="text-emerald-400/85">
                                  {rt.wins}W
                                </span>
                                {' / '}
                                <span className="text-rose-400/85">
                                  {rt.losses}L
                                </span>
                              </>
                            ) : (
                              '0 trades'
                            )}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>

                    {/* Max Drawdown */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
                      {rt.status === 'ready' ? (
                        <>
                          <div
                            className={`font-semibold ${
                              rt.maxDrawdownPct >= 10
                                ? 'text-rose-400'
                                : rt.maxDrawdownPct > 0
                                  ? 'text-amber-300'
                                  : 'text-slate-400'
                            }`}
                          >
                            {rt.maxDrawdownPct > 0
                              ? `-${rt.maxDrawdownPct.toFixed(2)}%`
                              : '0.00%'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rt.maxDrawdownUsd > 0
                              ? `-${formatCurrency(rt.maxDrawdownUsd)}`
                              : '—'}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>

                    {/* Actions */}
                    <td
                      className="py-3 pl-3 pr-4 align-middle text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectBotOnChart(bot)}
                          title="Open this pair & strategy on Strategy Lab chart"
                          className="h-7 px-2 inline-flex items-center gap-1 text-[11px] font-medium text-slate-200 bg-[#090D16] hover:bg-slate-800 border border-slate-700/90 rounded-md transition-colors cursor-pointer"
                        >
                          <span>Chart</span>
                          <ArrowUpRight className="w-3 h-3 text-slate-400" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onRemoveBot(bot.id)}
                          title="Remove from Backtest"
                          aria-label="Remove from Backtest"
                          className="h-7 w-7 inline-flex items-center justify-center text-slate-400 hover:text-rose-400 bg-[#090D16] hover:bg-slate-800 border border-slate-800 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Zone 2.5: Zero-Lookahead Loss Post-Mortem Analyzer */}
      {(postMortem.totalTrades > 0 || postMortem.skippedSignals > 0) && (
        <section
          aria-label="Loss Post-Mortem Breakdown"
          className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
        >
          <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  lossLearning ? 'text-emerald-400' : 'text-slate-500'
                }`}
              />
              <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
                Loss Post-Mortem
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 truncate">
                {selectedBotFilter === 'ALL'
                  ? `All Pairs · ${postMortem.totalTrades} trades`
                  : `${botById.get(selectedBotFilter)?.pair ?? ''} ${botById.get(selectedBotFilter)?.timeframe ?? ''} · ${postMortem.totalTrades} trades`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
              {postMortem.topLeak && (
                <span className="text-rose-400 whitespace-nowrap">
                  Top Leak: {postMortem.topLeak.label} (
                  {formatCurrency(postMortem.topLeak.netPnl, true)})
                </span>
              )}
              {lossLearning ? (
                <span className="text-emerald-400/90 whitespace-nowrap">
                  Skipped {postMortem.skippedSignals} weak · Braked{' '}
                  {postMortem.brakeScaledTrades}
                </span>
              ) : (
                <span className="text-amber-300/90 whitespace-nowrap">
                  Loss Learn Off · Baseline
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-px bg-slate-800/70">
            {/* 1. Macro Trend (EMA 200) */}
            <div className="bg-[#0E1420] px-3.5 py-3 space-y-2">
              <div className="text-[11px] font-medium text-slate-400">
                Macro Trend (EMA 200)
              </div>
              {[postMortem.withTrend, postMortem.counterTrend].map((b) => {
                const wr = b.count > 0 ? (b.wins / b.count) * 100 : null;
                return (
                  <div
                    key={b.label}
                    className="flex items-baseline justify-between gap-2 text-xs font-mono tabular-nums"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-sans text-slate-200 font-medium">
                        {b.label}
                      </span>
                      <span className="ml-1.5 text-[11px] text-slate-500">
                        {b.count}t · {wr !== null ? `${wr.toFixed(0)}%` : '—'}
                      </span>
                    </div>
                    <span
                      className={`font-semibold whitespace-nowrap ${
                        b.netPnl > 0
                          ? 'text-emerald-400'
                          : b.netPnl < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {b.count > 0 ? formatCurrency(b.netPnl, true) : '—'}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* 2. Market Regime (ADX) */}
            <div className="bg-[#0E1420] px-3.5 py-3 space-y-2">
              <div className="text-[11px] font-medium text-slate-400">
                Market Regime (ADX)
              </div>
              {[postMortem.trending, postMortem.chop].map((b) => {
                const wr = b.count > 0 ? (b.wins / b.count) * 100 : null;
                return (
                  <div
                    key={b.label}
                    className="flex items-baseline justify-between gap-2 text-xs font-mono tabular-nums"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-sans text-slate-200 font-medium">
                        {b.label}
                      </span>
                      <span className="ml-1.5 text-[11px] text-slate-500">
                        {b.count}t · {wr !== null ? `${wr.toFixed(0)}%` : '—'}
                      </span>
                    </div>
                    <span
                      className={`font-semibold whitespace-nowrap ${
                        b.netPnl > 0
                          ? 'text-emerald-400'
                          : b.netPnl < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {b.count > 0 ? formatCurrency(b.netPnl, true) : '—'}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* 3. Direction (LONG vs SHORT) */}
            <div className="bg-[#0E1420] px-3.5 py-3 space-y-2">
              <div className="text-[11px] font-medium text-slate-400">
                Direction Split
              </div>
              {[postMortem.longSide, postMortem.shortSide].map((b) => {
                const wr = b.count > 0 ? (b.wins / b.count) * 100 : null;
                return (
                  <div
                    key={b.label}
                    className="flex items-baseline justify-between gap-2 text-xs font-mono tabular-nums"
                  >
                    <div className="min-w-0 truncate">
                      <span
                        className={`font-semibold ${
                          b.label === 'LONG'
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {b.label === 'LONG' ? '▲ LONG' : '▼ SHORT'}
                      </span>
                      <span className="ml-1.5 text-[11px] text-slate-500">
                        {b.count}t · {wr !== null ? `${wr.toFixed(0)}%` : '—'}
                      </span>
                    </div>
                    <span
                      className={`font-semibold whitespace-nowrap ${
                        b.netPnl > 0
                          ? 'text-emerald-400'
                          : b.netPnl < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {b.count > 0 ? formatCurrency(b.netPnl, true) : '—'}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* 4. Stops, Fee Drag & Learned Blocks */}
            <div className="bg-[#0E1420] px-3.5 py-3 space-y-2">
              <div className="text-[11px] font-medium text-slate-400">
                Stops, Fees &amp; Learned Blocks
              </div>
              <div className="flex items-baseline justify-between gap-2 text-xs font-mono tabular-nums">
                <span className="font-sans text-slate-200 font-medium">
                  SL / Stop-Out
                </span>
                <span className="text-slate-300">
                  {postMortem.stopLossCount} SL
                  {postMortem.stopOutCount > 0
                    ? ` · ${postMortem.stopOutCount} SO`
                    : ''}
                  <span className="text-slate-600"> · </span>
                  <span className="text-amber-300/90">
                    Fee {formatCurrency(postMortem.totalFeesAndSlip)}
                  </span>
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {lossLearning && postMortem.blockedBuckets.length > 0 ? (
                  <>
                    <span className="text-emerald-400/90">Blocked:</span>{' '}
                    {postMortem.blockedBuckets.join(' · ')}
                  </>
                ) : lossLearning ? (
                  <span className="text-slate-500">
                    No weak patterns triggered yet
                  </span>
                ) : (
                  <span className="text-slate-500">
                    Turn Loss Learn On to block repeat leaks
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Zone 3: Combined Backtest Trade History */}
      <section
        aria-label="Combined Backtest Trade History"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
              Backtest Trade History
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
              {filteredOpenPositions.length} open · {filteredClosedTrades.length}{' '}
              closed
            </span>
          </div>

          <div className="flex items-center bg-[#090D16] border border-slate-800 rounded-md p-0.5 shrink-0">
            {(['ALL', 'WIN', 'LOSS'] as TradeOutcomeFilter[]).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setOutcomeFilter(opt)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  outcomeFilter === opt
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt === 'ALL' ? 'All' : opt === 'WIN' ? 'Profit' : 'Loss'}
              </button>
            ))}
          </div>
        </div>

        {/* Bot Filter Strip */}
        {totalBots > 1 && (
          <div className="px-3.5 sm:px-4 py-2 bg-[#0B101B]/70 border-b border-slate-800/70 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedBotFilter('ALL')}
              className={`h-7 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedBotFilter === 'ALL'
                  ? 'bg-slate-700/90 border-slate-600 text-white'
                  : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              All Pairs ({totalBots})
            </button>
            {portfolio.runtimes.map((rt) => {
              const sName =
                STRATEGY_MAP[rt.bot.strategyId]?.shortName ?? rt.bot.strategyId;
              const active = selectedBotFilter === rt.bot.id;
              return (
                <button
                  key={rt.bot.id}
                  type="button"
                  onClick={() => setSelectedBotFilter(rt.bot.id)}
                  className={`h-7 px-2.5 text-xs font-mono tabular-nums rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? 'bg-sky-500/15 border-sky-500/45 text-sky-200'
                      : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>
                    {rt.bot.pair} {rt.bot.timeframe}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="font-sans">{sName}</span>
                  <span className="text-slate-500">
                    ({rt.tradeHistory.length})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Open Positions at end of Backtest Window */}
        {filteredOpenPositions.length > 0 && (
          <div className="divide-y divide-slate-800/60 border-b border-slate-800/80 bg-[#11192A]/70">
            {filteredOpenPositions.map((item) => {
              const sName =
                STRATEGY_MAP[item.bot.strategyId]?.shortName ??
                item.bot.strategyId;
              const inProfit = item.unrealizedPnl >= 0;
              return (
                <div
                  key={`bt-open-${item.bot.id}-${item.position.id}`}
                  onClick={() => onInspectBotOnChart(item.bot)}
                  className="px-3.5 sm:px-4 py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-3 text-xs font-mono tabular-nums hover:bg-slate-800/35 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className="text-[11px] font-sans font-semibold text-sky-400">
                      Open
                    </span>
                    <span className="font-bold text-slate-100">
                      {item.bot.pair}
                    </span>
                    <span className="text-slate-400">{item.bot.timeframe}</span>
                    <span className="text-slate-600">·</span>
                    <span className="font-sans text-slate-300">{sName}</span>
                    <span className="text-slate-600">·</span>
                    <span
                      className={`font-bold ${
                        item.position.side === 'LONG'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {item.position.side === 'LONG' ? '▲ LONG' : '▼ SHORT'}{' '}
                      {item.position.leverage}x
                    </span>
                    <span className="text-slate-500">
                      Margin {formatCurrency(item.position.margin)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-x-3.5 gap-y-1 text-[11px] text-slate-400">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        Entry{' '}
                        <span className="text-slate-200">
                          {formatPrice(
                            item.position.marketEntryPrice ??
                              item.position.entryPrice,
                            item.bot.pair
                          )}
                        </span>
                      </span>
                      <span>
                        Mark{' '}
                        <span className="text-slate-200">
                          {formatPrice(item.markPrice, item.bot.pair)}
                        </span>
                      </span>
                    </div>
                    <span
                      className={`text-xs font-bold whitespace-nowrap ${
                        inProfit ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatCurrency(item.unrealizedPnl, true)} (
                      {formatPercent(item.unrealizedPnlPct)})
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Closed Backtest Trades Table */}
        {filteredClosedTrades.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-slate-500">
            {isRunning
              ? 'Loading historical Binance candles and simulating trades...'
              : portfolio.allClosedTrades.length === 0
                ? 'No closed trades in this historical range. Try choosing an earlier Start Date and clicking Run Backtest.'
                : 'No closed trades match the current filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/70 bg-[#0B101B]/60 text-[11px] font-medium text-slate-400">
                  <th className="py-2 pl-3.5 sm:pl-4 pr-2.5">Bot / Pair</th>
                  <th className="py-2 px-2.5">Side</th>
                  <th className="hidden lg:table-cell py-2 px-3 text-right">
                    Margin
                  </th>
                  <th className="hidden sm:table-cell py-2 px-2.5">
                    Entry → Exit
                  </th>
                  <th className="hidden lg:table-cell py-2 px-3">Closed</th>
                  <th className="py-2 px-2.5">Exit Reason</th>
                  <th className="py-2 pl-2.5 pr-3.5 sm:pr-4 text-right">
                    Net P&amp;L
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs font-mono tabular-nums">
                {filteredClosedTrades.map((tr) => {
                  const sName =
                    STRATEGY_MAP[tr.strategyId]?.shortName ?? tr.strategyId;
                  const reason = formatReasonLabel(tr.closedReason);
                  const bot = botById.get(tr.botId);
                  return (
                    <tr
                      key={tr.id}
                      onClick={() => {
                        if (bot) onInspectBotOnChart(bot);
                      }}
                      className="hover:bg-slate-800/35 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 pl-3.5 sm:pl-4 pr-2.5 whitespace-nowrap">
                        <div>
                          <span className="font-bold text-slate-100">
                            {tr.pair}
                          </span>
                          <span className="ml-1.5 text-[11px] text-slate-400">
                            {tr.timeframe}
                          </span>
                          <span className="hidden xl:inline mx-1.5 text-slate-700">
                            ·
                          </span>
                          <span className="hidden xl:inline font-sans text-slate-300">
                            {sName}
                          </span>
                        </div>
                        <div className="xl:hidden text-[11px] font-sans text-slate-400">
                          {sName}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            tr.side === 'LONG'
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {tr.side === 'LONG' ? '▲ LONG' : '▼ SHORT'}
                        </span>
                        <span className="ml-1 text-[11px] text-slate-500">
                          {tr.leverage}x
                        </span>
                        <div className="lg:hidden text-[10px] text-slate-500">
                          {formatCurrency(tr.margin)}
                        </div>
                      </td>
                      <td className="hidden lg:table-cell py-2.5 px-3 text-right whitespace-nowrap text-slate-300">
                        {formatCurrency(tr.margin)}
                      </td>
                      <td className="hidden sm:table-cell py-2.5 px-2.5 whitespace-nowrap text-slate-300">
                        {formatPrice(
                          tr.marketEntryPrice ?? tr.entryPrice,
                          tr.pair
                        )}{' '}
                        <span className="text-slate-600">→</span>{' '}
                        {formatPrice(
                          tr.marketExitPrice ?? tr.exitPrice,
                          tr.pair
                        )}
                      </td>
                      <td className="hidden lg:table-cell py-2.5 px-3 whitespace-nowrap text-[11px] text-slate-400">
                        {formatShortDateTime(tr.exitTime)}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <div className={`font-sans font-medium ${reason.colorClass}`}>
                          {reason.label}
                        </div>
                        <div className="lg:hidden text-[10px] text-slate-500">
                          {formatShortDateTime(tr.exitTime)}
                        </div>
                      </td>
                      <td className="py-2.5 pl-2.5 pr-3.5 sm:pr-4 text-right whitespace-nowrap">
                        <div
                          className={`font-bold ${
                            tr.pnl > 0
                              ? 'text-emerald-400'
                              : tr.pnl < 0
                                ? 'text-rose-400'
                                : 'text-slate-300'
                          }`}
                        >
                          {formatCurrency(tr.pnl, true)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            tr.pnl > 0
                              ? 'text-emerald-400/80'
                              : tr.pnl < 0
                                ? 'text-rose-400/80'
                                : 'text-slate-500'
                          }`}
                        >
                          {formatPercent(tr.pnlPercent)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
