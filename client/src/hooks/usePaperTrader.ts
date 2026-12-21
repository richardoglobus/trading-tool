import { useCallback, useEffect, useRef, useState } from "react";
import type { Direction, Tick } from "@/lib/indicators";
import { derivDurationUnit } from "@shared/trading";
import { trpc } from "@/lib/trpc";
import {
  INITIAL_ENGINE,
  applyOutcome,
  engineStats,
  openManualTrade,
  stepEngine,
  type EngineState,
  type TradeConfig,
  type TradeRecord,
  getOpenTrades,
} from "@/lib/paperEngine";

const STORAGE_KEY = "tickwise.paper.v1";

type ManualTradeConfig = TradeConfig & {
  accountId?: string;
  accountIsDemo?: boolean;
  accountBalance?: number | null;
  symbol?: string;
};

function repairLegacyHistory(history: TradeRecord[]): TradeRecord[] {
  return history.slice(0, 20).map((trade) => {
    if (trade.stake !== 0) return trade;
    // Losses book the full stake as negative P/L, so those legacy stakes are
    // recoverable. Wins and ties do not contain enough data to infer a stake.
    if (trade.outcome === "loss" && trade.delta < 0) {
      return { ...trade, stake: Math.round(Math.abs(trade.delta) * 100) / 100, stakeUnavailable: false };
    }
    return { ...trade, stakeUnavailable: true };
  });
}

/**
 * Restore the manual run from the last session. Open trades are voided (the
 * tick stream restarts), but bankroll, net P/L and closed-trade history come
 * back exactly as they were.
 */
function loadSavedState(): EngineState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_ENGINE;
    const parsed = JSON.parse(raw) as Partial<EngineState> | null;
    if (!parsed || typeof parsed !== "object") return INITIAL_ENGINE;
    const restored: EngineState = {
      ...INITIAL_ENGINE,
      wins: typeof parsed.wins === "number" ? parsed.wins : 0,
      losses: typeof parsed.losses === "number" ? parsed.losses : 0,
      ties: typeof parsed.ties === "number" ? parsed.ties : 0,
      net: typeof parsed.net === "number" ? parsed.net : 0,
      tradesOpened: typeof parsed.tradesOpened === "number" ? parsed.tradesOpened : 0,
      bankroll: typeof parsed.bankroll === "number" ? parsed.bankroll : null,
      pending: parsed.pending?.resolution === "live" && typeof parsed.pending.contractId === "number"
        ? parsed.pending as EngineState["pending"]
        : null,
      additionalPending: Array.isArray(parsed.additionalPending)
        ? parsed.additionalPending.filter((trade): trade is NonNullable<EngineState["pending"]> => Boolean(trade && trade.resolution === "live" && typeof trade.contractId === "number"))
        : [],
      history: Array.isArray(parsed.history) ? repairLegacyHistory(parsed.history) : [],
      lastResult:
        Array.isArray(parsed.history) && parsed.history.length
          ? "Session restored. Results and history continue from your last visit."
          : INITIAL_ENGINE.lastResult,
    };
    return restored;
  } catch {
    return INITIAL_ENGINE;
  }
}

/**
 * The manual "paper run" (MT5-style): SELL/BUY buttons plus optional
 * auto-signal trading. State — including trade history and bankroll —
 * persists in this browser across refreshes.
 */
