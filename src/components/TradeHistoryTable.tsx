import React, { useMemo, useState } from 'react';
import {
  ClosedTrade,
  ClosedTradeReason,
  LimitOrder,
  OpenPosition,
  PairId,
  StrategyId,
  StrategyLabBenchmarkRow,
} from '../types/trading';
import {
  calculateUnrealizedPnl,
  formatCurrency,
  formatPercent,
  formatPrice,
} from '../engine/marketEngine';
import { STRATEGY_CATALOG, STRATEGY_MAP } from '../engine/smcMlEngine';
import { Translations } from '../i18n/translations';

interface TradeHistoryTableProps {
  activeStrategyId: StrategyId;
  labRows: StrategyLabBenchmarkRow[];
  onSelectStrategyId: (strategyId: StrategyId) => void;
  openPosition: OpenPosition | null;
  limitOrders: LimitOrder[];
  livePrices: Partial<Record<PairId, number>>;
  positionMarkPrice: number;
  trades: ClosedTrade[];
  selectedTradeId: string | null;
  onFocusTrade: (trade: ClosedTrade) => void;
  t: Translations;
}

type HistoryFilter = 'all' | 'profit' | 'loss';

function formatDateTimeCompact(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const mon = d.toLocaleString('en-US', { month: 'short' });
  return `${mon} ${d.getDate()} ${hh}:${mm}`;
}

function getReasonLabel(reason: ClosedTradeReason, t: Translations): string {
  switch (reason) {
    case 'TAKE_PROFIT':
      return t.reasonTp;
    case 'TRAILING_STOP':
      return t.reasonTrail;
    case 'BREAKEVEN':
      return t.reasonBe;
    case 'STOP_LOSS':
      return t.reasonSl;
    case 'STOP_OUT':
      return t.reasonStopOut;
    case 'REVERSE':
      return t.reasonFlip;
    case 'SESSION_STOP':
      return t.reasonStop;
  }
}

