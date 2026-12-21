import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { Tick } from "@/lib/indicators";
import { derivDurationUnit } from "@shared/trading";
import {
  INITIAL_ENGINE,
  applyOutcome,
  engineStats,
  stepEngine,
  type EngineState,
  type PendingTrade,
  type TradeMode,
} from "@/lib/paperEngine";

export type BotConfig = {
  id: string;
  name: string;
  market: string;
  stake: number;
  payout: number;
  duration: number;
  stopLoss: number;
  maxTrades: number;
  /** Stake plan: fixed SMA-cross stakes, or recovery sizing after losses. */
  strategy: "sma-cross" | "recovery";
  /** Hypothetical demo bankroll the bot must not exceed. */
  bankroll: number;
};

const STORAGE_KEY = "tickwise.bots.v1";
const ACCOUNT_KEY = "tickwise.derivAccount.v1";
const BOUNDARIES = {
  stake: [0.35, 50] as const,
  payout: [1, 100] as const,
  duration: [1, 10] as const,
  stopLoss: [1, 100000] as const,
  maxTrades: [1, 200] as const,
};

function clamp(value: number, [min, max]: readonly [number, number]) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function loadSaved(): { bots: BotConfig[]; states: Record<string, EngineState> } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { bots: [], states: {} };
    const parsed = JSON.parse(raw) as { bots?: BotConfig[]; states?: Record<string, EngineState> };
    return {
      bots: Array.isArray(parsed.bots)
        ? parsed.bots.map((bot) => ({
            ...bot,
            strategy: bot.strategy === "recovery" ? "recovery" as const : "sma-cross" as const,
            bankroll: Number.isFinite(bot.bankroll) && bot.bankroll > 0 ? bot.bankroll : 100,
          }))
        : [],
      states: parsed.states && typeof parsed.states === "object"
        ? Object.fromEntries(Object.entries(parsed.states).map(([id, state]) => [
            id,
            {
              ...state,
              running: false,
              pending: state.pending?.resolution === "live" && typeof state.pending.contractId === "number"
                ? state.pending
                : null,
            },
          ]))
        : {},
    };
  } catch {
    return { bots: [], states: {} };
  }
}

/**
 * Trading bots. Each bot watches one market from the scanner feed and
 * automatically opens trades on the 5/20 SMA rule.
 *
 * Two modes:
 * - "demo" (default): trades are simulated against the tick stream only.
 * - "live": a real Deriv Rise/Fall contract is placed through the server
 *   (admin-only API). The server holds the API token and hard-caps stake
 *   and expiry; the browser never sees it. Outcomes come from the real
 *   contract settlement, not the simulator.
 *
 * Bot definitions and results persist in this browser (localStorage).
 * Live mode is deliberately NOT persisted: after a refresh the app always
 * returns to demo mode.
 */
