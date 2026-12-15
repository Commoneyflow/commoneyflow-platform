const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.static("public"));

const state = {
  platform: "COMMONEYFLOW",
  mt5Account: {
    connected: false,
    mode: "DEMO",
    login: "",
    server: "",
    balance: 10000,
    equity: 10000,
    floatingPnl: 0,
    lastHeartbeat: null
  },
  riskConfig: {
    maxRiskPercentPerTrade: 1.0,
    maxDailyLossPercent: 3.0,
    maxOpenTrades: 3,
    defaultLotSize: 0.01,
    minRiskReward: 1.5
  },
  autoTrader: {
    enabled: false,
    symbol: "XAUUSD",
    timeframe: "1H",
    strategy: "Trend + Structure Pullback",
    dailyLossUsed: 0
  },
  history: [],
  pendingCommands: [],
  tradeLog: []
};

function computeTechnicalSignal({ symbol = "XAUUSD", timeframe = "1H", candles = [], focus = "overview", prompt = "" }) {
  const validCandles = Array.isArray(candles) && candles.length >= 10 ? candles : null;

  if (!validCandles) {
    return {
      ok: false,
      error: "Data ya bei (candles) haijatumwa au haitoshi (angalau mishumaa 10 inahitajika). Unganisha MT5 EA au tuma bei halisi ya soko."
    };
  }

  const closes = validCandles.map((c) => Number(c.close)).filter((n) => Number.isFinite(n));
  const highs = validCandles.map((c) => Number(c.high)).filter((n) => Number.isFinite(n));
  const lows = validCandles.map((c) => Number(c.low)).filter((n) => Number.isFinite(n));

  if (closes.length < 10) {
    return { ok: false, error: "Bei za kufunga (closes) hazitoshi kukokotoa ishara." };
  }

  const lastPrice = closes[closes.length - 1];
  const prevClose = closes[closes.length - 2];

  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const emaFast = avg(closes.slice(-7));
  const emaSlow = avg(closes.slice(-21));

  const ranges = validCandles.slice(-14).map((c) => Math.max(0.0001, Number(c.high) - Number(c.low)));
  const atr = avg(ranges);

  const recentHigh = Math.max(...highs.slice(-14));
  const recentLow = Math.min(...lows.slice(-14));

  const trend = emaFast > emaSlow ? "BULLISH (UPTREND)" : emaFast < emaSlow ? "BEARISH (DOWNTREND)" : "SIDEWAYS";
  const side = emaFast > emaSlow ? "BUY" : "SELL";

  const entry = Number(lastPrice.toFixed(2));
  const slDistance = Number((atr * 1.2).toFixed(2));
  const tpDistance = Number((slDistance * state.riskConfig.minRiskReward).toFixed(2));

  const stopLoss = side === "BUY" ? Number((entry - slDistance).toFixed(2)) : Number((entry + slDistance).toFixed(2));
  const takeProfit = side === "BUY" ? Number((entry + tpDistance).toFixed(2)) : Number((entry - tpDistance).toFixed(2));

  const riskAmount = Math.abs(entry - stopLoss);
  const rewardAmount = Math.abs(takeProfit - entry);
  const rrRatio = riskAmount > 0 ? Number((rewardAmount / riskAmount).toFixed(2)) : 0;

  const accountBalance = Number(state.mt5Account.balance || 10000);
  const maxDollarRisk = (accountBalance * state.riskConfig.maxRiskPercentPerTrade) / 100;
  const suggestedLot = riskAmount > 0
    ? Math.max(0.01, Number(Math.min(1.0, maxDollarRisk / (riskAmount * 100)).toFixed(2)))
    : state.riskConfig.defaultLotSize;

  const analysisRecord = {
    id: "ANL-" + Date.now(),
    createdAt: new Date().toISOString(),
    symbol,
    timeframe,
    focus,
    prompt: String(prompt || "").trim(),
    trend,
    side,
    currentPrice: lastPrice,
    previousClose: prevClose,
    entry,
    stopLoss,
    takeProfit,
    rrRatio,
    suggestedLot,
    levels: {
      resistance: Number(recentHigh.toFixed(2)),
      support: Number(recentLow.toFixed(2)),
      atr: Number(atr.toFixed(2))
    },
    notes: [
      `Mwelekeo (EMA 7 vs 21): ${trend}.`,
      `Kanda ya upinzani (14): ${recentHigh.toFixed(2)} | Kanda ya msaada (14): ${recentLow.toFixed(2)}.`,
      `Oda ina Stop Loss ya wazi (${stopLoss}) ili kudhibiti hasara kama soko litabadilika.`
    ]
  };

  return { ok: true, analysis: analysisRecord };
}

