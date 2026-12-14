export type PairId = 'BTC/USDT' | 'ETH/USDT' | 'SOL/USDT' | 'PAXG/USDT';

export type Timeframe = '1m' | '5m' | '15m' | '1h';

export type TradeSide = 'LONG' | 'SHORT';

export type Language = 'en' | 'mm';

export type FeedStatus = 'connecting' | 'live' | 'polling' | 'error';

export interface MarketPairConfig {
  id: PairId;
  symbol: string; // Binance symbol e.g. BTCUSDT
  name: string;
  decimals: number;
}

export interface Candle {
  time: number; // candle open timestamp in ms (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type AiSignal = 'LONG' | 'SHORT' | 'WAIT';

export type AiOrderType = 'MARKET' | 'LIMIT' | 'NONE';

export interface SmcOrderBlock {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  startTime: number;
  startIndex: number;
  high: number;
  low: number;
  mitigated: boolean;
}

export interface SmcFairValueGap {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  startTime: number;
  startIndex: number;
  high: number;
  low: number;
  mitigated: boolean;
}

export interface SmcStructureEvent {
  id: string;
  type: 'BOS' | 'CHOCH';
  direction: 'BULLISH' | 'BEARISH';
  price: number;
  fromTime: number;
  toTime: number;
  fromIndex: number;
  toIndex: number;
}

export interface SmcLiquiditySweep {
  id: string;
  side: 'BSL' | 'SSL'; // BSL = Buy-Side Liquidity sweep (bearish), SSL = Sell-Side Liquidity sweep (bullish)
  price: number;
  time: number;
  index: number;
}

export interface SmcOverlayData {
  trend: 'BULLISH' | 'BEARISH' | 'RANGING';
  zone: 'DISCOUNT' | 'PREMIUM' | 'EQUILIBRIUM';
  equilibrium: number;
  rangeHigh: number;
  rangeLow: number;
  orderBlocks: SmcOrderBlock[];
  fairValueGaps: SmcFairValueGap[];
  structureEvents: SmcStructureEvent[];
  liquiditySweeps: SmcLiquiditySweep[];
}

export interface LimitOrder {
  id: string;
  pair: PairId;
  side: TradeSide;
  limitPrice: number;
  takeProfit?: number | null;
  stopLoss?: number | null;
  sizePercent: number;
  leverage: number;
  feeRate: number;
  slippageRate: number;
  createdAt: number;
}

export interface OpenPosition {
  id: string;
  pair: PairId;
  side: TradeSide;
  marketEntryPrice: number; // raw market price before slippage
  entryPrice: number; // effective fill price including slippage
  entryTime: number;
  margin: number; // capital allocated
  leverage: number;
  notional: number; // margin * leverage
  quantity: number; // notional / entryPrice
  feeRate: number; // e.g. 0.0005 for 0.05%
  slippageRate: number; // e.g. 0.0002 for 0.02%
  entryFee: number; // fee paid on open
  takeProfit?: number | null;
  stopLoss?: number | null;
}

export type ClosedTradeReason =
  | 'TAKE_PROFIT'
  | 'STOP_LOSS'
  | 'STOP_OUT'
  | 'REVERSE'
  | 'SESSION_STOP';

export interface ClosedTrade {
  id: string;
  tradeNumber: number;
  pair: PairId;
  side: TradeSide;
  marketEntryPrice?: number; // exact chart market price at open
  marketExitPrice?: number; // exact chart market price at close
  entryPrice: number; // effective entry fill price including slippage
  exitPrice: number; // effective exit fill price including slippage
  entryTime: number;
  exitTime: number;
  margin: number;
  leverage: number;
  notional: number;
  quantity: number;
  grossPnl: number;
  fee: number; // entryFee + exitFee
  slippageCost?: number; // entry + exit slippage cost in USD
  pnl: number; // net realized P&L after fees & slippage
  pnlPercent: number; // net ROE % on margin
  closedReason: ClosedTradeReason;
}

export interface AutoTradeConfig {
  pair: PairId;
  timeframe: Timeframe;
  startingCapital: number;
  sizePercent: number;
  leverage: number;
  feeRate: number;
  slippageRate: number;
  startedAt: number | null; // UTC ms when auto-trading began
  stoppedAt: number | null; // null while active; UTC ms when stopped
  isRunning: boolean;
}

export interface AutoTradeSignalSummary {
  signal: AiSignal;
  orderType: AiOrderType;
  confidence: number;
  mlProbabilities: {
    long: number;
    short: number;
    wait: number;
  };
  modelMetrics: {
    samples: number;
    validationAccuracy: number;
    horizonBars: number;
  };
  smcContext: {
    trend: 'BULLISH' | 'BEARISH' | 'RANGING';
    zone: 'DISCOUNT' | 'PREMIUM' | 'EQUILIBRIUM';
    latestStructure: string | null;
    activeZoneLabel: string | null;
    sweepLabel: string | null;
  };
  evaluatedAt: number;
}

export interface AutoTradeSimulationResult {
  startingCapital: number;
  balance: number;
  openPosition: OpenPosition | null;
  limitOrders: LimitOrder[];
  tradeHistory: ClosedTrade[];
  nextTradeNumber: number;
  latestSignal: AutoTradeSignalSummary | null;
  evaluatedBars: number;
  fromTime: number;
  toTime: number;
}
