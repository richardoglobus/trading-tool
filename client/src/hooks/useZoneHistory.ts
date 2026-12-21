import { useEffect, useState } from "react";
import { fetchDerivCandles, type HistoryCandle } from "@/lib/derivFeed";

const ZONE_GRANULARITY = 14400; // H4 candles build the support/resistance zones
const REFRESH_MS = 15 * 60 * 1000;

/** H4 candles for the selected market, refreshed every 15 minutes. */
export function useZoneHistory(symbol: string) {
  const [candles, setCandles] = useState<HistoryCandle[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setCandles([]);
    setLoading(true);

    const load = () => {
      fetchDerivCandles(symbol, ZONE_GRANULARITY, 500, controller.signal)
        .then((result) => { if (!cancelled) setCandles(result); })
        .catch(() => { /* keep the last good zones */ })
        .finally(() => { if (!cancelled) setLoading(false); });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; controller.abort(); clearInterval(timer); };
  }, [symbol]);

  return { candles, loading };
}
