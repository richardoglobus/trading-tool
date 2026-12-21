import { useEffect, useRef, useState } from "react";

export type DrawingPoint = { time: number; price: number };
export type ChartDrawing = {
  id: string;
  type: "hline" | "trend" | "rect";
  points: DrawingPoint[];
  color: string;
  width: number;
  locked?: boolean;
  hidden?: boolean;
  timeframes?: number[];
};
export type DrawingTool = ChartDrawing["type"] | "select";

type LayerProps = {
  drawings: ChartDrawing[];
  tool: DrawingTool;
  selected: string | null;
  setSelected: (id: string | null) => void;
  setTool: (tool: DrawingTool) => void;
  onChange: (drawings: ChartDrawing[]) => void;
  pointAt: (event: React.PointerEvent<SVGElement>) => DrawingPoint | null;
  xForTime: (time: number) => number;
  yForPrice: (price: number) => number;
  plotWidth: number;
  plotHeight: number;
  timeframe: number;
};

export function ChartDrawingLayer({ drawings, tool, selected, setSelected, setTool, onChange, pointAt, xForTime, yForPrice, plotWidth, plotHeight, timeframe }: LayerProps) {
  const [draft, setDraft] = useState<ChartDrawing | null>(null);
  const gesture = useRef<{ kind: "create" | "move" | "anchor"; start: DrawingPoint; original?: ChartDrawing; anchor?: number; moved?: boolean } | null>(null);

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        gesture.current = null;
        setDraft(null);
        setTool("select");
      }
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [setTool]);

  const renderDrawing = (drawing: ChartDrawing, preview = false) => {
    const [a, b = a] = drawing.points;
    if (!a || drawing.hidden || (drawing.timeframes && !drawing.timeframes.includes(timeframe))) return null;
    const ax = xForTime(a.time), ay = yForPrice(a.price);
    const bx = xForTime(b.time), by = yForPrice(b.price);
    const active = selected === drawing.id && !preview;
    const begin = (event: React.PointerEvent<SVGGElement>, anchor?: number) => {
      if (tool !== "select" || preview) return;
      event.stopPropagation();
      const point = pointAt(event);
      if (!point) return;
      setSelected(drawing.id);
      if (drawing.locked) return;
      gesture.current = { kind: anchor === undefined ? "move" : "anchor", start: point, original: drawing, anchor };
      event.currentTarget.setPointerCapture(event.pointerId);
    };
    return (
      <g key={drawing.id} onPointerDown={(event) => begin(event)} style={{ cursor: drawing.locked ? "default" : "move" }}>
        {drawing.type === "hline" ? <>
          <line x1="0" x2={plotWidth} y1={ay} y2={ay} stroke={drawing.color} strokeWidth={drawing.width} />
          <line x1="0" x2={plotWidth} y1={ay} y2={ay} stroke="transparent" strokeWidth="14" />
        </> : drawing.type === "trend" ? <>
          <line x1={ax} x2={bx} y1={ay} y2={by} stroke={drawing.color} strokeWidth={drawing.width} />
          <line x1={ax} x2={bx} y1={ay} y2={by} stroke="transparent" strokeWidth="14" />
        </> : <>
          <rect x={Math.min(ax, bx)} y={Math.min(ay, by)} width={Math.max(1, Math.abs(bx - ax))} height={Math.max(1, Math.abs(by - ay))} fill={drawing.color} fillOpacity=".12" stroke={drawing.color} strokeWidth={drawing.width} />
          <rect x={Math.min(ax, bx)} y={Math.min(ay, by)} width={Math.max(1, Math.abs(bx - ax))} height={Math.max(1, Math.abs(by - ay))} fill="transparent" />
        </>}
        {active && !drawing.locked && (drawing.type === "hline" ? [a] : [a, b]).map((point, index) =>
          <circle key={index} cx={xForTime(point.time)} cy={yForPrice(point.price)} r="5" fill="#101713" stroke={drawing.color} strokeWidth="2" onPointerDown={(event) => { event.stopPropagation(); const start = pointAt(event); if (!start) return; gesture.current = { kind: "anchor", start, original: drawing, anchor: index }; event.currentTarget.setPointerCapture(event.pointerId); }} style={{ cursor: "crosshair" }} />
        )}
      </g>
    );
  };

  const down = (event: React.PointerEvent<SVGRectElement>) => {
    event.stopPropagation();
    const point = pointAt(event);
    if (!point || tool === "select") return;
    if (tool === "hline") {
      const item: ChartDrawing = { id: crypto.randomUUID(), type: tool, points: [point], color: "#6cb6ff", width: 2 };
      onChange([...drawings, item]); setSelected(item.id); setTool("select"); return;
    }
    if (draft) {
      const item = { ...draft, points: [draft.points[0], point] };
      onChange([...drawings, item]); setSelected(item.id); setDraft(null); gesture.current = null; setTool("select"); return;
    }
    const item: ChartDrawing = { id: crypto.randomUUID(), type: tool, points: [point, point], color: "#6cb6ff", width: 2 };
    setDraft(item);
    gesture.current = { kind: "create", start: point };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: React.PointerEvent<SVGGElement>) => {
    const point = pointAt(event);
    if (!point) return;
    const g = gesture.current;
    if (tool !== "select" && draft && (!g || g.kind === "create")) {
      setDraft({ ...draft, points: [draft.points[0], point] });
      if (g && (point.time !== g.start.time || Math.abs(point.price - g.start.price) > 0)) g.moved = true;
      return;
    }
    if (!g?.original) return;
    const original = g.original;
    const points = g.kind === "anchor" ? original.points.map((p, i) => i === g.anchor ? point : p) :
      original.points.map((p) => ({ time: p.time + point.time - g.start.time, price: p.price + point.price - g.start.price }));
    setDraft({ ...original, points });
    g.moved = true;
  };

  const up = (event: React.PointerEvent<SVGGElement>) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "create") {
      if (g.moved && draft) { onChange([...drawings, draft]); setSelected(draft.id); setDraft(null); setTool("select"); }
    } else if (g.moved && draft) {
      onChange(drawings.map((d) => d.id === draft.id ? draft : d));
      setDraft(null);
    }
    gesture.current = null;
  };

  return <g onPointerMove={move} onPointerUp={up} onPointerCancel={() => { gesture.current = null; setDraft(null); }}>
    {drawings.filter((d) => d.id !== draft?.id).map((d) => renderDrawing(d))}
    {draft && renderDrawing(draft, true)}
    {tool !== "select" && <rect x="0" y="0" width={plotWidth} height={plotHeight} fill="transparent" style={{ cursor: "crosshair" }} onPointerDown={down} />}
  </g>;
}
