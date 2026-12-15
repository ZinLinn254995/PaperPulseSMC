import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  FlaskConical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  ClosedTradeReason,
  FeedStatus,
  LiveTestBot,
  LiveTestBotRuntime,
  LiveTestClosedTrade,
  LiveTestLimitOrderItem,
  LiveTestOpenPositionItem,
} from '../types/trading';
import {
  formatCurrency,
  formatPercent,
  formatPrice,
} from '../engine/marketEngine';
import { STRATEGY_MAP } from '../engine/smcMlEngine';

interface LiveTestPortfolioData {
  runtimes: LiveTestBotRuntime[];
  allOpenPositions: LiveTestOpenPositionItem[];
  allLimitOrders: LiveTestLimitOrderItem[];
  allClosedTrades: LiveTestClosedTrade[];
  totalStartingCapital: number;
  totalLiveEquity: number;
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
  activeBotsCount: number;
  pausedBotsCount: number;
  openPositionsCount: number;
  pendingLimitsCount: number;
  totalSkippedSignals: number;
  totalBrakeScaledTrades: number;
}

interface LiveTestPageProps {
  portfolio: LiveTestPortfolioData;
  lossLearning: boolean;
  onToggleLossLearning: () => void;
  feedStatus: FeedStatus;
  isSyncing: boolean;
  highlightBotId: string | null;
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
  onToggleBot: (botId: string) => void;
  onPauseAll: () => void;
  onResumeAll: () => void;
  onResetBot: (botId: string) => void;
  onRemoveBot: (botId: string) => void;
  onSyncAll: () => void;
  onGoToLab: () => void;
  onInspectBotOnChart: (bot: LiveTestBot) => void;
}

type TradeOutcomeFilter = 'ALL' | 'WIN' | 'LOSS';

const SIZE_PERCENT_OPTIONS = [10, 20, 25, 30, 50, 75, 100];
const LEVERAGE_OPTIONS = [1, 2, 3, 5, 10, 20];
const FEE_RATE_OPTIONS = [0, 0.0002, 0.0004, 0.0005, 0.00075, 0.001, 0.0015, 0.002];
const SLIPPAGE_RATE_OPTIONS = [0, 0.0001, 0.0002, 0.0003, 0.0005, 0.001, 0.0015, 0.002];

