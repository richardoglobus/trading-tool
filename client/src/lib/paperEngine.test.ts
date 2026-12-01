import { describe, expect, it } from "vitest";
import type { Tick } from "./indicators";
import {
  INITIAL_ENGINE,
  applyOutcome,
  openManualTrade,
  recoveryStake,
  resolveTrade,
  stepEngine,
  type EngineState,
  type PendingTrade,
  type TradeConfig,
} from "./paperEngine";

const CONFIG: TradeConfig = { stake: 1, payout: 90, duration: 5, stopLoss: 5, mode: "demo" };
const TICKS = Array.from({ length: 20 }, (_, i) => ({
  seq: i + 1,
  quote: 100 + (i % 2), // alternating so SMA5 > SMA20 at the end
  epoch: 1700000000 + i,
  precision: 2,
}));

function running(): EngineState {
  return { ...INITIAL_ENGINE, running: true };
}

function pending(direction: "rise" | "fall", entry: number, remaining: number, stake = 1, payout = 90): PendingTrade {
  return { direction, entry, remaining, stake, payout, resolution: "simulated" };
}

describe("resolveTrade", () => {
  it("wins rise when final is above entry", () => {
    expect(resolveTrade(pending("rise", 100, 0, 1, 90), 101)).toEqual({ outcome: "win", delta: 0.9 });
  });

  it("loses rise when final is below entry", () => {
    expect(resolveTrade(pending("rise", 100, 0, 1, 90), 99)).toEqual({ outcome: "loss", delta: -1 });
  });

  it("ties on equal price", () => {
    expect(resolveTrade(pending("fall", 100, 0, 2, 90), 100)).toEqual({ outcome: "tie", delta: 0 });
  });

  it("uses the trade's own stake for the payout", () => {
    expect(resolveTrade(pending("rise", 100, 0, 4, 90), 101)).toEqual({ outcome: "win", delta: 3.6 });
  });
});

describe("recoveryStake", () => {
  it("is the base stake with no losses", () => {
    expect(recoveryStake(0, 1, 90, 50)).toBe(1);
  });

  it("sizes up to recover losses plus one base profit", () => {
    // lost 3 so far; a win pays 0.9x stake → need stake s where 0.9s ≥ 3 + 0.9
    const stake = recoveryStake(-3, 1, 90, 50);
    expect(stake * 0.9).toBeGreaterThanOrEqual(3.9);
    expect(stake).toBeLessThanOrEqual(50);
  });

  it("never exceeds the cap", () => {
    expect(recoveryStake(-100, 1, 90, 50)).toBe(50);
  });
});

describe("recovery strategy in the engine", () => {
  const RECOVERY: TradeConfig = { ...CONFIG, strategy: "recovery", bankroll: 100, maxStake: 50 };
  const tick = TICKS[TICKS.length - 1];

  function afterOneLoss(): EngineState {
    const opened = stepEngine(running(), tick, TICKS, RECOVERY);
    return { ...opened, pending: null, losses: 1, net: -1, history: [] };
  }

  it("raises the next stake after a loss and updates the bankroll", () => {
    const next = stepEngine(afterOneLoss(), tick, TICKS, RECOVERY);
    expect(next.currentStake).toBeGreaterThan(1);
    expect(next.bankroll).toBe(100);
    expect(next.pending?.stake).toBe(next.currentStake);
  });

  it("stops when the bankroll cannot cover the next stake", () => {
    const broke = { ...afterOneLoss(), bankroll: 1.5 };
    const next = stepEngine(broke, tick, TICKS, RECOVERY);
    expect(next.running).toBe(false);
    expect(next.pending).toBeNull();
    expect(next.lastResult).toContain("Not enough balance");
  });

  it("marks the bankroll as depleted when it reaches zero", () => {
    const state = { ...running(), bankroll: 1, net: -1, losses: 1 };
    const next = applyOutcome(state, "loss", -1, RECOVERY, 95, 1700000100, "simulated:");
    expect(next.bankroll).toBe(0);
    expect(next.running).toBe(false);
    expect(next.lastResult).toContain("Bankroll depleted");
  });

  it("opens manual SELL/BUY trades and blocks a second position", () => {
    const manual = openManualTrade(running(), tick, "fall", CONFIG);
    expect(manual.pending?.direction).toBe("fall");
    expect(manual.pending?.origin).toBe("manual");
    expect(manual.running).toBe(true);
    expect(openManualTrade(manual, tick, "rise", CONFIG).lastResult).toContain("already open");
  });

  it("manual mode does not auto-open when autoTrade is false", () => {
    const manualCfg: TradeConfig = { ...CONFIG, autoTrade: false };
    const next = stepEngine(running(), tick, TICKS, manualCfg);
    expect(next.pending).toBeNull();
  });
});

