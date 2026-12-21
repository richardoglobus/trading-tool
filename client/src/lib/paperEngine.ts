/**
 * Pure paper-trading engine. Shared by the manual "paper run" and the bots.
 * No React, no network — every outcome is fully unit-testable.
 *
 * Two strategies:
 * - "sma-cross": fixed stake on every signal (the classic 5/20 rule).
 * - "recovery" : after a loss the next stake is sized to win back all
 *                losses plus one base-stake profit; after a win it resets.
 *                The bankroll guard STOPS the bot when the balance cannot
 *                cover the next stake — it will never chase money it does
 *                not have.
 *
 * Trading modes:
 * - auto: the engine opens trades on valid SMA 5/20 signals.
 * - manual: the engine only resolves open trades; humans (or the MT5-style
 *   SELL/BUY bar) open them. Trade history is kept for the positions panel.
 *
 * IMPORTANT: in demo mode this engine only *simulates* trades. In live mode
 * real contracts are placed by the server, which independently caps stakes.
 */

import type { Direction, Tick } from "./indicators";
import { crossoverDirection, formatPrice } from "./indicators";

export type PendingTrade = {
  id?: string;
  direction: Exclude<Direction, "flat">;
  entry: number;
  remaining: number;
  /** Stake actually committed to THIS trade (recovery sizing can vary). */
  stake: number;
  /** Net payout percent applied to THIS trade's win (stake * payout / 100). */
  payout: number;
  /** "simulated" resolves off the tick stream; "live" resolves via the real Deriv contract. */
  resolution: "simulated" | "live";
  /** Present for live trades once the server confirms the order. */
  contractId?: number;
  /** Deriv account that owns this contract; keep it with the trade if selection changes. */
  accountId?: string;
  accountIsDemo?: boolean;
  accountBalance?: number | null;
  symbol?: string;
  /** True while the live order is being placed. */
  placing?: boolean;
  /** How this trade was opened. */
  origin: "signal" | "manual";
  /** Optional demo price triggers. Live fixed-expiry contracts do not enforce these. */
  takeProfitPrice?: number;
  stopLossPrice?: number;
};

export type TradeMode = "demo" | "live";
export type TradeStrategy = "sma-cross" | "recovery";

export type TradeRecord = {
  direction: Exclude<Direction, "flat">;
  entry: number;
  final: number;
  outcome: "win" | "loss" | "tie";
  stake: number;
  delta: number;
  epoch: number;
  origin: "signal" | "manual";
  /** True when a legacy zero-stake record cannot be reconstructed safely. */
  stakeUnavailable?: boolean;
  accountId?: string;
  accountIsDemo?: boolean;
};

export type TradeConfig = {
  /** Base stake in USD (demo) or real stake (live, capped server-side). */
  stake: number;
  /** Net win payout as a percent of stake (e.g. 90 => +0.9 * stake). Demo only; live uses the real contract payout. */
  payout: number;
  /** Expiry in ticks. */
  duration: number;
  /** The run stops itself when cumulative net loss reaches this amount. */
  stopLoss: number;
  /** Optional cap on opened trades (used by bots). Undefined = unlimited. */
  maxTrades?: number;
  /** Demo = tick simulation. Live = real Deriv contract. */
  mode?: TradeMode;
  /** Stake plan. Default "sma-cross". */
  strategy?: TradeStrategy;
  /** Optional starting bankroll. The engine refuses stakes above what is left. */
  bankroll?: number;
  /** Selected Deriv account that owns live orders. */
  accountId?: string;
  accountIsDemo?: boolean;
  /** Selected Deriv account balance, used to reserve stake across open live trades. */
  accountBalance?: number | null;
  /** Hard cap for recovery stakes (server caps live trades at $50). */
  maxStake?: number;
  /** When false the engine only resolves open trades — new ones come from the SELL/BUY buttons. */
  autoTrade?: boolean;
  takeProfitPrice?: number;
  stopLossPrice?: number;
};

export type EngineState = {
  running: boolean;
  wins: number;
  losses: number;
  ties: number;
  net: number;
  tradesOpened: number;
  pending: PendingTrade | null;
  /** Additional manually opened positions; bots continue using a single pending trade each. */
  additionalPending?: PendingTrade[];
  lastResult: string;
  /** Remaining hypothetical bankroll (demo only; null = not tracked). */
  bankroll: number | null;
  /** Stake the NEXT opened trade would use (recovery sizing preview). */
  currentStake: number;
  /** Most recent closed trades, newest first (MT5-style history). */
  history: TradeRecord[];
};

