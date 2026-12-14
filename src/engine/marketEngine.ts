import {
  Candle,
  MarketPairConfig,
  OpenPosition,
  PairId,
  Timeframe,
  TradeSide,
} from '../types/trading';

export const PINNED_DEFAULT_PAIRS: PairId[] = [
  'BTC/USDT',
  'ETH/USDT',
  'SOL/USDT',
  'PAXG/USDT',
];

export const MARKET_PAIRS: MarketPairConfig[] = [
  { id: 'BTC/USDT', symbol: 'BTCUSDT', name: 'Bitcoin', decimals: 2, category: 'major' },
  { id: 'ETH/USDT', symbol: 'ETHUSDT', name: 'Ethereum', decimals: 2, category: 'major' },
  { id: 'SOL/USDT', symbol: 'SOLUSDT', name: 'Solana', decimals: 2, category: 'major' },
  { id: 'BNB/USDT', symbol: 'BNBUSDT', name: 'BNB', decimals: 2, category: 'major' },
  { id: 'XRP/USDT', symbol: 'XRPUSDT', name: 'XRP', decimals: 4, category: 'major' },
  { id: 'PAXG/USDT', symbol: 'PAXGUSDT', name: 'Gold Spot (PAXG)', decimals: 2, category: 'gold' },
  { id: 'DOGE/USDT', symbol: 'DOGEUSDT', name: 'Dogecoin', decimals: 5, category: 'meme' },
  { id: 'ADA/USDT', symbol: 'ADAUSDT', name: 'Cardano', decimals: 4, category: 'alt' },
  { id: 'SUI/USDT', symbol: 'SUIUSDT', name: 'Sui', decimals: 4, category: 'alt' },
  { id: 'AVAX/USDT', symbol: 'AVAXUSDT', name: 'Avalanche', decimals: 2, category: 'alt' },
  { id: 'LINK/USDT', symbol: 'LINKUSDT', name: 'Chainlink', decimals: 3, category: 'defi' },
  { id: 'TON/USDT', symbol: 'TONUSDT', name: 'Toncoin', decimals: 3, category: 'alt' },
  { id: 'TRX/USDT', symbol: 'TRXUSDT', name: 'TRON', decimals: 4, category: 'alt' },
  { id: 'LTC/USDT', symbol: 'LTCUSDT', name: 'Litecoin', decimals: 2, category: 'major' },
  { id: 'DOT/USDT', symbol: 'DOTUSDT', name: 'Polkadot', decimals: 3, category: 'alt' },
  { id: 'NEAR/USDT', symbol: 'NEARUSDT', name: 'NEAR Protocol', decimals: 3, category: 'alt' },
  { id: 'ARB/USDT', symbol: 'ARBUSDT', name: 'Arbitrum', decimals: 4, category: 'alt' },
  { id: 'OP/USDT', symbol: 'OPUSDT', name: 'Optimism', decimals: 4, category: 'alt' },
  { id: 'UNI/USDT', symbol: 'UNIUSDT', name: 'Uniswap', decimals: 3, category: 'defi' },
  { id: 'AAVE/USDT', symbol: 'AAVEUSDT', name: 'Aave', decimals: 2, category: 'defi' },
  { id: 'INJ/USDT', symbol: 'INJUSDT', name: 'Injective', decimals: 3, category: 'defi' },
  { id: 'APT/USDT', symbol: 'APTUSDT', name: 'Aptos', decimals: 3, category: 'alt' },
  { id: 'PEPE/USDT', symbol: 'PEPEUSDT', name: 'Pepe', decimals: 8, category: 'meme' },
  { id: 'SHIB/USDT', symbol: 'SHIBUSDT', name: 'Shiba Inu', decimals: 8, category: 'meme' },
];

export const PAIR_MAP: Record<string, MarketPairConfig> = MARKET_PAIRS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<string, MarketPairConfig>
);

export function isValidPairId(raw: unknown): raw is PairId {
  return typeof raw === 'string' && /^[A-Z0-9]{2,14}\/USDT$/.test(raw);
}

export function getPairConfig(pairId: PairId): MarketPairConfig {
  const mapped = PAIR_MAP[pairId];
  if (mapped) return mapped;
  const base = pairId.replace('/USDT', '').toUpperCase();
  return {
    id: `${base}/USDT`,
    symbol: `${base}USDT`,
    name: base,
    decimals: 4,
    category: 'alt',
  };
}

export function inferPriceDecimals(price: number, pairId?: PairId): number {
  const mapped = pairId ? PAIR_MAP[pairId]?.decimals : undefined;
  if (mapped !== undefined) return mapped;
  const abs = Math.abs(price);
  if (!(abs > 0) || !Number.isFinite(abs)) return 2;
  if (abs >= 100) return 2;
  if (abs >= 10) return 3;
  if (abs >= 1) return 4;
  if (abs >= 0.01) return 5;
  if (abs >= 0.0005) return 6;
  return 8;
}

