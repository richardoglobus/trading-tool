import { describe, expect, it } from "vitest";
import { analyze, buildZones, averageTrueRange, findSwings, nearestZones, type OHLC } from "./analysis";

/** Straight lines between the given prices, `steps` candles per leg. */
function fromPath(points: number[], steps = 5): OHLC[] {
  const closes: number[] = [points[0]];
  for (let p = 1; p < points.length; p += 1) {
    for (let s = 1; s <= steps; s += 1) closes.push(points[p - 1] + ((points[p] - points[p - 1]) * s) / steps);
  }
  return closes.map((close, i) => ({ t: 1000 + i * 900, open: close, high: close + 0.2, low: close - 0.2, close }));
}

describe("findSwings", () => {
  it("labels an uptrend as HH and HL", () => {
    const swings = findSwings(fromPath([100, 110, 105, 120, 112, 130, 121]), 3);
    expect(swings.filter((s) => s.kind === "high").map((s) => s.label)).toEqual(["H", "HH", "HH"]);
    expect(swings.filter((s) => s.kind === "low").map((s) => s.label)).toEqual(["L", "HL"]);
  });

  it("labels a downtrend as LH and LL", () => {
    const swings = findSwings(fromPath([130, 120, 125, 110, 116, 100, 108]), 3);
    expect(swings.filter((s) => s.kind === "high").map((s) => s.label)).toEqual(["H", "LH"]);
    expect(swings.filter((s) => s.kind === "low").map((s) => s.label)).toEqual(["L", "LL", "LL"]);
  });

  it("never labels the newest candles (not yet confirmed)", () => {
    const candles = fromPath([100, 110, 105, 120]);
    const swings = findSwings(candles, 3);
    expect(Math.max(...swings.map((s) => s.index))).toBeLessThan(candles.length - 3);
  });

  it("counts a flat double top only once", () => {
    const candles = fromPath([100, 110, 100]);
    candles[5] = { ...candles[5], high: 110.2 };
    candles[6] = { ...candles[6], high: 110.2 };
    expect(findSwings(candles, 3).filter((s) => s.kind === "high")).toHaveLength(1);
  });
});

describe("zones", () => {
  const path = [100, 120, 105, 120.3, 104, 119.8, 106, 118, 107];
  const candles = fromPath(path);

  it("merges nearby highs into one resistance zone with several touches", () => {
    const swings = findSwings(candles, 3);
    const zones = buildZones(swings, candles, averageTrueRange(candles));
    const resistance = zones.filter((z) => z.kind === "resistance").sort((a, b) => b.touches - a.touches)[0];
    expect(resistance.touches).toBeGreaterThanOrEqual(3);
    expect(resistance.top).toBeGreaterThan(120);
    expect(resistance.bottom).toBeLessThan(120.5);
  });

  it("keeps zones thin even with a single swing", () => {
    const swings = findSwings(candles, 3);
    const zones = buildZones(swings, candles, averageTrueRange(candles));
    for (const z of zones) expect(z.top).toBeGreaterThan(z.bottom);
  });

  it("picks resistance above and support below the price", () => {
    const swings = findSwings(candles, 3);
    const zones = buildZones(swings, candles, averageTrueRange(candles));
    const { resistance, support } = nearestZones(zones, 112);
    expect(resistance!.bottom).toBeGreaterThan(112);
    expect(support!.top).toBeLessThan(112);
  });
});

describe("analyze", () => {
  it("asks for more candles when the series is too short", () => {
    const result = analyze(fromPath([100, 101]).slice(0, 5), undefined, 2);
    expect(result.headline).toMatch(/Gathering/);
    expect(result.plan).toBe("wait");
  });

  it("reports an uptrend with the last HL as key level", () => {
    const result = analyze(fromPath([100, 110, 105, 120, 112, 130, 124, 131]), undefined, 2);
    expect(result.trend).toBe("up");
    expect(result.keyLevel?.label).toBe("HL");
    expect(result.keyLevel!.price).toBeLessThan(125);
  });

  it("reports a downtrend with the last LH as key level", () => {
    const result = analyze(fromPath([130, 120, 125, 110, 116, 100, 108, 99]), undefined, 2);
    expect(result.trend).toBe("down");
    expect(result.keyLevel?.label).toBe("LH");
  });

  it("says wait while price sits between the zones", () => {
    const result = analyze(fromPath([100, 120, 105, 120.3, 104, 119.8, 106, 118, 112]), undefined, 2);
    expect(result.plan).toBe("wait");
    expect(result.detail).toMatch(/No trade here/);
  });

  it("allows sells only at resistance and buys only at support", () => {
    const atTop = analyze(fromPath([100, 120, 105, 120.3, 104, 119.8, 106, 118, 107, 119.9]), undefined, 2);
    expect(atTop.plan).toBe("at-resistance");
    expect(atTop.detail).toMatch(/CLOSES below/);

    const atBottom = analyze(fromPath([120, 100, 115, 99.8, 116, 100.2, 114, 102, 113, 100.1]), undefined, 2);
    expect(atBottom.plan).toBe("at-support");
    expect(atBottom.detail).toMatch(/CLOSES above/);
  });

  it("uses a higher-timeframe series for zones when given", () => {
    const small = fromPath([100, 110, 105, 112, 106, 111, 107]);
    const higher = fromPath([90, 150, 100, 150.2, 99, 149.9, 101, 150, 100]);
    const result = analyze(small, higher, 2);
    expect(result.zones.some((z) => z.top > 140)).toBe(true);
  });
});
