/**
 * Pure indicator / math helpers. No React, no network — easy to unit-test.
 * A "tick" is one price update from the Deriv public feed.
 */

export type Tick = {
  seq: number;
  quote: number;
  epoch: number;
  precision: number;
};

export type Direction = "rise" | "fall" | "flat";

/** Simple moving average over the last `period` values. Returns null until enough data. */
export function sma(values: number[], period: number): number | null {
  if (period < 1 || values.length < period) return null;
  const window = values.slice(-period);
  return window.reduce((sum, value) => sum + value, 0) / period;
}

/** SMA computed directly from ticks (ignores malformed quotes). */
export function smaFromTicks(ticks: Tick[], period: number): number | null {
  return sma(
    ticks.filter((tick) => Number.isFinite(tick.quote)).map((tick) => tick.quote),
    period,
  );
}

/** Fast/slow SMA crossover signal — an indicator of recent movement, NOT a prediction. */
export function crossoverDirection(
  ticks: Tick[],
  fastPeriod = 5,
  slowPeriod = 20,
): Direction {
  const fast = smaFromTicks(ticks, fastPeriod);
  const slow = smaFromTicks(ticks, slowPeriod);
  if (fast === null || slow === null) return "flat";
  if (fast > slow) return "rise";
  if (fast < slow) return "fall";
  return "flat";
}

/** Last decimal digit of a quote (e.g. 4532.17 -> 7), respecting the feed precision. */
export function lastDigit(tick: Pick<Tick, "quote" | "precision">): number {
  const scaled = Math.round(tick.quote * 10 ** Math.max(0, Math.min(6, tick.precision)));
  return Math.abs(scaled) % 10;
}

/** Count of each last digit 0-9 over the given ticks. */
export function digitCounts(ticks: Tick[]): number[] {
  const counts = Array.from({ length: 10 }, () => 0);
  for (const tick of ticks) counts[lastDigit(tick)] += 1;
  return counts;
}

/** Even vs odd last-digit counts over the given ticks. */
export function evenOdd(ticks: Tick[]): { even: number; odd: number } {
  let even = 0;
  for (const tick of ticks) {
    if (lastDigit(tick) % 2 === 0) even += 1;
  }
  return { even, odd: ticks.length - even };
}

export function formatPrice(
  value: number | null | undefined,
  precision = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function formatTime(epoch: number | undefined): string {
  if (!epoch) return "—";
  return new Date(epoch * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
