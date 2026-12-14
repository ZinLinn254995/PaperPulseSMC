import React from 'react';
import { ClosedTrade, OpenPosition } from '../types/trading';
import {
  calculateUnrealizedPnl,
  formatCurrency,
  formatPercent,
} from '../engine/marketEngine';
import { Translations } from '../i18n/translations';

interface CapitalSummaryBarProps {
  positionMarkPrice: number;
  startingCapital: number;
  balance: number;
  openPosition: OpenPosition | null;
  tradeHistory: ClosedTrade[];
  lastClosedFlash: { pnl: number; seq: number } | null;
  t: Translations;
}

export const CapitalSummaryBar: React.FC<CapitalSummaryBarProps> = ({
  positionMarkPrice,
  startingCapital,
  balance,
  openPosition,
  tradeHistory,
  lastClosedFlash,
  t,
}) => {
  const liveStats = openPosition
    ? calculateUnrealizedPnl(openPosition, positionMarkPrice)
    : { pnl: 0, pnlPercent: 0, priceDiffPercent: 0 };

  const liveEquity = Math.max(0, balance + liveStats.pnl);
  const totalNetPnl = liveEquity - startingCapital;
  const totalNetPct =
    startingCapital > 0 ? (totalNetPnl / startingCapital) * 100 : 0;

  const wins = tradeHistory.filter((tr) => tr.pnl > 0).length;
  const losses = tradeHistory.filter((tr) => tr.pnl <= 0).length;
  const winRate =
    tradeHistory.length > 0 ? (wins / tradeHistory.length) * 100 : 0;

  const isOpenInProfit = liveStats.pnl >= 0;

  return (
    <div className="shrink-0 border-b border-slate-800/80 bg-[#0E131E] px-5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
        {/* Left: Primary Capital Amount & Total P&L */}
        <div className="flex items-baseline gap-3 min-w-0">
          <span className="text-xs font-medium text-slate-400 whitespace-nowrap">
            {t.capitalAmount}
          </span>
          <span
            key={lastClosedFlash?.seq ?? 0}
            className={`font-mono text-lg font-bold tracking-tight tabular-nums whitespace-nowrap transition-colors duration-200 ${
              openPosition
                ? isOpenInProfit
                  ? 'text-emerald-300'
                  : 'text-rose-300'
                : 'text-slate-50'
            }`}
          >
            {formatCurrency(liveEquity)}
          </span>
          <span
            className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
              totalNetPnl > 0
                ? 'text-emerald-400'
                : totalNetPnl < 0
                  ? 'text-rose-400'
                  : 'text-slate-500'
            }`}
          >
            {totalNetPnl > 0 ? '▲ ' : totalNetPnl < 0 ? '▼ ' : ''}
            {formatCurrency(totalNetPnl, true)} ({formatPercent(totalNetPct)})
          </span>
        </div>

        {/* Right: Minimal Win Rate & Trade Count */}
        <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap">
          <span>
            <span className="font-sans text-slate-500 mr-1.5">{t.winRate}</span>
            {tradeHistory.length > 0 ? (
              <span className="text-slate-200 font-semibold">
                {winRate.toFixed(0)}%{' '}
                <span className="font-normal text-slate-400">
                  ({wins}W/{losses}L)
                </span>
              </span>
            ) : (
              <span className="text-slate-500">—</span>
            )}
          </span>
        </div>
      </div>
    </div>
  );
};
