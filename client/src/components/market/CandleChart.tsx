import { useEffect, useMemo, useRef, useState } from "react";
import { ChartDrawingLayer, type ChartDrawing, type DrawingPoint, type DrawingTool } from "./ChartDrawings";
import type { Tick } from "@/lib/indicators";
import { analyze, nearestZones } from "@/lib/analysis";
import type { HistoryCandle } from "@/lib/derivFeed";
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
  /** Higher-timeframe (H4) candles used to draw support/resistance zones. */
  zoneHistory?: HistoryCandle[];
  /** Draw automatic zones, HH/HL labels, zigzag and the key level. */
  showAnalysis?: boolean;
  tradeLevels?: { id: string; source: string; direction: "rise" | "fall"; entry: number; takeProfitPrice?: number; stopLossPrice?: number; pnlLabel?: string; editable?: boolean; selected?: boolean; stake?: number; payout?: number; resolution?: "simulated" | "live" }[];
  selectedTradeId?: string | null;
  levelMode?: "takeProfitPrice" | "stopLossPrice" | null;
  onSelectTrade?: (tradeId: string) => void;
  onSetTradeLevel?: (tradeId: string, level: "takeProfitPrice" | "stopLossPrice", price: number) => void;
  drawings?: ChartDrawing[];
  onDrawingsChange?: (drawings: ChartDrawing[]) => void;
  onSetLevelMode?: (level: "takeProfitPrice" | "stopLossPrice" | null) => void;
};

/**
 * MetaTrader-style candlestick chart with zoom & pan:
 * - mouse wheel over the chart zooms in/out around the cursor
 * - click-drag pans back through history
 * - +/- buttons zoom, ⟳ snaps back to the newest candle
 */
