import { Language } from '../types/trading';

export interface Translations {
  resetSession: string;
  capitalAmount: string;
  winRate: string;
  totalTrades: string;
  pairLabel: string;
  timeframeLabel: string;
  positionSize: string;
  leverage: string;
  feeLabel: string;
  slippageLabel: string;
  startDateLabel: string;
  candleRangeLabel: string;
  currentDateLabel: string;
  nowPreset: string;
  startAutoTrade: string;
  stopAutoTrade: string;
  syncNow: string;
  syncingData: string;
  autoRunningStatus: string;
  autoStoppedStatus: string;
  autoIdleHint: string;
  openStatus: string;
  limitStatus: string;
  limitOrdersCount: string;
  waitingFill: string;
  autoManaged: string;
  tradeHistory: string;
  filterAll: string;
  filterProfit: string;
  filterLoss: string;
  colId: string;
  colSide: string;
  colPair: string;
  colSize: string;
  colEntry: string;
  colExit: string;
  colFee: string;
  colPnl: string;
  colReturn: string;
  colTime: string;
  noHistoryTitle: string;
  noHistoryDesc: string;
  showTradesOnChart: string;
  emaLabel: string;
  smcLabel: string;
  jumpToLive: string;
  liveFeed: string;
  connectingFeed: string;
  pollingFeed: string;
  feedErrorTitle: string;
  feedErrorDesc: string;
  retry: string;
  loadingChart: string;
  longLabel: string;
  shortLabel: string;
  waitLabel: string;
  clickRowHint: string;
  bestTrade: string;
  barsEvaluated: string;
  stopToEditHint: string;
  reasonTp: string;
  reasonTrail: string;
  reasonBe: string;
  reasonSl: string;
  reasonStopOut: string;
  reasonFlip: string;
  reasonStop: string;
  equityLabel: string;
  startingLabel: string;
  netProfitLabel: string;
  maxDrawdownLabel: string;
  profitFactorLabel: string;
  avgTradeLabel: string;
  totalFeesLabel: string;
  unrealizedLabel: string;
  peakToTroughLabel: string;
  strategyLabel: string;
  strategyLabLabel: string;
  arenaTabLabel: string;
  optimizerTabLabel: string;
  runLabLabel: string;
  runningLabLabel: string;
  applyBestLabel: string;
  applyLabel: string;
  activeLabel: string;
  trainSplitLabel: string;
  forwardSplitLabel: string;
  robustnessLabel: string;
}

