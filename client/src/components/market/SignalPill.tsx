import { Activity, TrendingDown, TrendingUp } from "lucide-react";
import type { Direction } from "@/lib/indicators";

export function SignalPill({ direction }: { direction: Direction }) {
  const label = direction === "rise" ? "RISE BIAS" : direction === "fall" ? "FALL BIAS" : "NO SIGNAL";
  const Icon = direction === "rise" ? TrendingUp : direction === "fall" ? TrendingDown : Activity;
  return <span className={`signal-pill signal-${direction}`}><Icon size={14} />{label}</span>;
}