export const TIMEFRAMES: { id: Timeframe; label: string; ms: number }[] = [
  { id: '1m', label: '1m', ms: 60_000 },
  { id: '5m', label: '5m', ms: 300_000 },
  { id: '15m', label: '15m', ms: 900_000 },
  { id: '1h', label: '1h', ms: 3_600_000 },
  { id: '4h', label: '4h', ms: 14_400_000 },
  { id: '1d', label: '1D', ms: 86_400_000 },
];

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

export const DEFAULT_FEE_RATE = 0.0005; // 0.05% per side
export const DEFAULT_SLIPPAGE_RATE = 0.0002; // 0.02% per market fill

export function applyEntrySlippage(
  marketPrice: number,
  side: TradeSide,
  slippageRate: number
): number {
  const slip = Math.max(0, slippageRate);
  return side === 'LONG' ? marketPrice * (1 + slip) : marketPrice * (1 - slip);
}

export function applyExitSlippage(
  marketPrice: number,
  side: TradeSide,
  slippageRate: number
): number {
  const slip = Math.max(0, slippageRate);
  return side === 'LONG' ? marketPrice * (1 - slip) : marketPrice * (1 + slip);
}

export interface PositionPnlBreakdown {
  effectiveExitPrice: number;
  grossPnl: number;
  entryFee: number;
  exitFee: number;
  totalFee: number;
  slippageCost: number;
  pnl: number; // net P&L after entry & exit fees and exit slippage
  pnlPercent: number; // net ROE % on margin
  priceDiffPercent: number;
}

export function calculateUnrealizedPnl(
  position: OpenPosition,
  currentMarketPrice: number
): PositionPnlBreakdown {
  const direction = position.side === 'LONG' ? 1 : -1;
  const slippageRate = position.slippageRate ?? 0;
  const feeRate = position.feeRate ?? 0;
  const entryFee = position.entryFee ?? 0;
  const marketEntry = position.marketEntryPrice ?? position.entryPrice;

  const effectiveExitPrice = applyExitSlippage(
    currentMarketPrice,
    position.side,
    slippageRate
  );

  const entrySlippageCost = Math.abs(position.entryPrice - marketEntry) * position.quantity;
  const exitSlippageCost =
    Math.abs(effectiveExitPrice - currentMarketPrice) * position.quantity;
  const slippageCost = entrySlippageCost + exitSlippageCost;

  const grossPnl =
    (effectiveExitPrice - position.entryPrice) * position.quantity * direction;
  const exitFee = position.quantity * effectiveExitPrice * feeRate;
  const totalFee = entryFee + exitFee;
  const rawNetPnl = grossPnl - totalFee;

  // Isolated margin stop-out cap
  const pnl = Math.max(-position.margin, rawNetPnl);
  const pnlPercent = position.margin > 0 ? (pnl / position.margin) * 100 : 0;
  const priceDiffPercent =
    ((currentMarketPrice - marketEntry) / marketEntry) * 100 * direction;

  return {
    effectiveExitPrice,
    grossPnl,
    entryFee,
    exitFee,
    totalFee,
    slippageCost,
    pnl,
    pnlPercent,
    priceDiffPercent,
  };
}

export function computeEma(candles: Candle[], period: number): (number | null)[] {
  if (candles.length === 0) return [];
  const k = 2 / (period + 1);
  const result: (number | null)[] = new Array(candles.length).fill(null);

  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i].close;
    if (i < period - 1) {
      sum += c;
      result[i] = null;
    } else if (i === period - 1) {
      sum += c;
      result[i] = sum / period;
    } else {
      const prev = result[i - 1] ?? c;
      result[i] = c * k + prev * (1 - k);
    }
  }
  return result;
}

/**
 * Find the candle index whose time bucket contains `timestamp`.
 * Returns -1 if the timestamp is strictly older than the first candle.
 */
export function findCandleIndexForTime(
  candles: Candle[],
  timestamp: number
): number {
  const n = candles.length;
  if (n === 0) return -1;
  if (timestamp < candles[0].time) return -1;
  if (timestamp >= candles[n - 1].time) return n - 1;

  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= timestamp) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(0, hi);
}

export function formatPrice(price: number, pairId: PairId): string {
  const decimals = inferPriceDecimals(price, pairId);
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatCurrency(amount: number, showSign = false): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (amount < 0) return `-$${formatted}`;
  if (showSign && amount > 0) return `+$${formatted}`;
  return `$${formatted}`;
}

export function formatPercent(value: number, showSign = true): string {
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function formatClockTime(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatChartTime(
  timestamp: number,
  timeframe: Timeframe
): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (timeframe === '1d') {
    const month = d.toLocaleString('en-US', { month: 'short' });
    const day = d.getDate();
    const yr = String(d.getFullYear()).slice(-2);
    return `${month} ${day} '${yr}`;
  }
  if (timeframe === '1h' || timeframe === '4h') {
    const month = d.toLocaleString('en-US', { month: 'short' });
    const day = d.getDate();
    return `${month} ${day} ${hh}:00`;
  }
  return `${hh}:${mm}`;
}