export function usePaperTrader(ticks: Tick[], config: ManualTradeConfig) {
  const [state, setState] = useState<EngineState>(loadSavedState);
  const stateRef = useRef(state);
  const processedSeq = useRef(0);
  const placingContracts = useRef(new Set<string>());
  const settlingContracts = useRef(new Set<number>());
  const closingContracts = useRef(new Set<number>());
  const configRef = useRef(config);
  configRef.current = config;
  const placeOrder = trpc.deriv.placeRiseFall.useMutation();
  const sellOrder = trpc.deriv.sellContract.useMutation();
  const utils = trpc.useUtils();

  // Persist every state change (open trades are not saved — they void on refresh).
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...state,
          running: false,
          pending: state.pending?.resolution === "live" && state.pending.contractId ? state.pending : null,
          additionalPending: (state.additionalPending ?? []).filter((trade) => trade.resolution === "live" && trade.contractId),
        }),
      );
    } catch {
      // Storage unavailable: keep working in memory.
    }
  }, [state]);

  useEffect(() => {
    if (!stateRef.current.running) {
      const latestSeq = ticks[ticks.length - 1]?.seq ?? 0;
      if (latestSeq > processedSeq.current) processedSeq.current = latestSeq;
      return;
    }
    const fresh = ticks.filter((tick) => tick.seq > processedSeq.current);
    if (!fresh.length) return;

    for (const tick of fresh) {
      processedSeq.current = tick.seq;
      const index = ticks.findIndex((candidate) => candidate.seq === tick.seq);
      const upTo = ticks.slice(0, index + 1);
      stateRef.current = stepEngine(stateRef.current, tick, upTo, configRef.current);
    }
    if (stateRef.current.pending?.resolution === "live" && !stateRef.current.pending.accountId) {
      stateRef.current = {
        ...stateRef.current,
        pending: {
          ...stateRef.current.pending,
          accountId: configRef.current.accountId,
          accountIsDemo: configRef.current.accountIsDemo,
          accountBalance: configRef.current.accountBalance,
          symbol: configRef.current.symbol,
        },
      };
    }
    setState({ ...stateRef.current });
  }, [ticks]);

  const start = useCallback(() => {
    processedSeq.current = Math.max(processedSeq.current, ticks[ticks.length - 1]?.seq ?? 0);
    stateRef.current = {
      ...stateRef.current,
      running: true,
      pending: stateRef.current.pending?.resolution === "live" ? stateRef.current.pending : null,
      lastResult: "Auto signals active. Waiting for an SMA 5/20 signal.",
    };
    setState({ ...stateRef.current });
  }, [ticks]);

  const stop = useCallback(() => {
    processedSeq.current = Math.max(processedSeq.current, ticks[ticks.length - 1]?.seq ?? 0);
    stateRef.current = {
      ...stateRef.current,
      running: false,
      pending: stateRef.current.pending?.resolution === "live" ? stateRef.current.pending : null,
      lastResult: "Auto signals stopped. Manual SELL/BUY stays available.",
    };
    setState({ ...stateRef.current });
  }, [ticks]);

  const reset = useCallback(() => {
    if (stateRef.current.pending?.resolution === "live") {
      stateRef.current = { ...stateRef.current, lastResult: "A Deriv contract is still open. Wait for settlement before resetting." };
      setState({ ...stateRef.current });
      return;
    }
    processedSeq.current = Math.max(processedSeq.current, ticks[ticks.length - 1]?.seq ?? 0);
    stateRef.current = {
      ...INITIAL_ENGINE,
      bankroll: configRef.current.bankroll ?? null,
      lastResult: "Reset. Results and history cleared.",
    };
    setState({ ...stateRef.current });
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }, [ticks]);

  const restore = useCallback((saved: EngineState) => {
    const restored = { ...saved, running: false, pending: null, history: repairLegacyHistory(saved.history) };
    stateRef.current = restored;
    setState(restored);
  }, []);

  /** MT5-style manual SELL (fall) / BUY (rise) at the current price. */
  const openManual = useCallback(
    (direction: Exclude<Direction, "flat">) => {
      const tick = ticks[ticks.length - 1];
      if (!tick) return;
      const currentConfig = configRef.current;
      if (currentConfig.mode === "live") {
        if (currentConfig.stake < 0.35 || currentConfig.stake > 50) {
          const message = "Deriv contracts require a stake from $0.35 to $50. Adjust the stake before trading.";
          stateRef.current = { ...stateRef.current, lastResult: message };
          setState({ ...stateRef.current });
          return;
        }
        if (currentConfig.duration > 10) {
          const message = "Deriv contracts support up to 10 ticks. Shorten the expiry before trading.";
          stateRef.current = { ...stateRef.current, lastResult: message };
          setState({ ...stateRef.current });
          return;
        }
        if (typeof currentConfig.accountBalance === "number" && currentConfig.stake > currentConfig.accountBalance) {
          const message = `Not enough selected Deriv balance — $${currentConfig.accountBalance.toFixed(2)} available.`;
          stateRef.current = { ...stateRef.current, lastResult: message };
          setState({ ...stateRef.current });
          return;
        }
      }
      const next = openManualTrade(stateRef.current, tick, direction, currentConfig);
      const openedTrade = next.tradesOpened > stateRef.current.tradesOpened
        ? stateRef.current.pending ? next.additionalPending?.at(-1) : next.pending
        : null;
      if (openedTrade?.resolution === "live") {
        const routed = {
          ...openedTrade,
          accountId: currentConfig.accountId,
          accountIsDemo: currentConfig.accountIsDemo,
          accountBalance: currentConfig.accountBalance,
          symbol: currentConfig.symbol,
          placing: true,
        };
        if (next.pending?.id === openedTrade.id) next.pending = routed;
        else next.additionalPending = (next.additionalPending ?? []).map((trade) => trade.id === openedTrade.id ? routed : trade);
      }
      stateRef.current = next;
      setState({ ...next });
    },
    [ticks],
  );

  // Submit both manual entries and auto-signal entries through the same path.
  useEffect(() => {
    const pendingTrades = getOpenTrades(state).filter((trade) => trade.resolution === "live" && !trade.contractId && trade.placing);
    if (!pendingTrades.length) return;
    const configNow = configRef.current;
    const removeTrade = (current: EngineState, trade: NonNullable<EngineState["pending"]>): EngineState => {
      if (current.pending?.id === trade.id) {
        const extras = current.additionalPending ?? [];
        return { ...current, pending: extras[0] ?? null, additionalPending: extras.slice(1) };
      }
      return { ...current, additionalPending: (current.additionalPending ?? []).filter((position) => position.id !== trade.id) };
    };
    for (const pending of pendingTrades) {
      const requestKey = pending.id ?? `${pending.accountId ?? ""}:${pending.entry}:${pending.direction}`;
      if (placingContracts.current.has(requestKey)) continue;
      placingContracts.current.add(requestKey);
      const reject = (message: string) => {
        const latest = stateRef.current;
        if (!getOpenTrades(latest).some((trade) => trade.id === pending.id)) return;
        const removed = removeTrade(latest, pending);
        stateRef.current = { ...removed, running: Boolean(removed.pending || removed.additionalPending?.length), tradesOpened: Math.max(0, latest.tradesOpened - 1), lastResult: message };
        setState({ ...stateRef.current });
      };
      if (pending.stake < 0.35 || pending.stake > 50) {
        reject("Deriv contracts require a stake from $0.35 to $50. Adjust the stake before trading.");
        placingContracts.current.delete(requestKey);
        continue;
      }
      if (pending.remaining > 10) {
        reject("Deriv contracts support a maximum duration of 10 units. Shorten the expiry before trading.");
        placingContracts.current.delete(requestKey);
        continue;
      }
      if (typeof pending.accountBalance === "number" && pending.stake > pending.accountBalance) {
        reject(`Not enough selected Deriv balance — $${pending.accountBalance.toFixed(2)} available.`);
        placingContracts.current.delete(requestKey);
        continue;
      }
      void placeOrder.mutateAsync({
        symbol: pending.symbol ?? configNow.symbol ?? "",
        direction: pending.direction,
        stake: pending.stake,
        durationTicks: pending.remaining,
        durationUnit: derivDurationUnit(pending.symbol ?? configNow.symbol ?? ""),
        accountId: pending.accountId || undefined,
      }).then((order) => {
        void utils.deriv.status.invalidate();
        const latest = stateRef.current;
        const currentPending = latest.pending;
        if (currentPending && currentPending.id === pending.id) latest.pending = { ...currentPending, contractId: order.contractId, placing: false };
        else latest.additionalPending = (latest.additionalPending ?? []).map((trade) => trade.id === pending.id ? { ...trade, contractId: order.contractId, placing: false } : trade);
        latest.lastResult = `Deriv contract #${order.contractId} opened on the selected account.`;
        stateRef.current = latest;
        setState({ ...latest });
      }).catch((error: unknown) => {
        reject(`Deriv order failed: ${error instanceof Error ? error.message : "unknown error"}.`);
      }).finally(() => {
        placingContracts.current.delete(requestKey);
      });
    }
  }, [state.pending, state.additionalPending, state.tradesOpened, placeOrder.mutateAsync, utils]);

  // Deriv owns the settlement for account-routed trades, including Deriv Demo.
  useEffect(() => {
    const interval = setInterval(() => {
      for (const position of getOpenTrades(stateRef.current)) {
        if (position.resolution !== "live" || !position.contractId || settlingContracts.current.has(position.contractId)) continue;
        const contractId = position.contractId;
        settlingContracts.current.add(contractId);
        void utils.deriv.contractStatus.fetch({ contractId, accountId: position.accountId }).then((result) => {
          const latest = stateRef.current;
          const stillOpen = getOpenTrades(latest).find((trade) => trade.contractId === contractId);
          if (!result.sold || result.profit === null || !stillOpen) return;
          void utils.deriv.status.invalidate();
          stateRef.current = applyOutcome(
            latest,
            result.profit > 0 ? "win" : result.profit < 0 ? "loss" : "tie",
            result.profit,
            configRef.current,
            stillOpen.entry,
            Math.floor(Date.now() / 1000),
            "Deriv contract settled:",
            stillOpen,
          );
          setState({ ...stateRef.current });
        }).catch(() => {
          // Retry transient status errors on the next poll.
        }).finally(() => settlingContracts.current.delete(contractId));
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [utils]);

  // A chart TP/SL on a Deriv contract asks the server to close it at market.
  // If Deriv disallows early sale, normal fixed-expiry settlement still runs.
  useEffect(() => {
    const tick = ticks[ticks.length - 1];
    if (!tick) return;
    for (const position of getOpenTrades(stateRef.current)) {
      if (position.resolution !== "live" || !position.contractId || position.symbol !== config.symbol) continue;
      const takeProfitHit = position.takeProfitPrice !== undefined
        && (position.direction === "rise" ? tick.quote >= position.takeProfitPrice : tick.quote <= position.takeProfitPrice);
      const stopLossHit = position.stopLossPrice !== undefined
        && (position.direction === "rise" ? tick.quote <= position.stopLossPrice : tick.quote >= position.stopLossPrice);
      if ((!takeProfitHit && !stopLossHit) || closingContracts.current.has(position.contractId)) continue;
      const contractId = position.contractId;
      closingContracts.current.add(contractId);
      void sellOrder.mutateAsync({ contractId, accountId: position.accountId }).then((result) => {
        const latest = stateRef.current;
        const stillOpen = getOpenTrades(latest).find((trade) => trade.contractId === contractId);
        if (!stillOpen) return;
        if (result.profit === null) {
          stateRef.current = { ...latest, lastResult: `${takeProfitHit ? "Take profit" : "Stop loss"} reached. Deriv closed the contract; waiting for its final result.` };
          setState({ ...stateRef.current });
          return;
        }
        void utils.deriv.status.invalidate();
        stateRef.current = applyOutcome(
          latest,
          result.profit > 0 ? "win" : result.profit < 0 ? "loss" : "tie",
          result.profit,
          configRef.current,
          tick.quote,
          Math.floor(Date.now() / 1000),
          `${takeProfitHit ? "Take profit" : "Stop loss"} closed contract:`,
          stillOpen,
        );
        setState({ ...stateRef.current });
      }).catch((error: unknown) => {
        const latest = stateRef.current;
        if (!getOpenTrades(latest).some((trade) => trade.contractId === contractId)) return;
        stateRef.current = { ...latest, lastResult: `Deriv could not close at the chart level: ${error instanceof Error ? error.message : "contract not sellable"}. It will settle at expiry.` };
        setState({ ...stateRef.current });
      });
    }
  }, [ticks, state.pending, state.additionalPending, config.symbol, sellOrder.mutateAsync, utils]);

  /** Returns true when the trade belongs to this manual run and was updated. */
  const setTradeLevel = useCallback((tradeId: string, level: "takeProfitPrice" | "stopLossPrice", price: number | null) => {
    const update = (trade: NonNullable<EngineState["pending"]>) => {
      if (price !== null) {
        const takeProfit = level === "takeProfitPrice";
        const valid = trade.direction === "rise"
          ? takeProfit ? price > trade.entry : price < trade.entry
          : takeProfit ? price < trade.entry : price > trade.entry;
        if (!Number.isFinite(price) || !valid) return trade;
      }
      const next = { ...trade };
      if (price === null) delete next[level];
      else next[level] = price;
      return next;
    };
    const current = stateRef.current;
    let found = false;
    if (current.pending && (current.pending.id === tradeId || (!current.pending.id && `legacy-${current.pending.contractId ?? current.pending.entry}` === tradeId))) {
      if (current.pending?.contractId) closingContracts.current.delete(current.pending.contractId);
      current.pending = update(current.pending!);
      found = true;
    } else current.additionalPending = (current.additionalPending ?? []).map((trade) => {
      const positionId = trade.id ?? `legacy-${trade.contractId ?? trade.entry}`;
      if (positionId !== tradeId) return trade;
      found = true;
      if (trade.contractId) closingContracts.current.delete(trade.contractId);
      return update(trade);
    });
    if (!found) return false;
    stateRef.current = { ...current };
    setState({ ...current });
    return true;
  }, []);

  return { state, stats: engineStats(state), start, stop, reset, openManual, restore, setTradeLevel };
}
