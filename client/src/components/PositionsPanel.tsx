import { ArrowDownRight, ArrowUpRight, History, LoaderCircle, TrendingDown, TrendingUp } from "lucide-react";
import type { Market } from "@/components/MarketScanner";
import type { BotConfig } from "@/hooks/useBots";
import type { EngineState, TradeMode, TradeRecord } from "@/lib/paperEngine";
import type { Tick } from "@/lib/indicators";
import { formatPrice } from "@/lib/indicators";

export type OpenPosition = {
  source: string;
  symbol: string;
  direction: "rise" | "fall";
  entry: number;
  stake: number;
  remaining: number;
  resolution: "simulated" | "live";
  accountIsDemo?: boolean;
  precision: number;
  currentPrice: number | null;
};

export type HistoryRow = TradeRecord & { source: string; symbol: string };

export type PositionsPanelProps = {
  mode: TradeMode;
  paperState: EngineState;
  paperSymbol: string;
  bots: BotConfig[];
  states: Record<string, EngineState>;
  ticksBySymbol: Record<string, Tick[]>;
  markets: Market[];
  /** Live real-account balance from the server (live mode only). */
  derivBalance?: number | null;
  /** Name of the selected account when showing its server-reported balance. */
  accountLabel?: string;
};

/**
 * MT5-style "Trade" screen: account strip, open positions with live P/L,
 * and a history list.
 */
