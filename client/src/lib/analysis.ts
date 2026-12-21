/**
 * Automatic chart analysis for Tickwise (education only, not financial advice).
 *
 * Mirrors the manual routine from the trading lessons:
 *  1. Find swing highs / swing lows (fractal pivots).
 *  2. Label them HH / LH (highs) and HL / LL (lows).
 *  3. Cluster swing points into support / resistance ZONES (thin bands).
 *  4. Name the trend and the KEY level whose break is the first warning.
 *  5. Say what the plan allows right now: wait, look for sells, or look for buys.
 *
 * Swings are only confirmed `strength` candles after they form, so past labels
 * never repaint; the newest `strength` candles simply cannot be swings yet.
 */

export type OHLC = { t: number; open: number; high: number; low: number; close: number };

export type SwingKind = "high" | "low";
export type SwingLabel = "HH" | "LH" | "HL" | "LL" | "H" | "L";

export type Swing = {
  index: number;
  t: number;
  price: number;
  kind: SwingKind;
  label: SwingLabel;
};

export type Zone = {
  kind: "resistance" | "support";
  top: number;
  bottom: number;
  touches: number;
  /** Index (in the source series) of the earliest swing in the cluster. */
  firstIndex: number;
  firstT: number;
};

export type Trend = "up" | "down" | "range";

export type KeyLevel = {
  /** "HL" in an uptrend (break below = warning), "LH" in a downtrend. */
  label: "HL" | "LH";
  price: number;
  index: number;
  t: number;
};

export type PlanState = "wait" | "at-resistance" | "at-support";

export type Analysis = {
  swings: Swing[];
  zones: Zone[];
  trend: Trend;
  keyLevel: KeyLevel | null;
  /** Nearest swing low/high used for the M15-style "close beyond" confirmation. */
  confirmLow: number | null;
  confirmHigh: number | null;
  lastClose: number | null;
  plan: PlanState;
  headline: string;
  detail: string;
};

export type AnalysisOptions = {
  /** Candles on each side that must be lower/higher than the pivot. */
  strength?: number;
};

export function averageTrueRange(candles: OHLC[], period = 14): number {
  if (candles.length < 2) return 0;
  const start = Math.max(1, candles.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < candles.length; i += 1) {
    const c = candles[i];
    const prev = candles[i - 1].close;
    sum += Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    count += 1;
  }
  return count ? sum / count : 0;
}

/** Fractal pivots, labelled against the previous swing of the same kind. */
export function findSwings(candles: OHLC[], strength = 3): Swing[] {
  const swings: Swing[] = [];
  const n = candles.length;
  for (let i = strength; i < n - strength; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= strength; k += 1) {
      // Strictly higher than the left side, at least equal on the right,
      // so a flat double top is only counted once.
      if (!(candles[i].high > candles[i - k].high && candles[i].high >= candles[i + k].high)) isHigh = false;
      if (!(candles[i].low < candles[i - k].low && candles[i].low <= candles[i + k].low)) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) swings.push({ index: i, t: candles[i].t, price: candles[i].high, kind: "high", label: "H" });
    if (isLow) swings.push({ index: i, t: candles[i].t, price: candles[i].low, kind: "low", label: "L" });
  }

  let prevHigh: number | null = null;
  let prevLow: number | null = null;
  for (const swing of swings) {
    if (swing.kind === "high") {
      swing.label = prevHigh === null ? "H" : swing.price > prevHigh ? "HH" : "LH";
      prevHigh = swing.price;
    } else {
      swing.label = prevLow === null ? "L" : swing.price > prevLow ? "HL" : "LL";
      prevLow = swing.price;
    }
  }
  return swings;
}

/**
 * Cluster nearby swing prices into zones. Zones are kept thin (a few ATRs at
 * most) and ranked by how many times price turned there.
 */
export function buildZones(swings: Swing[], candles: OHLC[], atr: number): Zone[] {
  if (swings.length === 0 || candles.length === 0) return [];
  const lastPrice = candles[candles.length - 1].close;
  const tolerance = Math.max(atr * 1.2, lastPrice * 0.0004);
  const minThickness = Math.max(atr * 0.35, lastPrice * 0.00015);
  const zones: Zone[] = [];

  const cluster = (kind: SwingKind) => {
    const points = swings.filter((s) => s.kind === kind).sort((a, b) => a.price - b.price);
    let group: Swing[] = [];
    const flush = () => {
      if (group.length === 0) return;
      const prices = group.map((s) => s.price);
      let top = Math.max(...prices);
      let bottom = Math.min(...prices);
      if (top - bottom < minThickness) {
        const mid = (top + bottom) / 2;
        top = mid + minThickness / 2;
        bottom = mid - minThickness / 2;
      }
      const earliest = group.reduce((a, b) => (a.index <= b.index ? a : b));
      zones.push({
        kind: kind === "high" ? "resistance" : "support",
        top,
        bottom,
        touches: group.length,
        firstIndex: earliest.index,
        firstT: earliest.t,
      });
      group = [];
    };
    for (const point of points) {
      if (group.length && point.price - group[group.length - 1].price > tolerance) flush();
      group.push(point);
    }
    flush();
  };
  cluster("high");
  cluster("low");
  return zones;
}

