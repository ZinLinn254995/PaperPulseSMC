import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Clock,
  FlaskConical,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Trash2,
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
  totalUnrealizedPnl: number;
  totalNetProfit: number;
  totalNetProfitPct: number;
  totalWins: number;
  totalLosses: number;
  totalClosedTrades: number;
  overallWinRate: number;
  activeBotsCount: number;
  pausedBotsCount: number;
  openPositionsCount: number;
  pendingLimitsCount: number;
}

interface LiveTestPageProps {
  portfolio: LiveTestPortfolioData;
  feedStatus: FeedStatus;
  isSyncing: boolean;
  highlightBotId: string | null;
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
  feedStatus,
  isSyncing,
  highlightBotId,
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

  // Keep running durations gently updated every 15s
  useEffect(() => {
    if (portfolio.activeBotsCount === 0) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [portfolio.activeBotsCount]);

  // Reset bot filter if the filtered bot was removed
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

  // Empty State when no bots have been added yet
  if (portfolio.runtimes.length === 0) {
    return (
      <section
        aria-label="Live Test Portfolio Empty State"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl px-6 py-16 text-center flex flex-col items-center justify-center max-w-2xl mx-auto mt-6"
      >
        <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mb-4">
          <Radio className="w-6 h-6 text-emerald-400" />
        </div>
        <h1 className="text-lg font-semibold text-slate-100">
          No Live Test Bots Yet
        </h1>
        <p className="mt-2 text-sm text-slate-400 max-w-md leading-relaxed">
          Find winning strategies across multiple coin pairs in Strategy Lab,
          then click <span className="text-slate-200 font-medium">+ Live Test</span>{' '}
          to forward-test them together in real time.
        </p>
        <button
          type="button"
          onClick={onGoToLab}
          className="mt-6 h-9 px-4 inline-flex items-center gap-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <FlaskConical className="w-3.5 h-3.5" />
          <span>Browse Strategy Lab</span>
        </button>
      </section>
    );
  }

  const totalBots = portfolio.runtimes.length;
  const hasRunningBots = portfolio.activeBotsCount > 0;

  return (
    <div className="space-y-4">
      {/* Zone 1: Combined Portfolio Summary */}
      <section
        aria-label="Combined Live Portfolio Summary"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        {/* Top Action Strip */}
        <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Radio
              className={`w-4 h-4 shrink-0 ${
                hasRunningBots ? 'text-emerald-400' : 'text-slate-500'
              }`}
            />
            <h1 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
              Live Test Portfolio
            </h1>
            <span aria-hidden="true" className="text-slate-700 text-xs">
              ·
            </span>
            <span className="flex items-center gap-1.5 text-xs text-slate-400 whitespace-nowrap">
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

          <div className="flex items-center gap-2 shrink-0">
            {hasRunningBots ? (
              <button
                type="button"
                onClick={onPauseAll}
                className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 bg-[#090D16] hover:bg-slate-800 border border-slate-700/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5 text-amber-300" />
                <span>Pause All</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onResumeAll}
                className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Resume All</span>
              </button>
            )}

            <button
              type="button"
              onClick={onSyncAll}
              disabled={isSyncing}
              title="Re-sync all pairs with latest Binance candles"
              className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 bg-[#090D16] hover:bg-slate-800 border border-slate-700/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Sync</span>
            </button>

            <button
              type="button"
              onClick={onGoToLab}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Strategy</span>
            </button>
          </div>
        </div>

        {/* 4-Column Combined Portfolio KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-800/70">
          <div className="bg-[#0E1420] px-4 py-3.5 min-w-0">
            <div className="text-xs font-medium text-slate-400">
              Total Equity
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {formatCurrency(portfolio.totalLiveEquity)}
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 truncate">
              Start {formatCurrency(portfolio.totalStartingCapital)}
              {portfolio.openPositionsCount > 0 && (
                <>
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
                </>
              )}
            </div>
          </div>

          <div className="bg-[#0E1420] px-4 py-3.5 min-w-0">
            <div className="text-xs font-medium text-slate-400">
              Combined Net Profit
            </div>
            <div
              className={`mt-1 font-mono text-lg sm:text-xl font-bold tracking-tight tabular-nums whitespace-nowrap ${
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
              className={`mt-0.5 text-xs font-mono tabular-nums whitespace-nowrap ${
                portfolio.totalNetProfit > 0
                  ? 'text-emerald-400/80'
                  : portfolio.totalNetProfit < 0
                    ? 'text-rose-400/80'
                    : 'text-slate-500'
              }`}
            >
              {formatPercent(portfolio.totalNetProfitPct)} Total ROE
            </div>
          </div>

          <div className="bg-[#0E1420] px-4 py-3.5 min-w-0">
            <div className="text-xs font-medium text-slate-400">
              Active Bots
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {portfolio.activeBotsCount}
              <span className="text-sm font-medium text-slate-500">
                {' '}
                / {totalBots}
              </span>
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
              {portfolio.openPositionsCount} open
              {portfolio.pendingLimitsCount > 0
                ? ` · ${portfolio.pendingLimitsCount} limit`
                : ' positions'}
            </div>
          </div>

          <div className="bg-[#0E1420] px-4 py-3.5 min-w-0">
            <div className="text-xs font-medium text-slate-400">
              Overall Win Rate
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold tracking-tight tabular-nums text-slate-50 whitespace-nowrap">
              {portfolio.totalClosedTrades > 0
                ? `${portfolio.overallWinRate.toFixed(1)}%`
                : '—'}
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
              {portfolio.totalClosedTrades > 0
                ? `${portfolio.totalWins}W / ${portfolio.totalLosses}L · ${portfolio.totalClosedTrades} trades`
                : '0 closed trades yet'}
            </div>
          </div>
        </div>
      </section>

      {/* Zone 2: Active Live Test Bots Table */}
      <section
        aria-label="Live Test Bots"
        className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden"
      >
        <div className="px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-100">
              Live Bots ({totalBots})
            </h2>
            <span className="hidden sm:inline text-xs text-slate-500">
              Each bot trades its own capital live from start time · auto-syncs on reopen
            </span>
          </div>
          {selectedBotFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedBotFilter('ALL')}
              className="text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors cursor-pointer"
            >
              Show all bots in history
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-slate-800/70 bg-[#0B101B]/70 text-[11px] font-medium text-slate-400">
                <th className="py-2.5 pl-4 pr-3">Pair & Strategy</th>
                <th className="py-2.5 px-3">Live Price</th>
                <th className="py-2.5 px-3">Position / Signal</th>
                <th className="py-2.5 px-3 text-right">Bot Equity</th>
                <th className="py-2.5 px-3 text-right">Net P&L</th>
                <th className="py-2.5 px-3 text-right">Trades</th>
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
                        {bot.wasTuned && (
                          <span className="text-[11px] font-mono text-sky-400 whitespace-nowrap">
                            Tuned
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 pl-4 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        <span>{bot.isRunning ? 'Running' : 'Paused'}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {elapsed}
                        </span>
                        <span>·</span>
                        <span>
                          {formatCurrency(bot.startingCapital)} · {bot.leverage}x ·{' '}
                          {bot.sizePercent}%
                        </span>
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

                    {/* Bot Equity */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-100">
                        {formatCurrency(rt.liveEquity)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Max DD{' '}
                        {rt.maxDrawdownPct > 0
                          ? `-${rt.maxDrawdownPct.toFixed(1)}%`
                          : '0.0%'}
                      </div>
                    </td>

                    {/* Net P&L */}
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
                        {formatCurrency(rt.netProfit, true)}
                      </div>
                      <div
                        className={`text-[11px] ${
                          rt.netProfit > 0
                            ? 'text-emerald-400/80'
                            : rt.netProfit < 0
                              ? 'text-rose-400/80'
                              : 'text-slate-500'
                        }`}
                      >
                        {formatPercent(rt.netProfitPct)}
                      </div>
                    </td>

                    {/* Trades & Win Rate */}
                    <td className="py-3 px-3 align-middle text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-200 font-medium">
                        {rt.tradeHistory.length}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {rt.tradeHistory.length > 0
                          ? `${rt.winRate.toFixed(0)}% WR`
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
        {/* Header + Outcome Filter */}
        <div className="px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5">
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

        {/* Bot Filter Strip (when multiple bots exist) */}
        {totalBots > 1 && (
          <div className="px-4 py-2 bg-[#0B101B]/70 border-b border-slate-800/70 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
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
                STRATEGY_MAP[rt.bot.strategyId]?.shortName ??
                rt.bot.strategyId;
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
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums hover:bg-slate-800/35 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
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
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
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
                    <span
                      className={`text-xs font-bold ${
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

        {/* Pending Limit Orders across filtered bots */}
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
                  className="px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums hover:bg-slate-800/35 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2">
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
                  <div className="flex items-center gap-4 text-[11px] text-slate-400">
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

        {/* Closed Trades Table */}
        {filteredClosedTrades.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-slate-500">
            {portfolio.allClosedTrades.length === 0
              ? 'No closed live trades yet. Your active bots are watching real-time Binance candles and will log trades automatically as setups trigger.'
              : 'No closed trades match the current filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-slate-800/70 bg-[#0B101B]/60 text-[11px] font-medium text-slate-400">
                  <th className="py-2 pl-4 pr-3">Bot / Pair</th>
                  <th className="py-2 px-3">Side</th>
                  <th className="py-2 px-3">Entry → Exit</th>
                  <th className="py-2 px-3">Closed</th>
                  <th className="py-2 px-3">Exit Reason</th>
                  <th className="py-2 pl-3 pr-4 text-right">Net P&L</th>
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
                      <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                        <span className="font-bold text-slate-100">
                          {tr.pair}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-400">
                          {tr.timeframe}
                        </span>
                        <span className="mx-1.5 text-slate-700">·</span>
                        <span className="font-sans text-slate-300">{sName}</span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            tr.side === 'LONG'
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {tr.side === 'LONG' ? '▲ LONG' : '▼ SHORT'}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-500">
                          {tr.leverage}x
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-300">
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
                      <td className="py-2.5 px-3 whitespace-nowrap text-[11px] text-slate-400">
                        {formatShortDateTime(tr.exitTime)}
                      </td>
                      <td
                        className={`py-2.5 px-3 whitespace-nowrap font-sans font-medium ${reason.colorClass}`}
                      >
                        {reason.label}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            tr.pnl > 0
                              ? 'text-emerald-400'
                              : tr.pnl < 0
                                ? 'text-rose-400'
                                : 'text-slate-300'
                          }`}
                        >
                          {formatCurrency(tr.pnl, true)}
                        </span>
                        <span
                          className={`ml-1.5 text-[11px] ${
                            tr.pnl > 0
                              ? 'text-emerald-400/80'
                              : tr.pnl < 0
                                ? 'text-rose-400/80'
                                : 'text-slate-500'
                          }`}
                        >
                          ({formatPercent(tr.pnlPercent)})
                        </span>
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
