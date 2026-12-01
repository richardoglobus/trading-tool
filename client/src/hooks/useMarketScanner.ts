import { useEffect, useRef, useState } from "react";
import { openDerivFeed, type FeedStatus } from "@/lib/derivFeed";
import type { Tick } from "@/lib/indicators";

const SCANNER_BUFFER = 200;

/**
 * Scans SEVERAL markets at once on a single public socket and keeps a
 * rolling window of ticks per symbol for analysis and bot strategies.
 */
export function useMarketScanner(symbols: string[]) {
  const [status, setStatus] = useState<FeedStatus>("connecting");
  const [error, setError] = useState("");
  const [ticksBySymbol, setTicksBySymbol] = useState<Record<string, Tick[]>>({});
  const sequences = useRef<Record<string, number>>({});
  const key = symbols.join(",");

  useEffect(() => {
    sequences.current = {};
    setTicksBySymbol({});
    setError("");

    const handle = openDerivFeed(symbols, {
      onTick: (symbol, raw) => {
        const next = (sequences.current[symbol] ?? 0) + 1;
        sequences.current[symbol] = next;
        const tick: Tick = { seq: next, ...raw };
        setTicksBySymbol((current) => ({
          ...current,
          [symbol]: [...(current[symbol] ?? []), tick].slice(-SCANNER_BUFFER),
        }));
      },
      onStatus: setStatus,
      onError: setError,
    });

    return () => handle.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { status, error, ticksBySymbol };
}