/** Pick the resistance just above price and the support just below it. */
export function nearestZones(zones: Zone[], price: number): { resistance: Zone | null; support: Zone | null } {
  const resistance = zones
    .filter((z) => z.kind === "resistance" && z.top >= price)
    .sort((a, b) => a.bottom - b.bottom)[0] ?? null;
  const support = zones
    .filter((z) => z.kind === "support" && z.bottom <= price)
    .sort((a, b) => b.top - a.top)[0] ?? null;
  return { resistance, support };
}

function trendFrom(swings: Swing[]): Trend {
  const highs = swings.filter((s) => s.kind === "high").slice(-2);
  const lows = swings.filter((s) => s.kind === "low").slice(-2);
  if (highs.length < 2 || lows.length < 2) return "range";
  const upHighs = highs[1].price > highs[0].price;
  const upLows = lows[1].price > lows[0].price;
  if (upHighs && upLows) return "up";
  if (!upHighs && !upLows) return "down";
  return "range";
}

const fmt = (value: number, precision: number) => value.toFixed(precision);

/**
 * @param structure candles of the chart being viewed (swings, HH/HL, key level)
 * @param zoneSource candles used for support/resistance zones (e.g. H4). Falls
 *                   back to `structure` when omitted.
 */
export function analyze(
  structure: OHLC[],
  zoneSource: OHLC[] | undefined,
  precision: number,
  options: AnalysisOptions = {},
): Analysis {
  const strength = options.strength ?? 3;
  const empty: Analysis = {
    swings: [], zones: [], trend: "range", keyLevel: null, confirmLow: null, confirmHigh: null,
    lastClose: null, plan: "wait", headline: "Gathering candles…", detail: "Analysis starts once enough candles have loaded.",
  };
  if (structure.length < strength * 2 + 3) return empty;

  const swings = findSwings(structure, strength);
  const zoneCandles = zoneSource && zoneSource.length >= strength * 2 + 3 ? zoneSource : structure;
  const zoneSwings = zoneCandles === structure ? swings : findSwings(zoneCandles, strength);
  const zoneAtr = averageTrueRange(zoneCandles);
  const zones = buildZones(zoneSwings, zoneCandles, zoneAtr);

  const lastClose = structure[structure.length - 1].close;
  const trend = trendFrom(swings);
  const lastHigh = [...swings].reverse().find((s) => s.kind === "high") ?? null;
  const lastLow = [...swings].reverse().find((s) => s.kind === "low") ?? null;

  let keyLevel: KeyLevel | null = null;
  if (trend === "up" && lastLow) keyLevel = { label: "HL", price: lastLow.price, index: lastLow.index, t: lastLow.t };
  if (trend === "down" && lastHigh) keyLevel = { label: "LH", price: lastHigh.price, index: lastHigh.index, t: lastHigh.t };

  const { resistance, support } = nearestZones(zones, lastClose);
  const atr = averageTrueRange(structure);
  const near = Math.max(atr * 1.5, lastClose * 0.0003);
  const atResistance = !!resistance && lastClose >= resistance.bottom - near;
  const atSupport = !!support && lastClose <= support.top + near;

  let plan: PlanState = "wait";
  let headline = "Between zones: wait";
  let detail = "No trade here. Set alerts at the zones and leave the chart.";

  if (atResistance && !atSupport && resistance) {
    plan = "at-resistance";
    headline = "At resistance: sells only";
    const level = lastLow ? ` Sell only after a candle CLOSES below ${fmt(lastLow.price, precision)} (nearest swing low).` : "";
    detail = `Price is inside or near the resistance zone ${fmt(resistance.bottom, precision)} to ${fmt(resistance.top, precision)}.${level} Stop above ${fmt(resistance.top, precision)}; reward at least 2x risk.`;
  } else if (atSupport && !atResistance && support) {
    plan = "at-support";
    headline = "At support: buys only";
    const level = lastHigh ? ` Buy only after a candle CLOSES above ${fmt(lastHigh.price, precision)} (nearest swing high).` : "";
    detail = `Price is inside or near the support zone ${fmt(support.bottom, precision)} to ${fmt(support.top, precision)}.${level} Stop below ${fmt(support.bottom, precision)}; reward at least 2x risk.`;
  } else if (resistance || support) {
    const parts: string[] = [];
    if (resistance) parts.push(`resistance ${fmt(resistance.bottom, precision)} to ${fmt(resistance.top, precision)}`);
    if (support) parts.push(`support ${fmt(support.bottom, precision)} to ${fmt(support.top, precision)}`);
    detail = `No trade here. Watch ${parts.join(" and ")}; set alerts and wait.`;
  }

  if (keyLevel) {
    const broken = trend === "up" ? lastClose < keyLevel.price : lastClose > keyLevel.price;
    if (broken) detail += ` Last ${keyLevel.label} (${fmt(keyLevel.price, precision)}) is broken: the ${trend === "up" ? "uptrend" : "downtrend"} is in question.`;
  }

  return {
    swings,
    zones,
    trend,
    keyLevel,
    confirmLow: lastLow?.price ?? null,
    confirmHigh: lastHigh?.price ?? null,
    lastClose,
    plan,
    headline,
    detail,
  };
}
