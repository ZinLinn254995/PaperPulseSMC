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
  reasonSl: string;
  reasonStopOut: string;
  reasonFlip: string;
  reasonStop: string;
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
    currentDateLabel: 'Now',
    nowPreset: 'Now',
    startAutoTrade: 'Start ML + SMC Auto Trade',
    stopAutoTrade: 'Stop Auto Trade',
    syncNow: 'Sync',
    syncingData: 'Calculating...',
    autoRunningStatus: 'Running',
    autoStoppedStatus: 'Stopped',
    autoIdleHint:
      'Set pair, timeframe, capital, fee & slippage — calculates client-side from Start Date to Current Date.',
    openStatus: 'OPEN',
    limitStatus: 'LIMIT',
    limitOrdersCount: 'limit',
    waitingFill: 'Limit Pending',
    autoManaged: 'Auto TP/SL',
    tradeHistory: 'Auto Trade History',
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
    noHistoryTitle: 'No auto trades yet',
    noHistoryDesc:
      'Configure your pair, timeframe, capital, fee & slippage above and press Start ML + SMC Auto Trade.',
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
    stopToEditHint: 'Stop Auto Trade to edit parameters',
    reasonTp: 'TP',
    reasonSl: 'SL',
    reasonStopOut: 'LIQ',
    reasonFlip: 'FLIP',
    reasonStop: 'STOP',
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
    currentDateLabel: 'လက်ရှိ',
    nowPreset: 'ယခု',
    startAutoTrade: 'ML + SMC Auto Trade စတင်မည်',
    stopAutoTrade: 'Auto Trade ရပ်မည်',
    syncNow: 'ပြန်တွက်',
    syncingData: 'တွက်ချက်နေသည်...',
    autoRunningStatus: 'အလုပ်လုပ်နေသည်',
    autoStoppedStatus: 'ရပ်ထားသည်',
    autoIdleHint:
      'Pair, Timeframe, Capital, Fee, Slippage ထည့်ပြီး စတင်ပါ — Server မလိုဘဲ Start Date မှ လက်ရှိအချိန်အထိ တွက်ချက်ပေးမည်။',
    openStatus: 'OPEN',
    limitStatus: 'LIMIT',
    limitOrdersCount: 'limit',
    waitingFill: 'Limit စောင့်ဆိုင်း',
    autoManaged: 'Auto TP/SL',
    tradeHistory: 'Auto Trade မှတ်တမ်း',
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
    noHistoryTitle: 'Auto Trade မှတ်တမ်း မရှိသေးပါ',
    noHistoryDesc:
      'အပေါ်တွင် Coin Pair, Timeframe, Capital, Fee, Slippage တို့ကို သတ်မှတ်ပြီး ML + SMC Auto Trade စတင်မည် ခလုတ်ကို နှိပ်ပါ။',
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
    stopToEditHint: 'Setting ပြင်ရန် Auto Trade ကို အရင်ရပ်ပါ',
    reasonTp: 'TP',
    reasonSl: 'SL',
    reasonStopOut: 'LIQ',
    reasonFlip: 'FLIP',
    reasonStop: 'STOP',
  },
};
