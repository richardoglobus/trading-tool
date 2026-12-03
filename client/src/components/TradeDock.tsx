import { ArrowDownRight, ArrowUpRight, History, Layers3, X } from "lucide-react";
import { useState } from "react";
import type { TradeRecord } from "@/lib/paperEngine";
import { formatPrice } from "@/lib/indicators";

export type DockPosition = {
  source: string;
  symbol: string;
  direction: "rise" | "fall";
  entry: number;
  stake: number;
  remaining: number;
  currentPrice: number | null;
  accountIsDemo?: boolean;
};
export type DockHistory = TradeRecord & { source: string; symbol: string };

type Props = {
  market: string;
  price?: number;
  precision: number;
  stake: number;
  duration: number;
  expiryUnit: "t" | "m";
  derivAccount: boolean;
  takeProfit: string;
  stopLoss: string;
  onStake: (value: number) => void;
  onDuration: (value: number) => void;
  onTakeProfit: (value: string) => void;
  onStopLoss: (value: string) => void;
  onBuy: () => void;
  onSell: () => void;
  canTrade: boolean;
  pending: boolean;
  tradeStatus: string;
  manualBalance: number;
  manualEquity: number;
  manualNet: number;
  manualFloatingPL: number;
  positions: DockPosition[];
  history: DockHistory[];
  syncStatus: string;
  accountLabel: string;
  onViewPositions: () => void;
};