export const TradeHistoryTable: React.FC<TradeHistoryTableProps> = ({
  activeStrategyId,
  labRows,
  onSelectStrategyId,
  openPosition,
  limitOrders,
  livePrices,
  positionMarkPrice,
  trades,
  selectedTradeId,
  onFocusTrade,
  t,
}) => {
  const [filter, setFilter] = useState<HistoryFilter>('all');

  const activeStrategyName =
    STRATEGY_MAP[activeStrategyId]?.name ?? STRATEGY_CATALOG[0].name;

  const labRowByStrategy = useMemo(() => {
    const map = new Map<StrategyId, StrategyLabBenchmarkRow>();
    for (const row of labRows) {
      map.set(row.strategyId, row);
    }
    return map;
  }, [labRows]);

  // Display strategies in Strategy Lab's ranked order once available, else catalog order
  const orderedStrategies = useMemo(() => {
    if (labRows.length === 0) return STRATEGY_CATALOG;
    const rankMap = new Map<StrategyId, number>();
    labRows.forEach((r, idx) => rankMap.set(r.strategyId, idx));
    return [...STRATEGY_CATALOG].sort(
      (a, b) => (rankMap.get(a.id) ?? 99) - (rankMap.get(b.id) ?? 99)
    );
  }, [labRows]);

  const filteredTrades = useMemo(() => {
    if (filter === 'profit') return trades.filter((tr) => tr.pnl > 0);
    if (filter === 'loss') return trades.filter((tr) => tr.pnl <= 0);
    return trades;
  }, [trades, filter]);

  const bestTradePnl = useMemo(() => {
    if (trades.length === 0) return null;
    return trades.reduce((best, tr) => (tr.pnl > best ? tr.pnl : best), -Infinity);
  }, [trades]);

  const liveOpenStats = openPosition
    ? calculateUnrealizedPnl(openPosition, positionMarkPrice)
    : null;

  const showOpenRow =
    openPosition !== null &&
    (filter === 'all' ||
      (filter === 'profit' && (liveOpenStats?.pnl ?? 0) > 0) ||
      (filter === 'loss' && (liveOpenStats?.pnl ?? 0) <= 0));

  const showLimitRows = filter === 'all' && limitOrders.length > 0;
  const hasAnyRows = showOpenRow || showLimitRows || filteredTrades.length > 0;

  return (
    <section
      id="trade-history-section"
      aria-label="Trade History"
      className="bg-[#0E1420] border border-slate-800/80 rounded-xl overflow-hidden scroll-mt-20"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-800/80">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
            {t.tradeHistory}
          </h2>
          <span aria-hidden="true" className="text-slate-700">
            ·
          </span>
          <span className="text-xs font-semibold text-sky-400 whitespace-nowrap">
            {activeStrategyName}
          </span>
          <span aria-hidden="true" className="text-slate-700">
            ·
          </span>
          <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
            {openPosition ? `1 ${t.openStatus.toLowerCase()} · ` : ''}
            {limitOrders.length > 0
              ? `${limitOrders.length} ${t.limitOrdersCount} · `
              : ''}
            {trades.length} {t.totalTrades.toLowerCase()}
          </span>
          {bestTradePnl !== null && bestTradePnl > 0 && (
            <span className="hidden sm:inline text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
              · {t.bestTrade}{' '}
              <span className="text-emerald-400">
                {formatCurrency(bestTradePnl, true)}
              </span>
            </span>
          )}
          {trades.length > 0 && (
            <span className="hidden xl:inline text-xs text-slate-500 truncate">
              · {t.clickRowHint}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 bg-[#090D16] border border-slate-800 rounded-md">
            {(
              [
                { id: 'all', label: t.filterAll },
                { id: 'profit', label: t.filterProfit },
                { id: 'loss', label: t.filterLoss },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab.id
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Per-Strategy History Switcher Strip */}
      <div
        role="tablist"
        aria-label="Inspect Strategy Trade History"
        className="px-4 sm:px-5 py-2 bg-[#0B101B] border-b border-slate-800/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
      >
        {orderedStrategies.map((st) => {
          const isSelected = st.id === activeStrategyId;
          const row = labRowByStrategy.get(st.id);
          return (
            <button
              key={st.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectStrategyId(st.id)}
              className={`h-8 px-3 flex items-center gap-2 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-[#172135] border-emerald-500/45 text-slate-50 font-semibold'
                  : 'bg-[#090D16] border-slate-800/90 text-slate-400 hover:text-slate-200 hover:border-slate-700 font-medium'
              }`}
            >
              <span>{st.shortName}</span>
              {row && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    row.totalReturnPct > 0
                      ? 'text-emerald-400'
                      : row.totalReturnPct < 0
                        ? 'text-rose-400'
                        : 'text-slate-500'
                  }`}
                >
                  {formatPercent(row.totalReturnPct)}
                </span>
              )}
              {row && (
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  ({row.totalTrades})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Table Content */}
      <div className="w-full overflow-x-auto">
        {!hasAnyRows ? (
          <div className="py-12 flex flex-col items-center justify-center px-6 text-center">
            <div className="text-xs font-medium text-slate-300">
              No trades for {activeStrategyName} in this window
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              Select another strategy above or widen the Test Window in the sidebar to see more trades.
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="bg-[#0B101B] border-b border-slate-800/80 text-[11px] font-medium text-slate-400">
              <tr>
                <th className="py-2 pl-5 pr-2 font-medium whitespace-nowrap">
                  {t.colId}
                </th>
                <th className="py-2 px-2 font-medium whitespace-nowrap">
                  {t.colSide}
                </th>
                <th className="py-2 px-2 font-medium whitespace-nowrap">
                  {t.colPair}
                </th>
                <th className="py-2 px-2 font-medium text-right whitespace-nowrap hidden sm:table-cell">
                  {t.colSize}
                </th>
                <th className="py-2 px-2 font-medium text-right whitespace-nowrap">
                  {t.colEntry}
                </th>
                <th className="py-2 px-2 font-medium text-right whitespace-nowrap">
                  {t.colExit}
                </th>
                <th className="py-2 px-2 font-medium text-right whitespace-nowrap hidden md:table-cell">
                  {t.colFee}
                </th>
                <th className="py-2 px-2 font-medium text-right whitespace-nowrap">
                  {t.colPnl}
                </th>
                <th className="py-2 px-2 font-medium text-right whitespace-nowrap hidden md:table-cell">
                  {t.colReturn}
                </th>
                <th className="py-2 pl-2 pr-5 font-medium text-right whitespace-nowrap">
                  {t.colTime}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50 text-xs font-mono tabular-nums">
              {/* Live Auto Open Position Row */}
              {showOpenRow && openPosition && liveOpenStats && (
                <tr className="bg-[#131C2E]/85">
                  <td className="py-2.5 pl-5 pr-2 whitespace-nowrap">
                    <span className="font-semibold text-amber-300">
                      {t.openStatus}
                    </span>
                  </td>
                  <td className="py-2.5 px-2 whitespace-nowrap">
                    <span
                      className={`font-semibold ${
                        openPosition.side === 'LONG'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {openPosition.side === 'LONG' ? '▲ ' : '▼ '}
                      {openPosition.side === 'LONG' ? t.longLabel : t.shortLabel}
                    </span>
                    <span className="text-slate-400 ml-1.5 text-[11px]">
                      {openPosition.leverage}x
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-slate-100 font-semibold whitespace-nowrap">
                    {openPosition.pair}
                  </td>
                  <td className="py-2.5 px-2 text-right text-slate-200 whitespace-nowrap hidden sm:table-cell">
                    {formatCurrency(openPosition.notional)}
                  </td>
                  <td className="py-2.5 px-2 text-right text-slate-200 whitespace-nowrap">
                    {formatPrice(
                      openPosition.marketEntryPrice ?? openPosition.entryPrice,
                      openPosition.pair
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-right text-slate-100 whitespace-nowrap">
                    {formatPrice(positionMarkPrice, openPosition.pair)}
                  </td>
                  <td
                    title={`Fee ${formatCurrency(-liveOpenStats.totalFee)} · Slippage ${formatCurrency(-liveOpenStats.slippageCost)}`}
                    className="py-2.5 px-2 text-right text-slate-400 whitespace-nowrap hidden md:table-cell"
                  >
                    {liveOpenStats.totalFee + liveOpenStats.slippageCost > 0
                      ? formatCurrency(
                          -(liveOpenStats.totalFee + liveOpenStats.slippageCost)
                        )
                      : '$0.00'}
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-bold whitespace-nowrap ${
                      liveOpenStats.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatCurrency(liveOpenStats.pnl, true)}
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-medium whitespace-nowrap hidden md:table-cell ${
                      liveOpenStats.pnl >= 0
                        ? 'text-emerald-400/90'
                        : 'text-rose-400/90'
                    }`}
                  >
                    {formatPercent(liveOpenStats.pnlPercent)}
                  </td>
                  <td className="py-2.5 pl-2 pr-5 text-right text-slate-400 whitespace-nowrap">
                    <span
                      className={
                        openPosition.trailingActive
                          ? 'text-emerald-400'
                          : openPosition.breakevenActive
                            ? 'text-sky-300'
                            : 'text-sky-300'
                      }
                    >
                      {openPosition.trailingActive
                        ? t.reasonTrail
                        : openPosition.breakevenActive
                          ? t.reasonBe
                          : t.autoManaged}
                    </span>
                    <span className="text-slate-600 mx-1.5">·</span>
                    <span>{formatDateTimeCompact(openPosition.entryTime)}</span>
                  </td>
                </tr>
              )}

              {/* Pending Auto Limit Orders */}
              {showLimitRows &&
                limitOrders.map((order) => {
                  const isLong = order.side === 'LONG';
                  const mark = livePrices[order.pair];
                  return (
                    <tr key={order.id} className="bg-amber-500/[0.05]">
                      <td className="py-2.5 pl-5 pr-2 whitespace-nowrap">
                        <span className="font-semibold text-amber-300">
                          {t.limitStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            isLong ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isLong ? '▲ ' : '▼ '}
                          {isLong ? t.longLabel : t.shortLabel}
                        </span>
                        <span className="text-slate-400 ml-1.5 text-[11px]">
                          {order.leverage}x
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-slate-100 font-semibold whitespace-nowrap">
                        {order.pair}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-400 whitespace-nowrap hidden sm:table-cell">
                        {order.sizePercent}%
                      </td>
                      <td className="py-2.5 px-2 text-right text-amber-300 font-semibold whitespace-nowrap">
                        {formatPrice(order.limitPrice, order.pair)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-300 whitespace-nowrap">
                        {mark ? formatPrice(mark, order.pair) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-500 whitespace-nowrap hidden md:table-cell">
                        —
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-400 text-[11px] whitespace-nowrap">
                        {order.takeProfit
                          ? `TP ${formatPrice(order.takeProfit, order.pair)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-400 text-[11px] whitespace-nowrap hidden md:table-cell">
                        {order.stopLoss
                          ? `SL ${formatPrice(order.stopLoss, order.pair)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 pl-2 pr-5 text-right text-amber-300/80 whitespace-nowrap">
                        {t.waitingFill}
                      </td>
                    </tr>
                  );
                })}

              {/* Closed Auto Trade History Rows */}
              {filteredTrades.map((trade) => {
                const isSelected = selectedTradeId === trade.id;
                const isProfit = trade.pnl >= 0;
                const isLong = trade.side === 'LONG';
                const tradeFee = trade.fee ?? 0;
                const tradeSlip = trade.slippageCost ?? 0;
                const totalCost = tradeFee + tradeSlip;
                const displayEntry = trade.marketEntryPrice ?? trade.entryPrice;
                const displayExit = trade.marketExitPrice ?? trade.exitPrice;
                const reasonLabel = getReasonLabel(trade.closedReason, t);

                return (
                  <tr
                    key={trade.id}
                    onClick={() => onFocusTrade(trade)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-slate-800/80' : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-2.5 pl-5 pr-2 text-slate-500 whitespace-nowrap">
                      #{trade.tradeNumber}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          isLong ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {isLong ? '▲ ' : '▼ '}
                        {isLong ? t.longLabel : t.shortLabel}
                      </span>
                      <span className="text-slate-500 ml-1.5 text-[11px]">
                        {trade.leverage}x
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-slate-200 whitespace-nowrap">
                      {trade.pair}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-300 whitespace-nowrap hidden sm:table-cell">
                      {formatCurrency(trade.notional)}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-300 whitespace-nowrap">
                      {formatPrice(displayEntry, trade.pair)}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-200 whitespace-nowrap">
                      {formatPrice(displayExit, trade.pair)}
                    </td>
                    <td
                      title={
                        tradeSlip > 0
                          ? `Fee ${formatCurrency(-tradeFee)} · Slippage ${formatCurrency(-tradeSlip)}`
                          : undefined
                      }
                      className="py-2.5 px-2 text-right text-slate-400 whitespace-nowrap hidden md:table-cell"
                    >
                      {totalCost > 0 ? formatCurrency(-totalCost) : '$0.00'}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-semibold whitespace-nowrap ${
                        isProfit ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatCurrency(trade.pnl, true)}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right whitespace-nowrap hidden md:table-cell ${
                        isProfit ? 'text-emerald-400/90' : 'text-rose-400/90'
                      }`}
                    >
                      {formatPercent(trade.pnlPercent)}
                    </td>
                    <td className="py-2.5 pl-2 pr-5 text-right text-slate-400 whitespace-nowrap">
                      <span
                        className={
                          trade.closedReason === 'TAKE_PROFIT' ||
                          trade.closedReason === 'TRAILING_STOP'
                            ? 'text-emerald-400'
                            : trade.closedReason === 'BREAKEVEN'
                              ? 'text-sky-300'
                              : trade.closedReason === 'STOP_LOSS' ||
                                  trade.closedReason === 'STOP_OUT'
                                ? 'text-rose-400'
                                : 'text-slate-400'
                        }
                      >
                        {reasonLabel}
                      </span>
                      <span className="text-slate-600 mx-1.5">·</span>
                      <span>{formatDateTimeCompact(trade.exitTime)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};
