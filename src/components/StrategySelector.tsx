import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { StrategyId, StrategyParams } from '../types/trading';
import { STRATEGY_CATALOG, STRATEGY_MAP } from '../engine/smcMlEngine';

interface StrategySelectorProps {
  strategyId: StrategyId;
  disabled?: boolean;
  disabledHint?: string;
  onSelectStrategy: (
    strategyId: StrategyId,
    defaultParams: StrategyParams
  ) => void;
  fullWidth?: boolean;
}

export const StrategySelector: React.FC<StrategySelectorProps> = ({
  strategyId,
  disabled = false,
  disabledHint,
  onSelectStrategy,
  fullWidth = false,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeStrategyDef = STRATEGY_MAP[strategyId] ?? STRATEGY_CATALOG[0];

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={containerRef}
      title={disabled ? disabledHint : undefined}
      className={`relative ${fullWidth ? 'w-full' : 'shrink-0'}`}
    >
      <button
        id="auto-strategy-select"
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const curIdx = STRATEGY_CATALOG.findIndex((s) => s.id === strategyId);
            const delta = e.key === 'ArrowDown' ? 1 : -1;
            const nextDef =
              STRATEGY_CATALOG[
                (curIdx + delta + STRATEGY_CATALOG.length) %
                  STRATEGY_CATALOG.length
              ];
            onSelectStrategy(nextDef.id, { ...nextDef.defaultParams });
          }
        }}
        className={`flex items-center justify-between gap-2 rounded-lg border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500/70 ${
          fullWidth ? 'w-full h-10 px-3 text-sm font-medium' : 'h-8 min-w-[162px] px-2.5 text-xs font-medium shrink-0'
        } ${
          open
            ? 'bg-[#161F31] border-emerald-500/60 text-slate-50'
            : 'bg-[#090D16] border-slate-800 hover:border-slate-700 text-slate-100'
        }`}
      >
        <span className="truncate">{activeStrategyDef.name}</span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-emerald-400' : 'text-slate-400'
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Trading Strategy"
          className={`absolute top-full mt-1.5 z-50 py-1.5 bg-[#0F1523] border border-slate-700/90 rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.75)] overflow-hidden ${
            fullWidth ? 'inset-x-0' : 'right-0 w-[290px]'
          }`}
        >
          {STRATEGY_CATALOG.map((st) => {
            const isSelected = st.id === strategyId;
            return (
              <button
                key={st.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onSelectStrategy(st.id, { ...st.defaultParams });
                  setOpen(false);
                }}
                className={`w-full px-3.5 py-2.5 text-left flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-500/[0.1] text-emerald-300'
                    : 'text-slate-200 hover:bg-[#161F32] hover:text-white'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold leading-tight truncate">
                    {st.name}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400 leading-snug line-clamp-1">
                    {st.summary}
                  </div>
                </div>
                {isSelected && (
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
