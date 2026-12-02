import { useCallback, useEffect, useRef, useState } from "react";
import type { Direction, Tick } from "@/lib/indicators";
import {
  INITIAL_ENGINE,
  engineStats,
  openManualTrade,
  stepEngine,
  type EngineState,
  type TradeConfig,
} from "@/lib/paperEngine";

const STORAGE_KEY = "tickwise.paper.v1";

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
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 20) : [],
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
export function usePaperTrader(ticks: Tick[], config: TradeConfig) {
  const [state, setState] = useState<EngineState>(loadSavedState);
  const stateRef = useRef(state);
  const processedSeq = useRef(0);
  const configRef = useRef(config);
  configRef.current = config;

  // Persist every state change (open trades are not saved — they void on refresh).
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...state, running: false, pending: null }),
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
    setState({ ...stateRef.current });
  }, [ticks]);

  const start = useCallback(() => {
    processedSeq.current = Math.max(processedSeq.current, ticks[ticks.length - 1]?.seq ?? 0);
    stateRef.current = {
      ...stateRef.current,
      running: true,
      pending: null,
      lastResult: "Auto signals active. Waiting for an SMA 5/20 signal.",
    };
    setState({ ...stateRef.current });
  }, [ticks]);

  const stop = useCallback(() => {
    processedSeq.current = Math.max(processedSeq.current, ticks[ticks.length - 1]?.seq ?? 0);
    stateRef.current = {
      ...stateRef.current,
      running: false,
      pending: null,
      lastResult: "Auto signals stopped. Manual SELL/BUY stays available.",
    };
    setState({ ...stateRef.current });
  }, [ticks]);

  const reset = useCallback(() => {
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
    const restored = { ...saved, running: false, pending: null };
    stateRef.current = restored;
    setState(restored);
  }, []);

  /** MT5-style manual SELL (fall) / BUY (rise) at the current price. */
  const openManual = useCallback(
    (direction: Exclude<Direction, "flat">) => {
      const tick = ticks[ticks.length - 1];
      if (!tick) return;
      stateRef.current = openManualTrade(stateRef.current, tick, direction, configRef.current);
      setState({ ...stateRef.current });
    },
    [ticks],
  );

  return { state, stats: engineStats(state), start, stop, reset, openManual, restore };
}
