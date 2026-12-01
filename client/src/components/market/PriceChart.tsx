import { Activity } from "lucide-react";
import type { Tick } from "@/lib/indicators";
import { formatPrice, formatTime } from "@/lib/indicators";

export function PriceChart({ ticks, precision }: { ticks: Tick[]; precision: number }) {
  const values = ticks.slice(-120);
  if (values.length < 2) {
    return (
      <div className="chart-wait">
        <span className="chart-wait-mark"><Activity size={18} /></span>
        <span>{values.length ? "Collecting the first price moves…" : "Waiting for live price ticks…"}</span>
      </div>
    );
  }
  const width = 880;
  const height = 248;
  const padX = 5;
  const padTop = 14;
  const padBottom = 18;
  const min = Math.min(...values.map((tick) => tick.quote));
  const max = Math.max(...values.map((tick) => tick.quote));
  const range = max - min || 1;
  const points = values.map((tick, index) => ({
    x: padX + (index / Math.max(1, values.length - 1)) * (width - padX * 2),
    y: height - padBottom - ((tick.quote - min) / range) * (height - padTop - padBottom),
    tick,
  }));
  const line = points.map(({ x, y }, index) => `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${width - padX},${height - padBottom} L${padX},${height - padBottom} Z`;
  const latest = points[points.length - 1];
  return (
    <div className="price-chart">
      <div className="chart-scale">
        <span>{formatPrice(max, precision)}</span>
        <span>{formatPrice((max + min) / 2, precision)}</span>
        <span>{formatPrice(min, precision)}</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Recent live price ticks">
        <defs>
          <linearGradient id="tickwise-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#b7f36b" stopOpacity=".19" />
            <stop offset="100%" stopColor="#b7f36b" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3].map((lineNo) => <line key={lineNo} x1="0" x2={width} y1={padTop + lineNo * 70} y2={padTop + lineNo * 70} className="chart-gridline" />)}
        <path d={area} fill="url(#tickwise-area)" />
        <path d={line} fill="none" className="chart-line" />
        <circle cx={latest.x} cy={latest.y} r="4" className="chart-dot" />
      </svg>
      <div className="chart-times"><span>{formatTime(values[0]?.epoch)}</span><span>LAST {values.length} TICKS</span><span>{formatTime(values[values.length - 1]?.epoch)}</span></div>
    </div>
  );
}