describe("stepEngine — opening", () => {
  it("does nothing while not running", () => {
    const tick = TICKS[TICKS.length - 1];
    expect(stepEngine(INITIAL_ENGINE, tick, TICKS, CONFIG)).toBe(INITIAL_ENGINE);
  });

  it("opens a simulated trade on a directional signal", () => {
    const tick = TICKS[TICKS.length - 1];
    const next = stepEngine(running(), tick, TICKS, CONFIG);
    expect(next.pending).not.toBeNull();
    expect(next.pending?.resolution).toBe("simulated");
    expect(next.tradesOpened).toBe(1);
    expect(next.lastResult).toContain("simulation opened");
  });

  it("opens live trades marked as live and placing", () => {
    const tick = TICKS[TICKS.length - 1];
    const next = stepEngine(running(), tick, TICKS, { ...CONFIG, mode: "live" });
    expect(next.pending?.resolution).toBe("live");
    expect(next.pending?.placing).toBe(true);
    expect(next.lastResult).toContain("LIVE order");
  });

  it("stays flat when the averages agree", () => {
    const flat = TICKS.map((tick) => ({ ...tick, quote: 100 }));
    const tick = flat[flat.length - 1];
    const next = stepEngine(running(), tick, flat, CONFIG);
    expect(next.pending).toBeNull();
  });
});

describe("stepEngine — simulated resolution", () => {
  it("counts down without resolving", () => {
    const tick: Tick = { seq: 99, quote: 105, epoch: 1, precision: 2 };
    const next = stepEngine({ ...running(), pending: pending("rise", 100, 2), tradesOpened: 1 }, tick, TICKS, CONFIG);
    expect(next.pending?.remaining).toBe(1);
    expect(next.wins).toBe(0);
  });

  it("resolves a win after expiry and applies the payout", () => {
    const tick: Tick = { seq: 99, quote: 105, epoch: 1, precision: 2 };
    const next = stepEngine({ ...running(), pending: pending("rise", 100, 1), tradesOpened: 1 }, tick, TICKS, CONFIG);
    expect(next.pending).toBeNull();
    expect(next.wins).toBe(1);
    expect(next.net).toBeCloseTo(0.9);
    expect(next.running).toBe(true);
  });

  it("resolves a loss after expiry", () => {
    const tick: Tick = { seq: 99, quote: 95, epoch: 1, precision: 2 };
    const next = stepEngine({ ...running(), pending: pending("rise", 100, 1), tradesOpened: 1 }, tick, TICKS, CONFIG);
    expect(next.losses).toBe(1);
    expect(next.net).toBeCloseTo(-1);
  });

  it("stops at the stop limit", () => {
    const tick: Tick = { seq: 99, quote: 95, epoch: 1, precision: 2 };
    const next = stepEngine({ ...running(), pending: pending("rise", 100, 1), tradesOpened: 1 }, tick, TICKS, { ...CONFIG, stopLoss: 1 });
    expect(next.running).toBe(false);
    expect(next.lastResult).toContain("Stop limit reached");
  });

  it("ignores live pendings (resolved via API instead)", () => {
    const tick: Tick = { seq: 99, quote: 105, epoch: 1, precision: 2 };
    const state = { ...running(), pending: { direction: "rise" as const, entry: 100, remaining: 1, stake: 1, payout: 90, resolution: "live" as const } };
    const next = stepEngine(state, tick, TICKS, CONFIG);
    expect(next).toBe(state);
  });
});

describe("applyOutcome", () => {
  it("books a live outcome and stops on the loss limit", () => {
    const next = applyOutcome(running(), "loss", -1, { ...CONFIG, stopLoss: 1 }, 100, 1700000100, "LIVE contract settled:");
    expect(next.losses).toBe(1);
    expect(next.net).toBeCloseTo(-1);
    expect(next.running).toBe(false);
    expect(next.lastResult).toContain("LIVE contract settled:");
  });

  it("completes the trade plan at maxTrades", () => {
    const state = { ...running(), tradesOpened: 2 };
    const next = applyOutcome(state, "win", 0.9, { ...CONFIG, maxTrades: 2 }, 101, 1700000100);
    expect(next.running).toBe(false);
    expect(next.lastResult).toContain("Trade plan complete");
  });

  it("records closed trades in the history, newest first", () => {
    const state = { ...running(), pending: pending("rise", 100, 1), tradesOpened: 1 };
    const next = applyOutcome(state, "win", 0.9, CONFIG, 105, 1700000100);
    expect(next.history).toHaveLength(1);
    expect(next.history[0]).toMatchObject({ direction: "rise", entry: 100, final: 105, outcome: "win", delta: 0.9 });
  });
});
