import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CircleAlert,
  Clock3,
  Info,
  LogOut,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BotLab } from "@/components/BotLab";
import { MarketScanner, type Market } from "@/components/MarketScanner";
import { PositionsPanel } from "@/components/PositionsPanel";
import { TradeDock, type DockHistory, type DockPosition } from "@/components/TradeDock";
import { CandleChart } from "@/components/market/CandleChart";
import type { ChartDrawing } from "@/components/market/ChartDrawings";
import { DigitBars } from "@/components/market/DigitBars";
import { SignalPill } from "@/components/market/SignalPill";
import { StatusBadge } from "@/components/market/StatusBadge";
import { useAuth } from "@/_core/hooks/useAuth";
import { useBots } from "@/hooks/useBots";
import { useZoneHistory } from "@/hooks/useZoneHistory";
import { useDerivFeed } from "@/hooks/useDerivFeed";
import { useMarketScanner } from "@/hooks/useMarketScanner";
import { usePaperTrader } from "@/hooks/usePaperTrader";
import { derivDurationUnit } from "@shared/trading";
import { useWorkspaceSync } from "@/hooks/useWorkspaceSync";
import { TIMEFRAMES, type TimeframeSeconds } from "@/lib/candles";
import { crossoverDirection, evenOdd, formatPrice, formatTime, smaFromTicks } from "@/lib/indicators";
import { getOpenTrades } from "@/lib/paperEngine";

const MARKETS: Market[] = [
  { symbol: "1HZ100V", label: "Volatility 100 (1s)", short: "V100 · 1s", category: "Volatility indices" },
  { symbol: "1HZ75V", label: "Volatility 75 (1s)", short: "V75 · 1s", category: "Volatility indices" },
  { symbol: "1HZ50V", label: "Volatility 50 (1s)", short: "V50 · 1s", category: "Volatility indices" },
  { symbol: "1HZ25V", label: "Volatility 25 (1s)", short: "V25 · 1s", category: "Volatility indices" },
  { symbol: "1HZ10V", label: "Volatility 10 (1s)", short: "V10 · 1s", category: "Volatility indices" },
  { symbol: "R_10", label: "Volatility 10", short: "V10", category: "Volatility indices" },
  { symbol: "R_25", label: "Volatility 25", short: "V25", category: "Volatility indices" },
  { symbol: "R_50", label: "Volatility 50", short: "V50", category: "Volatility indices" },
  { symbol: "R_75", label: "Volatility 75", short: "V75", category: "Volatility indices" },
  { symbol: "R_100", label: "Volatility 100", short: "V100", category: "Volatility indices" },
  { symbol: "frxXAUUSD", label: "Gold / USD (OTC)", short: "GOLD", category: "Metals & commodities" },
  { symbol: "frxXAGUSD", label: "Silver / USD (OTC)", short: "SILVER", category: "Metals & commodities" },
  { symbol: "frxEURUSD", label: "EUR / USD (OTC)", short: "EURUSD", category: "Forex (OTC)" },
  { symbol: "frxGBPUSD", label: "GBP / USD (OTC)", short: "GBPUSD", category: "Forex (OTC)" },
  { symbol: "frxUSDJPY", label: "USD / JPY (OTC)", short: "USDJPY", category: "Forex (OTC)" },
  { symbol: "frxAUDUSD", label: "AUD / USD (OTC)", short: "AUDUSD", category: "Forex (OTC)" },
  { symbol: "cryBTCUSD", label: "BTC / USD (OTC)", short: "BTC", category: "Cryptocurrencies" },
  { symbol: "cryETHUSD", label: "ETH / USD (OTC)", short: "ETH", category: "Cryptocurrencies" },
  { symbol: "CRASH1000", label: "Crash 1000 Index", short: "CRASH 1000", category: "Crash, Boom & Step" },
  { symbol: "BOOM1000", label: "Boom 1000 Index", short: "BOOM 1000", category: "Crash, Boom & Step" },
  { symbol: "CRASH500", label: "Crash 500 Index", short: "CRASH 500", category: "Crash, Boom & Step" },
  { symbol: "BOOM500", label: "Boom 500 Index", short: "BOOM 500", category: "Crash, Boom & Step" },
  { symbol: "stpidx", label: "Step Index", short: "STEP", category: "Crash, Boom & Step" },
];
const SCANNER_SYMBOLS = MARKETS.map((market) => market.symbol);
const MARKET_CATEGORIES = [...new Set(MARKETS.map((market) => market.category))];

const RUN_BOUNDS = {
  stake: [0.1, 1000] as const,
  payout: [1, 500] as const,
  duration: [3, 20] as const,
  stopLoss: [1, 100000] as const,
};

const FAVORITES_KEY = "tickwise.favorites.v1";
const VIEW_KEY = "tickwise.view.v1";
const DRAWINGS_KEY = "tickwise.drawings.v1";

function savedView() {
  try { return JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") as Record<string, unknown>; }
  catch { return {}; }
}

/** Drawings are saved per symbol so each market gets its own set. */
function savedDrawings(): Record<string, ChartDrawing[]> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAWINGS_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter((entry): entry is [string, ChartDrawing[]] => Array.isArray(entry[1])));
  } catch {
    return {};
  }
}