export const TRANSLATIONS: Record<Language, Translations> = {
  en: {
    resetSession: 'Reset',
    capitalAmount: 'Capital',
    winRate: 'Win Rate',
    totalTrades: 'Trades',
    pairLabel: 'Pair',
    timeframeLabel: 'TF',
    positionSize: 'Size',
    leverage: 'Lev',
    feeLabel: 'Fee',
    slippageLabel: 'Slippage',
    startDateLabel: 'Start Date',
    candleRangeLabel: 'Candles',
    currentDateLabel: 'Now',
    nowPreset: 'Now',
    startAutoTrade: 'Start Auto-Trade',
    stopAutoTrade: 'Stop',
    syncNow: 'Sync',
    syncingData: 'Calculating...',
    autoRunningStatus: 'Running',
    autoStoppedStatus: 'Stopped',
    autoIdleHint:
      'Set capital, size, leverage, fee & slippage to run ML + SMC from Start Date.',
    openStatus: 'OPEN',
    limitStatus: 'LIMIT',
    limitOrdersCount: 'limit',
    waitingFill: 'Limit Pending',
    autoManaged: 'TP/SL',
    tradeHistory: 'Trade History',
    filterAll: 'All',
    filterProfit: 'Profit',
    filterLoss: 'Loss',
    colId: '#',
    colSide: 'Side',
    colPair: 'Pair',
    colSize: 'Notional',
    colEntry: 'Entry',
    colExit: 'Exit / Live',
    colFee: 'Fee',
    colPnl: 'Net P&L',
    colReturn: 'ROE',
    colTime: 'Exit / Time',
    noHistoryTitle: 'No trades yet',
    noHistoryDesc:
      'Configure your parameters above and press Start ML + SMC to begin.',
    showTradesOnChart: 'Chart History',
    emaLabel: 'EMA 20',
    smcLabel: 'SMC',
    jumpToLive: 'Live',
    liveFeed: 'Live',
    connectingFeed: 'Connecting',
    pollingFeed: 'Live (HTTP)',
    feedErrorTitle: 'Unable to load live market data',
    feedErrorDesc:
      'Check your network connection and retry fetching live Binance candles.',
    retry: 'Retry',
    loadingChart: 'Loading live candles...',
    longLabel: 'Long',
    shortLabel: 'Short',
    waitLabel: 'Wait',
    clickRowHint: 'Click a row to locate on chart',
    bestTrade: 'Best',
    barsEvaluated: 'bars',
    stopToEditHint: 'Stop session to edit parameters',
    reasonTp: 'TP',
    reasonTrail: 'TRAIL',
    reasonBe: 'BE',
    reasonSl: 'SL',
    reasonStopOut: 'LIQ',
    reasonFlip: 'FLIP',
    reasonStop: 'STOP',
    equityLabel: 'Equity',
    startingLabel: 'Start',
    netProfitLabel: 'Net Profit',
    maxDrawdownLabel: 'Max Drawdown',
    profitFactorLabel: 'Profit Factor',
    avgTradeLabel: 'Avg Trade',
    totalFeesLabel: 'Total Fees',
    unrealizedLabel: 'Open P&L',
    peakToTroughLabel: 'Peak-to-trough',
    strategyLabel: 'Strategy',
    strategyLabLabel: 'Strategy Lab',
    arenaTabLabel: 'Compare Strategies',
    optimizerTabLabel: 'Auto-Tune',
    runLabLabel: 'Refresh',
    runningLabLabel: 'Testing...',
    applyBestLabel: 'Use Best',
    applyLabel: 'Use',
    activeLabel: 'Active',
    trainSplitLabel: 'Earlier 70%',
    forwardSplitLabel: 'Recent 30%',
    robustnessLabel: 'Rating',
  },
  mm: {
    resetSession: 'အသစ်ပြန်စ',
    capitalAmount: 'အရင်းငွေ (Capital)',
    winRate: 'နိုင်နှုန်း',
    totalTrades: 'အကြိမ်ရေ',
    pairLabel: 'Coin Pair',
    timeframeLabel: 'TF',
    positionSize: 'အရင်း%',
    leverage: 'Lev',
    feeLabel: 'Fee',
    slippageLabel: 'Slippage',
    startDateLabel: 'စတင်သည့်နေ့',
    candleRangeLabel: 'Candles',
    currentDateLabel: 'လက်ရှိ',
    nowPreset: 'ယခု',
    startAutoTrade: 'Auto-Trade စတင်မည်',
    stopAutoTrade: 'ရပ်မည်',
    syncNow: 'ပြန်တွက်',
    syncingData: 'တွက်ချက်နေသည်...',
    autoRunningStatus: 'အလုပ်လုပ်နေသည်',
    autoStoppedStatus: 'ရပ်ထားသည်',
    autoIdleHint:
      'Capital, Size, Leverage, Fee, Slippage တို့ကို သတ်မှတ်ပြီး စတင်နိုင်ပါသည်။',
    openStatus: 'OPEN',
    limitStatus: 'LIMIT',
    limitOrdersCount: 'limit',
    waitingFill: 'Limit စောင့်ဆိုင်း',
    autoManaged: 'TP/SL',
    tradeHistory: 'Trade မှတ်တမ်း',
    filterAll: 'အားလုံး',
    filterProfit: 'အမြတ်',
    filterLoss: 'အရှုံး',
    colId: '#',
    colSide: 'အမျိုးအစား',
    colPair: 'Pair',
    colSize: 'ပမာဏ',
    colEntry: 'ဝင်ဈေး',
    colExit: 'ပိတ်/Live ဈေး',
    colFee: 'Fee',
    colPnl: 'အသားတင် P&L',
    colReturn: 'ROE',
    colTime: 'အခြေအနေ / အချိန်',
    noHistoryTitle: 'Trade မှတ်တမ်း မရှိသေးပါ',
    noHistoryDesc:
      'အပေါ်တွင် Setting များသတ်မှတ်ပြီး ML + SMC စတင်မည် ခလုတ်ကို နှိပ်ပါ။',
    showTradesOnChart: 'Chart မှတ်တမ်း',
    emaLabel: 'EMA 20',
    smcLabel: 'SMC',
    jumpToLive: 'လက်ရှိဈေး',
    liveFeed: 'Live',
    connectingFeed: 'ချိတ်ဆက်နေသည်',
    pollingFeed: 'Live (HTTP)',
    feedErrorTitle: 'Live ဈေးကွက်ဒေတာ ရယူ၍မရပါ',
    feedErrorDesc:
      'အင်တာနက်ချိတ်ဆက်မှုကို စစ်ဆေးပြီး ပြန်လည်ကြိုးစားကြည့်ပါ။',
    retry: 'ပြန်ကြိုးစားမည်',
    loadingChart: 'Live Chart ဒေတာ ခေါ်ယူနေသည်...',
    longLabel: 'Long',
    shortLabel: 'Short',
    waitLabel: 'Wait',
    clickRowHint: 'Chart ပေါ်တွင်ကြည့်ရန် မှတ်တမ်းတန်းကိုနှိပ်ပါ',
    bestTrade: 'အများဆုံးအမြတ်',
    barsEvaluated: 'bars',
    stopToEditHint: 'Setting ပြင်ရန် အရင်ရပ်ပါ',
    reasonTp: 'TP',
    reasonTrail: 'TRAIL',
    reasonBe: 'BE',
    reasonSl: 'SL',
    reasonStopOut: 'LIQ',
    reasonFlip: 'FLIP',
    reasonStop: 'STOP',
    equityLabel: 'လက်ရှိအရင်းငွေ',
    startingLabel: 'မူလအရင်း',
    netProfitLabel: 'အသားတင်အမြတ်',
    maxDrawdownLabel: 'Max Drawdown',
    profitFactorLabel: 'Profit Factor',
    avgTradeLabel: 'ပျမ်းမျှ/ကြိမ်',
    totalFeesLabel: 'စုစုပေါင်း Fee',
    unrealizedLabel: 'Open P&L',
    peakToTroughLabel: 'အမြင့်ဆုံးမှအကျ',
    strategyLabel: 'နည်းလမ်း',
    strategyLabLabel: 'Strategy Lab',
    arenaTabLabel: 'နည်းလမ်း ၅ မျိုး နှိုင်းယှဉ်',
    optimizerTabLabel: 'Auto-Tune',
    runLabLabel: 'ပြန်စမ်းမည်',
    runningLabLabel: 'စမ်းသပ်နေသည်...',
    applyBestLabel: 'အကောင်းဆုံး သုံးမည်',
    applyLabel: 'သုံးမည်',
    activeLabel: 'သုံးနေသည်',
    trainSplitLabel: 'အရင် 70%',
    forwardSplitLabel: 'နောက်ဆုံး 30%',
    robustnessLabel: 'အဆင့်',
  },
};
