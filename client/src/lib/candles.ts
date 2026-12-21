/**
 * MT5-style candle aggregation from the live tick stream.
 * Ticks are grouped into time buckets; each bucket becomes one OHLC candle.
 */

import type { Tick } from "./indicators";

export type Candle = {
  /** Bucket start (unix seconds). */
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  ticks: number;
};

export const TIMEFRAMES = [
  { seconds: 10, label: "S10", history: false },
  { seconds: 30, label: "S30", history: false },
  { seconds: 60, label: "M1", history: true },
  { seconds: 300, label: "M5", history: true },
  { seconds: 900, label: "M15", history: true },
  { seconds: 1800, label: "M30", history: true },
  { seconds: 3600, label: "H1", history: true },
  { seconds: 14400, label: "H4", history: true },
  { seconds: 86400, label: "D1", history: true },
] as const;

export type TimeframeSeconds = (typeof TIMEFRAMES)[number]["seconds"];

export function buildCandles(ticks: Tick[], bucketSeconds: number): Candle[] {
  if (ticks.length === 0) return [];
  const buckets = new Map<number, Candle>();
  for (const tick of ticks) {
    const bucket = Math.floor(tick.epoch / bucketSeconds) * bucketSeconds;
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, {
        t: bucket,
        open: tick.quote,
        high: tick.quote,
        low: tick.quote,
        close: tick.quote,
        ticks: 1,
      });
    } else {
      existing.high = Math.max(existing.high, tick.quote);
      existing.low = Math.min(existing.low, tick.quote);
      existing.close = tick.quote;
      existing.ticks += 1;
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}

/** SMA over candle closes, aligned per candle (null until enough history). */
export function smaOverCandles(candles: Candle[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

export function mergeHistory(
  history: { epoch: number; open: number; high: number; low: number; close: number }[],
  live: Candle[],
): Candle[] {
  const byBucket = new Map<number, Candle>();
  for (const candle of history) {
    byBucket.set(candle.epoch, { ...candle, t: candle.epoch, ticks: 0 });
  }
  for (const candle of live) {
    byBucket.set(candle.t, candle); // live ticks always win
  }
  return [...byBucket.values()].sort((a, b) => a.t - b.t);
}

export function formatCandleTime(epoch: number, bucketSeconds: number): string {
  const date = new Date(epoch * 1000);
  if (bucketSeconds >= 86400) return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (bucketSeconds < 60) return `${hh}:${mm}:${String(date.getSeconds()).padStart(2, "0")}`;
  return `${hh}:${mm}`;
}
