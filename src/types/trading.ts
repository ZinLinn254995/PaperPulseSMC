export type PairId = string; // e.g. 'BTC/USDT', 'ETH/USDT', 'XRP/USDT', 'PEPE/USDT'

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export type CandleRangeOption = 0 | 100 | 300 | 500 | 1000 | 2000 | 5000;

export type TradeSide = 'LONG' | 'SHORT';

export type Language = 'en' | 'mm';

export type FeedStatus = 'connecting' | 'live' | 'polling' | 'error';

export type MarketCategory = 'major' | 'alt' | 'defi' | 'meme' | 'gold';

export interface MarketPairConfig {
  id: PairId;
  symbol: string; // Binance symbol e.g. BTCUSDT
  name: string;
  decimals: number;
  category?: MarketCategory;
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

export interface StrategyChartMarker {
  index: number;
  time: number;
  price: number;
  side: 'BULL' | 'BEAR';
  label: string;
}

export interface StrategyChartOverlayData {
  strategyId: StrategyId;
  smc: SmcOverlayData | null;
  ema20: number[];
  ema50: number[];
  donchianHigh: number[];
  donchianLow: number[];
  bbUpper: number[];
  bbMid: number[];
  bbLower: number[];
  rsi: number[];
  adx: number[];
  currentRegime: 'TRENDING' | 'RANGING';
  currentAdx: number;
  adxThreshold: number;
  markers: StrategyChartMarker[];
}

export type TradeTrendAlign = 'WITH_TREND' | 'COUNTER_TREND';
export type TradeMarketRegime = 'TRENDING' | 'CHOP';
export type TradeVolRegime = 'LOW' | 'NORMAL' | 'HIGH';

export interface LossLearningStats {
  enabled: boolean;
  skippedSignals: number;
  brakeScaledTrades: number;
  blockedBuckets: string[];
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
  entryTrendAlign?: TradeTrendAlign;
  entryRegime?: TradeMarketRegime;
  entryVolRegime?: TradeVolRegime;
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
  initialStopLoss?: number | null;
  breakevenActive?: boolean;
  trailingActive?: boolean;
  entryTrendAlign?: TradeTrendAlign;
  entryRegime?: TradeMarketRegime;
  entryVolRegime?: TradeVolRegime;
  scaledByBrake?: boolean;
}

export type ClosedTradeReason =
  | 'TAKE_PROFIT'
  | 'TRAILING_STOP'
  | 'BREAKEVEN'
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
  entryTrendAlign?: TradeTrendAlign;
  entryRegime?: TradeMarketRegime;
  entryVolRegime?: TradeVolRegime;
  scaledByBrake?: boolean;
}

export type StrategyId =
  | 'smc_ml_v2'
  | 'smc_sniper'
  | 'trend_breakout'
  | 'mean_reversion'
  | 'regime_adaptive';

export interface StrategyParams {
  rrTarget: number; // e.g. 1.8, 2.3, 2.9
  beTriggerR: number; // 0 = disabled, 1.0 or 1.2
  useTrailing: boolean;
  adxMin: number; // 14, 18, 22
  strictConfluence: boolean;
}

export type LabRobustness = 'Strong' | 'Mixed' | 'Weak';

export interface StrategyLabBenchmarkRow {
  id: string;
  label: string;
  strategyId: StrategyId;
  params: StrategyParams;
  paramSummary: string;
  finalEquity: number;
  netProfitUsd: number;
  totalReturnPct: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  winRate: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  totalTrades: number;
  oosTrades: number;
  robustness: LabRobustness;
  compositeScore: number;
  wasTuned?: boolean;
  skippedSignals?: number;
  brakeScaledTrades?: number;
}

export interface AutoTradeConfig {
  pair: PairId;
  timeframe: Timeframe;
  startingCapital: number;
  sizePercent: number;
  leverage: number;
  feeRate: number;
  slippageRate: number;
  strategyId: StrategyId;
  strategyParams: StrategyParams;
  lossLearning?: boolean;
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
    htfTrend?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    regime?: 'TRENDING' | 'CHOP';
    adx?: number;
    confluenceCount?: number;
    filterNote?: string | null;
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
  lossLearningStats?: LossLearningStats;
}

export interface LiveTestBot {
  id: string;
  pair: PairId;
  timeframe: Timeframe;
  strategyId: StrategyId;
  strategyParams: StrategyParams;
  wasTuned?: boolean;
  startingCapital: number;
  sizePercent: number;
  leverage: number;
  feeRate: number;
  slippageRate: number;
  startedAt: number; // UTC ms when live forward test started
  stoppedAt: number | null; // null while running; UTC ms when paused
  isRunning: boolean;
  createdAt: number;
}

export interface LiveTestClosedTrade extends ClosedTrade {
  botId: string;
  strategyId: StrategyId;
  timeframe: Timeframe;
}

export interface LiveTestOpenPositionItem {
  bot: LiveTestBot;
  position: OpenPosition;
  livePrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

export interface LiveTestLimitOrderItem {
  bot: LiveTestBot;
  order: LimitOrder;
  livePrice: number;
}

export interface LiveTestBotRuntime {
  bot: LiveTestBot;
  isLoading: boolean;
  error: string | null;
  livePrice: number;
  priceChange24h: number;
  balance: number;
  liveEquity: number;
  allocatedMargin: number;
  realizedPnl: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  netProfit: number; // liveEquity - bot.startingCapital
  netProfitPct: number; // % return on bot.startingCapital
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  maxDrawdownUsd: number;
  totalCosts: number;
  wins: number;
  losses: number;
  winRate: number;
  openPosition: OpenPosition | null;
  limitOrders: LimitOrder[];
  tradeHistory: LiveTestClosedTrade[];
  latestSignal: AutoTradeSignalSummary | null;
  evaluatedBars: number;
  skippedSignals: number;
  brakeScaledTrades: number;
  blockedBuckets: string[];
}

export interface BacktestBot {
  id: string;
  pair: PairId;
  timeframe: Timeframe;
  strategyId: StrategyId;
  strategyParams: StrategyParams;
  wasTuned?: boolean;
  startingCapital: number;
  sizePercent: number;
  leverage: number;
  feeRate: number;
  slippageRate: number;
  createdAt: number;
}

export interface BacktestClosedTrade extends ClosedTrade {
  botId: string;
  strategyId: StrategyId;
  timeframe: Timeframe;
}

export interface BacktestOpenPositionItem {
  bot: BacktestBot;
  position: OpenPosition;
  markPrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

export interface BacktestBotRuntime {
  bot: BacktestBot;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  markPrice: number;
  actualFromTime: number | null;
  actualToTime: number | null;
  evaluatedBars: number;
  balance: number;
  finalEquity: number;
  allocatedMargin: number;
  realizedPnl: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  netProfit: number;
  netProfitPct: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  maxDrawdownUsd: number;
  totalCosts: number;
  wins: number;
  losses: number;
  winRate: number;
  openPosition: OpenPosition | null;
  tradeHistory: BacktestClosedTrade[];
  skippedSignals: number;
  brakeScaledTrades: number;
  blockedBuckets: string[];
}

export type BacktestPeriod =
  | { kind: 'year'; year: number }
  | { kind: 'days'; days: number };