function validateRiskBeforeTrade({ symbol, side, lot }) {
  if (!state.mt5Account.connected) {
    return { allowed: false, reason: "Akaunti ya MT5 haijaunganishwa." };
  }
  const dailyLossLimitDollar = (Number(state.mt5Account.balance || 0) * state.riskConfig.maxDailyLossPercent) / 100;
  if (Number(state.autoTrader.dailyLossUsed || 0) >= dailyLossLimitDollar && dailyLossLimitDollar > 0) {
    return { allowed: false, reason: "Kikomo cha hasara ya siku (Max Daily Loss) kimefikiwa. Auto-trade imesimama kulinda mtaji." };
  }
  const openCount = state.tradeLog.filter((t) => t.status === "OPEN").length;
  if (openCount >= state.riskConfig.maxOpenTrades) {
    return { allowed: false, reason: `Idadi ya juu ya oda zilizo wazi (${state.riskConfig.maxOpenTrades}) imefikiwa.` };
  }
  const numericLot = Number(lot);
  if (!Number.isFinite(numericLot) || numericLot <= 0) {
    return { allowed: false, reason: "Lot size si sahihi." };
  }
  if (!["BUY", "SELL"].includes(String(side).toUpperCase())) {
    return { allowed: false, reason: "Mwelekeo wa oda lazima uwe BUY au SELL." };
  }
  if (!symbol || String(symbol).trim().length < 3) {
    return { allowed: false, reason: "Jozi ya biashara (symbol) haijabainishwa." };
  }
  return { allowed: true };
}

app.get("/api/commoneyflow/status", (req, res) => {
  res.json({
    ok: true,
    platform: state.platform,
    mt5Account: state.mt5Account,
    riskConfig: state.riskConfig,
    autoTrader: state.autoTrader,
    historyCount: state.history.length,
    pendingCommandsCount: state.pendingCommands.length
  });
});

app.post("/api/commoneyflow/mt5/connect", (req, res) => {
  const { login, server, mode, balance, equity, floatingPnl } = req.body || {};
  if (!login || !server) {
    return res.status(400).json({ ok: false, error: "Weka MT5 Login na Server." });
  }
  const selectedMode = String(mode || "DEMO").toUpperCase() === "LIVE" ? "LIVE" : "DEMO";
  state.mt5Account = {
    connected: true,
    mode: selectedMode,
    login: String(login).trim(),
    server: String(server).trim(),
    balance: Number.isFinite(Number(balance)) ? Number(balance) : state.mt5Account.balance,
    equity: Number.isFinite(Number(equity)) ? Number(equity) : state.mt5Account.equity,
    floatingPnl: Number.isFinite(Number(floatingPnl)) ? Number(floatingPnl) : 0,
    lastHeartbeat: new Date().toISOString()
  };
  res.json({ ok: true, mt5Account: state.mt5Account });
});

app.post("/api/commoneyflow/risk", (req, res) => {
  const { maxRiskPercentPerTrade, maxDailyLossPercent, maxOpenTrades, defaultLotSize, minRiskReward } = req.body || {};
  if (maxRiskPercentPerTrade !== undefined) state.riskConfig.maxRiskPercentPerTrade = Math.max(0.1, Math.min(10, Number(maxRiskPercentPerTrade)));
  if (maxDailyLossPercent !== undefined) state.riskConfig.maxDailyLossPercent = Math.max(0.5, Math.min(25, Number(maxDailyLossPercent)));
  if (maxOpenTrades !== undefined) state.riskConfig.maxOpenTrades = Math.max(1, Math.min(20, parseInt(maxOpenTrades, 10)));
  if (defaultLotSize !== undefined) state.riskConfig.defaultLotSize = Math.max(0.01, Math.min(5, Number(defaultLotSize)));
  if (minRiskReward !== undefined) state.riskConfig.minRiskReward = Math.max(1.0, Math.min(10, Number(minRiskReward)));
  res.json({ ok: true, riskConfig: state.riskConfig });
});

app.post("/api/commoneyflow/auto-trader", (req, res) => {
  const { enabled, symbol, timeframe, strategy } = req.body || {};
