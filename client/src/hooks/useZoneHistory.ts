import { useEffect, useState } from "react";
import { fetchDerivCandles, type HistoryCandle } from "@/lib/derivFeed";

const ZONE_GRANULARITY = 14400;
const REFRESH_MS = 15 * 60 * 1000;
const cache = new Map<string, { candles: HistoryCandle[]; loadedAt: number }>();

/** H4 candles for the selected market, refreshed every 15 minutes. */
export function useZoneHistory(symbol: string) {
  const [candles, setCandles] = useState<HistoryCandle[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let loadingRequest = false;
    const controller = new AbortController();
    const saved = cache.get(symbol);
    setCandles(saved?.candles ?? []);
    setLoading(!saved);

    const load = () => {
      const cached = cache.get(symbol);
      if (cached && Date.now() - cached.loadedAt < REFRESH_MS) {
        setCandles(cached.candles);
        setLoading(false);
        return;
      }
      if (loadingRequest) return;
      loadingRequest = true;
      fetchDerivCandles(symbol, ZONE_GRANULARITY, 500, controller.signal)
        .then((result) => {
          if (cancelled) return;
          cache.set(symbol, { candles: result, loadedAt: Date.now() });
          setCandles(result);
        })
        .catch(() => { /* Keep cached candles if the refresh fails. */ })
        .finally(() => {
          loadingRequest = false;
          if (!cancelled) setLoading(false);
        });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; controller.abort(); clearInterval(timer); };
  }, [symbol]);

  return { candles, loading };
}