export function CandleChart({ ticks, precision, bucketSeconds, showSma, history = [], loadingHistory = false, zoneHistory = [], showAnalysis = false, tradeLevels = [], selectedTradeId = null, levelMode = null, onSelectTrade, onSetTradeLevel, onSetLevelMode, drawings = [], onDrawingsChange }: Props) {
  const live = useMemo(() => buildCandles(ticks, bucketSeconds), [ticks, bucketSeconds]);
  const all = useMemo(() => mergeHistory(history, live), [history, live]);
  // Zones come from H4 (when viewing a lower timeframe); structure comes from the viewed chart.
  const zoneCandles = useMemo(
    () => (bucketSeconds >= 14400 || zoneHistory.length === 0 ? undefined : zoneHistory.map((c) => ({ t: c.epoch, open: c.open, high: c.high, low: c.low, close: c.close }))),
    [zoneHistory, bucketSeconds],
  );
  const analysis = useMemo(() => (showAnalysis ? analyze(all, zoneCandles, precision) : null), [showAnalysis, all, zoneCandles, precision]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [visible, setVisible] = useState(DEFAULT_VISIBLE);
  const [offset, setOffset] = useState(0); // candles hidden from the right edge (0 = newest visible)
  const [tool, setTool] = useState<DrawingTool>("select");
  const [selectedDrawing, setSelectedDrawing] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<ChartDrawing[][]>([]);
  const [redoStack, setRedoStack] = useState<ChartDrawing[][]>([]);
  const [crosshair, setCrosshair] = useState<{ x: number; y: number } | null>(null);
  const [scaleFactor, setScaleFactor] = useState(1);
  const [levelPreview, setLevelPreview] = useState<{ tradeId: string; level: "takeProfitPrice" | "stopLossPrice"; price: number; valid: boolean; reason?: string } | null>(null);
  const [confirmation, setConfirmation] = useState<typeof levelPreview>(null);
  const [skipConfirm, setSkipConfirm] = useState(false);
  const [levelMessage, setLevelMessage] = useState("");
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        drag.current = null; setLevelPreview(null); setConfirmation(null); setLevelMessage("");
      }
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, []);
  const changeDrawings = (next: ChartDrawing[]) => {
    setUndoStack((stack) => [...stack.slice(-49), drawings]);
    setRedoStack([]);
    onDrawingsChange?.(next);
  };
  const undo = () => {
    const previous = undoStack[undoStack.length - 1];
    if (!previous) return;
    setRedoStack((stack) => [...stack, drawings]); setUndoStack((stack) => stack.slice(0, -1));
    onDrawingsChange?.(previous); setSelectedDrawing(null);
  };
  const redo = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setUndoStack((stack) => [...stack, drawings]); setRedoStack((stack) => stack.slice(0, -1));
    onDrawingsChange?.(next); setSelectedDrawing(null);
  };
  const editDrawing = (patch: Partial<ChartDrawing>) => changeDrawings(drawings.map((d) => d.id === selectedDrawing ? { ...d, ...patch } : d));
  const drag = useRef<{ kind: "pan"; startX: number; startOffset: number } | { kind: "level"; tradeId: string; level: "takeProfitPrice" | "stopLossPrice"; price?: number } | { kind: "scale"; startY: number; factor: number } | null>(null);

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
  if (scaleFactor !== 1) {
    const center = (min + max) / 2;
    const half = (max - min) / 2 * scaleFactor;
    min = center - half; max = center + half;
  }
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

  // Analysis overlay helpers (only what is inside the visible window is drawn).
  const nearest = analysis ? nearestZones(analysis.zones, analysis.lastClose ?? lastPrice) : { resistance: null, support: null };
  const zonesInView = analysis
    ? analysis.zones.filter((z) => z.top >= min && z.bottom <= max && (z === nearest.resistance || z === nearest.support || z.touches >= 2))
    : [];
  const swingsInView = analysis ? analysis.swings.filter((s) => s.index >= start && s.index < end) : [];
  const swingColor = (label: string) => (label === "HH" || label === "HL" ? "#6cb6ff" : label === "LH" || label === "LL" ? "#ffa05c" : SCALE_TEXT);
  const keyLevel = analysis?.keyLevel && analysis.keyLevel.price >= min && analysis.keyLevel.price <= max ? analysis.keyLevel : null;

  const svgPoint = (event: { clientX: number; clientY: number }) => {
    const svg = svgRef.current, matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    return point.matrixTransform(matrix.inverse());
  };
  const drawingPoint = (event: React.PointerEvent<SVGElement>): DrawingPoint | null => {
    const point = svgPoint(event);
    if (!point || point.x < 0 || point.x > PLOT_W || point.y < 0 || point.y > HEIGHT - TIME_H) return null;
    const index = Math.max(0, Math.min(view.length - 1, Math.round((point.x - 8 - slot / 2) / slot)));
    return { time: view[index].t, price: Number((min + ((HEIGHT - TIME_H - 6 - point.y) / (HEIGHT - TIME_H - 12)) * range).toFixed(precision)) };
  };
  const xForTime = (time: number) => {
    const index = all.findIndex((c) => c.t >= time);
    const absolute = index < 0 ? all.length - 1 + (time - all[all.length - 1].t) / bucketSeconds :
      index === 0 ? (time - all[0].t) / bucketSeconds :
      index - 1 + (time - all[index - 1].t) / (all[index].t - all[index - 1].t);
    return x(absolute - start);
  };
  // Minimum distance from the current price: 2 display ticks for this symbol.
  const minLevelDistance = 2 * Math.pow(10, -precision);
  /** Returns an empty string when the level is valid, otherwise the reason. */
  const levelProblem = (tradeId: string, level: "takeProfitPrice" | "stopLossPrice", price: number) => {
    const trade = tradeLevels.find((t) => t.id === tradeId);
    if (!trade) return "This trade is no longer open.";
    if (!Number.isFinite(price)) return "Price is not valid.";
    const buy = trade.direction === "rise";
    if (level === "takeProfitPrice") {
      if (buy ? price <= trade.entry : price >= trade.entry) return `Take profit must be ${buy ? "above" : "below"} the entry ${fmt(trade.entry)}.`;
    } else if (buy ? price >= trade.entry : price <= trade.entry) {
      return `Stop loss must be ${buy ? "below" : "above"} the entry ${fmt(trade.entry)}.`;
    }
    if (Math.abs(price - lastPrice) < minLevelDistance) {
      return `Too close to the current price ${fmt(lastPrice)}. Keep at least ${minLevelDistance.toFixed(precision)} away.`;
    }
    return "";
  };
  /** Money result if this level triggers now (paper estimate; Deriv settles at market). */
  const projectedLevelPnl = (tradeId: string, level: "takeProfitPrice" | "stopLossPrice") => {
    const trade = tradeLevels.find((t) => t.id === tradeId);
    if (!trade) return "";
    if (trade.resolution === "live") return level === "takeProfitPrice" ? "closes Deriv contract at market" : "closes Deriv contract at market";
    const stake = trade.stake ?? 0;
    if (level === "takeProfitPrice") return `profit +$${(stake * (trade.payout ?? 0) / 100).toFixed(2)}`;
    return `loss −$${stake.toFixed(2)}`;
  };
  const validLevel = (tradeId: string, level: "takeProfitPrice" | "stopLossPrice", price: number) => levelProblem(tradeId, level, price) === "";
  const requestLevel = (tradeId: string, level: "takeProfitPrice" | "stopLossPrice", value: number) => {
    const price = Number(value.toFixed(precision));
    const problem = levelProblem(tradeId, level, price);
    if (problem) { setLevelMessage(problem); setLevelPreview(null); return; }
    setLevelMessage("");
    if (skipConfirm) onSetTradeLevel?.(tradeId, level, price);
    else setConfirmation({ tradeId, level, price, valid: true });
  };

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
    const pointer = svgPoint(event);
    if (pointer && pointer.x > PLOT_W) {
      drag.current = { kind: "scale", startY: event.clientY, factor: scaleFactor };
      (event.target as Element).setPointerCapture?.(event.pointerId);
      return;
    }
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
    if (levelTradeId && trade && (levelKind === "takeProfitPrice" || levelKind === "stopLossPrice")) {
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
        if (price !== null) requestLevel(selectedTradeId, levelMode, price);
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
    const point = svgPoint(event);
    setCrosshair(point && point.x >= 0 && point.x <= PLOT_W && point.y >= 0 && point.y <= HEIGHT - TIME_H ? { x: point.x, y: point.y } : null);
    if (!drag.current) return;
    if (drag.current.kind === "scale") {
      setScaleFactor(Math.max(0.15, Math.min(8, drag.current.factor * Math.exp((event.clientY - drag.current.startY) / 180))));
      return;
    }
    if (drag.current.kind === "level") {
      const value = priceAtPointer(event);
      if (value !== null) {
        const price = Number(value.toFixed(precision));
        drag.current.price = price;
        const problem = levelProblem(drag.current.tradeId, drag.current.level, price);
        setLevelPreview({ tradeId: drag.current.tradeId, level: drag.current.level, price, valid: !problem, reason: problem || undefined });
      }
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
  const onPointerUp = () => {
    const active = drag.current;
    if (active?.kind === "level" && active.price !== undefined) requestLevel(active.tradeId, active.level, active.price);
    drag.current = null; setLevelPreview(null);
  };

  return (
    <div className="candle-chart zoomable">
      <div className="chart-zoombar">
        <button type="button" title="Zoom in" onClick={() => zoomBy(1 / 1.3)}>+</button>
        <button type="button" title="Zoom out" onClick={() => zoomBy(1.3)}>−</button>
        <button type="button" title="Back to the newest candle" onClick={snapToLatest} disabled={atLatest}>⟳</button>
        <button type="button" title="Auto-fit price scale" onClick={() => setScaleFactor(1)}>Fit</button>
        <span className="chart-zoominfo">{view.length} candles{!atLatest ? " · scrolled back" : ""} · scroll = zoom · drag = pan</span>
        {selectedTradeId && tradeLevels.some((trade) => trade.id === selectedTradeId) && <span className="chart-level-tools"><button type="button" className={levelMode === "takeProfitPrice" ? "active" : ""} onClick={() => onSetLevelMode?.(levelMode === "takeProfitPrice" ? null : "takeProfitPrice")}>Place TP</button><button type="button" className={levelMode === "stopLossPrice" ? "active" : ""} onClick={() => onSetLevelMode?.(levelMode === "stopLossPrice" ? null : "stopLossPrice")}>Place SL</button><small>{levelMode ? "Click chart to place line" : "Drag a TP/SL line to adjust"}</small></span>}
      </div>
      {onDrawingsChange && <div className="drawing-toolbar">
        {(["select", "hline", "trend", "rect"] as DrawingTool[]).map((t) => <button key={t} type="button" className={tool === t ? "active" : ""} onClick={() => setTool(t)}>{({ select: "Select", hline: "Horizontal", trend: "Trend", rect: "Rectangle" })[t]}</button>)}
        <button type="button" onClick={undo} disabled={!undoStack.length}>Undo</button>
        <button type="button" onClick={redo} disabled={!redoStack.length}>Redo</button>
        <details><summary>Objects ({drawings.length})</summary>{drawings.map((d, i) => <button key={d.id} type="button" onClick={() => { setSelectedDrawing(d.id); setTool("select"); }}>{i + 1}. {d.type}{d.hidden ? " (hidden)" : ""}</button>)}</details>
        {drawings.some((d) => d.id === selectedDrawing) && <>
          <input aria-label="Drawing colour" type="color" value={drawings.find((d) => d.id === selectedDrawing)?.color ?? "#6cb6ff"} onChange={(e) => editDrawing({ color: e.target.value })} />
          <button type="button" onClick={() => editDrawing({ locked: !drawings.find((d) => d.id === selectedDrawing)?.locked })}>Lock</button>
          <button type="button" onClick={() => editDrawing({ hidden: !drawings.find((d) => d.id === selectedDrawing)?.hidden })}>Show / hide</button>
          <button type="button" onClick={() => { changeDrawings(drawings.filter((d) => d.id !== selectedDrawing)); setSelectedDrawing(null); }}>Delete</button>
        </>}
      </div>}
      <label className="chart-confirm-setting"><input type="checkbox" checked={skipConfirm} onChange={(e) => setSkipConfirm(e.target.checked)} /> Skip level confirmation</label>
      {confirmation && <div className="chart-level-confirm" role="status">
        Move {confirmation.level === "takeProfitPrice" ? "TP" : "SL"} to {confirmation.price.toFixed(precision)}? <small>{projectedLevelPnl(confirmation.tradeId, confirmation.level)}</small>
        <button type="button" onClick={() => { onSetTradeLevel?.(confirmation.tradeId, confirmation.level, confirmation.price); setConfirmation(null); }}>Confirm</button>
        <button type="button" onClick={() => setConfirmation(null)}>Cancel</button>
      </div>}
      {levelMessage && <div role="status">{levelMessage}</div>}
      {analysis && (
        <div className={`analysis-banner plan-${analysis.plan}`}>
          <div className="analysis-head">
            <strong>{analysis.headline}</strong>
            <span className={`trend-chip trend-${analysis.trend}`}>{analysis.trend === "up" ? "Uptrend: HH + HL" : analysis.trend === "down" ? "Downtrend: LH + LL" : "Range / unclear"}</span>
          </div>
          <p>{analysis.detail}</p>
          <small>Zones from {zoneCandles ? "H4" : "this timeframe"} · swings from this chart · education only, not financial advice</small>
        </div>
      )}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${PLOT_W + PRICE_W} ${HEIGHT}`}
        role="img"
        aria-label="MT5-style candlestick chart with zoom"
        className={drag.current ? "panning" : ""}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { setCrosshair(null); if (drag.current) onPointerUp(); }}
        onPointerCancel={() => { drag.current = null; setLevelPreview(null); setCrosshair(null); }}
        onDoubleClick={(event) => { const p = svgPoint(event); if (p && p.x > PLOT_W) setScaleFactor(1); }}
      >
        <defs><clipPath id="plot-clip"><rect x="0" y="0" width={PLOT_W} height={HEIGHT - TIME_H} /></clipPath></defs>
        <rect x="0" y="0" width={PLOT_W} height={HEIGHT - TIME_H} fill="#070b08" />
        {analysis && (
          <g clipPath="url(#plot-clip)">
            {zonesInView.map((zone, i) => {
              const res = zone.kind === "resistance";
              const strong = zone === nearest.resistance || zone === nearest.support;
              const top = y(zone.top);
              const bottom = y(zone.bottom);
              return (
                <g key={`z${i}`} opacity={strong ? 1 : 0.4}>
                  <rect x="0" y={top} width={PLOT_W} height={Math.max(2, bottom - top)} fill={res ? "rgba(239,83,80,.16)" : "rgba(38,166,154,.16)"} stroke={res ? "#ef5350" : "#26a69a"} strokeWidth="1" />
                  {strong && <text x={PLOT_W - 8} y={top + 12} textAnchor="end" fill={res ? "#ff8a87" : "#5fd0c4"} fontSize="10" fontWeight="700" fontFamily="var(--mono)">{`${res ? "RESISTANCE" : "SUPPORT"} ${fmt(zone.bottom)} to ${fmt(zone.top)} · ${zone.touches}x`}</text>}
                </g>
              );
            })}
          </g>
        )}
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

        {analysis && (
          <g clipPath="url(#plot-clip)">
            {swingsInView.length > 1 && (
              <polyline points={swingsInView.map((s) => `${x(s.index - start).toFixed(1)},${y(s.price).toFixed(1)}`).join(" ")} fill="none" stroke="#378ADD" strokeWidth="1.2" opacity=".75" />
            )}
            {swingsInView.map((s) => (
              <text key={`s${s.index}${s.kind}`} x={x(s.index - start)} y={s.kind === "high" ? y(s.price) - 7 : y(s.price) + 15} textAnchor="middle" fill={swingColor(s.label)} fontSize="10" fontWeight="700" fontFamily="var(--mono)">{s.label}</text>
            ))}
            {keyLevel && (
              <g>
                <line x1={keyLevel.index >= start ? x(keyLevel.index - start) : 0} x2={PLOT_W} y1={y(keyLevel.price)} y2={y(keyLevel.price)} stroke="#6cb6ff" strokeWidth="1.2" strokeDasharray="6 4" />
                <text x={PLOT_W - 8} y={y(keyLevel.price) - 4} textAnchor="end" fill="#6cb6ff" fontSize="10" fontWeight="700" fontFamily="var(--mono)">{`last ${keyLevel.label} ${fmt(keyLevel.price)}`}</text>
              </g>
            )}
            {nearest.resistance && nearest.resistance.bottom > max && (
              <text x={PLOT_W - 8} y="26" textAnchor="end" fill="#ff8a87" fontSize="10" fontFamily="var(--mono)">{`▲ resistance ${fmt(nearest.resistance.bottom)} to ${fmt(nearest.resistance.top)} above`}</text>
            )}
            {nearest.support && nearest.support.top < min && (
              <text x={PLOT_W - 8} y={HEIGHT - TIME_H - 8} textAnchor="end" fill="#5fd0c4" fontSize="10" fontFamily="var(--mono)">{`▼ support ${fmt(nearest.support.bottom)} to ${fmt(nearest.support.top)} below`}</text>
            )}
          </g>
        )}

        {onDrawingsChange && <ChartDrawingLayer drawings={drawings} tool={tool} selected={selectedDrawing}
          setSelected={setSelectedDrawing} setTool={setTool} onChange={changeDrawings}
          pointAt={drawingPoint} xForTime={xForTime} yForPrice={y} plotWidth={PLOT_W} plotHeight={HEIGHT - TIME_H} timeframe={bucketSeconds} />}
        {tradeLevels.flatMap((trade) => {
          const levels = [
            { kind: "entry" as const, name: `${trade.direction === "rise" ? "BUY" : "SELL"} · ${trade.source}${trade.pnlLabel ? ` ${trade.pnlLabel}` : ""}`, value: trade.entry, color: trade.direction === "rise" ? "#56a8ff" : "#ff9a69", dash: "6 3", id: `${trade.id}-entry` },
            ...(trade.takeProfitPrice === undefined ? [] : [{ kind: "takeProfitPrice" as const, name: `TP · ${trade.source}`, value: trade.takeProfitPrice, color: "#26a69a", dash: "5 4", id: `${trade.id}-tp` }]),
            ...(trade.stopLossPrice === undefined ? [] : [{ kind: "stopLossPrice" as const, name: `SL · ${trade.source}`, value: trade.stopLossPrice, color: "#ef5350", dash: "5 4", id: `${trade.id}-sl` }]),
          ];
          return levels.map((level) => (
          <g key={level.id} data-trade-entry={level.kind === "entry" ? trade.id : undefined} data-trade-level={level.kind !== "entry" ? trade.id : undefined} data-level-kind={level.kind !== "entry" ? level.kind : undefined} style={{ cursor: level.kind === "entry" ? "pointer" : "ns-resize" }}>
            <line x1="0" x2={PLOT_W} y1={y(level.value)} y2={y(level.value)} stroke="transparent" strokeWidth="14" />
            <line x1="0" x2={PLOT_W} y1={y(level.value)} y2={y(level.value)} stroke={level.color} strokeWidth={trade.selected ? 2.3 : 1.5} strokeDasharray={level.dash} opacity=".95" />
            <rect x="4" y={y(level.value) - 10} width={Math.min(PLOT_W - 8, level.name.length * 6.4 + 8)} height="15" rx="2" fill="#07100b" opacity=".94" />
            <text x="8" y={y(level.value) + 1.5} fill={level.color} fontSize="10" fontWeight="700" fontFamily="var(--mono)">{level.name} {fmt(level.value)}</text>
            <rect x={PLOT_W + 2} y={y(level.value) - 9} width={PRICE_W - 6} height="17" rx="2" fill={level.color} />
            <text x={PLOT_W + 6} y={y(level.value) + 3.5} fill="#04140f" fontSize="10.5" fontWeight="700" fontFamily="var(--mono)">{fmt(level.value)}</text>
          </g>
        ));})}

        {levelPreview && <g pointerEvents="none">
          <line x1="0" x2={PLOT_W} y1={y(levelPreview.price)} y2={y(levelPreview.price)} stroke={levelPreview.valid ? "#b7f36b" : "#888"} strokeWidth="2" strokeDasharray="5 3" />
          <text x="10" y={y(levelPreview.price) - 5} fill={levelPreview.valid ? "#b7f36b" : "#aaa"} fontSize="12">{levelPreview.price.toFixed(precision)} {levelPreview.valid ? projectedLevelPnl(levelPreview.tradeId, levelPreview.level) : `· ${levelPreview.reason ?? "Invalid level"}`}</text>
        </g>}
        {atLatest && (
          <>
            <line x1="0" x2={PLOT_W} y1={y(lastPrice)} y2={y(lastPrice)} stroke={up ? UP : DOWN} strokeWidth="1" strokeDasharray="4 3" />
            <rect x={PLOT_W + 2} y={y(lastPrice) - 9} width={PRICE_W - 6} height={17} rx="2" fill={up ? UP : DOWN} />
            <text x={PLOT_W + 6} y={y(lastPrice) + 3.5} fill="#04140f" fontSize="10.5" fontWeight="700" fontFamily="var(--mono)">{fmt(lastPrice)}</text>
          </>
        )}

        {crosshair && !levelPreview && <g pointerEvents="none">
          <line x1={crosshair.x} x2={crosshair.x} y1="0" y2={HEIGHT - TIME_H} stroke="#89988d" strokeDasharray="4 3" />
          <line x1="0" x2={PLOT_W} y1={crosshair.y} y2={crosshair.y} stroke="#89988d" strokeDasharray="4 3" />
          <rect x={PLOT_W + 1} y={crosshair.y - 9} width={PRICE_W - 2} height="18" fill="#35473c" />
          <text x={PLOT_W + 5} y={crosshair.y + 4} fill="#fff" fontSize="11">{(min + ((HEIGHT - TIME_H - 6 - crosshair.y) / (HEIGHT - TIME_H - 12)) * range).toFixed(precision)}</text>
          <text x={Math.max(45, Math.min(PLOT_W - 45, crosshair.x))} y={HEIGHT - 6} textAnchor="middle" fill="#d6e2d8" fontSize="11">
            {formatCandleTime(view[Math.max(0, Math.min(view.length - 1, Math.round((crosshair.x - 8 - slot / 2) / slot)))].t, bucketSeconds)}
          </text>
        </g>}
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
