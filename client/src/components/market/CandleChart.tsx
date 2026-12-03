import { useEffect, useMemo, useRef, useState } from "react";
import type { Tick } from "@/lib/indicators";
import { buildCandles, formatCandleTime, mergeHistory, smaOverCandles, type Candle, type TimeframeSeconds } from "@/lib/candles";

const UP = "#26a69a";
const DOWN = "#ef5350";
const GRID = "#20241f";
const SCALE_TEXT = "#7d887f";
const PLOT_W = 1060;
const PRICE_W = 96;
const HEIGHT = 500;
const TIME_H = 24;
const MAX_CANDLES = 400;
const MIN_VISIBLE = 15;
const MAX_VISIBLE = 300;
const DEFAULT_VISIBLE = 110;

const MIN_CANDLE_H = 380;

type Props = {
  ticks: Tick[];
  precision: number;
  bucketSeconds: TimeframeSeconds;
  showSma: boolean;
  /** Historical candles loaded from the feed (for M1…H1 views). */
  history?: { epoch: number; open: number; high: number; low: number; close: number }[];
  loadingHistory?: boolean;
  tradeLevels?: { id: string; source: string; direction: "rise" | "fall"; entry: number; takeProfitPrice?: number; stopLossPrice?: number; pnlLabel?: string; editable?: boolean; selected?: boolean }[];
  selectedTradeId?: string | null;
  levelMode?: "takeProfitPrice" | "stopLossPrice" | null;
  onSelectTrade?: (tradeId: string) => void;
  onSetTradeLevel?: (tradeId: string, level: "takeProfitPrice" | "stopLossPrice", price: number) => void;
  onSetLevelMode?: (level: "takeProfitPrice" | "stopLossPrice" | null) => void;
};

/**
 * MetaTrader-style candlestick chart with zoom & pan:
 * - mouse wheel over the chart zooms in/out around the cursor
 * - click-drag pans back through history
 * - +/- buttons zoom, ⟳ snaps back to the newest candle
 */
