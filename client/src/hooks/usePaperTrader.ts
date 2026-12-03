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
  const placingContract = useRef<string | null>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const placeOrder = trpc.deriv.placeRiseFall.useMutation();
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
      if (next.pending?.resolution === "live") {
        next.pending = {
          ...next.pending,
          accountId: currentConfig.accountId,
          accountIsDemo: currentConfig.accountIsDemo,
          accountBalance: currentConfig.accountBalance,
          symbol: currentConfig.symbol,
          placing: true,
        };
      }
      stateRef.current = next;
      setState({ ...next });
    },
    [ticks],
  );

  // Submit both manual entries and auto-signal entries through the same path.
  useEffect(() => {
    const pending = state.pending;
    if (pending?.resolution !== "live" || pending.contractId || !pending.placing) return;
    const configNow = configRef.current;
    const requestKey = `${pending.accountId ?? ""}:${state.tradesOpened}:${pending.entry}:${pending.direction}`;
    if (placingContract.current === requestKey) return;
    placingContract.current = requestKey;
    const reject = (message: string) => {
      const latest = stateRef.current;
      if (latest.pending?.entry !== pending.entry || latest.pending.direction !== pending.direction) return;
      stateRef.current = { ...latest, pending: null, running: false, tradesOpened: Math.max(0, latest.tradesOpened - 1), lastResult: message };
      setState({ ...stateRef.current });
    };
    if (pending.stake < 0.35 || pending.stake > 50) {
      reject("Deriv contracts require a stake from $0.35 to $50. Adjust the stake before trading.");
      placingContract.current = null;
      return;
    }
    if (configNow.duration > 10) {
      reject("Deriv contracts support up to 10 ticks. Shorten the expiry before trading.");
      placingContract.current = null;
      return;
    }
    if (typeof pending.accountBalance === "number" && pending.stake > pending.accountBalance) {
      reject(`Not enough selected Deriv balance — $${pending.accountBalance.toFixed(2)} available.`);
      placingContract.current = null;
      return;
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
      if (latest.pending?.entry !== pending.entry || latest.pending.direction !== pending.direction) return;
      stateRef.current = { ...latest, pending: { ...latest.pending, contractId: order.contractId, placing: false }, lastResult: `Deriv contract #${order.contractId} opened on the selected account.` };
      setState({ ...stateRef.current });
    }).catch((error: unknown) => {
      const latest = stateRef.current;
      if (latest.pending?.entry !== pending.entry || latest.pending.direction !== pending.direction) return;
      stateRef.current = {
        ...latest,
        pending: null,
        running: false,
        tradesOpened: Math.max(0, latest.tradesOpened - 1),
        lastResult: `Deriv order failed: ${error instanceof Error ? error.message : "unknown error"}.`,
      };
      setState({ ...stateRef.current });
    }).finally(() => {
      placingContract.current = null;
    });
  }, [state.pending, state.tradesOpened, placeOrder.mutateAsync, utils]);

  // Deriv owns the settlement for account-routed trades, including Deriv Demo.
  useEffect(() => {
    const interval = setInterval(() => {
      const pending = stateRef.current.pending;
      if (pending?.resolution !== "live" || !pending.contractId) return;
      const contractId = pending.contractId;
      void utils.deriv.contractStatus.fetch({ contractId, accountId: pending.accountId }).then((result) => {
        const latest = stateRef.current;
        if (!result.sold || result.profit === null || latest.pending?.contractId !== contractId) return;
        void utils.deriv.status.invalidate();
        stateRef.current = applyOutcome(
          latest,
          result.profit > 0 ? "win" : result.profit < 0 ? "loss" : "tie",
          result.profit,
          configRef.current,
          latest.pending.entry,
          Math.floor(Date.now() / 1000),
          "Deriv contract settled:",
        );
        setState({ ...stateRef.current });
      }).catch(() => {
        // Retry transient status errors on the next poll.
      });
    }, 2000);
    return () => clearInterval(interval);
  }, [utils]);

  return { state, stats: engineStats(state), start, stop, reset, openManual, restore };
}
