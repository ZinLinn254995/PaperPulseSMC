import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, RefreshCw, Search, X } from 'lucide-react';
import { PairId } from '../types/trading';
import {
  MARKET_PAIRS,
  PAIR_MAP,
  formatPrice,
  getPairConfig,
} from '../engine/marketEngine';
import {
  MarketTickerItem,
  fetchAllUsdtMarketTickers,
} from '../services/liveMarketFeed';

interface MarketPairPickerProps {
  activePair: PairId;
  runningPairs: Set<PairId>;
  onSelectPair: (pair: PairId) => void;
}

type PickerTab = 'popular' | 'all' | 'running';

function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '';
  if (vol >= 1_000_000_000) return `$${(vol / 1_000_000_000).toFixed(1)}B`;
  if (vol >= 1_000_000) return `$${(vol / 1_000_000).toFixed(1)}M`;
  if (vol >= 1_000) return `$${(vol / 1_000).toFixed(0)}K`;
  return `$${vol.toFixed(0)}`;
}

export function MarketPairPicker({
  activePair,
  runningPairs,
  onSelectPair,
}: MarketPairPickerProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PickerTab>('popular');
  const [query, setQuery] = useState('');
  const [liveTickers, setLiveTickers] = useState<MarketTickerItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Close on outside click or Escape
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
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Autofocus search and load live Binance directory when opened
  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);

    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);
    fetchAllUsdtMarketTickers(false)
      .then((items) => {
        if (!cancelled) {
          setLiveTickers(items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Live directory unavailable — showing curated pairs');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  const handleRefresh = () => {
    setIsLoading(true);
    setLoadError(null);
    fetchAllUsdtMarketTickers(true)
      .then((items) => setLiveTickers(items))
      .catch(() => {
        setLoadError('Unable to refresh live tickers');
      })
      .finally(() => setIsLoading(false));
  };

  const tickerByPair = useMemo(() => {
    const map = new Map<PairId, MarketTickerItem>();
    for (const item of liveTickers) {
      map.set(item.pair, item);
    }
    return map;
  }, [liveTickers]);

  // Curated 24 popular items enriched with live price & 24h change
  const popularItems: MarketTickerItem[] = useMemo(() => {
    return MARKET_PAIRS.map((cfg) => {
      const live = tickerByPair.get(cfg.id);
      if (live) {
        return { ...live, name: cfg.name, isPopular: true };
      }
      return {
        pair: cfg.id,
        symbol: cfg.symbol,
        baseAsset: cfg.id.replace('/USDT', ''),
        name: cfg.name,
        lastPrice: 0,
        priceChangePercent24h: 0,
        quoteVolume24h: 0,
        isPopular: true,
      };
    });
  }, [tickerByPair]);

  // All markets merged (live 180+ Binance pairs, fallback to 24 curated if still loading)
  const allItems: MarketTickerItem[] = useMemo(() => {
    if (liveTickers.length > 0) return liveTickers;
    return popularItems;
  }, [liveTickers, popularItems]);

  // Running bot pairs
  const runningItems: MarketTickerItem[] = useMemo(() => {
    const out: MarketTickerItem[] = [];
    for (const pair of runningPairs) {
      const live = tickerByPair.get(pair);
      if (live) {
        out.push(live);
      } else {
        const cfg = getPairConfig(pair);
        out.push({
          pair: cfg.id,
          symbol: cfg.symbol,
          baseAsset: cfg.id.replace('/USDT', ''),
          name: cfg.name,
          lastPrice: 0,
          priceChangePercent24h: 0,
          quoteVolume24h: 0,
          isPopular: Boolean(PAIR_MAP[cfg.id]),
        });
      }
    }
    return out;
  }, [runningPairs, tickerByPair]);

  const trimmedQuery = query.trim().toUpperCase();

  const visibleItems = useMemo(() => {
    if (trimmedQuery.length > 0) {
      // Search across ALL available markets regardless of active tab
      const normalized = trimmedQuery.replace('/USDT', '').replace('USDT', '');
      const pool = allItems;
      const matches = pool.filter((item) => {
        const pairUpper = item.pair.toUpperCase();
        const baseUpper = item.baseAsset.toUpperCase();
        const nameUpper = item.name.toUpperCase();
        return (
          baseUpper.includes(trimmedQuery) ||
          (normalized.length > 0 && baseUpper.includes(normalized)) ||
          pairUpper.includes(trimmedQuery) ||
          nameUpper.includes(trimmedQuery)
        );
      });
      // Exact base match first, then prefix match, then volume
      matches.sort((a, b) => {
        const target = normalized || trimmedQuery;
        const aExact = a.baseAsset === target ? 1 : 0;
        const bExact = b.baseAsset === target ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        const aStarts = a.baseAsset.startsWith(target) ? 1 : 0;
        const bStarts = b.baseAsset.startsWith(target) ? 1 : 0;
        if (aStarts !== bStarts) return bStarts - aStarts;
        return b.quoteVolume24h - a.quoteVolume24h;
      });
      return matches;
    }

    if (tab === 'popular') return popularItems;
    if (tab === 'running') return runningItems;
    return allItems;
  }, [trimmedQuery, tab, popularItems, allItems, runningItems]);

  const hasAnyRunning = runningPairs.size > 0;

  const handleSelect = (pair: PairId) => {
    onSelectPair(pair);
    setOpen(false);
    setQuery('');
  };

  const isActiveRunning = runningPairs.has(activePair);
  const baseSymbol = activePair.replace('/USDT', '');

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Switch market pair"
        className={`group flex items-center gap-2 h-9 px-2.5 -ml-1 rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500/70 ${
          open
            ? 'bg-[#161F31] border-slate-700 text-slate-50'
            : 'bg-transparent border-transparent hover:bg-[#141B2A] hover:border-slate-800 text-slate-50'
        }`}
      >
        <span className="flex items-baseline gap-0.5 text-base font-bold tracking-tight">
          <span>{baseSymbol}</span>
          <span className="text-xs font-medium text-slate-400">/USDT</span>
        </span>
        {(isActiveRunning || hasAnyRunning) && (
          <span
            aria-hidden="true"
            title={isActiveRunning ? 'Auto-trade running' : 'Active sessions running'}
            className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
          />
        )}
        <ChevronDown
          className={`w-4 h-4 text-slate-400 group-hover:text-slate-200 transition-transform duration-150 ${
            open ? 'rotate-180 text-emerald-400' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Select Market Pair"
          className="absolute left-0 top-full mt-2 z-50 w-[340px] sm:w-[400px] max-w-[calc(100vw-24px)] bg-[#0F1523] border border-slate-700/90 rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.75)] overflow-hidden"
        >
          {/* Search Input */}
          <div className="p-2.5 border-b border-slate-800/90 bg-[#0C111D]">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && visibleItems.length > 0) {
                    e.preventDefault();
                    handleSelect(visibleItems[0].pair);
                  }
                }}
                placeholder="Search coin (XRP, DOGE, SUI, PEPE...)"
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#141C2E] text-slate-100 placeholder:text-slate-500 border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-500/70 transition-colors"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="flex items-center justify-between px-3 border-b border-slate-800/90 bg-[#0D1320]">
            <div className="flex items-center gap-4">
              {(
                [
                  {
                    id: 'popular' as const,
                    label: 'Popular',
                    count: MARKET_PAIRS.length,
                  },
                  {
                    id: 'all' as const,
                    label: 'All USDT',
                    count: liveTickers.length > 0 ? liveTickers.length : MARKET_PAIRS.length,
                  },
                  {
                    id: 'running' as const,
                    label: 'Running',
                    count: runningPairs.size,
                  },
                ] as const
              ).map((item) => {
                const isSelected = trimmedQuery.length === 0 && tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setTab(item.id);
                    }}
                    className={`relative py-2 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                      isSelected
                        ? 'text-slate-50'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span
                      className={`font-mono tabular-nums text-[10px] ${
                        item.id === 'running' && item.count > 0
                          ? 'text-emerald-400'
                          : 'text-slate-500'
                      }`}
                    >
                      {item.count}
                    </span>
                    {isSelected && (
                      <span className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-400" />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={isLoading}
              title="Refresh live markets"
              className="p-1 text-slate-400 hover:text-slate-200 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-emerald-400' : ''}`}
              />
            </button>
          </div>

          {/* Column Labels */}
          <div className="flex items-center justify-between px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-800/60 bg-[#0B101B]">
            <span>Pair / 24h Vol</span>
            <span>Last Price / 24h</span>
          </div>

          {loadError && (
            <div className="px-3 py-1.5 text-[11px] text-amber-300/90 bg-amber-950/30 border-b border-amber-800/40">
              {loadError}
            </div>
          )}

          {/* Scrollable Market List */}
          <div className="max-h-[350px] overflow-y-auto divide-y divide-slate-800/50">
            {visibleItems.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400">
                {tab === 'running' && trimmedQuery.length === 0
                  ? 'No active Auto-Trade sessions running yet'
                  : `No Binance USDT market matching "${query}"`}
              </div>
            ) : (
              visibleItems.map((item) => {
                const isActive = item.pair === activePair;
                const isRunning = runningPairs.has(item.pair);
                const isPos = item.priceChangePercent24h >= 0;
                const hasPrice = item.lastPrice > 0;
                const volLabel = formatCompactVolume(item.quoteVolume24h);

                return (
                  <button
                    key={item.pair}
                    type="button"
                    onClick={() => handleSelect(item.pair)}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-emerald-500/10'
                        : 'hover:bg-[#161F32]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-xs font-semibold tracking-tight ${
                              isActive ? 'text-emerald-300' : 'text-slate-100'
                            }`}
                          >
                            {item.baseAsset}
                          </span>
                          <span className="text-[11px] text-slate-500">/USDT</span>
                          {isRunning && (
                            <span
                              title="Auto-Trade Running"
                              className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-400 truncate">
                          <span className="truncate">{item.name}</span>
                          {volLabel && (
                            <>
                              <span className="text-slate-600">·</span>
                              <span className="font-mono tabular-nums text-slate-500">
                                {volLabel}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="text-right">
                        <div className="font-mono tabular-nums text-xs font-medium text-slate-100">
                          {hasPrice ? formatPrice(item.lastPrice, item.pair) : '—'}
                        </div>
                        <div
                          className={`font-mono tabular-nums text-[10px] font-medium ${
                            !hasPrice
                              ? 'text-slate-500'
                              : isPos
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {hasPrice
                            ? `${isPos ? '+' : ''}${item.priceChangePercent24h.toFixed(2)}%`
                            : '...'}
                        </div>
                      </div>
                      <span className="w-3.5 flex items-center justify-center shrink-0">
                        {isActive && (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
