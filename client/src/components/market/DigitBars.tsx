import type { Tick } from "@/lib/indicators";
import { digitCounts } from "@/lib/indicators";

export function DigitBars({ ticks }: { ticks: Tick[] }) {
  const counts = digitCounts(ticks);
  const maximum = Math.max(1, ...counts);
  return (
    <div className="digit-chart">
      {counts.map((count, digit) => {
        const height = ticks.length ? Math.max(count ? 7 : 2, (count / maximum) * 100) : 2;
        return (
          <div className="digit-column" key={digit}>
            <span className="digit-count">{count || ""}</span>
            <div className="digit-bar-track"><div className={`digit-bar ${digit % 2 ? "digit-bar-alt" : ""}`} style={{ height: `${height}%` }} /></div>
            <span className="digit-label">{digit}</span>
          </div>
        );
      })}
    </div>
  );
}