function formatRatePct(rate: number): string {
  const pct = rate * 100;
  if (pct === 0) return '0%';
  return `${Number(pct.toFixed(3))}%`;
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

function formatElapsed(startedAt: number, endMs: number): string {
  const diffSec = Math.max(0, Math.floor((endMs - startedAt) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    const remM = mins % 60;
    return remM > 0 ? `${hours}h ${remM}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

function formatShortDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
      return { label: 'Paused', colorClass: 'text-slate-400' };
    default:
      return { label: reason, colorClass: 'text-slate-400' };
  }
}

export const LiveTestPage: React.FC<LiveTestPageProps> = ({
  portfolio,
  lossLearning,
  onToggleLossLearning,
  feedStatus,
  isSyncing,
  highlightBotId,
  onUpdateBotSettings,
  onUpdateAllBotsSettings,
  onToggleBot,
  onPauseAll,
  onResumeAll,
  onResetBot,
  onRemoveBot,
  onSyncAll,
  onGoToLab,
  onInspectBotOnChart,
}) => {
  const [selectedBotFilter, setSelectedBotFilter] = useState<string>('ALL');
  const [outcomeFilter, setOutcomeFilter] = useState<TradeOutcomeFilter>('ALL');
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (portfolio.activeBotsCount === 0) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [portfolio.activeBotsCount]);

  useEffect(() => {
    if (
      selectedBotFilter !== 'ALL' &&
      !portfolio.runtimes.some((r) => r.bot.id === selectedBotFilter)
    ) {
      setSelectedBotFilter('ALL');
    }
  }, [portfolio.runtimes, selectedBotFilter]);

  const botById = useMemo(() => {
    const map = new Map<string, LiveTestBot>();
    for (const r of portfolio.runtimes) map.set(r.bot.id, r.bot);
    return map;
  }, [portfolio.runtimes]);

  const filteredOpenPositions = useMemo(() => {
    if (selectedBotFilter === 'ALL') return portfolio.allOpenPositions;
    return portfolio.allOpenPositions.filter(
      (item) => item.bot.id === selectedBotFilter
    );
  }, [portfolio.allOpenPositions, selectedBotFilter]);

  const filteredLimitOrders = useMemo(() => {
    if (selectedBotFilter === 'ALL') return portfolio.allLimitOrders;
    return portfolio.allLimitOrders.filter(
      (item) => item.bot.id === selectedBotFilter
    );
  }, [portfolio.allLimitOrders, selectedBotFilter]);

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

  // Empty State
  if (portfolio.runtimes.length === 0) {
    return (
      <section
        aria-label="Live Test Portfolio Empty State"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl px-6 py-14 text-center flex flex-col items-center justify-center max-w-2xl mx-auto mt-6"
      >
        <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mb-4">
          <Wallet className="w-6 h-6 text-emerald-400" />
        </div>
        <h1 className="text-lg font-semibold text-slate-100">
          Multi-Pair Live Forward Test
        </h1>
        <p className="mt-2 text-sm text-slate-400 max-w-md leading-relaxed">
          Pick strategies across multiple coin pairs in Strategy Lab and click{' '}
          <span className="text-slate-200 font-medium">+ Live Test</span> to run
          each bot with its own Capital, Size, and Leverage in real time.
        </p>

        <button
          type="button"
          onClick={onGoToLab}
          className="mt-5 h-9 px-4 inline-flex items-center gap-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <FlaskConical className="w-3.5 h-3.5" />
          <span>Browse Strategy Lab</span>
        </button>
      </section>
    );
  }

  const totalBots = portfolio.runtimes.length;
  const hasRunningBots = portfolio.activeBotsCount > 0;
  const usedMarginPct =
    portfolio.totalLiveEquity > 0
      ? Math.min(
          100,
          (portfolio.totalAllocatedMargin / portfolio.totalLiveEquity) * 100
        )
      : 0;

  return (
    <div className="space-y-4">
      {/* Zone 1: Overall Portfolio Summary */}
      <section
        aria-label="Live Portfolio Summary"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        {/* Top Action Strip */}
        <div className="px-3.5 sm:px-4 py-3 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center justify-between sm:justify-start gap-2.5 sm:gap-3 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Wallet
                className={`w-4 h-4 shrink-0 ${
                  hasRunningBots ? 'text-emerald-400' : 'text-slate-500'
                }`}
              />
              <h1 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
                Live Test Portfolio
              </h1>
              {/* Compact live status dot for mobile & portrait tablet (<1024px) */}
              <span
                title={
                  !hasRunningBots
                    ? 'All Paused'
                    : feedStatus === 'live'
                      ? 'Live Stream'
                      : feedStatus === 'polling'
                        ? 'Polling Feed'
                        : 'Connecting'
                }
                className={`lg:hidden w-1.5 h-1.5 rounded-full shrink-0 ${
                  !hasRunningBots
                    ? 'bg-slate-500'
                    : feedStatus === 'live'
                      ? 'bg-emerald-400'
                      : feedStatus === 'polling'
                        ? 'bg-amber-400'
                        : 'bg-slate-500'
                }`}
              />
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

            <span
              aria-hidden="true"
              className="hidden lg:inline text-slate-700 text-xs shrink-0"
            >
              ·
            </span>

            <span className="hidden lg:flex items-center gap-1.5 text-xs text-slate-400 whitespace-nowrap shrink-0">
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full ${
                  !hasRunningBots
                    ? 'bg-slate-500'
                    : feedStatus === 'live'
                      ? 'bg-emerald-400'
                      : feedStatus === 'polling'
                        ? 'bg-amber-400'
                        : 'bg-slate-500'
                }`}
              />
              <span>
                {!hasRunningBots
                  ? 'All Paused'
                  : feedStatus === 'live'
                    ? 'Live Stream'
                    : feedStatus === 'polling'
                      ? 'Polling Feed'
                      : 'Connecting'}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-[1fr_auto_1fr] sm:flex items-center gap-2 shrink-0">
            {hasRunningBots ? (
              <button
                type="button"
                onClick={onPauseAll}
                className="h-8 px-2.5 lg:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-200 bg-[#090D16] hover:bg-slate-800 border border-slate-700/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>Pause All</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onResumeAll}
                className="h-8 px-2.5 lg:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 shrink-0" />
                <span>Resume All</span>
              </button>
            )}

            <button
              type="button"
              onClick={onSyncAll}
              disabled={isSyncing}
              title="Re-sync all pairs with latest Binance candles"
              aria-label="Sync all live pairs"
              className="h-8 w-8 lg:w-auto lg:px-2.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-300 bg-[#090D16] hover:bg-slate-800 border border-slate-700/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span className="hidden lg:inline">Sync</span>
            </button>

            <button
              type="button"
              onClick={onGoToLab}
              className="h-8 px-2.5 md:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>
                Add<span className="hidden md:inline"> Strategy</span>
              </span>
            </button>
          </div>
        </div>

        {/* 6-Column Overall Portfolio KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px bg-slate-800/70">
          <div className="bg-[#0E1420] px-3.5 lg:px-4 py-3 lg:py-3.5 min-w-0">
            <div className="text-[11px] lg:text-xs font-medium text-slate-400 truncate">
              Total Equity
            </div>
            <div className="mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {formatCurrency(portfolio.totalLiveEquity)}
            </div>
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
              Start {formatCurrency(portfolio.totalStartingCapital)}
              {portfolio.totalAllocatedMargin > 0
                ? ` · Used ${formatCurrency(portfolio.totalAllocatedMargin)} (${usedMarginPct.toFixed(0)}%)`
                : ''}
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
                '0 closed trades yet'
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
              Active Bots &amp; Fees
            </div>
            <div className="mt-1 font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {portfolio.activeBotsCount}
              <span className="text-xs sm:text-sm font-medium text-slate-500">
                {' '}
                / {totalBots}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 truncate">
              {portfolio.openPositionsCount} open
              {portfolio.pendingLimitsCount > 0
                ? ` · ${portfolio.pendingLimitsCount} limit`
                : ''}
              {portfolio.totalCosts > 0
                ? ` · Fee ${formatCurrency(portfolio.totalCosts)}`
                : ' positions'}
            </div>
          </div>
        </div>
      </section>

      {/* Zone 2: Active Live Test Bots Listview Table */}
      <section
        aria-label="Live Test Bots"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
              Live Bots ({totalBots})
            </h2>
            <span className="hidden xl:inline text-xs text-slate-500 truncate">
              Edit Capital, Size, Lev, Fee &amp; Slippage inline · click a row to filter history
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleLossLearning}
              title="Zero-lookahead Loss-Feedback Learning: skips losing context patterns and trims size on loss streaks"
              className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                lossLearning
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                  : 'bg-[#090D16] border-slate-700/90 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
            >
              <ShieldCheck className="w-3 h-3 shrink-0" />
              <span>Loss Learn {lossLearning ? 'On' : 'Off'}</span>
            </button>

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
                      ariaLabel="Set trading fee for all live bots"
                      title="Apply Trading Fee (%) to all live bots"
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
                      ariaLabel="Set slippage for all live bots"
                      title="Apply Slippage (%) to all live bots"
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
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1160px]">
            <thead>
              <tr className="border-b border-slate-800/70 bg-[#0B101B]/70 text-[11px] font-medium text-slate-400">
                <th className="py-2.5 pl-4 pr-3">Pair &amp; Strategy</th>
                <th className="py-2.5 px-3">Live Price</th>
                <th className="py-2.5 px-3">Capital · Size · Lev</th>
                <th className="py-2.5 px-3">Fee · Slip</th>
                <th className="py-2.5 px-3">Position / Signal</th>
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
                const elapsed = formatElapsed(
                  bot.startedAt,
                  bot.isRunning ? nowTick : (bot.stoppedAt ?? nowTick)
                );
                const sig = rt.latestSignal?.signal ?? 'WAIT';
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
                          ? 'bg-emerald-500/[0.07]'
                          : 'hover:bg-slate-800/35'
                    }`}
                  >
                    {/* Pair & Strategy */}
                    <td className="py-3 pl-4 pr-3 align-middle">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            rt.error
                              ? 'bg-rose-500'
                              : bot.isRunning
                                ? 'bg-emerald-400'
                                : 'bg-slate-600'
                          }`}
                        />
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
                      <div className="mt-0.5 pl-4 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        <span>{bot.isRunning ? 'Running' : 'Paused'}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {elapsed}
                        </span>
                        {lossLearning && rt.skippedSignals > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-emerald-400/90">
                              Skipped {rt.skippedSignals}
                            </span>
                          </>
                        )}
                      </div>
                    </td>

                    {/* Live Price */}
                    <td className="py-3 px-3 align-middle font-mono tabular-nums whitespace-nowrap">
                      {rt.livePrice > 0 ? (
                        <div>
                          <div className="font-semibold text-slate-100">
                            {formatPrice(rt.livePrice, bot.pair)}
                          </div>
                          <div
                            className={`text-[11px] ${
                              rt.priceChange24h >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {rt.priceChange24h >= 0 ? '▲' : '▼'}{' '}
                            {formatPercent(rt.priceChange24h)}
                          </div>
                        </div>
                      ) : rt.error ? (
                        <span className="text-rose-400 text-[11px]">
                          Feed error
                        </span>
                      ) : (
                        <span className="text-slate-500 text-[11px]">
                          Syncing...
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
                          {formatCurrency(rt.liveEquity)}
                        </span>
                        {rt.allocatedMargin > 0 && (
                          <span className="text-sky-400/90">
                            {' '}
                            · In use {formatCurrency(rt.allocatedMargin)}
                          </span>
                        )}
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

                    {/* Open Position / Pending Limit / Signal */}
                    <td className="py-3 px-3 align-middle font-mono tabular-nums whitespace-nowrap">
                      {rt.openPosition ? (
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-semibold ${
                                rt.openPosition.side === 'LONG'
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              {rt.openPosition.side === 'LONG'
                                ? '▲ LONG'
                                : '▼ SHORT'}
                            </span>
                            <span
                              className={`font-bold ${
                                rt.unrealizedPnl >= 0
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              {formatCurrency(rt.unrealizedPnl, true)}
                            </span>
                            <span
                              className={`text-[11px] ${
                                rt.unrealizedPnl >= 0
                                  ? 'text-emerald-400/80'
                                  : 'text-rose-400/80'
                              }`}
                            >
                              ({formatPercent(rt.unrealizedPnlPct)})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Entry{' '}
                            {formatPrice(
                              rt.openPosition.marketEntryPrice ??
                                rt.openPosition.entryPrice,
                              bot.pair
                            )}
                          </div>
                        </div>
                      ) : rt.limitOrders[0] ? (
                        <div>
                          <div className="font-semibold text-amber-300">
                            LIMIT {rt.limitOrders[0].side}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            @{' '}
                            {formatPrice(rt.limitOrders[0].limitPrice, bot.pair)}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <span
                            className={`font-semibold ${
                              sig === 'LONG'
                                ? 'text-emerald-400'
                                : sig === 'SHORT'
                                  ? 'text-rose-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {sig}
                          </span>
                          <div className="text-[11px] font-sans text-slate-500">
                            {rt.isLoading
                              ? 'Loading candles...'
                              : bot.isRunning
                                ? 'Watching live'
                                : 'Paused'}
                          </div>
                        </div>
                      )}
                    </td>

                    {/* Profit / Loss (Net + % + Gross W/L) */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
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
                    </td>

                    {/* Win Rate, W/L & Profit Factor */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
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
                    </td>

                    {/* Max Drawdown (% & USD) */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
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
                          onClick={() => onToggleBot(bot.id)}
                          title={bot.isRunning ? 'Pause bot' : 'Resume bot'}
                          className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                            bot.isRunning
                              ? 'bg-[#090D16] border-slate-700/90 text-amber-300 hover:bg-slate-800'
                              : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                          }`}
                        >
                          {bot.isRunning ? (
                            <>
                              <Pause className="w-3 h-3" />
                              <span>Pause</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3 h-3" />
                              <span>Resume</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => onResetBot(bot.id)}
                          title="Restart live test from Now"
                          aria-label="Restart bot from now"
                          className="h-7 w-7 inline-flex items-center justify-center text-slate-400 hover:text-sky-300 bg-[#090D16] hover:bg-slate-800 border border-slate-800 rounded-md transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onRemoveBot(bot.id)}
                          title="Remove bot from Live Test"
                          aria-label="Remove bot"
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

      {/* Zone 3: Combined Live Trade History across ALL Bots */}
      <section
        aria-label="Combined Live Trade History"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
              Combined Live Trade History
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
              All Bots ({totalBots})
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

        {/* Active Open Positions across filtered bots */}
        {filteredOpenPositions.length > 0 && (
          <div className="divide-y divide-slate-800/60 border-b border-slate-800/80 bg-[#11192A]/70">
            {filteredOpenPositions.map((item) => {
              const sName =
                STRATEGY_MAP[item.bot.strategyId]?.shortName ??
                item.bot.strategyId;
              const inProfit = item.unrealizedPnl >= 0;
              return (
                <div
                  key={`open-${item.bot.id}-${item.position.id}`}
                  onClick={() => onInspectBotOnChart(item.bot)}
                  className="px-3.5 sm:px-4 py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-3 text-xs font-mono tabular-nums hover:bg-slate-800/35 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className="text-[11px] font-sans font-semibold text-sky-400 uppercase tracking-wide">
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
                          {formatPrice(item.livePrice, item.bot.pair)}
                        </span>
                      </span>
                      {item.position.takeProfit != null && (
                        <span>
                          TP{' '}
                          <span className="text-emerald-400/90">
                            {formatPrice(item.position.takeProfit, item.bot.pair)}
                          </span>
                        </span>
                      )}
                      {item.position.stopLoss != null && (
                        <span>
                          SL{' '}
                          <span className="text-rose-400/90">
                            {formatPrice(item.position.stopLoss, item.bot.pair)}
                          </span>
                        </span>
                      )}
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

        {/* Pending Limit Orders */}
        {filteredLimitOrders.length > 0 && (
          <div className="divide-y divide-slate-800/60 border-b border-slate-800/80 bg-[#0C1320]">
            {filteredLimitOrders.map((item) => {
              const sName =
                STRATEGY_MAP[item.bot.strategyId]?.shortName ??
                item.bot.strategyId;
              return (
                <div
                  key={`lim-${item.bot.id}-${item.order.id}`}
                  onClick={() => onInspectBotOnChart(item.bot)}
                  className="px-3.5 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums hover:bg-slate-800/35 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-sans font-semibold text-amber-300 uppercase tracking-wide">
                      Pending Limit
                    </span>
                    <span className="font-bold text-slate-100">
                      {item.bot.pair}
                    </span>
                    <span className="text-slate-400">{item.bot.timeframe}</span>
                    <span className="text-slate-600">·</span>
                    <span className="font-sans text-slate-300">{sName}</span>
                    <span
                      className={`font-semibold ${
                        item.order.side === 'LONG'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {item.order.side}
                    </span>
                  </div>
                  <div className="flex items-center gap-3.5 text-[11px] text-slate-400">
                    <span>
                      Limit @{' '}
                      <span className="text-amber-300">
                        {formatPrice(item.order.limitPrice, item.bot.pair)}
                      </span>
                    </span>
                    <span>
                      Mark {formatPrice(item.livePrice, item.bot.pair)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Closed Trades Table (Responsive Zero-Scroll on Tablet & Mobile) */}
        {filteredClosedTrades.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-slate-500">
            {portfolio.allClosedTrades.length === 0
              ? 'No closed live trades yet. Your active bots are monitoring real-time Binance candles and sharing the live pool automatically.'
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
