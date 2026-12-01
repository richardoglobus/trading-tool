import { useEffect, useRef, useState } from "react";
import { openDerivFeed, type FeedStatus, type HistoryCandle } from "@/lib/derivFeed";
import type { Tick } from "@/lib/indicators";

const MAX_TICKS = 1200;

/** Live tick stream (plus optional historical candles) for ONE market. */
export function useDerivFeed(symbol: string, historyGranularity?: number) {
  const [status, setStatus] = useState<FeedStatus>("connecting");
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [history, setHistory] = useState<HistoryCandle[]>([]);
  const [error, setError] = useState("");
  const sequence = useRef(0);

  useEffect(() => {
    sequence.current = 0;
    setTicks([]);
    setHistory([]);
    setError("");

    const handle = openDerivFeed(
      [symbol],
      {
        onTick: (_feedSymbol, raw) => {
          sequence.current += 1;
          setTicks((current) =>
            [...current, { seq: sequence.current, ...raw }].slice(-MAX_TICKS),
          );
        },
        onStatus: setStatus,
        onError: setError,
      },
      historyGranularity
        ? { historyGranularity, onHistory: (_historySymbol, candles) => setHistory(candles) }
        : {},
    );

    return () => handle.close();
  }, [symbol, historyGranularity]);

  return { status, ticks, history, error };
}
