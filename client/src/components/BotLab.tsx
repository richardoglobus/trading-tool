import { Bot, CircleAlert, LoaderCircle, Pause, Play, Plus, RotateCcw, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Market } from "@/components/MarketScanner";
import type { BotConfig } from "@/hooks/useBots";
import type { EngineState, TradeMode } from "@/lib/paperEngine";
import { engineStats } from "@/lib/paperEngine";

type DerivAccount = { id: string; currency: string; balance: number | null; isDemo: boolean };

type DerivStatus = {
  liveEnabled: boolean;
  tokenConfigured: boolean;
  authorized: boolean;
  balance: number | null;
  maxStake: number;
  maxDurationTicks: number;
  accounts?: DerivAccount[];
  selectedAccountId?: string | null;
  authorizationError?: string | null;
} | null;

/**
 * BOT LAB: create automated trading bots. Demo mode simulates the 5/20 SMA
 * rule with hypothetical money. Live mode places REAL Deriv Rise/Fall
 * contracts through the admin-only server API and is guarded behind a typed
 * confirmation every session.
 */
export function BotLab({
  markets,
  bots,
  states,
  totals,
  mode,
  derivStatus,
  derivStatusLoading,
  onModeChange,
  derivAccounts,
  selectedAccount,
  onAccountChange,
  onAdd,
  onRemove,
  onStart,
  onStop,
  onReset,
  onUpdate,
}: {
  markets: Market[];
  bots: BotConfig[];
  states: Record<string, EngineState>;
  totals: { net: number; wins: number; losses: number; ties: number; trades: number };
  mode: TradeMode;
  derivStatus: DerivStatus;
  derivStatusLoading: boolean;
  onModeChange: (mode: TradeMode) => void;
  derivAccounts: DerivAccount[];
  selectedAccount: DerivAccount | null;
  onAccountChange: (id: string) => void;
  onAdd: (market: string) => void;
  onRemove: (id: string) => void;
  onStart: (id: string) => void;
  onStop: (id: string) => void;
  onReset: (id: string) => void;
  onUpdate: (id: string, patch: Partial<Omit<BotConfig, "id">>) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const runningCount = bots.filter((bot) => states[bot.id]?.running).length;
  const liveBlockedReason = !derivStatus
    ? derivStatusLoading
      ? "Checking the live-trading server settings…"
      : "The server did not report live-trading status."
    : !derivStatus.liveEnabled || !derivStatus.tokenConfigured
      ? "The server needs TICKWISE_LIVE_TRADING=1 and your Deriv API token (TICKWISE_DERIV_API_TOKEN) in its protected settings."
      : !derivStatus.authorized
        ? `The server could not authorize your Deriv credentials. ${derivStatus.authorizationError ?? "Check the token and your Deriv account scopes."}`
        : null;

  return (
    <section className={`panel bots-panel ${mode === "live" ? "bots-live" : ""}`}>
      <div className="panel-heading">
        <div><span className="panel-kicker">AUTOMATION LAB</span><h2>Trading bots</h2></div>
        <span className={`sim-tag ${mode === "live" ? "sim-tag-live" : ""}`}><span />{mode === "live" ? "REAL MONEY · AUTO" : "FAKE MONEY · AUTO"}</span>
      </div>

      <div className="mode-switch">
        <div className="mode-switch-buttons" role="tablist" aria-label="Trading mode">
          <button
            type="button"
            className={mode === "demo" ? "mode-active" : ""}
            onClick={() => onModeChange("demo")}
          >Demo</button>
          <button
            type="button"
            className={mode === "live" ? "mode-active mode-active-live" : ""}
            onClick={() => { if (mode !== "live") setConfirming(true); }}
          >Live</button>
        </div>
        {mode === "live" ? (
          <div className="mode-account" role="status">
            <ShieldAlert size={14} />
            <div className="mode-account-body">
              <span>
                LIVE: real Deriv contracts · trading account:
                {" "}<strong>{selectedAccount ? `${selectedAccount.isDemo ? "DEMO" : "REAL"} · ${selectedAccount.id}` : "—"}</strong>
                {" "}· balance {selectedAccount?.balance != null ? `$${selectedAccount.balance.toFixed(2)}` : derivStatus?.balance != null ? `$${derivStatus.balance.toFixed(2)}` : "—"}
                {" "}· server caps: max ${derivStatus?.maxStake ?? 50}/trade, max {derivStatus?.maxDurationTicks ?? 10} ticks. Orders are placed by the server with your own credentials; they are never stored in the browser.
              </span>
              {derivAccounts.length > 1 && (
                <label className="account-picker">
                  Trade account
                  <select value={selectedAccount?.id ?? ""} onChange={(event) => onAccountChange(event.target.value)}>
                    {derivAccounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.isDemo ? "DEMO" : "REAL"} · {account.id} · {account.balance != null ? `$${account.balance.toFixed(2)}` : "—"} {account.currency}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        ) : (
          <div className="mode-account mode-account-demo">
            <ShieldCheck size={14} />
            <span>DEMO: simulated outcomes on the live public tick stream. No Deriv account is connected and no order is ever sent.</span>
          </div>
        )}
      </div>

      {confirming && (
        <div className="live-confirm" role="alertdialog" aria-label="Confirm live trading">
          <div className="live-confirm-head"><ShieldAlert size={17} /><strong>Switch bots to LIVE trading?</strong></div>
          <ul className="live-confirm-list">
            <li>Bots will place <strong>real Rise/Fall contracts</strong> on your Deriv account with <strong>real money</strong>.</li>
            <li>Synthetic indices are random. The 5/20 SMA rule is an indicator, not an edge — demo profits do not transfer to live results.</li>
            <li>Server caps: max ${derivStatus?.maxStake ?? 50} per trade, max {derivStatus?.maxDurationTicks ?? 10} ticks expiry, per-bot stop loss.</li>
            {liveBlockedReason && <li className="live-confirm-blocked"><CircleAlert size={13} />{liveBlockedReason}</li>}
          </ul>
          <label htmlFor="live-confirm-input">Type <strong>LIVE</strong> to confirm</label>
          <input
            id="live-confirm-input"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder="LIVE"
            autoComplete="off"
          />
          <div className="live-confirm-actions">
            <button type="button" className="button-quiet" onClick={() => { setConfirming(false); setConfirmText(""); }}>Cancel</button>
            <button
              type="button"
              className="button-danger"
              disabled={confirmText.trim().toUpperCase() !== "LIVE" || Boolean(liveBlockedReason)}
              onClick={() => { onModeChange("live"); setConfirming(false); setConfirmText(""); }}
            >Enable live trading</button>
          </div>
        </div>
      )}

      <p className="bots-intro">Bots scan their assigned market on the live public feed and open trades automatically on the 5/20 SMA rule. {mode === "live" ? "LIVE MODE ACTIVE: real orders flow through the server's admin-only API." : "Everything stays on this page in demo mode."}</p>

      <div className="bots-toolbar">
        <button type="button" className="button-primary" onClick={() => onAdd(markets[0]?.symbol ?? "1HZ100V")}><Plus size={15} />New bot</button>
        <div className="bots-totals">
          <div><span>RUNNING</span><strong>{runningCount}/{bots.length}</strong></div>
          <div><span>TOTAL TRADES</span><strong>{totals.trades}</strong></div>
          <div><span>W / L / TIE</span><strong>{totals.wins} / {totals.losses} / {totals.ties}</strong></div>
          <div><span>ALL BOTS {mode === "live" ? "REAL" : ""} P/L</span><strong className={totals.net > 0 ? "result-green" : totals.net < 0 ? "result-red" : ""}>{totals.net >= 0 ? "+" : ""}${totals.net.toFixed(2)}</strong></div>
        </div>
      </div>

      {bots.length === 0 && (
        <div className="bots-empty"><Bot size={20} /><span>No bots yet. Create one and press start — it will trade its market automatically ({mode === "live" ? "real contracts" : "simulated"}).</span></div>
      )}

      <div className="bots-list">
        {bots.map((bot) => {
          const state = states[bot.id];
          if (!state) return null;
          const stats = engineStats(state);
          const winRate = stats.resolved ? `${stats.winRate.toFixed(1)}%` : "—";
          return (
            <article className={`bot-card ${state.running ? "bot-running" : ""} ${mode === "live" && state.running ? "bot-live" : ""}`} key={bot.id}>
              <div className="bot-head">
                <span className={`bot-state-dot ${state.running ? "state-running" : ""}`} />
                <input
                  className="bot-name"
                  aria-label={`Name for ${bot.name}`}
                  value={bot.name}
                  onChange={(event) => onUpdate(bot.id, { name: event.target.value.slice(0, 24) })}
                />
                <select
                  className="bot-market"
                  aria-label={`Market for ${bot.name}`}
                  value={bot.market}
                  disabled={state.running}
                  onChange={(event) => onUpdate(bot.id, { market: event.target.value })}
                >
                  {[...new Set(markets.map((market) => market.category))].map((category) => (
                    <optgroup key={category} label={category}>
                      {markets.filter((market) => market.category === category).map((market) => <option key={market.symbol} value={market.symbol}>{market.short}</option>)}
                    </optgroup>
                  ))}
                </select>
                <div className="bot-actions">
                  {!state.running
                    ? <button type="button" className="button-primary bot-start" onClick={() => onStart(bot.id)}><Play size={13} fill="currentColor" />Start</button>
                    : <button type="button" className="button-stop" onClick={() => onStop(bot.id)}><Pause size={13} fill="currentColor" />Stop</button>}
                  <button type="button" className="button-quiet" title="Reset this bot's results" onClick={() => onReset(bot.id)}><RotateCcw size={13} /></button>
                  <button type="button" className="button-quiet bot-delete" title="Delete this bot" onClick={() => onRemove(bot.id)}><Trash2 size={13} /></button>
                </div>
              </div>

              <div className="bot-settings">
                <label>Stake <span><span>$</span><input type="number" min={0.35} max={50} step={0.25} disabled={state.running} value={bot.stake} onChange={(event) => onUpdate(bot.id, { stake: Number(event.target.value) })} /></span></label>
                <label>Payout <span><input type="number" min={1} max={100} step={1} disabled={state.running} value={bot.payout} onChange={(event) => onUpdate(bot.id, { payout: Number(event.target.value) })} /><i>%</i></span></label>
                <label>Expiry <span><select disabled={state.running} value={bot.duration} onChange={(event) => onUpdate(bot.id, { duration: Number(event.target.value) })}><option value={1}>1 tick</option><option value={2}>2 ticks</option><option value={3}>3 ticks</option><option value={5}>5 ticks</option><option value={10}>10 ticks</option></select></span></label>
                <label>Strategy <span><select disabled={state.running} value={bot.strategy} onChange={(event) => onUpdate(bot.id, { strategy: event.target.value === "recovery" ? "recovery" : "sma-cross" })}><option value="sma-cross">Fixed stake</option><option value="recovery">Recovery</option></select></span></label>
                <label>Bankroll <span><span>$</span><input type="number" min={1} max={100000} step={1} disabled={state.running} value={bot.bankroll} onChange={(event) => onUpdate(bot.id, { bankroll: Number(event.target.value) })} /></span></label>
                <label>Stop loss <span><span>$</span><input type="number" min={1} max={100000} step={1} disabled={state.running} value={bot.stopLoss} onChange={(event) => onUpdate(bot.id, { stopLoss: Number(event.target.value) })} /></span></label>
                <label>Max trades <span><input type="number" min={1} max={200} step={1} disabled={state.running} value={bot.maxTrades} onChange={(event) => onUpdate(bot.id, { maxTrades: Number(event.target.value) })} /></span></label>
              </div>

              <div className="bot-status-line">
                {state.pending?.placing ? <LoaderCircle size={13} className="spin" /> : <CircleAlert size={13} />}
                <span>
                  {state.pending
                    ? state.pending.resolution === "live"
                      ? state.pending.contractId
                        ? `LIVE ${state.pending.direction.toUpperCase()} contract #${state.pending.contractId} · waiting for settlement`
                        : `Placing LIVE ${state.pending.direction.toUpperCase()} order…`
                      : `${state.pending.direction.toUpperCase()} · expires in ${state.pending.remaining} ticks`
                    : state.lastResult}
                </span>
              </div>

              <div className="bot-results">
                <div><span>WINS</span><strong className="result-green">{state.wins}</strong></div>
                <div><span>LOSSES</span><strong className="result-red">{state.losses}</strong></div>
                <div><span>WIN RATE</span><strong>{winRate}</strong></div>
                <div><span>TRADES</span><strong>{stats.tradeCount}</strong></div>
                <div><span>{mode === "live" ? "REAL P/L" : "P/L"}</span><strong className={state.net > 0 ? "result-green" : state.net < 0 ? "result-red" : ""}>{state.net >= 0 ? "+" : ""}${state.net.toFixed(2)}</strong></div>
                <div><span>NEXT STAKE</span><strong>{state.currentStake > 0 ? `$${state.currentStake.toFixed(2)}` : "—"}</strong></div>
                <div><span>{mode === "live" ? "ACCOUNT" : "BANKROLL"}</span><strong>{state.bankroll !== null ? `$${state.bankroll.toFixed(2)}` : mode === "live" && derivStatus?.balance != null ? `$${derivStatus.balance.toFixed(2)}` : "—"}</strong></div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="bots-disclaimer">
        <ShieldCheck size={14} />
        <span>
          {mode === "live"
            ? "LIVE MODE: orders are real. Deriv synthetic indices are high-risk random products; you can lose your entire stake. The bot's stop loss, the bankroll guard and the server's stake caps are your only automatic protections. Recovery sizing can grow stakes quickly after losses — the cap is $50 per trade. Bots can be stopped at any time; open contracts still settle."
            : "Demo mode: strategy testing with hypothetical money only. A bot winning in the simulator does not mean it would win with real funds. The Recovery strategy increases stakes after losses to win back losses — this can escalate quickly; the bankroll guard stops the bot before it overcommits. No order is ever sent to Deriv in demo mode."}
        </span>
      </div>
    </section>
  );
}