export default function Home() {
  const [symbol, setSymbol] = useState(() => typeof savedView().symbol === "string" ? savedView().symbol as string : "1HZ100V");
  const [windowSize, setWindowSize] = useState(() => typeof savedView().windowSize === "number" ? savedView().windowSize as number : 100);
  const [runConfig, setRunConfig] = useState({ stake: 10, payout: 90, duration: 5, stopLoss: 50, bankroll: 100 });
  const [autoRun, setAutoRun] = useState(false);
  const [candleTf, setCandleTf] = useState<TimeframeSeconds>(() => typeof savedView().candleTf === "number" ? savedView().candleTf as TimeframeSeconds : 60);
  const [showSma, setShowSma] = useState(true);
  const [showAnalysis, setShowAnalysis] = useState(true);
  const [balanceInput, setBalanceInput] = useState("");
  const [riskPercent, setRiskPercent] = useState(1);
  const [takeProfitPrice, setTakeProfitPrice] = useState("");
  const [stopLossPrice, setStopLossPrice] = useState("");
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [chartLevelMode, setChartLevelMode] = useState<"takeProfitPrice" | "stopLossPrice" | null>(null);
  const [drawingsBySymbol, setDrawingsBySymbol] = useState<Record<string, ChartDrawing[]>>(savedDrawings);
  const [showLiveConfirm, setShowLiveConfirm] = useState(false);
  const [liveConfirmText, setLiveConfirmText] = useState("");
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "[]") as unknown;
      return Array.isArray(parsed) ? (parsed as string[]).filter((symbol) => typeof symbol === "string") : [];
    } catch {
      return [];
    }
  });

  const toggleFavorite = (symbol: string) => {
    setFavorites((current) => {
      const next = current.includes(symbol) ? current.filter((s) => s !== symbol) : [...current, symbol];
      try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const { user, logout } = useAuth();

  const { status, ticks, history, error } = useDerivFeed(
    symbol,
    TIMEFRAMES.find((tf) => tf.seconds === candleTf)?.history ? candleTf : undefined,
  );
  const zoneFeed = useZoneHistory(symbol);
  const scanner = useMarketScanner(SCANNER_SYMBOLS);
  const bots = useBots(scanner.ticksBySymbol);
  const accountSelectionPending = Boolean(bots.requestedAccountId && bots.requestedAccountId !== "paper" && !bots.selectedAccount && bots.derivStatusLoading);
  const accountSelectionUnavailable = Boolean(bots.requestedAccountId && bots.requestedAccountId !== "paper" && !bots.selectedAccount && !bots.derivStatusLoading);
  const selectedAccountBalance = accountSelectionUnavailable || bots.paperSelected
    ? null
    : bots.selectedAccount?.balance ?? bots.derivStatus?.balance ?? null;
  const manualUsesDeriv = Boolean(
    bots.selectedAccount &&
    (bots.selectedAccount.isDemo || bots.mode === "live"),
  );
  const expiryUnit = manualUsesDeriv ? derivDurationUnit(symbol) : "t";
  const effectiveDuration = expiryUnit === "m"
    ? runConfig.duration >= 10 ? 10 : 5
    : manualUsesDeriv ? Math.min(10, runConfig.duration) : runConfig.duration;
  const manualAccountBlocked = Boolean(
    accountSelectionPending ||
    accountSelectionUnavailable ||
    (bots.selectedAccount && !bots.selectedAccount.isDemo && bots.mode !== "live"),
  );
  const paper = usePaperTrader(ticks, {
    ...runConfig,
    duration: effectiveDuration,
    mode: manualUsesDeriv ? "live" : "demo",
    accountId: manualUsesDeriv ? bots.selectedAccount?.id : undefined,
    accountIsDemo: manualUsesDeriv ? bots.selectedAccount?.isDemo : undefined,
    accountBalance: manualUsesDeriv ? selectedAccountBalance : null,
    symbol,
    autoTrade: autoRun,
    takeProfitPrice: takeProfitPrice.trim() ? Number(takeProfitPrice) : undefined,
    stopLossPrice: stopLossPrice.trim() ? Number(stopLossPrice) : undefined,
  });

  const latest = ticks[ticks.length - 1];
  const precision = latest?.precision ?? 2;
  const prices = useMemo(() => ticks.slice(-windowSize), [ticks, windowSize]);
  const fastSma = useMemo(() => smaFromTicks(ticks, 5), [ticks]);
  const slowSma = useMemo(() => smaFromTicks(ticks, 20), [ticks]);
  const direction = crossoverDirection(ticks, 5, 20);
  const momentumDirection = (back: number): "rise" | "fall" | "flat" => {
    const previous = ticks[ticks.length - 1 - back];
    if (!latest || !previous || latest.quote === previous.quote) return "flat";
    return latest.quote > previous.quote ? "rise" : "fall";
  };
  const shortMomentum = momentumDirection(5);
  const windowMomentum = momentumDirection(20);
  const scanAgreement = direction === "flat" ? 0 : Number(shortMomentum === direction) + Number(windowMomentum === direction);
  const hasScanData = status === "live" && ticks.length >= 20;
  const scanSignal = hasScanData && scanAgreement === 2 ? direction : "flat";
  const { even: evens, odd: odds } = evenOdd(prices);
  const selectedMarket = MARKETS.find((market) => market.symbol === symbol) ?? MARKETS[0];
  const signalReady = status === "live" && ticks.length >= 20;
  const manualTradeReady =
    status === "live" &&
    Boolean(latest && Number.isFinite(latest.quote)) &&
    !manualAccountBlocked &&
    (!manualUsesDeriv || Boolean(bots.derivStatus?.authorized));
  const liveBotsRunning = bots.bots.some((bot) => bots.states[bot.id]?.running);
  const liveBlockedReason = !bots.derivStatus
    ? bots.derivStatusLoading
      ? "Checking the live-trading server settings…"
      : "The server did not report live-trading status."
    : bots.paperSelected
      ? "Select a Deriv Real account before enabling real-money trading."
      : !bots.derivStatus.liveEnabled || !bots.derivStatus.tokenConfigured
      ? "The server needs TICKWISE_LIVE_TRADING=1 and a Deriv API token in its protected settings."
      : !bots.derivStatus.authorized
        ? `The server could not authorize your Deriv credentials. ${bots.derivStatus.authorizationError ?? "Check the token and account scopes."}`
        : null;
  const selectedAccountLabel = bots.selectedAccount
    ? `${bots.selectedAccount.isDemo ? "DEMO" : "REAL"} · ${bots.selectedAccount.id}`
    : bots.paperSelected ? "PAPER ACCOUNT" : bots.derivStatus?.patMode ? "Deriv account" : "Deriv account";
  const manualAccountLabel = bots.selectedAccount
    ? `DERIV ${bots.selectedAccount.isDemo ? "DEMO" : "REAL"} · ${bots.selectedAccount.id}`
    : accountSelectionPending ? "CHECKING DERIV ACCOUNT" : accountSelectionUnavailable ? "DERIV ACCOUNT UNAVAILABLE" : "PAPER ACCOUNT";

  // Risk calculator math (hypothetical values, browser-only)
  const potentialWin = runConfig.stake * (runConfig.payout / 100);
  const breakEven = 100 / (1 + runConfig.payout / 100);
  const maxLosingTrades = runConfig.stake > 0 ? Math.floor(runConfig.stopLoss / runConfig.stake) : 0;
  const enteredBalance = Number(balanceInput);
  const riskBudget =
    balanceInput.trim() && Number.isFinite(enteredBalance) && enteredBalance > 0 && enteredBalance <= 100000000
      ? (enteredBalance * riskPercent) / 100
      : null;
  const canApplyRiskBudget = riskBudget !== null && riskBudget >= 0.35 && !paper.state.running;

  const restoreWorkspace = useCallback((saved: Record<string, unknown>) => {
    if (Array.isArray(saved.favorites)) {
      const next = saved.favorites.filter((item): item is string => typeof item === "string" && MARKETS.some((market) => market.symbol === item));
      setFavorites(next);
      try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(next)); } catch {}
    }
    if (typeof saved.symbol === "string" && MARKETS.some((market) => market.symbol === saved.symbol)) setSymbol(saved.symbol);
    if ([100, 300, 500, 1000].includes(saved.windowSize as number)) setWindowSize(saved.windowSize as number);
    if (TIMEFRAMES.some((tf) => tf.seconds === saved.candleTf)) setCandleTf(saved.candleTf as TimeframeSeconds);
    if (saved.runConfig && typeof saved.runConfig === "object") setRunConfig((current) => ({ ...current, ...(saved.runConfig as Partial<typeof current>) }));
    if (typeof saved.takeProfitPrice === "string") setTakeProfitPrice(saved.takeProfitPrice);
    if (typeof saved.stopLossPrice === "string") setStopLossPrice(saved.stopLossPrice);
    if (saved.drawings && typeof saved.drawings === "object" && !Array.isArray(saved.drawings)) {
      const next: Record<string, ChartDrawing[]> = {};
      for (const [key, value] of Object.entries(saved.drawings as Record<string, unknown>)) {
        if (Array.isArray(value)) next[key] = value as ChartDrawing[];
      }
      setDrawingsBySymbol(next);
    }
    if (saved.paperState && typeof saved.paperState === "object") paper.restore(saved.paperState as typeof paper.state);
    if (Array.isArray(saved.bots) && saved.botStates && typeof saved.botStates === "object") {
      bots.restoreWorkspace(saved.bots as typeof bots.bots, saved.botStates as typeof bots.states);
    }
  }, [bots.restoreWorkspace, paper.restore]);

  const syncStatus = useWorkspaceSync({
    favorites,
    symbol,
    windowSize,
    candleTf,
    runConfig,
    takeProfitPrice,
    stopLossPrice,
    drawings: drawingsBySymbol,
    paperState: { ...paper.state, running: false, pending: null, additionalPending: [] },
    bots: bots.bots,
    botStates: Object.fromEntries(Object.entries(bots.states).map(([id, state]) => [id, {
      running: false,
      pending: null,
      wins: state.wins,
      losses: state.losses,
      ties: state.ties,
      net: state.net,
      tradesOpened: state.tradesOpened,
      lastResult: state.lastResult,
      bankroll: state.bankroll,
      currentStake: state.currentStake,
      history: state.history,
    }])),
  }, restoreWorkspace);

  const dockPositions: DockPosition[] = [];
  const addDockPosition = (source: string, marketSymbol: string, state: typeof paper.state) => {
    for (const position of getOpenTrades(state)) dockPositions.push({
      source,
      symbol: MARKETS.find((market) => market.symbol === marketSymbol)?.short ?? marketSymbol,
      direction: position.direction,
      entry: position.entry,
      stake: position.stake,
      remaining: position.resolution === "live" ? -1 : position.remaining,
      currentPrice: (marketSymbol === symbol ? ticks : scanner.ticksBySymbol[marketSymbol] ?? []).slice(-1)[0]?.quote ?? null,
      accountIsDemo: position.accountIsDemo,
    });
  };
  addDockPosition("MANUAL", symbol, paper.state);
  for (const bot of bots.bots) addDockPosition(bot.name, bot.market, bots.states[bot.id] ?? paper.state);
  const dockHistory: DockHistory[] = [
    ...paper.state.history.map((trade) => ({ ...trade, source: "MANUAL", symbol: MARKETS.find((market) => market.symbol === symbol)?.short ?? symbol })),
    ...bots.bots.flatMap((bot) => (bots.states[bot.id]?.history ?? []).map((trade) => ({ ...trade, source: bot.name, symbol: MARKETS.find((market) => market.symbol === bot.market)?.short ?? bot.market }))),
  ].sort((a, b) => b.epoch - a.epoch);
  const chartTradeLevels: { id: string; source: string; direction: "rise" | "fall"; entry: number; takeProfitPrice?: number; stopLossPrice?: number; pnlLabel?: string; editable?: boolean; selected?: boolean; stake?: number; payout?: number; resolution?: "simulated" | "live" }[] = [];
  const addChartTrade = (id: string, source: string, marketSymbol: string, state: typeof paper.state) => {
    if (marketSymbol !== symbol) return;
    for (const pending of getOpenTrades(state)) {
      const tradeId = pending.id ?? `legacy-${pending.contractId ?? pending.entry}`;
      const currentQuote = latest?.quote;
      const projected = pending.resolution === "live"
        ? pending.accountIsDemo ? "DERIV DEMO" : "DERIV LIVE"
        : currentQuote !== undefined && (pending.direction === "rise" ? currentQuote > pending.entry : currentQuote < pending.entry)
          ? `+$${(pending.stake * pending.payout / 100).toFixed(2)}`
          : `−$${pending.stake.toFixed(2)}`;
      chartTradeLevels.push({
        id: tradeId,
        source: `${source}${getOpenTrades(state).length > 1 ? ` #${getOpenTrades(state).indexOf(pending) + 1}` : ""}`,
        direction: pending.direction,
        entry: pending.entry,
        // Every open trade can have its TP/SL dragged on the chart.
        takeProfitPrice: pending.takeProfitPrice,
        stopLossPrice: pending.stopLossPrice,
        editable: true,
        stake: pending.stake,
        payout: pending.payout,
        resolution: pending.resolution,
        selected: tradeId === selectedTradeId,
        pnlLabel: projected,
      });
    }
  };
  addChartTrade("manual", "MANUAL", symbol, paper.state);
  for (const bot of bots.bots) addChartTrade(bot.id, bot.name, bot.market, bots.states[bot.id] ?? paper.state);
  const manualFloatingPL = getOpenTrades(paper.state).reduce((sum, position) => {
    if (position.resolution === "live") return sum;
    const quote = latest?.quote;
    if (quote === undefined) return sum;
    return sum + ((position.direction === "rise" ? quote > position.entry : quote < position.entry)
      ? position.stake * position.payout / 100
      : -position.stake);
  }, 0);
  const manualBalance = accountSelectionPending || accountSelectionUnavailable
    ? 0
    : manualUsesDeriv && selectedAccountBalance !== null
      ? selectedAccountBalance
      : paper.state.bankroll ?? runConfig.bankroll;
  const manualEquity = accountSelectionPending || accountSelectionUnavailable ? 0 : manualBalance + (manualUsesDeriv ? 0 : manualFloatingPL);

  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ symbol, windowSize, candleTf })); } catch {}
  }, [symbol, windowSize, candleTf]);

  useEffect(() => {
    try { localStorage.setItem(DRAWINGS_KEY, JSON.stringify(drawingsBySymbol)); } catch {}
  }, [drawingsBySymbol]);

  const updateRunConfig = (field: keyof typeof RUN_BOUNDS, value: number) => {
    const [minimum, maximum] = RUN_BOUNDS[field];
    const bounded = Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : minimum;
    setRunConfig((current) => ({ ...current, [field]: bounded }));
  };

  const signOutAdmin = async () => {
    try { await logout(); } finally { window.location.replace("/login"); }
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <img src="/tickwise-mark.svg" alt="" className="brand-mark" />
          <span className="brand-name">tickwise<span className="brand-period">.</span></span>
          <span className="brand-divider" />
          <span className="brand-product">DERIV MARKET LAB</span>
        </div>
        <div className="topbar-right">
          <div className="top-account-control" title={selectedAccountLabel}>
            {bots.derivAccounts.length > 0 ? (
              <select aria-label="Trading account" value={bots.paperSelected ? "paper" : bots.selectedAccount?.id ?? ""} onChange={(event) => bots.selectAccount(event.target.value)}>
                <option value="paper">PAPER · local balance</option>
                {bots.derivAccounts.map((account) => (
                  <option key={account.id} value={account.id}>{account.isDemo ? "DEMO" : "REAL"} · {account.id}</option>
                ))}
              </select>
            ) : <span className="top-account-label">{accountSelectionPending ? "CHECKING DERIV" : accountSelectionUnavailable ? "DERIV UNAVAILABLE" : bots.selectedAccount ? bots.selectedAccount.isDemo ? "DERIV DEMO" : "DERIV REAL" : "PAPER"}</span>}
            {accountSelectionUnavailable && bots.derivAccounts.length === 0 && <button type="button" className="button-quiet" onClick={() => bots.selectAccount("paper")} title="Use the separate local paper balance">Use paper</button>}
            <span className="top-account-balance"><small>BALANCE</small><strong>{bots.paperSelected ? `$${manualBalance.toFixed(2)}` : selectedAccountBalance === null ? "—" : `$${selectedAccountBalance.toFixed(2)}`}</strong></span>
          </div>
          <button
            type="button"
            className={`live-icon-button ${bots.mode === "live" ? "live-icon-active" : ""}`}
            aria-label={bots.paperSelected ? "Paper trading account is selected" : bots.selectedAccount?.isDemo ? "Selected Deriv Demo account applies to manual trades and bots" : bots.mode === "live" ? "Switch bots to paper mode" : "Open live trading confirmation"}
            disabled={bots.paperSelected || accountSelectionPending || accountSelectionUnavailable || Boolean(bots.selectedAccount?.isDemo) || (bots.mode === "live" && liveBotsRunning)}
            title={bots.paperSelected ? "Paper selected · uses only the local paper balance" : bots.selectedAccount?.isDemo ? "Deriv Demo selected · manual trades and bots use virtual funds" : bots.mode === "live" ? liveBotsRunning ? "Stop every running bot before switching modes" : "Live mode active · click to switch to paper" : "Enable real-account trading · typed confirmation required"}
            onClick={() => bots.mode === "live" ? bots.setMode("demo") : setShowLiveConfirm(true)}
          ><ShieldAlert size={16} /><span>{bots.paperSelected ? "PAPER" : bots.selectedAccount?.isDemo ? "DEMO" : "LIVE"}</span></button>
          <span className="private-feed-label"><span className="public-feed-dot" />PRIVATE ADMIN</span>
          <StatusBadge status={status} />
          <span className="admin-email" title={user?.email ?? "Signed-in administrator"}>{user?.email}</span>
          <button type="button" className="sign-out-button" onClick={() => void signOutAdmin()} aria-label="Sign out" title="Sign out"><LogOut size={14} /><span>Sign out</span></button>
        </div>
      </header>

      {showLiveConfirm && (
        <div className="live-confirm-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setShowLiveConfirm(false); setLiveConfirmText(""); } }}>
          <div className="live-confirm" role="alertdialog" aria-modal="true" aria-label="Confirm live trading">
            <div className="live-confirm-head"><ShieldAlert size={17} /><strong>Enable LIVE account trading?</strong></div>
            <ul className="live-confirm-list">
              <li>Manual trades and bots will place real Rise/Fall contracts on <strong>{selectedAccountLabel}</strong>{selectedAccountBalance === null ? "" : ` with $${selectedAccountBalance.toFixed(2)} balance`}.</li>
              <li>Trades use real money. Synthetic indices are random; demo results do not predict live results.</li>
              <li>This confirmation covers both the manual Buy/Sell dock and automated bots.</li>
              <li>Server caps: max ${bots.derivStatus?.maxStake ?? 50} per trade and {bots.derivStatus?.maxDurationTicks ?? 10} ticks expiry.</li>
              {liveBlockedReason && <li className="live-confirm-blocked"><CircleAlert size={13} />{liveBlockedReason}</li>}
            </ul>
            <label htmlFor="live-confirm-input">Type <strong>LIVE</strong> to confirm</label>
            <input id="live-confirm-input" value={liveConfirmText} onChange={(event) => setLiveConfirmText(event.target.value)} placeholder="LIVE" autoComplete="off" />
            <div className="live-confirm-actions">
              <button type="button" className="button-quiet" onClick={() => { setShowLiveConfirm(false); setLiveConfirmText(""); }}>Cancel</button>
              <button type="button" className="button-danger" disabled={liveConfirmText.trim().toUpperCase() !== "LIVE" || Boolean(liveBlockedReason)} onClick={() => { bots.setMode("live"); setShowLiveConfirm(false); setLiveConfirmText(""); }}>Enable live trading</button>
            </div>
          </div>
        </div>
      )}

      <div className="page-content">
        <section className="intro-row">
          <div>
            <div className="eyebrow"><span className="eyebrow-line" />LIVE MARKET MONITOR</div>
            <h1>Scan the markets.<br /><span>Let the bots test it.</span></h1>
            <p className="intro-copy">Watch every index at once, read the ticks behind the strategy, and let automated bots test the rules — demo first, live only when you choose.</p>
          </div>
          <div className="mode-note"><ShieldCheck size={17} /><div><strong>{accountSelectionPending ? "CHECKING DERIV ACCOUNT" : accountSelectionUnavailable ? "DERIV ACCOUNT NOT AUTHORIZED" : bots.selectedAccount?.isDemo && bots.derivStatus?.authorized ? "DERIV DEMO ACCOUNT" : bots.mode === "live" ? "LIVE TRADING ACTIVE" : "PAPER MODE"}</strong><span>{accountSelectionPending ? "Waiting for the server to confirm the selected Deriv account." : accountSelectionUnavailable ? bots.derivStatus?.authorizationError ?? "Reconnect Deriv or choose Use paper before placing trades." : bots.selectedAccount?.isDemo && bots.derivStatus?.authorized ? "Manual trades and bots use the selected Deriv Demo account and its virtual balance." : bots.mode === "live" ? "Manual trades and bots use the selected real Deriv account." : bots.selectedAccount && !bots.selectedAccount.isDemo ? "The selected real account needs typed LIVE confirmation before orders can be sent." : "Orders are simulated locally; no Deriv account is selected."}</span></div></div>
        </section>

        <section className="market-toolbar panel">
          <div className="market-select-group">
            <label htmlFor="market-select">MARKET</label>
            <select id="market-select" value={symbol} onChange={(event) => setSymbol(event.target.value)}>
              {[...new Set(["★ Favorites", ...MARKET_CATEGORIES])].map((category) => (
                <optgroup key={category} label={category}>
                  {(category === "★ Favorites" ? MARKETS.filter((market) => favorites.includes(market.symbol)) : MARKETS.filter((market) => market.category === category)).map((market) => <option key={market.symbol} value={market.symbol}>{market.label}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="toolbar-divider" />
          <div className="market-meta"><span>SYMBOL</span><strong>{symbol}</strong></div>
          <div className="toolbar-spacer" />
          <div className="window-select-group">
            <label htmlFor="window-select">TICK WINDOW</label>
            <select id="window-select" value={windowSize} onChange={(event) => setWindowSize(Number(event.target.value))}>
              {[100, 300, 500, 1000].map((count) => <option value={count} key={count}>Last {count} ticks</option>)}
            </select>
          </div>
        </section>

        {error && (
          <div className={`feed-alert ${status === "live" ? "feed-alert-muted" : ""}`} role="status">
            <CircleAlert size={16} /><span>{error}</span>
            {status !== "live" && <button type="button" onClick={() => window.location.reload()} className="retry-button"><RefreshCw size={13} /> Retry now</button>}
          </div>
        )}

        <section className="panel chart-panel">
          <div className="panel-heading">
            <div><span className="panel-kicker">CHART</span><h2>{selectedMarket.label} <small className="chart-tf-label">· {TIMEFRAMES.find((tf) => tf.seconds === candleTf)?.label}</small></h2></div>
            <div className="chart-controls">
              <select aria-label="Candle timeframe" value={candleTf} onChange={(event) => setCandleTf(Number(event.target.value) as TimeframeSeconds)}>
                {TIMEFRAMES.map((tf) => <option key={tf.seconds} value={tf.seconds}>{tf.label}</option>)}
              </select>
              <button type="button" className={`chart-toggle ${showSma ? "on" : ""}`} onClick={() => setShowSma((current) => !current)}>SMA</button>
              <button type="button" className={`chart-toggle ${showAnalysis ? "on" : ""}`} title="Auto zones, HH/HL labels and key level" onClick={() => setShowAnalysis((current) => !current)}>ZONES</button>
              <span className="live-chip"><span className={`live-chip-dot ${status === "live" ? "" : "dot-idle"}`} />{status === "live" ? "STREAMING" : status === "connecting" ? "CONNECTING" : "WAITING"}</span>
            </div>
          </div>
          <CandleChart
            ticks={ticks}
            precision={precision}
            bucketSeconds={candleTf}
            showSma={showSma}
            history={history}
            zoneHistory={zoneFeed.candles}
            showAnalysis={showAnalysis}
            loadingHistory={status === "live" && history.length === 0 && TIMEFRAMES.find((tf) => tf.seconds === candleTf)?.history === true}
            tradeLevels={chartTradeLevels}
            selectedTradeId={selectedTradeId}
            levelMode={chartLevelMode}
            onSelectTrade={(tradeId) => { setSelectedTradeId(tradeId); setChartLevelMode(null); }}
            onSetTradeLevel={(tradeId, level, price) => {
              if (!paper.setTradeLevel(tradeId, level, price)) bots.setTradeLevel(tradeId, level, price);
            }}
            onSetLevelMode={setChartLevelMode}
            drawings={drawingsBySymbol[symbol] ?? []}
            onDrawingsChange={(next) => setDrawingsBySymbol((current) => ({ ...current, [symbol]: next }))}
          />
          <div className="chart-footer"><span><Clock3 size={13} />Last update {formatTime(latest?.epoch)}</span><span>Public Deriv stream · {TIMEFRAMES.find((tf) => tf.seconds === candleTf)?.history ? "historical candles + live ticks" : "live ticks"}</span></div>
        </section>

        <section className="overview-grid">
          <article className="panel price-panel">
            <div className="panel-heading">
              <div><span className="panel-kicker">MARKET PRICE</span><h2>{selectedMarket.label}</h2></div>
              <span className="live-chip"><span className={`live-chip-dot ${status === "live" ? "" : "dot-idle"}`} />{status === "live" ? "STREAMING" : status === "connecting" ? "CONNECTING" : "WAITING"}</span>
            </div>
            <div className="price-reading">
              <span className="price-value">{formatPrice(latest?.quote, precision)}</span>
              <span className="price-change"><Activity size={14} />{ticks.length ? `${Math.min(ticks.length, 1200)} ticks cached` : "No tick data yet"}</span>
            </div>
          </article>

          <article className="panel signal-panel">
            <div className="panel-heading"><div><span className="panel-kicker">LIVE MARKET SCAN</span><h2>{selectedMarket.label}</h2></div><span className="icon-tile"><Zap size={17} /></span></div>
            <div className={`market-scan-callout ${scanSignal}`}>
              <div><span>SETUP</span><strong>{scanSignal === "rise" ? "BUY SETUP" : scanSignal === "fall" ? "SELL SETUP" : "WAIT · NO CLEAR SETUP"}</strong></div>
              <b>{signalReady ? `${scanAgreement + (direction !== "flat" ? 1 : 0)}/3 checks aligned` : "Waiting for feed"}</b>
              <p>{scanSignal === "rise" ? "5/20 trend and both momentum windows are rising." : scanSignal === "fall" ? "5/20 trend and both momentum windows are falling." : "Only a setup with trend and both momentum windows agreeing is shown."}</p>
              <div className="market-scan-checks"><span className={direction !== "flat" ? direction : "flat"}>5/20 trend {direction.toUpperCase()}</span><span className={shortMomentum === direction && direction !== "flat" ? direction : "flat"}>5 tick move {shortMomentum.toUpperCase()}</span><span className={windowMomentum === direction && direction !== "flat" ? direction : "flat"}>20 tick move {windowMomentum.toUpperCase()}</span></div>
            </div>
            <div className="signal-explainer"><span className="signal-explainer-icon"><Info size={15} /></span><span>INDICATOR, NOT PREDICTION</span></div>
            <div className="signal-hero">
              <div className={`signal-graphic ${direction}`}>
                {direction === "rise" ? <ArrowUpRight size={29} /> : direction === "fall" ? <ArrowDownRight size={29} /> : <Activity size={25} />}
              </div>
              <div><span className="signal-caption">CURRENT DIRECTION</span><SignalPill direction={direction} /></div>
            </div>
            <div className="sma-values">
              <div className="sma-value-row"><span><i className="sma-dot fast-dot" />FAST SMA <b>05</b></span><strong>{formatPrice(fastSma, precision)}</strong></div>
              <div className="sma-value-row"><span><i className="sma-dot slow-dot" />SLOW SMA <b>20</b></span><strong>{formatPrice(slowSma, precision)}</strong></div>
            </div>
            <p className="signal-footnote">Calculated from live tick quotes. Direction can change quickly; it is not a recommendation.</p>
            {!signalReady && <p className="warmup-note">{status === "live" ? `${Math.max(0, 20 - ticks.length)} more ticks to warm up the 20-period average.` : "Connect to the public feed to calculate the averages."}</p>}
          </article>
        </section>

        <section className="stats-grid">
          <article className="panel stats-panel digit-panel">
            <div className="panel-heading"><div><span className="panel-kicker">LAST-DIGIT DISTRIBUTION</span><h2>What just printed</h2></div><span className="sample-count">{prices.length} / {windowSize} ticks</span></div>
            <div className="digit-legend"><span><i className="legend-square" />Even</span><span><i className="legend-square legend-alt" />Odd</span><span className="digit-legend-note">Observed frequency only</span></div>
            <DigitBars ticks={prices} />
            <div className="even-odd-row">
              <div className="even-odd-stat"><span><i className="legend-square" />EVEN</span><strong>{evens}</strong><small>{prices.length ? `${((evens / prices.length) * 100).toFixed(1)}% of window` : "Waiting for ticks"}</small></div>
              <div className="even-odd-stat odd-stat"><span><i className="legend-square legend-alt" />ODD</span><strong>{odds}</strong><small>{prices.length ? `${((odds / prices.length) * 100).toFixed(1)}% of window` : "Waiting for ticks"}</small></div>
              <div className="even-odd-note"><Info size={14} /><span>Recent counts are descriptive. A digit appearing less often does not make it “due.”</span></div>
            </div>
          </article>

          <article className="panel stats-panel paper-panel">
            <div className="panel-heading"><div><span className="panel-kicker">{manualUsesDeriv ? "SELECTED DERIV ACCOUNT" : "PAPER STRATEGY LAB"}</span><h2>SMA {manualUsesDeriv ? "trade run" : "paper run"}</h2></div><span className="sim-tag"><span />{manualUsesDeriv ? bots.selectedAccount?.isDemo ? "DERIV DEMO" : "DERIV LIVE" : "PAPER MONEY"}</span></div>
            <p className="paper-intro">{manualUsesDeriv ? "Manual and auto-signal orders use the selected Deriv account. Use multiple open positions; chart TP/SL levels request an early close when reached." : "Mirrors the 5/20 Rise/Fall rule using live ticks. Multiple simulated positions can stay open at once; use the bots below for automatic entries."}</p>
            <div className="paper-controls">
              <label>Stake <span><span>$</span><input aria-label="Hypothetical stake in dollars" type="number" min="0.35" max="1000" step="0.25" value={runConfig.stake} disabled={paper.state.running} onChange={(event) => updateRunConfig("stake", Number(event.target.value))} /></span></label>
              <label>Win payout <span><input aria-label="Hypothetical net payout percent" type="number" min="1" max="500" step="1" value={runConfig.payout} disabled={paper.state.running} onChange={(event) => updateRunConfig("payout", Number(event.target.value))} /><i>%</i></span></label>
              <label>Expiry <span><select aria-label={expiryUnit === "m" ? "Expiry in minutes" : "Expiry in ticks"} value={effectiveDuration} disabled={paper.state.running} onChange={(event) => updateRunConfig("duration", Number(event.target.value))}>{expiryUnit === "m" ? <><option value={5}>5 minutes</option><option value={10}>10 minutes</option></> : <><option value={3}>3 ticks</option><option value={5}>5 ticks</option><option value={10}>10 ticks</option>{!manualUsesDeriv && <option value={20}>20 ticks</option>}</>}</select></span></label>
            </div>
            <div className="trade-bar">
              <button type="button" className="trade-sell" disabled={!manualTradeReady} onClick={() => paper.openManual("fall")}>
                <span>SELL</span><strong>{formatPrice(latest?.quote, precision)}</strong>
              </button>
              <div className="trade-bar-mid">
                <span>VOLUME (LOTS · 1 LOT = $10)</span>
                <div className="volume-stepper">
                  <button type="button" aria-label="Decrease volume" onClick={() => updateRunConfig("stake", Math.max(0.1, runConfig.stake - 0.1))}>−</button>
                  <input
                    aria-label="Volume in lots"
                    type="number"
                    min={0.01}
                    max={100}
                    step={0.01}
                    value={(runConfig.stake / 10).toFixed(2)}
                    onChange={(event) => updateRunConfig("stake", Number(event.target.value) * 10)}
                  />
                  <button type="button" aria-label="Increase volume" onClick={() => updateRunConfig("stake", Math.min(1000, runConfig.stake + 0.1))}>+</button>
                </div>
                <small>stake ${runConfig.stake.toFixed(2)} · {runConfig.duration} ticks</small>
              </div>
              <button type="button" className="trade-buy" disabled={!manualTradeReady} onClick={() => paper.openManual("rise")}>
                <span>BUY</span><strong>{formatPrice(latest?.quote, precision)}</strong>
              </button>
            </div>
            <div className="paper-actions">
              {!paper.state.running || !autoRun
                ? <button type="button" className="button-primary" disabled={!signalReady || manualAccountBlocked} onClick={() => { setAutoRun(true); paper.start(); }}><Play size={15} fill="currentColor" />Auto-trade signals</button>
                : <button type="button" className="button-stop" onClick={() => { setAutoRun(false); paper.stop(); }}><Pause size={15} fill="currentColor" />Stop auto</button>}
              <button type="button" className="button-quiet" onClick={paper.reset} title="Reset simulated results"><RotateCcw size={14} />Reset</button>
            </div>
            <div className="paper-result-line"><span className={`paper-state-dot ${paper.state.running ? "state-running" : ""}`} />{paper.state.pending?.resolution === "live" ? paper.state.pending.contractId ? `${paper.state.pending.accountIsDemo ? "Deriv Demo" : "Deriv Live"} contract #${paper.state.pending.contractId} · waiting for settlement` : "Sending order to Deriv…" : paper.state.running ? paper.state.pending ? `${paper.state.pending.direction.toUpperCase()} · expires in ${paper.state.pending.remaining} ticks` : "Running · waiting for a valid signal" : paper.state.lastResult}</div>
            <div className="paper-results">
              <div><span>WINS</span><strong className="result-green">{paper.state.wins}</strong></div>
              <div><span>LOSSES</span><strong className="result-red">{paper.state.losses}</strong></div>
              <div><span>WIN RATE</span><strong>{paper.stats.resolved ? `${paper.stats.winRate.toFixed(1)}%` : "—"}</strong></div>
              <div><span>{manualUsesDeriv ? "SETTLED P/L" : "HYPOTHETICAL P/L"}</span><strong className={paper.state.net > 0 ? "result-green" : paper.state.net < 0 ? "result-red" : ""}>{paper.state.net >= 0 ? "+" : ""}${paper.state.net.toFixed(2)}</strong></div>
            </div>
            <div className="paper-disclaimer"><ShieldCheck size={14} /><span>{paper.stats.tradeCount} {manualUsesDeriv ? "Deriv settlements" : "simulated outcomes"} · {manualUsesDeriv ? `orders use ${manualAccountLabel}.` : "no order is sent to Deriv."}</span></div>
          </article>
        </section>

        <PositionsPanel
          mode={bots.mode}
          paperState={paper.state}
          paperSymbol={symbol}
          bots={bots.bots}
          states={bots.states}
          ticksBySymbol={scanner.ticksBySymbol}
          markets={MARKETS}
          derivBalance={manualUsesDeriv ? selectedAccountBalance : null}
          accountLabel={manualUsesDeriv ? manualAccountLabel : bots.paperSelected ? "PAPER ACCOUNT" : undefined}
 />

        <MarketScanner
          markets={MARKETS}
          ticksBySymbol={scanner.ticksBySymbol}
          status={scanner.status}
          activeSymbol={symbol}
          onSelect={setSymbol}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
        />

        <BotLab
          markets={MARKETS}
          bots={bots.bots}
          states={bots.states}
          totals={bots.totals}
          mode={bots.mode}
          derivStatus={bots.derivStatus}
          onModeChange={bots.setMode}
          onRequestLive={() => setShowLiveConfirm(true)}
          liveBlockedReason={liveBlockedReason}
          derivAccounts={bots.derivAccounts}
          selectedAccount={bots.selectedAccount}
          onAccountChange={bots.selectAccount}
          onAdd={bots.addBot}
          onRemove={bots.removeBot}
          onStart={bots.startBot}
          onStop={bots.stopBot}
          onReset={bots.resetBot}
          onUpdate={bots.updateBot}
        />

        <section className="panel risk-panel">
          <div className="risk-title"><span className="risk-icon"><BarChart3 size={17} /></span><div><span className="panel-kicker">POSITION MATH</span><h2>Risk calculator</h2></div></div>
          <div className="risk-subtitle">Hypothetical values based on your paper-run settings.</div>
          <div className="balance-sizing">
            <div className="balance-sizing-head"><ShieldCheck size={14} /><span>BALANCE-BASED SIZING · LOCAL ONLY</span></div>
            <div className="balance-sizing-controls">
              <label htmlFor="usd-balance">USD balance
                <span className="balance-input-wrap"><span>$</span><input id="usd-balance" type="number" min="0.01" max="100000000" step="0.01" autoComplete="off" value={balanceInput} onChange={(event) => setBalanceInput(event.target.value)} placeholder="Enter amount" /></span>
              </label>
              <label htmlFor="risk-percent">Example risk percent
                <span className="balance-input-wrap"><input id="risk-percent" type="number" min="0.1" max="100" step="0.1" value={riskPercent} onChange={(event) => { const value = Number(event.target.value); setRiskPercent(Number.isFinite(value) ? Math.min(100, Math.max(0.1, value)) : 0.1); }} /><span>%</span></span>
              </label>
              <div className="balance-sizing-result"><span>EXAMPLE FULL-STAKE LOSS BUDGET</span><strong>{riskBudget === null ? "—" : `$${riskBudget.toFixed(2)}`}</strong></div>
              <button
                type="button"
                className="button-primary balance-sizing-button"
                disabled={!canApplyRiskBudget}
                onClick={() => { if (riskBudget !== null) updateRunConfig("stake", Math.min(1000, riskBudget)); }}
              >Use as paper stake</button>
            </div>
            <p className="balance-sizing-note">{riskBudget === null ? "Enter a balance to calculate an illustrative amount." : riskBudget < 0.35 ? "Below the paper tool's $0.35 minimum; no stake will be applied." : riskBudget > 1000 ? "The paper simulator caps the applied stake at $1,000 (live orders are capped lower by the server)." : "The default 1% is a demonstration value, not a recommendation."} The balance and percentage stay in this browser tab; they are not sent to the server or saved. This does not predict the next tick or choose Rise/Fall.</p>
          </div>
          <div className="risk-metrics">
            <div><span>WIN PROFIT IF RIGHT</span><strong className="result-green">+${potentialWin.toFixed(2)}</strong><small>at {runConfig.payout}% net payout</small></div>
            <div><span>LOSS IF WRONG</span><strong className="result-red">−${runConfig.stake.toFixed(2)}</strong><small>full stake at risk</small></div>
            <div><span>BREAK-EVEN WIN RATE</span><strong>{breakEven.toFixed(1)}%</strong><small>before costs or slippage</small></div>
            <div><span>LOSSES TO YOUR LIMIT</span><strong>{maxLosingTrades || "—"}</strong><small>full stake losses to −${runConfig.stopLoss.toFixed(2)}</small></div>
          </div>
          <div className="risk-limit-row"><label htmlFor="stop-loss">Paper-run stop limit</label><div className="stop-input"><span>$</span><input id="stop-loss" type="number" min="1" max="100000" step="1" value={runConfig.stopLoss} disabled={paper.state.running} onChange={(event) => updateRunConfig("stopLoss", Number(event.target.value))} /></div><span className="risk-limit-copy">The simulation stops when hypothetical P/L reaches this loss.</span></div>
          <div className="risk-caveat"><Info size={14} /><span>This calculator is not a forecast. Synthetic index ticks are volatile and a demo result does not establish an edge or guarantee live results.</span></div>
        </section>

        <footer className="footer-note">
          <span><ShieldCheck size={15} />For analysis and demo testing only.</span>
          <span>Paper mode uses hypothetical funds. Selecting Deriv Demo routes manual and bot orders to virtual funds; a real account needs typed LIVE confirmation. The server holds the Deriv token. No income or profit is promised.</span>
          <a href="https://developers.deriv.com/docs/data/ticks/" target="_blank" rel="noreferrer">Deriv public tick API <span>↗</span></a>
        </footer>
      </div>
      <TradeDock
        market={selectedMarket.short}
        price={latest?.quote}
        precision={precision}
        stake={runConfig.stake}
        duration={effectiveDuration}
        expiryUnit={expiryUnit}
        derivAccount={manualUsesDeriv}
        takeProfit={takeProfitPrice}
        stopLoss={stopLossPrice}
        onStake={(value) => updateRunConfig("stake", value)}
        onDuration={(value) => updateRunConfig("duration", value)}
        onTakeProfit={setTakeProfitPrice}
        onStopLoss={setStopLossPrice}
        onBuy={() => paper.openManual("rise")}
        onSell={() => paper.openManual("fall")}
        canTrade={manualTradeReady}
        pending={getOpenTrades(paper.state).length > 0}
        openCount={getOpenTrades(paper.state).length}
        tradeStatus={!manualTradeReady ? accountSelectionPending ? "Checking the selected Deriv account…" : accountSelectionUnavailable ? bots.derivStatus?.authorizationError ?? "The selected account is unavailable. Reconnect Deriv or use Paper." : manualAccountBlocked ? "Selected REAL account is locked. Use the LIVE icon and type LIVE to authorize orders." : manualUsesDeriv && !bots.derivStatus?.authorized ? "The server has not authorized the selected Deriv account." : status === "live" ? "Waiting for the first market quote…" : `Market feed ${status}; manual orders unlock when it is live.` : getOpenTrades(paper.state).length ? `${getOpenTrades(paper.state).length} manual position${getOpenTrades(paper.state).length === 1 ? "" : "s"} open. You can place another order.` : paper.state.lastResult}
        accountLabel={manualAccountLabel}
        manualBalance={manualBalance}
        manualEquity={manualEquity}
        manualNet={paper.state.net}
        manualFloatingPL={manualFloatingPL}
        positions={dockPositions}
        history={dockHistory}
        syncStatus={syncStatus}
        onViewPositions={() => document.getElementById("positions-panel")?.scrollIntoView({ behavior: "smooth", block: "start" })}
      />
    </main>
  );
}