export function TradeDock(props: Props) {
  const [showTrades, setShowTrades] = useState(false);
  return (
    <aside className="trade-dock" aria-label="Quick trade and positions">
      {showTrades && (
        <div className="trade-dock-sheet">
          <div className="trade-dock-sheet-head">
            <div><span className="panel-kicker">TRADE TERMINAL</span><strong>Open positions & recent history</strong></div>
            <button type="button" className="dock-close" aria-label="Close trade details" onClick={() => setShowTrades(false)}><X size={16} /></button>
          </div>
          <div className="dock-list-title"><Layers3 size={13} /> OPEN POSITIONS <span>{props.positions.length}</span></div>
          {props.positions.length ? props.positions.map((position, index) => (
            <div className="dock-position-row" key={`${position.source}-${index}`}>
              <span className={position.direction === "rise" ? "dir-buy" : "dir-sell"}>{position.direction === "rise" ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{position.direction === "rise" ? "BUY" : "SELL"}</span>
              <strong>{position.symbol} · ${position.stake.toFixed(2)}</strong>
              <small>{formatPrice(position.entry, props.precision)} → {formatPrice(position.currentPrice ?? undefined, props.precision)} · {position.remaining < 0 ? position.accountIsDemo ? "Deriv Demo · settling" : "Deriv Live · settling" : `${position.remaining} ticks`}</small>
            </div>
          )) : <p className="dock-empty">No open positions.</p>}
          <div className="dock-list-title"><History size={13} /> RECENT CLOSED TRADES <span>{props.history.length}</span></div>
          {props.history.length ? props.history.slice(0, 5).map((trade, index) => (
            <div className="dock-history-row" key={`${trade.source}-${trade.epoch}-${index}`}>
              <span className={`trade-outcome ${trade.outcome}`}>{trade.outcome.toUpperCase()}</span>
              <strong>{trade.symbol} · {trade.stakeUnavailable ? "stake unknown" : `$${trade.stake.toFixed(2)}`}</strong>
              <small className={trade.delta >= 0 ? "result-green" : "result-red"}>{trade.delta >= 0 ? "+" : "−"}${Math.abs(trade.delta).toFixed(2)}</small>
            </div>
          )) : <p className="dock-empty">Settled trades will show here.</p>}
          <button type="button" className="dock-full-history" onClick={props.onViewPositions}>Open full trade screen</button>
          <p className="dock-sync-status">{props.syncStatus}</p>
        </div>
      )}
      <div className="trade-dock-account" aria-label={`${props.accountLabel} progress`}>
        <div><span>{props.accountLabel} · BALANCE</span><strong>${props.manualBalance.toFixed(2)}</strong></div>
        <div title={props.accountLabel.startsWith("DERIV") ? "Balance only; Deriv contract settlements update after close." : "Demo equity estimate: balance plus estimated open profit/loss"}><span>{props.accountLabel.startsWith("DERIV") ? "EQUITY" : "EQUITY · EST"}</span><strong className={props.accountLabel.startsWith("DERIV") ? "" : props.manualEquity >= props.manualBalance ? "result-green" : "result-red"}>${props.manualEquity.toFixed(2)}</strong></div>
        <div title={props.accountLabel.startsWith("DERIV") ? "Deriv reports the contract result after settlement." : "Estimated open profit/loss from the current tick"}><span>{props.accountLabel.startsWith("DERIV") ? "OPEN P/L" : "OPEN P/L · EST"}</span><strong className={props.accountLabel.startsWith("DERIV") ? "" : props.manualFloatingPL >= 0 ? "result-green" : "result-red"}>{props.accountLabel.startsWith("DERIV") ? props.pending ? "Settles on Deriv" : "—" : `${props.manualFloatingPL >= 0 ? "+" : "−"}$${Math.abs(props.manualFloatingPL).toFixed(2)}`}</strong></div>
        <div><span>NET P/L</span><strong className={props.manualNet >= 0 ? "result-green" : "result-red"}>{props.manualNet >= 0 ? "+" : "−"}${Math.abs(props.manualNet).toFixed(2)}</strong></div>
      </div>
      <div className="trade-dock-main">
        <div className="dock-market"><span className="panel-kicker">{props.market}</span><strong>{formatPrice(props.price, props.precision)}</strong><small>{props.accountLabel} · {props.pending ? "position open" : "ready"}</small></div>
        <label className="dock-field">LOTS<input disabled={props.pending} type="number" min="0.01" max="100" step="0.01" value={(props.stake / 10).toFixed(2)} onChange={(event) => props.onStake(Number(event.target.value) * 10)} /></label>
        <label className="dock-field">EXPIRY<select disabled={props.pending} value={props.duration} onChange={(event) => props.onDuration(Number(event.target.value))}>{props.expiryUnit === "m" ? <><option value={5}>5 minutes</option><option value={10}>10 minutes</option></> : <><option value={3}>3 ticks</option><option value={5}>5 ticks</option><option value={10}>10 ticks</option>{!props.derivAccount && <option value={20}>20 ticks</option>}</>}</select></label>
        <label className="dock-field dock-level">TP PRICE<input disabled={props.pending} aria-label="Take profit price" inputMode="decimal" placeholder="Optional" value={props.takeProfit} onChange={(event) => props.onTakeProfit(event.target.value)} /></label>
        <label className="dock-field dock-level">SL PRICE<input disabled={props.pending} aria-label="Stop loss price" inputMode="decimal" placeholder="Optional" value={props.stopLoss} onChange={(event) => props.onStopLoss(event.target.value)} /></label>
        <button type="button" className="trade-sell dock-trade-button" disabled={!props.canTrade || props.pending} onClick={props.onSell}><span>SELL</span><strong>{formatPrice(props.price, props.precision)}</strong></button>
        <button type="button" className="trade-buy dock-trade-button" disabled={!props.canTrade || props.pending} onClick={props.onBuy}><span>BUY</span><strong>{formatPrice(props.price, props.precision)}</strong></button>
        <button type="button" className={`dock-positions ${showTrades ? "active" : ""}`} onClick={() => setShowTrades((current) => !current)}><Layers3 size={16} /><span>Positions</span><b>{props.positions.length}</b></button>
      </div>
      <p className="dock-trade-status" role="status">{props.tradeStatus}</p>
      <p className="dock-risk-note">{props.accountLabel.startsWith("DERIV REAL") ? "REAL account orders require the typed LIVE confirmation. Deriv fixed-expiry contracts do not enforce chart TP/SL levels." : props.accountLabel.startsWith("DERIV DEMO") ? "Orders use Deriv Demo virtual funds. Deriv fixed-expiry contracts do not enforce chart TP/SL levels." : "Paper trades are simulated locally. TP/SL triggers on price ticks."}</p>
    </aside>
  );
}