export const INITIAL_ENGINE: EngineState = {
  running: false,
  wins: 0,
  losses: 0,
  ties: 0,
  net: 0,
  tradesOpened: 0,
  pending: null,
  additionalPending: [],
  lastResult: "Waiting for a valid signal.",
  bankroll: null,
  currentStake: 0,
  history: [],
};

export function getOpenTrades(state: Pick<EngineState, "pending" | "additionalPending">): PendingTrade[] {
  return [...(state.pending ? [state.pending] : []), ...(state.additionalPending ?? [])];
}

/** Stake needed after cumulative `net` losses so one win recovers them plus one base-stake profit. */
export function recoveryStake(
  net: number,
  baseStake: number,
  payoutPercent: number,
  maxStake: number,
): number {
  const netLoss = net < 0 ? -net : net; // accept both conventions
  if (netLoss <= 0) return baseStake;
  const payoutFraction = payoutPercent / 100;
  if (payoutFraction <= 0) return maxStake;
  const raw = (netLoss + baseStake * payoutFraction) / payoutFraction;
  return Math.min(maxStake, Math.max(baseStake, Math.ceil(raw * 100) / 100));
}

/** Resolve one completed pending trade against a final quote. */
export function resolveTrade(
  pending: PendingTrade,
  finalQuote: number,
): { outcome: "win" | "loss" | "tie"; delta: number } {
  if (finalQuote === pending.entry) return { outcome: "tie", delta: 0 };
  const won =
    pending.direction === "rise"
      ? finalQuote > pending.entry
      : finalQuote < pending.entry;
  return won
    ? { outcome: "win", delta: pending.stake * (pending.payout / 100) }
    : { outcome: "loss", delta: -pending.stake };
}

/**
 * Book one outcome into the state (used for both simulated resolves and
 * real live-contract outcomes). Returns a NEW state; flips running off on
 * stop-loss, bankroll depletion, or when the trade plan is complete.
 */
export function applyOutcome(
  state: EngineState,
  outcome: "win" | "loss" | "tie",
  delta: number,
  config: TradeConfig,
  finalQuote: number,
  closedEpoch: number,
  note?: string,
  settledTrade?: PendingTrade,
): EngineState {
  const trade = settledTrade ?? state.pending;
  const net = state.net + delta;
  // Keep account-routed settlements out of the local paper bankroll. The
  // selected Deriv account balance is fetched from Deriv and shown separately.
  const accountRouted = trade?.resolution === "live";
  const bankroll = accountRouted || state.bankroll === null
    ? state.bankroll
    : Math.round((state.bankroll + delta) * 100) / 100;
  const prefix = note ? `${note} ` : "";
  const record: TradeRecord = {
    direction: trade?.direction ?? "rise",
    entry: trade?.entry ?? finalQuote,
    final: outcome === "tie" ? finalQuote : finalQuote,
    outcome,
    stake: trade?.stake ?? 0,
    delta,
    epoch: closedEpoch,
    origin: trade?.origin ?? "signal",
    ...(trade?.accountId ? { accountId: trade.accountId } : {}),
    ...(trade?.accountIsDemo !== undefined ? { accountIsDemo: trade.accountIsDemo } : {}),
  };
  const additional = state.additionalPending ?? [];
  const settledId = trade?.id;
  const isPrimary = !settledId || state.pending?.id === settledId || state.pending === trade;
  const remainingAdditional = isPrimary
    ? additional
    : additional.filter((position) => position.id !== settledId);
  const promoted = isPrimary && state.pending
    ? remainingAdditional[0] ?? null
    : state.pending;
  const nextAdditional = isPrimary && state.pending
    ? remainingAdditional.slice(1)
    : remainingAdditional;
  const next: EngineState = {
    ...state,
    wins: state.wins + (outcome === "win" ? 1 : 0),
    losses: state.losses + (outcome === "loss" ? 1 : 0),
    ties: state.ties + (outcome === "tie" ? 1 : 0),
    net,
    bankroll,
    pending: isPrimary ? promoted : state.pending,
    additionalPending: nextAdditional,
    history: [record, ...state.history].slice(0, 20),
    lastResult: `${prefix}${outcome === "tie" ? "Trade tied" : outcome === "win" ? "Trade won" : "Trade lost"} (${delta >= 0 ? "+" : "−"}$${Math.abs(delta).toFixed(2)}).`,
  };

  if (net <= -config.stopLoss) {
    next.running = false;
    next.lastResult = `Stop limit reached at −$${Math.abs(net).toFixed(2)}. ${next.lastResult}`;
  } else if (!accountRouted && bankroll !== null && bankroll <= 0) {
    next.running = false;
    next.lastResult = `Bankroll depleted. ${next.lastResult}`;
  } else if (config.maxTrades !== undefined && state.tradesOpened >= config.maxTrades) {
    next.running = false;
    next.lastResult = `Trade plan complete (${config.maxTrades} trades). ${next.lastResult}`;
  }
  return next;
}