export function CandleChart({ ticks, precision, bucketSeconds, showSma, history = [], loadingHistory = false, tradeLevels = [], selectedTradeId = null, levelMode = null, onSelectTrade, onSetTradeLevel, onSetLevelMode }: Props) {
  const live = useMemo(() => buildCandles(ticks, bucketSeconds), [ticks, bucketSeconds]);
  const all = useMemo(() => mergeHistory(history, live), [history, live]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [visible, setVisible] = useState(DEFAULT_VISIBLE);
  const [offset, setOffset] = useState(0); // candles hidden from the right edge (0 = newest visible)
  const drag = useRef<{ kind: "pan"; startX: number; startOffset: number } | { kind: "level"; tradeId: string; level: "takeProfitPrice" | "stopLossPrice" } | null>(null);

  // Reset the viewport when the timeframe or market changes the series.
  useEffect(() => {
    setOffset(0);
    setVisible((current) => Math.min(current, MAX_VISIBLE));
  }, [bucketSeconds]);

  // Native (non-passive) wheel listener so preventDefault works.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setVisible((current) => {
        const min = MIN_VISIBLE;
        const max = Math.min(MAX_VISIBLE, Math.max(MIN_VISIBLE, all.length));
        const factor = event.deltaY > 0 ? 1.15 : 1 / 1.15;
        return Math.round(Math.min(max, Math.max(min, current * factor)));
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [all.length]);

  const total = all.length;
  const end = Math.max(0, total - offset);
  const start = Math.max(0, end - visible);
  const candles = useMemo(() => all.slice(start, end), [all, start, end]);
  const atLatest = end >= total;
  const fastLine = useMemo(() => smaOverCandles(candles, 5), [candles]);
  const slowLine = useMemo(() => smaOverCandles(candles, 20), [candles]);

  const clampViewport = (nextVisible: number, nextOffset: number) => {
    const maxVisible = Math.min(MAX_VISIBLE, Math.max(MIN_VISIBLE, total));
    const v = Math.round(Math.min(maxVisible, Math.max(MIN_VISIBLE, nextVisible)));
    const maxOffset = Math.max(0, total - v);
    return { visible: v, offset: Math.round(Math.min(maxOffset, Math.max(0, nextOffset))) };
  };

  const zoomBy = (factor: number) => {
    const { visible: v, offset: o } = clampViewport(visible * factor, offset);
    setVisible(v);
    setOffset(o);
  };

  const snapToLatest = () => {
    const { visible: v } = clampViewport(visible, 0);
    setVisible(v);
    setOffset(0);
  };

  if (candles.length === 0) {
    return (
      <div className="candle-chart empty" style={{ minHeight: MIN_CANDLE_H }}>
        <span>{loadingHistory ? "Loading candle history…" : "Gathering ticks to build candles…"}</span>
      </div>
    );
  }

  const view = candles;
  const highs = view.map((c) => c.high);
  const lows = view.map((c) => c.low);
  let min = Math.min(...lows);
  let max = Math.max(...highs);
  if (showSma) {
    const smaValues = [...fastLine, ...slowLine].filter((v): v is number => v !== null);
    if (smaValues.length) {
      min = Math.min(min, ...smaValues);
      max = Math.max(max, ...smaValues);
    }
  }
  if (tradeLevels.length) {
    const tradePrices = tradeLevels.flatMap((trade) => [trade.entry, trade.takeProfitPrice, trade.stopLossPrice]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    min = Math.min(min, ...tradePrices);
    max = Math.max(max, ...tradePrices);
  }
  const pad = (max - min) * 0.06 || Math.max(1e-6, max * 0.001);
  min -= pad;
  max += pad;
  const range = max - min || 1;

  const y = (price: number) =>
    HEIGHT - TIME_H - ((price - min) / range) * (HEIGHT - TIME_H - 12) - 6;
  const slot = PLOT_W / view.length;
  const bodyW = Math.max(1.5, Math.min(26, slot * 0.62));
  const x = (index: number) => 8 + index * slot + slot / 2;

  const priceSteps = 8;
  const gridPrices = Array.from({ length: priceSteps + 1 }, (_, i) => min + (range * i) / priceSteps);
  const timeLabelEvery = Math.max(1, Math.floor(view.length / 9));
  const lastVisible = view[view.length - 1];
  const lastPrice = lastVisible.close;
  const up = lastVisible.close >= lastVisible.open;

  const smaPath = (values: (number | null)[]) =>
    values
      .map((value, i) => (value === null ? null : `${i === 0 || values[i - 1] === null ? "M" : "L"}${x(i).toFixed(1)},${y(value).toFixed(1)}`))
      .filter(Boolean)
      .join(" ");

  const fmt = (v: number) => v.toFixed(precision);

  const priceAtPointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const svgY = point.matrixTransform(matrix.inverse()).y;
    const plotHeight = HEIGHT - TIME_H - 12;
    return min + ((HEIGHT - TIME_H - 6 - svgY) / plotHeight) * range;
  };

  // Drag the selected trade's levels; chart gestures elsewhere still pan.
  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    const target = event.target as Element;
    const entryId = target.closest("[data-trade-entry]")?.getAttribute("data-trade-entry");
    if (entryId) {
      onSelectTrade?.(entryId);
      event.preventDefault();
      return;
    }
    const levelTarget = target.closest("[data-trade-level]");
    const levelTradeId = levelTarget?.getAttribute("data-trade-level");
    const levelKind = levelTarget?.getAttribute("data-level-kind");
    const trade = tradeLevels.find((candidate) => candidate.id === levelTradeId);
    if (levelTradeId && trade?.editable && (levelKind === "takeProfitPrice" || levelKind === "stopLossPrice")) {
      onSelectTrade?.(levelTradeId);
      drag.current = { kind: "level", tradeId: levelTradeId, level: levelKind };
      (event.target as Element).setPointerCapture?.(event.pointerId);
      return;
    }
    if (selectedTradeId && levelMode) {
      const svg = svgRef.current;
      const matrix = svg?.getScreenCTM();
      if (svg && matrix) {
        const point = svg.createSVGPoint();
        point.x = event.clientX;
        point.y = event.clientY;
        if (point.matrixTransform(matrix.inverse()).x <= PLOT_W) {
        const price = priceAtPointer(event);
        if (price !== null) onSetTradeLevel?.(selectedTradeId, levelMode, price);
        onSetLevelMode?.(null);
        event.preventDefault();
        return;
        }
      }
    }
    drag.current = { kind: "pan", startX: event.clientX, startOffset: offset };
    target.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    if (drag.current.kind === "level") {
      const price = priceAtPointer(event);
      if (price !== null) onSetTradeLevel?.(drag.current.tradeId, drag.current.level, price);
      return;
    }
    const svg = svgRef.current;
    if (!svg) return;
    const scale = svg.clientWidth / (PLOT_W + PRICE_W);
    const dx = (event.clientX - drag.current.startX) / scale;
    const { visible: v, offset: o } = clampViewport(visible, drag.current.startOffset + dx / slot);
    if (v !== visible) setVisible(v);
    setOffset(o);
  };
  const onPointerUp = () => { drag.current = null; };

  return (
    <div className="candle-chart zoomable">
      <div className="chart-zoombar">
        <button type="button" title="Zoom in" onClick={() => zoomBy(1 / 1.3)}>+</button>
        <button type="button" title="Zoom out" onClick={() => zoomBy(1.3)}>−</button>
        <button type="button" title="Back to the newest candle" onClick={snapToLatest} disabled={atLatest}>⟳</button>
        <span className="chart-zoominfo">{view.length} candles{!atLatest ? " · scrolled back" : ""} · scroll = zoom · drag = pan</span>
        {selectedTradeId && tradeLevels.find((trade) => trade.id === selectedTradeId)?.editable && <span className="chart-level-tools"><button type="button" className={levelMode === "takeProfitPrice" ? "active" : ""} onClick={() => onSetLevelMode?.(levelMode === "takeProfitPrice" ? null : "takeProfitPrice")}>Place TP</button><button type="button" className={levelMode === "stopLossPrice" ? "active" : ""} onClick={() => onSetLevelMode?.(levelMode === "stopLossPrice" ? null : "stopLossPrice")}>Place SL</button><small>{levelMode ? "Click chart to place line" : "Drag a TP/SL line to adjust"}</small></span>}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${PLOT_W + PRICE_W} ${HEIGHT}`}
        role="img"
        aria-label="MT5-style candlestick chart with zoom"
        className={drag.current ? "panning" : ""}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      >
        <rect x="0" y="0" width={PLOT_W} height={HEIGHT - TIME_H} fill="#070b08" />
        {gridPrices.map((price, i) => (
          <g key={`h${i}`}>
            <line x1="0" x2={PLOT_W} y1={y(price)} y2={y(price)} stroke={GRID} strokeWidth="1" strokeDasharray="1 3" />
            <text x={PLOT_W + 8} y={y(price) + 3.5} fill={SCALE_TEXT} fontSize="10.5" fontFamily="var(--mono)">{fmt(price)}</text>
          </g>
        ))}
        {view.map((candle, i) =>
          i % timeLabelEvery === 0 ? (
            <g key={`t${i}`}>
              <line x1={x(i)} x2={x(i)} y1="0" y2={HEIGHT - TIME_H} stroke={GRID} strokeWidth="1" strokeDasharray="1 3" />
              <text x={x(i)} y={HEIGHT - 6} fill={SCALE_TEXT} fontSize="10" fontFamily="var(--mono)" textAnchor="middle">{formatCandleTime(candle.t, bucketSeconds)}</text>
            </g>
          ) : null,
        )}

        {view.map((candle: Candle, i) => {
          const green = candle.close >= candle.open;
          const color = green ? UP : DOWN;
          const bodyTop = y(Math.max(candle.open, candle.close));
          const bodyBottom = y(Math.min(candle.open, candle.close));
          const bodyH = Math.max(1.5, bodyBottom - bodyTop);
          return (
            <g key={candle.t}>
              <line x1={x(i)} x2={x(i)} y1={y(candle.high)} y2={y(candle.low)} stroke={color} strokeWidth="1" />
              <rect x={x(i) - bodyW / 2} y={bodyTop} width={bodyW} height={bodyH} fill={green ? "#0f3d38" : "#57201c"} stroke={color} strokeWidth="1" />
            </g>
          );
        })}

        {showSma && (
          <>
            <path d={smaPath(fastLine)} fill="none" stroke="#b7f36b" strokeWidth="1.3" opacity="0.9" />
            <path d={smaPath(slowLine)} fill="none" stroke="#76d9c2" strokeWidth="1.3" opacity="0.9" />
          </>
        )}

        {tradeLevels.flatMap((trade) => {
          const levels = [
            { kind: "entry" as const, name: `${trade.direction === "rise" ? "BUY" : "SELL"} · ${trade.source}${trade.pnlLabel ? ` ${trade.pnlLabel}` : ""}`, value: trade.entry, color: trade.direction === "rise" ? "#56a8ff" : "#ff9a69", dash: "6 3", id: `${trade.id}-entry` },
            ...(trade.takeProfitPrice === undefined ? [] : [{ kind: "takeProfitPrice" as const, name: `TP · ${trade.source}`, value: trade.takeProfitPrice, color: "#26a69a", dash: "5 4", id: `${trade.id}-tp` }]),
            ...(trade.stopLossPrice === undefined ? [] : [{ kind: "stopLossPrice" as const, name: `SL · ${trade.source}`, value: trade.stopLossPrice, color: "#ef5350", dash: "5 4", id: `${trade.id}-sl` }]),
          ];
          return levels.map((level) => (
          <g key={level.id} data-trade-entry={level.kind === "entry" ? trade.id : undefined} data-trade-level={level.kind !== "entry" && trade.editable ? trade.id : undefined} data-level-kind={level.kind !== "entry" ? level.kind : undefined} style={{ cursor: level.kind === "entry" || trade.editable ? "pointer" : undefined }}>
            <line x1="0" x2={PLOT_W} y1={y(level.value)} y2={y(level.value)} stroke={level.color} strokeWidth={trade.selected ? 2.3 : 1.5} strokeDasharray={level.dash} opacity=".95" />
            <rect x="4" y={y(level.value) - 10} width={Math.min(PLOT_W - 8, level.name.length * 6.4 + 8)} height="15" rx="2" fill="#07100b" opacity=".94" />
            <text x="8" y={y(level.value) + 1.5} fill={level.color} fontSize="10" fontWeight="700" fontFamily="var(--mono)">{level.name} {fmt(level.value)}</text>
            <rect x={PLOT_W + 2} y={y(level.value) - 9} width={PRICE_W - 6} height="17" rx="2" fill={level.color} />
            <text x={PLOT_W + 6} y={y(level.value) + 3.5} fill="#04140f" fontSize="10.5" fontWeight="700" fontFamily="var(--mono)">{fmt(level.value)}</text>
          </g>
        ));})}

        {atLatest && (
          <>
            <line x1="0" x2={PLOT_W} y1={y(lastPrice)} y2={y(lastPrice)} stroke={up ? UP : DOWN} strokeWidth="1" strokeDasharray="4 3" />
            <rect x={PLOT_W + 2} y={y(lastPrice) - 9} width={PRICE_W - 6} height={17} rx="2" fill={up ? UP : DOWN} />
            <text x={PLOT_W + 6} y={y(lastPrice) + 3.5} fill="#04140f" fontSize="10.5" fontWeight="700" fontFamily="var(--mono)">{fmt(lastPrice)}</text>
          </>
        )}

        <text x="8" y="14" fill={SCALE_TEXT} fontSize="10.5" fontFamily="var(--mono)">
          {`O ${fmt(lastVisible.open)}  H ${fmt(lastVisible.high)}  L ${fmt(lastVisible.low)}  C ${fmt(lastVisible.close)}`}
        </text>
        {showSma && (
          <>
            <text x={PLOT_W - 150} y="14" fill="#b7f36b" fontSize="10" fontFamily="var(--mono)">SMA 5</text>
            <text x={PLOT_W - 92} y="14" fill="#76d9c2" fontSize="10" fontFamily="var(--mono)">SMA 20</text>
          </>
        )}

        <line x1={PLOT_W} x2={PLOT_W} y1="0" y2={HEIGHT} stroke={GRID} strokeWidth="1" />
        <line x1="0" x2={PLOT_W + PRICE_W} y1={HEIGHT - TIME_H} y2={HEIGHT - TIME_H} stroke={GRID} strokeWidth="1" />
      </svg>
    </div>
  );
}