export function useBots(ticksBySymbol: Record<string, Tick[]>) {
  const saved = useRef(loadSaved());
  const [bots, setBots] = useState<BotConfig[]>(saved.current.bots);
  const [states, setStates] = useState<Record<string, EngineState>>(saved.current.states);
  const [mode, setMode] = useState<TradeMode>("demo");
  const [accountId, setAccountId] = useState<string>(() => {
    try { return localStorage.getItem(ACCOUNT_KEY) ?? ""; } catch { return ""; }
  });
  const botsRef = useRef(bots);
  const statesRef = useRef(states);
  const modeRef = useRef(mode);
  botsRef.current = bots;
  statesRef.current = states;
  modeRef.current = mode;
  const processed = useRef<Record<string, number>>({});
  const placing = useRef<Set<string>>(new Set());
  const closingContracts = useRef<Set<number>>(new Set());

  const derivStatus = trpc.deriv.status.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });

  const placeOrder = trpc.deriv.placeRiseFall.useMutation();
  const sellOrder = trpc.deriv.sellContract.useMutation();
  const utils = trpc.useUtils();

  const persist = useCallback(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ bots: botsRef.current, states: statesRef.current }),
      );
    } catch {
      // Storage full/unavailable: keep working in memory.
    }
  }, []);

  const commit = useCallback(
    (id: string, next: EngineState) => {
      statesRef.current = { ...statesRef.current, [id]: next };
      setStates(statesRef.current);
      persist();
    },
    [persist],
  );

  /** The Deriv account the bots trade in live mode (PAT accounts). */
  const accounts = derivStatus.data?.accounts ?? [];
  const selectAccount = useCallback((id: string) => {
    if (id !== accountId) setMode("demo");
    setAccountId(id);
    try {
      if (id) localStorage.setItem(ACCOUNT_KEY, id);
      else localStorage.removeItem(ACCOUNT_KEY);
    } catch {}
    void derivStatus.refetch();
  }, [derivStatus.refetch, accountId]);
  const paperSelected = accountId === "paper";
  const selectedAccount = paperSelected ? null : accounts.find((account) => account.id === accountId)
    ?? (!accountId || accounts.length === 1
      ? accounts.find((account) => account.id === derivStatus.data?.selectedAccountId)
        ?? accounts.find((account) => account.isDemo)
        ?? accounts[0]
      : null)
    ?? null;
  const activeAccountId = selectedAccount?.id ?? (accountId && accountId !== "paper" ? accountId : undefined);
  const liveBalance = selectedAccount?.balance ?? derivStatus.data?.balance ?? null;
  const accountSelectionUnavailable = Boolean(accountId && accountId !== "paper" && !selectedAccount);
  // A selected Deriv Demo account is a real API destination but uses Deriv's
  // virtual funds, so it does not need the typed REAL trading confirmation.
  const apiTradingReady = Boolean(
    derivStatus.data?.authorized &&
    !accountSelectionUnavailable &&
    !paperSelected &&
    (selectedAccount?.isDemo || (mode === "live" && (!selectedAccount || !selectedAccount.isDemo))),
  );
  // Keep the UI's requested mode separate from the API execution mode. The
  // latter may be Deriv Demo while the visible mode remains DEMO.
  const effectiveMode: TradeMode = mode === "live" && derivStatus.data?.authorized && !accountSelectionUnavailable && !paperSelected ? "live" : "demo";
  const executionMode: TradeMode = apiTradingReady ? "live" : "demo";

  // Drive every enabled bot from the scanner feed.
  useEffect(() => {
    if (accountId && accountId !== "paper" && !selectedAccount) return;
    let changed = false;
    for (const bot of botsRef.current) {
      const ticks = ticksBySymbol[bot.market];
      if (!ticks?.length) continue;
      const current = statesRef.current[bot.id] ?? INITIAL_ENGINE;

      if (!current.running) {
        const latest = ticks[ticks.length - 1]?.seq ?? 0;
        processed.current[bot.id] = Math.max(processed.current[bot.id] ?? 0, latest);
        continue;
      }

      let state = current;
      for (const tick of ticks) {
        if (tick.seq <= (processed.current[bot.id] ?? 0)) continue;
        processed.current[bot.id] = tick.seq;
        const index = ticks.findIndex((candidate) => candidate.seq === tick.seq);
        state = stepEngine(
          state,
          tick,
          ticks.slice(0, index + 1),
          {
            stake: bot.stake,
            payout: bot.payout,
            duration: bot.duration,
            stopLoss: bot.stopLoss,
            maxTrades: bot.maxTrades,
            mode: executionMode,
            strategy: bot.strategy,
            bankroll: bot.bankroll,
            maxStake: 50,
          },
        );
        changed = true;
      }

      // A live order needs the server to place it before it can resolve.
      const pending = state.pending;
      if (
        pending &&
        pending.resolution === "live" &&
        !pending.contractId &&
        !pending.placing &&
        !placing.current.has(bot.id)
      ) {
        placing.current.add(bot.id);
        state = {
          ...state,
          pending: {
            ...pending,
            accountId: activeAccountId,
            accountIsDemo: selectedAccount?.isDemo ?? false,
            accountBalance: liveBalance,
            symbol: bot.market,
            placing: true,
          },
        };
        changed = true;
        // LIVE balance guard: never place an order bigger than the real account balance.
        const accountBalance = pending.accountBalance !== undefined ? pending.accountBalance : liveBalance;
        if (typeof accountBalance === "number" && pending.stake > accountBalance) {
          placing.current.delete(bot.id);
          statesRef.current = {
            ...statesRef.current,
            [bot.id]: {
              ...state,
              pending: null,
              running: false,
              lastResult: `Not enough selected Deriv account balance — $${accountBalance.toFixed(2)} available, this trade needs $${pending.stake.toFixed(2)}. Bot stopped.`,
            },
          };
          setStates(statesRef.current);
          persist();
          continue;
        }
        placeOrder
          .mutateAsync({
            symbol: pending.symbol ?? bot.market,
            direction: pending.direction,
            stake: pending.stake,
            durationTicks: pending.remaining,
            durationUnit: derivDurationUnit(pending.symbol ?? bot.market),
            accountId: activeAccountId || undefined,
          })
          .then((order) => {
            void utils.deriv.status.invalidate();
            const latestState = statesRef.current[bot.id];
            if (latestState?.pending?.resolution === "live" && !latestState.pending.contractId) {
              commit(bot.id, {
                ...latestState,
                pending: { ...latestState.pending, contractId: order.contractId, placing: false },
              });
            }
          })
          .catch((error: unknown) => {
            const latestState = statesRef.current[bot.id];
            if (latestState?.running) {
              commit(bot.id, {
                ...latestState,
                pending: null,
                lastResult: `Live order failed: ${error instanceof Error ? error.message : "unknown error"}. Bot keeps running in demo rules; check the server settings.`,
              });
            }
          })
          .finally(() => {
            placing.current.delete(bot.id);
          });
      }

      statesRef.current = { ...statesRef.current, [bot.id]: state };
    }
    if (changed) {
      setStates(statesRef.current);
      persist();
    }
  }, [ticksBySymbol, accountId, selectedAccount, executionMode, activeAccountId, liveBalance, commit, persist, placeOrder, utils]);

  // A chart TP/SL on a live bot contract asks the server to close it at market.
  // If Deriv rejects the early close, normal fixed-expiry settlement still runs.
  useEffect(() => {
    for (const bot of botsRef.current) {
      const state = statesRef.current[bot.id];
      const position = state?.pending;
      if (!position || position.resolution !== "live" || !position.contractId) continue;
      if (position.takeProfitPrice === undefined && position.stopLossPrice === undefined) continue;
      const ticks = ticksBySymbol[position.symbol ?? bot.market];
      const tick = ticks?.[ticks.length - 1];
      if (!tick) continue;
      const takeProfitHit = position.takeProfitPrice !== undefined
        && (position.direction === "rise" ? tick.quote >= position.takeProfitPrice : tick.quote <= position.takeProfitPrice);
      const stopLossHit = position.stopLossPrice !== undefined
        && (position.direction === "rise" ? tick.quote <= position.stopLossPrice : tick.quote >= position.stopLossPrice);
      const contractId = position.contractId;
      if ((!takeProfitHit && !stopLossHit) || closingContracts.current.has(contractId)) continue;
      closingContracts.current.add(contractId);
      void sellOrder.mutateAsync({ contractId, accountId: position.accountId ?? activeAccountId }).then((result) => {
        const latestState = statesRef.current[bot.id];
        if (latestState?.pending?.contractId !== contractId) return;
        if (result.profit === null) {
          commit(bot.id, { ...latestState, lastResult: `${takeProfitHit ? "Take profit" : "Stop loss"} reached. Deriv closed the contract; waiting for its final result.` });
          return;
        }
        void utils.deriv.status.invalidate();
        commit(
          bot.id,
          applyOutcome(
            latestState,
            result.profit > 0 ? "win" : result.profit < 0 ? "loss" : "tie",
            result.profit,
            { stake: bot.stake, payout: bot.payout, duration: bot.duration, stopLoss: bot.stopLoss, maxTrades: bot.maxTrades },
            tick.quote,
            Math.floor(Date.now() / 1000),
            `${takeProfitHit ? "Take profit" : "Stop loss"} closed contract:`,
            latestState.pending,
          ),
        );
      }).catch((error: unknown) => {
        const latestState = statesRef.current[bot.id];
        if (latestState?.pending?.contractId !== contractId) return;
        commit(bot.id, { ...latestState, lastResult: `Deriv could not close at the chart level: ${error instanceof Error ? error.message : "contract not sellable"}. It will settle at expiry.` });
      });
    }
  }, [ticksBySymbol, commit, sellOrder.mutateAsync, utils, activeAccountId]);

  // Poll the server for live-contract outcomes and book them into the engine.
  useEffect(() => {
    if (!derivStatus.data?.authorized) return;
    const interval = setInterval(() => {
      for (const bot of botsRef.current) {
        const state = statesRef.current[bot.id];
        const contractId = state?.pending?.contractId;
        if (!contractId) continue;
        utils.deriv.contractStatus
          .fetch({ contractId, accountId: state?.pending?.accountId ?? activeAccountId })
          .then((result) => {
            if (!result.sold || result.profit === null) return;
            const latestState = statesRef.current[bot.id];
            if (latestState?.pending?.contractId !== contractId) return;
            void utils.deriv.status.invalidate();
            commit(
              bot.id,
              applyOutcome(
                latestState,
                result.profit > 0 ? "win" : result.profit < 0 ? "loss" : "tie",
                result.profit,
                { stake: bot.stake, payout: bot.payout, duration: bot.duration, stopLoss: bot.stopLoss, maxTrades: bot.maxTrades },
                latestState.pending.entry,
                Math.floor(Date.now() / 1000),
                "LIVE contract settled:",
              ),
            );
          })
          .catch(() => {
            // Transient network/API error: try again on the next tick.
          });
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [derivStatus.data?.authorized, activeAccountId, utils, commit]);

  const addBot = useCallback(
    (market: string) => {
      const bot: BotConfig = {
        id: `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        name: `Bot ${botsRef.current.length + 1}`,
        market,
        stake: 1,
        payout: 90,
        duration: 5,
        stopLoss: 5,
        maxTrades: 20,
        strategy: "sma-cross",
        bankroll: 100,
      };
      botsRef.current = [...botsRef.current, bot];
      setBots(botsRef.current);
      commit(bot.id, { ...INITIAL_ENGINE, lastResult: "Created. Press start to begin paper trading." });
    },
    [commit],
  );

  const removeBot = useCallback(
    (id: string) => {
      botsRef.current = botsRef.current.filter((bot) => bot.id !== id);
      setBots(botsRef.current);
      const { [id]: _removed, ...rest } = statesRef.current;
      statesRef.current = rest;
      setStates(rest);
      persist();
    },
    [persist],
  );

  const startBot = useCallback(
    (id: string) => {
      const live = apiTradingReady;
      const target = selectedAccount?.isDemo ? "Deriv Demo" : "LIVE mode";
      const next = { ...(statesRef.current[id] ?? INITIAL_ENGINE), running: true, wins: 0, losses: 0, ties: 0, net: 0, tradesOpened: 0, pending: null, lastResult: live ? `Started on ${target}. Deriv contracts will be placed.` : "Started. Waiting for an SMA 5/20 signal." };
      commit(id, next);
    },
    [commit, apiTradingReady, selectedAccount],
  );

  const stopBot = useCallback(
    (id: string) => {
      const current = statesRef.current[id];
      if (!current) return;
      commit(id, { ...current, running: false, pending: null, lastResult: "Stopped by operator." });
    },
    [commit],
  );

  const resetBot = useCallback(
    (id: string) => {
      commit(id, { ...INITIAL_ENGINE, lastResult: "Reset. Results cleared." });
    },
    [commit],
  );

  const updateBot = useCallback(
    (id: string, patch: Partial<Omit<BotConfig, "id">>) => {
      botsRef.current = botsRef.current.map((bot) => {
        if (bot.id !== id) return bot;
        const merged = { ...bot, ...patch };
        merged.stake = clamp(merged.stake, BOUNDARIES.stake);
        merged.payout = clamp(merged.payout, BOUNDARIES.payout);
        merged.duration = clamp(merged.duration, BOUNDARIES.duration);
        merged.stopLoss = clamp(merged.stopLoss, BOUNDARIES.stopLoss);
        merged.maxTrades = clamp(merged.maxTrades, BOUNDARIES.maxTrades);
        merged.bankroll = clamp(merged.bankroll, [1, 100000]);
        merged.strategy = merged.strategy === "recovery" ? "recovery" : "sma-cross";
        return merged;
      });
      setBots(botsRef.current);
      persist();
    },
    [persist],
  );

  /** Update a TP/SL level on any open bot trade. Returns true when a bot owns the trade. */
  const setTradeLevel = useCallback(
    (tradeId: string, level: "takeProfitPrice" | "stopLossPrice", price: number | null) => {
      const matches = (trade: PendingTrade | null | undefined) => Boolean(trade) && (
        trade!.id === tradeId || (!trade!.id && `legacy-${trade!.contractId ?? trade!.entry}` === tradeId)
      );
      const update = (trade: PendingTrade) => {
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
      for (const bot of botsRef.current) {
        const state = statesRef.current[bot.id];
        if (!state) continue;
        if (matches(state.pending)) {
          if (state.pending?.contractId) closingContracts.current.delete(state.pending.contractId);
          commit(bot.id, { ...state, pending: update(state.pending!) });
          return true;
        }
        const extras = state.additionalPending ?? [];
        if (extras.some(matches)) {
          commit(bot.id, {
            ...state,
            additionalPending: extras.map((trade) => {
              if (!matches(trade)) return trade;
              if (trade.contractId) closingContracts.current.delete(trade.contractId);
              return update(trade);
            }),
          });
          return true;
        }
      }
      return false;
    },
    [commit],
  );

  const restoreWorkspace = useCallback((savedBots: BotConfig[], savedStates: Record<string, EngineState>) => {
    const safeStates = Object.fromEntries(Object.entries(savedStates).map(([id, state]) => [id, {
      ...state,
      running: false,
      pending: null,
    }]));
    botsRef.current = savedBots;
    statesRef.current = safeStates;
    setBots(savedBots);
    setStates(safeStates);
    persist();
  }, [persist]);

  const totals = bots.reduce(
    (acc, bot) => {
      const state = states[bot.id];
      if (!state) return acc;
      acc.net += state.net;
      acc.wins += state.wins;
      acc.losses += state.losses;
      acc.ties += state.ties;
      acc.trades += engineStats(state).tradeCount;
      return acc;
    },
    { net: 0, wins: 0, losses: 0, ties: 0, trades: 0 },
  );

  return {
    bots,
    states,
    totals,
    mode: effectiveMode,
    requestedMode: mode,
    setMode,
    derivAccounts: accounts,
    selectedAccount,
    requestedAccountId: accountId,
    paperSelected,
    accountSelectionUnavailable,
    selectAccount,
    derivStatus: derivStatus.data ?? null,
    derivStatusLoading: derivStatus.isLoading,
    addBot,
    removeBot,
    startBot,
    stopBot,
    resetBot,
    updateBot,
    setTradeLevel,
    restoreWorkspace,
  };
}