/** Open a trade manually (the MT5-style SELL/BUY buttons). */
export function openManualTrade(
  state: EngineState,
  tick: Tick,
  direction: Exclude<Direction, "flat">,
  config: TradeConfig,
): EngineState {
  const bankroll = state.bankroll === null ? config.bankroll ?? null : state.bankroll;
  const openStake = Math.min(config.maxStake ?? config.stake, config.stake);
  const openPositions = [state.pending, ...(state.additionalPending ?? [])]
    .filter((position): position is PendingTrade => position !== null && position !== undefined);
  const alreadyOpenDerivStake = openPositions.filter((position) => position.resolution === "live" && position.accountId === config.accountId).reduce((total, position) => total + position.stake, 0);
  const alreadyOpenPaperStake = openPositions.filter((position) => position.resolution === "simulated").reduce((total, position) => total + position.stake, 0);
  const availableAccountBalance = config.accountBalance == null ? null : config.accountBalance - alreadyOpenDerivStake;
  if (config.mode === "live" && availableAccountBalance !== null && openStake > availableAccountBalance) {
    return { ...state, lastResult: `Not enough selected Deriv balance — $${Math.max(0, availableAccountBalance).toFixed(2)} available after open positions.` };
  }
  const availablePaperBankroll = bankroll === null ? null : bankroll - alreadyOpenPaperStake;
  if (config.mode !== "live" && availablePaperBankroll !== null && openStake > availablePaperBankroll) {
    return {
      ...state,
      running: true,
      bankroll,
      lastResult: `Not enough balance — $${Math.max(0, availablePaperBankroll).toFixed(2)} left after open positions; this trade needs $${openStake.toFixed(2)}.`,
    };
  }
  const validTakeProfit = config.takeProfitPrice !== undefined && Number.isFinite(config.takeProfitPrice)
    && (direction === "rise" ? config.takeProfitPrice > tick.quote : config.takeProfitPrice < tick.quote);
  const validStopLoss = config.stopLossPrice !== undefined && Number.isFinite(config.stopLossPrice)
    && (direction === "rise" ? config.stopLossPrice < tick.quote : config.stopLossPrice > tick.quote);
  if ((config.takeProfitPrice !== undefined && !validTakeProfit) || (config.stopLossPrice !== undefined && !validStopLoss)) {
    return { ...state, lastResult: `TP/SL levels are on the wrong side of the ${direction === "rise" ? "BUY" : "SELL"} entry price.` };
  }
  const live = config.mode === "live";
  const pending: PendingTrade = {
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    direction,
    entry: tick.quote,
    remaining: config.duration,
    stake: openStake,
    payout: config.payout,
    resolution: live ? "live" : "simulated",
    placing: live ? true : undefined,
    origin: "manual",
    ...(validTakeProfit ? { takeProfitPrice: config.takeProfitPrice } : {}),
    ...(validStopLoss ? { stopLossPrice: config.stopLossPrice } : {}),
  };
  return {
    ...state,
    running: true,
    pending: state.pending ?? pending,
    additionalPending: state.pending ? [...(state.additionalPending ?? []), pending] : state.additionalPending ?? [],
    bankroll,
    currentStake: openStake,
    tradesOpened: state.tradesOpened + 1,
    lastResult: `MANUAL ${direction === "rise" ? "BUY" : "SELL"} opened at ${formatPrice(tick.quote, tick.precision)} for $${openStake.toFixed(2)}.`,
  };
}

/**
 * Advance the engine by ONE fresh tick. `ticksUpTo` must be the tick series
 * ending with `freshTick` (used to compute the 5/20 signal when opening).
 * Returns a NEW state object (immutable style).
 */
