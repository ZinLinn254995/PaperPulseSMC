import React, { useState } from 'react';
import { Play, RefreshCw, Square } from 'lucide-react';
import { AutoTradeConfig, AutoTradeSignalSummary } from '../types/trading';
import { Translations } from '../i18n/translations';

interface AutoTradeBarProps {
  config: AutoTradeConfig;
  latestSignal: AutoTradeSignalSummary | null;
  evaluatedBars: number;
  isSyncing: boolean;
  onUpdateConfig: (patch: Partial<AutoTradeConfig>) => void;
  onStartAutoTrade: (startTimestamp: number) => void;
  onStopAutoTrade: () => void;
  onSyncNow: () => void;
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

type StartPreset = 'now' | '6h' | '24h' | '3d' | 'custom';

function toLocalDateTimeInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatShortDateTime(ms: number): string {
  const d = new Date(ms);
  const mon = d.toLocaleString('en-US', { month: 'short' });
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${mon} ${day}, ${hh}:${mm}`;
}

export const AutoTradeBar: React.FC<AutoTradeBarProps> = ({
  config,
  latestSignal,
  evaluatedBars,
  isSyncing,
  onUpdateConfig,
  onStartAutoTrade,
  onStopAutoTrade,
  onSyncNow,
  t,
}) => {
  const [capitalText, setCapitalText] = useState<string>(
    String(config.startingCapital)
  );
  const [startPreset, setStartPreset] = useState<StartPreset>('now');
  const [customStartText, setCustomStartText] = useState<string>(() =>
    toLocalDateTimeInputValue(Date.now() - 6 * 3_600_000)
  );

  // Sync local capital input when external reset happens
  React.useEffect(() => {
    setCapitalText(String(config.startingCapital));
  }, [config.startingCapital]);

  const isLocked = config.isRunning;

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

  const resolveStartTimestamp = (): number => {
    const now = Date.now();
    if (startPreset === 'now') return now;
    if (startPreset === '6h') return now - 6 * 3_600_000;
    if (startPreset === '24h') return now - 24 * 3_600_000;
    if (startPreset === '3d') return now - 72 * 3_600_000;
    const parsed = Date.parse(customStartText);
    if (Number.isFinite(parsed) && parsed < now) {
      return parsed;
    }
    return now;
  };

  const handleStartClick = () => {
    const parsedCap = Number(capitalText);
    if (Number.isFinite(parsedCap) && parsedCap >= 10) {
      onUpdateConfig({
        startingCapital: Math.min(10_000_000, Math.round(parsedCap * 100) / 100),
      });
    }
    onStartAutoTrade(resolveStartTimestamp());
  };

  const selectPreset = (preset: StartPreset) => {
    setStartPreset(preset);
    if (preset === '6h') {
      setCustomStartText(toLocalDateTimeInputValue(Date.now() - 6 * 3_600_000));
    } else if (preset === '24h') {
      setCustomStartText(toLocalDateTimeInputValue(Date.now() - 24 * 3_600_000));
    } else if (preset === '3d') {
      setCustomStartText(toLocalDateTimeInputValue(Date.now() - 72 * 3_600_000));
    }
  };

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

  return (
    <div className="shrink-0 border-t border-slate-800/90 bg-[#0E131E] px-4 py-2.5 flex flex-col gap-2.5">
      {/* Row 1: Active Chart Market (read-only) + Capital, Size/Lev, Fee, Slippage */}
      <div
        title={isLocked ? t.stopToEditHint : undefined}
        className="flex flex-wrap items-center gap-x-4 gap-y-2"
      >
        {/* Active Chart Pair & Timeframe (controlled by top nav & chart toolbar) */}
        <div className="flex items-center gap-1.5 text-xs font-mono font-semibold text-slate-100 whitespace-nowrap pr-2 border-r border-slate-800">
          <span>{config.pair}</span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="text-emerald-400">{config.timeframe}</span>
        </div>

        {/* Capital Amount */}
        <div className="flex items-center gap-1.5">
          <label
            htmlFor="auto-capital-input"
            className="text-[11px] font-medium text-slate-400 whitespace-nowrap"
          >
            {t.capitalAmount}
          </label>
          <div className="relative flex items-center">
            <span className="pointer-events-none absolute left-2 text-[11px] font-mono text-slate-500">
              $
            </span>
            <input
              id="auto-capital-input"
              type="number"
              min={10}
              max={10000000}
              step="any"
              disabled={isLocked}
              value={capitalText}
              onChange={(e) => handleCapitalChange(e.target.value)}
              onBlur={handleCapitalBlur}
              className="w-24 h-7 pl-5 pr-2 text-xs font-mono tabular-nums text-slate-100 bg-[#0B0F17] border border-slate-800 rounded focus:outline-none focus:border-emerald-500/60 disabled:opacity-55 disabled:cursor-not-allowed"
            />
          </div>
        </div>

        {/* Position Size % & Leverage */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
            {t.positionSize}
          </span>
          <div className="flex items-center bg-[#0B0F17] border border-slate-800 rounded p-0.5">
            {SIZE_OPTIONS.map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={isLocked}
                onClick={() => onUpdateConfig({ sizePercent: pct })}
                className={`px-2 py-0.5 text-[11px] font-mono font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                  config.sizePercent === pct
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200 disabled:hover:text-slate-400'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
            {t.leverage}
          </span>
          <div className="flex items-center bg-[#0B0F17] border border-slate-800 rounded p-0.5">
            {LEVERAGE_OPTIONS.map((lev) => (
              <button
                key={lev}
                type="button"
                disabled={isLocked}
                onClick={() => onUpdateConfig({ leverage: lev })}
                className={`px-2 py-0.5 text-[11px] font-mono font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                  config.leverage === lev
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200 disabled:hover:text-slate-400'
                }`}
              >
                {lev}x
              </button>
            ))}
          </div>
        </div>

        {/* Fee */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
            {t.feeLabel}
          </span>
          <div className="flex items-center bg-[#0B0F17] border border-slate-800 rounded p-0.5">
            {FEE_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                disabled={isLocked}
                onClick={() => onUpdateConfig({ feeRate: opt.value })}
                className={`px-2 py-0.5 text-[11px] font-mono font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                  config.feeRate === opt.value
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200 disabled:hover:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Slippage */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
            {t.slippageLabel}
          </span>
          <div className="flex items-center bg-[#0B0F17] border border-slate-800 rounded p-0.5">
            {SLIPPAGE_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                disabled={isLocked}
                onClick={() => onUpdateConfig({ slippageRate: opt.value })}
                className={`px-2 py-0.5 text-[11px] font-mono font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                  config.slippageRate === opt.value
                    ? 'bg-slate-700/90 text-white'
                    : 'text-slate-400 hover:text-slate-200 disabled:hover:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2: Start Date -> Current Date Selector + Live ML+SMC Engine Summary + Primary Action */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2 border-t border-slate-800/70">
        {/* Left: Start Date Controls (Idle) OR Running Date Range + Live ML+SMC Readout */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
          {!isLocked ? (
            <>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
                  {t.startDateLabel}
                </span>
                <div className="flex items-center bg-[#0B0F17] border border-slate-800 rounded p-0.5">
                  {(
                    [
                      { id: 'now', label: t.nowPreset },
                      { id: '6h', label: '-6h' },
                      { id: '24h', label: '-24h' },
                      { id: '3d', label: '-3d' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectPreset(p.id)}
                      className={`px-2 py-0.5 text-[11px] font-mono font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        startPreset === p.id
                          ? 'bg-slate-700/90 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <input
                  type="datetime-local"
                  aria-label={t.startDateLabel}
                  value={
                    startPreset === 'now'
                      ? toLocalDateTimeInputValue(Date.now())
                      : customStartText
                  }
                  max={toLocalDateTimeInputValue(Date.now())}
                  onChange={(e) => {
                    setCustomStartText(e.target.value);
                    setStartPreset('custom');
                  }}
                  className="h-7 px-2 text-[11px] font-mono tabular-nums text-slate-200 bg-[#0B0F17] border border-slate-800 rounded focus:outline-none focus:border-emerald-500/60"
                />
              </div>

              {latestSignal ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums text-slate-400">
                  <span className="font-sans text-slate-500">ML + SMC</span>
                  <span className={`font-semibold ${signalColorClass}`}>
                    {signalText}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span>
                    L {latestSignal.mlProbabilities.long}% / W{' '}
                    {latestSignal.mlProbabilities.wait}% / S{' '}
                    {latestSignal.mlProbabilities.short}%
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span>
                    {latestSignal.smcContext.latestStructure ??
                      latestSignal.smcContext.trend}{' '}
                    ({latestSignal.smcContext.zone.toLowerCase()})
                  </span>
                  {latestSignal.modelMetrics.samples > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span>
                        Val {latestSignal.modelMetrics.validationAccuracy}%
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <span className="text-xs text-slate-500 truncate">
                  {t.autoIdleHint}
                </span>
              )}
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
              <span className="font-sans font-semibold text-emerald-400 whitespace-nowrap">
                {t.autoRunningStatus}
              </span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="text-slate-300 whitespace-nowrap">
                {config.startedAt ? formatShortDateTime(config.startedAt) : '—'}{' '}
                → {t.currentDateLabel}
              </span>
              {evaluatedBars > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="text-slate-400 whitespace-nowrap">
                    {evaluatedBars} {t.barsEvaluated}
                  </span>
                </>
              )}
              {latestSignal && (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="whitespace-nowrap">
                    ML+SMC:{' '}
                    <span className={`font-semibold ${signalColorClass}`}>
                      {signalText}
                    </span>{' '}
                    <span className="text-slate-400">
                      (L {latestSignal.mlProbabilities.long}% / W{' '}
                      {latestSignal.mlProbabilities.wait}% / S{' '}
                      {latestSignal.mlProbabilities.short}%)
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-slate-600 hidden sm:inline">
                    ·
                  </span>
                  <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                    {latestSignal.smcContext.latestStructure ??
                      latestSignal.smcContext.trend}
                    {latestSignal.modelMetrics.samples > 0
                      ? ` · Val ${latestSignal.modelMetrics.validationAccuracy}%`
                      : ''}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Right: Primary Start / Stop Auto-Trade Action */}
        <div className="flex items-center gap-2 shrink-0">
          {config.isRunning && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="h-10 px-3 flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-200 bg-[#151D2B] hover:bg-slate-800 border border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>{isSyncing ? t.syncingData : t.syncNow}</span>
            </button>
          )}

          {!config.isRunning ? (
            <button
              type="button"
              onClick={handleStartClick}
              disabled={isSyncing}
              className="h-10 px-5 flex-1 lg:flex-none flex items-center justify-center gap-2 text-sm font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{t.startAutoTrade}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopAutoTrade}
              className="h-10 px-5 flex-1 lg:flex-none flex items-center justify-center gap-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>{t.stopAutoTrade}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