export function PositionsPanel({
  mode,
  paperState,
  paperSymbol,
  bots,
  states,
  ticksBySymbol,
  markets,
  derivBalance = null,
  accountLabel,
}: PositionsPanelProps) {
  const marketBySymbol = new Map(markets.map((m) => [m.symbol, m]));
  const label = (symbol: string) => marketBySymbol.get(symbol)?.short ?? symbol;

  // Open positions: the manual run + every bot with a pending trade.
  const openPositions: OpenPosition[] = [];
  const addPosition = (source: string, symbol: string, state: EngineState) => {
    const pending = state.pending;
    if (!pending) return;
    const latestTick = (ticksBySymbol[symbol] ?? []).slice(-1)[0];
    openPositions.push({
      source,
      symbol,
      direction: pending.direction,
      entry: pending.entry,
      stake: pending.stake,
      remaining: pending.resolution === "live" ? -1 : pending.remaining,
      resolution: pending.resolution,
      accountIsDemo: pending.accountIsDemo,
      precision: latestTick?.precision ?? 2,
      currentPrice: latestTick?.quote ?? null,
    });
  };
  addPosition("MANUAL RUN", paperSymbol, paperState);
  for (const bot of bots) addPosition(bot.name, bot.market, states[bot.id] ?? { pending: null } as EngineState);

  // Estimated open P/L (demo approximation of what a settled contract would return).
  const openPL = (position: OpenPosition): number | null => {
    if (position.resolution === "live" || position.currentPrice === null) return null;
    const won = position.direction === "rise" ? position.currentPrice > position.entry : position.currentPrice < position.entry;
    if (won) {
      const state = position.source === "MANUAL RUN"
        ? paperState
        : states[bots.find((bot) => bot.name === position.source)?.id ?? ""];
      const payout = state?.pending?.payout ?? 90;
      return position.stake * (payout / 100);
    }
    return -position.stake;
  };

  // History: manual run + bots, merged, newest first.
  const history: HistoryRow[] = [];
  for (const record of paperState.history) history.push({ ...record, source: "MANUAL RUN", symbol: paperSymbol });
  for (const bot of bots) {
    for (const record of (states[bot.id]?.history ?? [])) history.push({ ...record, source: bot.name, symbol: bot.market });
  }
  history.sort((a, b) => b.epoch - a.epoch);

  // ===== MT5-style account math =====
  // Balance: hypothetical bankrolls (demo) or the real Deriv balance (live).
  const demoBalance =
    (paperState.bankroll ?? 100) + bots.reduce((sum, bot) => sum + (states[bot.id]?.bankroll ?? bot.bankroll), 0);
  const balance = accountLabel && derivBalance !== null
    ? derivBalance
    : mode === "live" && derivBalance !== null ? derivBalance : demoBalance;
  const margin = openPositions.reduce((sum, position) => sum + position.stake, 0);
  const openTotal = openPositions.reduce((sum, position) => {
    const pl = openPL(position);
    return pl === null ? sum : sum + pl;
  }, 0);
  const equity = Math.round((balance + (mode === "live" || accountLabel ? 0 : openTotal)) * 100) / 100;
  const freeMargin = Math.round((equity - margin) * 100) / 100;
  const marginLevel = margin > 0 ? (equity / margin) * 100 : null;

  return (
    <section id="positions-panel" className="panel positions-panel">
      <div className="panel-heading">
        <div><span className="panel-kicker">TRADE SCREEN</span><h2>Positions & history</h2></div>
        <span className={`sim-tag ${mode === "live" && !accountLabel?.includes("DEMO") ? "sim-tag-live" : ""}`}><span />{accountLabel ?? (mode === "live" ? "REAL" : "DEMO")}</span>
      </div>

      <div className="account-strip">
        <div><span>BALANCE</span><strong>{balance.toFixed(2)}</strong><small>{accountLabel ? `USD · ${accountLabel.toLowerCase()}` : mode === "live" ? "USD · real account" : "USD · settles on close"}</small></div>
        <div><span>EQUITY</span><strong className={equity >= balance ? "result-green" : "result-red"}>{equity.toFixed(2)}</strong><small>{accountLabel ? "Deriv balance; open contract settles on close" : "balance + open P/L"}</small></div>
        <div><span>MARGIN</span><strong>{margin.toFixed(2)}</strong><small>open stakes</small></div>
        <div><span>FREE MARGIN</span><strong>{freeMargin.toFixed(2)}</strong><small>available to trade</small></div>
        <div><span>MARGIN LEVEL %</span><strong>{marginLevel === null ? "—" : `${marginLevel.toFixed(1)}%`}</strong><small>equity / margin</small></div>
        <div><span>NET P/L</span><strong className={(paperState.net + bots.reduce((sum, bot) => sum + (states[bot.id]?.net ?? 0), 0)) >= 0 ? "result-green" : "result-red"}>{(paperState.net + bots.reduce((sum, bot) => sum + (states[bot.id]?.net ?? 0), 0)) >= 0 ? "+" : ""}{(paperState.net + bots.reduce((sum, bot) => sum + (states[bot.id]?.net ?? 0), 0)).toFixed(2)}</strong><small>all runs</small></div>
      </div>

      <div className="positions-block">
        <div className="positions-head">
          <span>OPEN POSITIONS</span>
          <span className="positions-count">{openPositions.length}</span>
        </div>
        {openPositions.length === 0 ? (
          <div className="positions-empty">No open positions. Use the SELL/BUY trade bar or start a bot.</div>
        ) : (
          <div className="positions-table-wrap">
            <table className="positions-table">
              <thead><tr><th>POSITION</th><th>ENTRY → NOW</th><th>STAKE</th><th>TICKS LEFT</th><th>{accountLabel ? "OPEN P/L" : "OPEN P/L (EST)"}</th></tr></thead>
              <tbody>
                {openPositions.map((position, index) => {
                  const pl = openPL(position);
                  return (
                    <tr key={`${position.source}-${index}`}>
                      <td data-label="Position">
                        <span className={position.direction === "rise" ? "dir-buy" : "dir-sell"}>
                          {position.direction === "rise" ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                          {position.direction === "rise" ? "BUY" : "SELL"}
                        </span>
                        <small>{position.source} · {label(position.symbol)}{position.resolution === "live" ? position.accountIsDemo ? " · DERIV DEMO" : " · DERIV LIVE" : " · PAPER"}</small>
                      </td>
                      <td data-label="Entry→Now" className="mono">{formatPrice(position.entry, position.precision)} → <b>{formatPrice(position.currentPrice, position.precision)}</b></td>
                      <td data-label="Stake" className="mono">${position.stake.toFixed(2)}</td>
                      <td data-label="Ticks left" className="mono">{position.resolution === "live" ? <LoaderCircle size={12} className="spin" /> : position.remaining}</td>
                      <td data-label="P/L" className={`mono ${pl === null ? "" : pl >= 0 ? "result-green" : "result-red"}`}>{pl === null ? position.resolution === "live" ? "Settles on Deriv" : "—" : `${pl >= 0 ? "+" : "−"}$${Math.abs(pl).toFixed(2)}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="positions-block">
        <div className="positions-head">
          <span><History size={12} /> CLOSED TRADES</span>
          <span className="positions-count">{history.length}</span>
        </div>
        {history.length === 0 ? (
          <div className="positions-empty">Closed trades will appear here as they settle.</div>
        ) : (
          <div className="positions-table-wrap history-wrap">
            <table className="positions-table">
              <thead><tr><th>TRADE</th><th>MARKET</th><th>ENTRY → FINAL</th><th>STAKE</th><th>RESULT</th><th>P/L</th></tr></thead>
              <tbody>
                {history.slice(0, 12).map((row, index) => (
                  <tr key={`${row.source}-${row.epoch}-${index}`}>
                    <td data-label="Trade">
                      <span className={row.direction === "rise" ? "dir-buy" : "dir-sell"}>
                        {row.direction === "rise" ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                        {row.direction === "rise" ? "BUY" : "SELL"}
                      </span>
                      <small>{row.source} · {row.origin === "manual" ? "manual" : "signal"}</small>
                    </td>
                    <td data-label="Market" className="mono">{label(row.symbol)}</td>
                    <td data-label="Entry→Final" className="mono">{row.accountId ? `${formatPrice(row.entry, 4)} → Deriv close` : `${formatPrice(row.entry, 4)} → ${formatPrice(row.final, 4)}`}</td>
                    <td data-label="Stake" className="mono">{row.stakeUnavailable ? "Unknown" : `$${row.stake.toFixed(2)}`}</td>
                    <td data-label="Result"><span className={`trade-outcome ${row.outcome}`}>{row.outcome.toUpperCase()}</span></td>
                    <td data-label="P/L" className={`mono ${row.delta >= 0 ? "result-green" : "result-red"}`}>{row.delta >= 0 ? "+" : "−"}${Math.abs(row.delta).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="positions-footnote">{accountLabel ? "Deriv reports the account balance; open contracts settle through Deriv and their final P/L appears after settlement." : "Open P/L is an estimate of the settlement value at the current price. Ties return the stake. Paper results do not predict Deriv outcomes."}</p>
    </section>
  );
}