export function stepEngine(
  state: EngineState,
  freshTick: Tick,
  ticksUpTo: Tick[],
  config: TradeConfig,
): EngineState {
  if (!state.running) return state;

  // Process each extra manually opened paper position independently. Live
  // contracts are settled by Deriv and are checked by the hook.
  for (const position of [...(state.additionalPending ?? [])]) {
    if (position.resolution === "live") continue;
    const remaining = position.remaining - 1;
    const hitTakeProfit = position.takeProfitPrice !== undefined
      && (position.direction === "rise" ? freshTick.quote >= position.takeProfitPrice : freshTick.quote <= position.takeProfitPrice);
    const hitStopLoss = position.stopLossPrice !== undefined
      && (position.direction === "rise" ? freshTick.quote <= position.stopLossPrice : freshTick.quote >= position.stopLossPrice);
    if (hitTakeProfit || hitStopLoss) {
      const outcome = hitTakeProfit ? "win" : "loss";
      const delta = hitTakeProfit ? position.stake * (position.payout / 100) : -position.stake;
      state = applyOutcome(state, outcome, delta, config, freshTick.quote, freshTick.epoch, hitTakeProfit ? "Take profit hit:" : "Stop loss hit:", position);
    } else if (remaining <= 0) {
      const expiring = { ...position, remaining };
      const result = resolveTrade(expiring, freshTick.quote);
      state = applyOutcome(state, result.outcome, result.delta, config, freshTick.quote, freshTick.epoch, `Manual ${position.direction === "rise" ? "Buy" : "Sell"} after ${config.duration} ticks:`, expiring);
    } else {
      state = {
        ...state,
        additionalPending: (state.additionalPending ?? []).map((candidate) => candidate.id === position.id ? { ...candidate, remaining } : candidate),
      };
    }
  }

  // 1) A trade is open.
  if (state.pending) {
    const open = state.pending;
    // Live contracts resolve through the Deriv API, not the tick stream.
    if (open.resolution === "live") return state;

    const hitTakeProfit = open.takeProfitPrice !== undefined
      && (open.direction === "rise" ? freshTick.quote >= open.takeProfitPrice : freshTick.quote <= open.takeProfitPrice);
    const hitStopLoss = open.stopLossPrice !== undefined
      && (open.direction === "rise" ? freshTick.quote <= open.stopLossPrice : freshTick.quote >= open.stopLossPrice);
    if (hitTakeProfit || hitStopLoss) {
      const outcome = hitTakeProfit ? "win" : "loss";
      const delta = hitTakeProfit ? open.stake * (open.payout / 100) : -open.stake;
      return applyOutcome(
        state,
        outcome,
        delta,
        config,
        freshTick.quote,
        freshTick.epoch,
        hitTakeProfit ? "Take profit hit:" : "Stop loss hit:",
      );
    }
    const pending: PendingTrade = { ...open, remaining: open.remaining - 1 };
    if (pending.remaining > 0) return { ...state, pending };

    const { outcome, delta } = resolveTrade(pending, freshTick.quote);
    return applyOutcome(
      state,
      outcome,
      delta,
      config,
      freshTick.quote,
      freshTick.epoch,
      `${open.origin === "manual" ? "Manual" : "Signal"} ${open.direction === "rise" ? "Buy" : "Sell"} after ${config.duration} ticks:`,
    );
  }

  // 2) No trade open. Manual mode: never auto-open.
  if (config.autoTrade === false) return state;

  // 3) Honor the trade cap, then look for a fresh signal.
  if (
    config.maxTrades !== undefined &&
    state.tradesOpened >= config.maxTrades
  ) {
    return { ...state, running: false, lastResult: `Trade plan complete (${config.maxTrades} trades).` };
  }

  const recovery = config.strategy === "recovery";
  const maxStake = config.maxStake ?? config.stake;
  // Recovery sizes the stake from net losses so one win gets back to even + base profit.
  const openStake = recovery
    ? recoveryStake(state.net, config.stake, config.payout, maxStake)
    : config.stake;

  // Bankroll guard: never stake more than the balance allows.
  const bankroll = state.bankroll === null
    ? config.mode === "live" ? null : config.bankroll ?? null
    : state.bankroll;
  if (config.mode !== "live" && bankroll !== null && openStake > bankroll) {
    return {
      ...state,
      running: false,
      bankroll,
      lastResult: `Not enough balance — $${bankroll.toFixed(2)} left, next stake needs $${openStake.toFixed(2)}. Bot stopped to protect the bankroll.`,
    };
  }

  const sample = ticksUpTo.slice(-20);
  const direction = crossoverDirection(sample, 5, 20);
  if (direction === "flat") return { ...state, bankroll, currentStake: openStake };

  const live = config.mode === "live";
  const pending: PendingTrade = {
    direction,
    entry: freshTick.quote,
    remaining: config.duration,
    stake: openStake,
    payout: config.payout,
    resolution: live ? "live" : "simulated",
    placing: live ? true : undefined,
    origin: "signal",
  };
  return {
    ...state,
    pending,
    bankroll,
    currentStake: openStake,
    tradesOpened: state.tradesOpened + 1,
    lastResult: `${direction === "rise" ? "Rise" : "Fall"} ${live ? "LIVE order" : "simulation"} opened at ${formatPrice(freshTick.quote, freshTick.precision)} for $${openStake.toFixed(2)}.`,
  };
}

/** Summaries used by the UI. */
export function engineStats(state: EngineState) {
  const resolved = state.wins + state.losses;
  return {
    tradeCount: resolved + state.ties,
    resolved,
    winRate: resolved ? (state.wins / resolved) * 100 : 0,
  };
}
