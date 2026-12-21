/**
 * Connection manager for Deriv's PUBLIC tick feed. No account, token, or
 * credentials are used — this is the same public stream as before, but now
 * it can subscribe to several symbols on one socket (needed by the scanner
 * and bots) and is shared by every hook.
 */

export const FEED_ENDPOINTS = [
  "wss://ws.derivws.com/websockets/v3",
  "wss://api.derivws.com/trading/v1/options/ws/public",
  "wss://ws.binaryws.com/websockets/v3",
];

export type FeedStatus = "connecting" | "live" | "disconnected" | "error";

export type RawTick = { quote: number; epoch: number; precision: number };

export type FeedHandlers = {
  onTick: (symbol: string, tick: RawTick) => void;
  onStatus: (status: FeedStatus) => void;
  onError: (message: string) => void;
};

export type FeedHandle = { close: () => void };

export type HistoryCandle = { epoch: number; open: number; high: number; low: number; close: number };

export type FeedOptions = {
  /** Request historical candles (seconds; 60/300/900/1800/3600 supported by Deriv). */
  historyGranularity?: number;
  /** Called once per connection with the loaded history. */
  onHistory?: (symbol: string, candles: HistoryCandle[]) => void;
};

const STALE_MS = 8000;
const FIRST_TICK_TIMEOUT_MS = 12000;

export function openDerivFeed(
  symbols: string[],
  handlers: FeedHandlers,
  options: FeedOptions = {},
): FeedHandle {
  let closed = false;
  let socket: WebSocket | null = null;
  let endpointIndex = 0;
  let retryDelay = 1800;
  let receivedTick = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let messageTimer: ReturnType<typeof setTimeout> | undefined;
  let staleTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (retryTimer) clearTimeout(retryTimer);
    if (messageTimer) clearTimeout(messageTimer);
    if (staleTimer) clearTimeout(staleTimer);
  };

  const scheduleRetry = () => {
    if (closed) return;
    handlers.onStatus("disconnected");
    clearTimers();
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(15000, Math.round(retryDelay * 1.7));
  };

  const forwardTick = (symbol: string, raw: RawTick) => {
    receivedTick = true;
    retryDelay = 1800;
    handlers.onTick(symbol, raw);
    handlers.onStatus("live");
    if (staleTimer) clearTimeout(staleTimer);
    staleTimer = setTimeout(() => {
      if (closed) return;
      handlers.onStatus("disconnected");
      handlers.onError("No live tick arrived for 8 seconds. Reconnecting…");
      if (socket?.readyState === WebSocket.OPEN) socket.close();
    }, STALE_MS);
  };

  const connect = () => {
    if (closed) return;
    receivedTick = false;
    handlers.onStatus("connecting");
    try {
      socket = new WebSocket(FEED_ENDPOINTS[endpointIndex]);
    } catch {
      scheduleRetry();
      return;
    }
    const current = socket;

    messageTimer = setTimeout(() => {
      if (!closed && !receivedTick && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) {
        handlers.onError("No tick response yet; trying another public feed address.");
        current.close();
      }
    }, FIRST_TICK_TIMEOUT_MS);

    current.onopen = () => {
      if (closed) return;
      try {
        // Historical candles first (single monitored symbol), then live ticks.
        if (options.historyGranularity && symbols.length === 1) {
          current.send(JSON.stringify({
            ticks_history: symbols[0],
            adjust_start_time: 1,
            count: 1000,
            end: "latest",
            style: "candles",
            granularity: options.historyGranularity,
            req_id: 1,
          }));
        }
        symbols.forEach((symbol, index) => {
          current.send(JSON.stringify({ ticks: symbol, subscribe: 1, req_id: index + 2 }));
        });
      } catch {
        current.close();
      }
    };

    current.onmessage = (event) => {
      if (closed) return;
      try {
        const data = JSON.parse(String(event.data));
        if (data?.error?.message) {
          handlers.onError(String(data.error.message));
          if (!receivedTick) current.close();
          return;
        }
        if (data?.msg_type === "candles" && Array.isArray(data?.candles)) {
          // Historical OHLC response (only when history was requested).
          if (!options.historyGranularity) return;
          const history: HistoryCandle[] = [];
          for (const candle of data.candles) {
            const epoch = Number(candle.epoch);
            const open = Number(candle.open);
            const high = Number(candle.high);
            const low = Number(candle.low);
            const close = Number(candle.close);
            if (!Number.isFinite(epoch) || !Number.isFinite(open) || !Number.isFinite(close)) continue;
            history.push({
              epoch,
              open,
              close,
              high: Number.isFinite(high) ? high : Math.max(open, close),
              low: Number.isFinite(low) ? low : Math.min(open, close),
            });
          }
          if (history.length) options.onHistory?.(String(data.echo_req?.ticks_history ?? symbols[0]), history);
          return;
        }
        if (data?.msg_type === "ohlc") return; // candles update themselves from live ticks
        if (data?.msg_type === "tick" && data?.tick) {
          const quote = Number(data.tick.quote);
          if (!Number.isFinite(quote)) return;
          const epochValue = Number(data.tick.epoch);
          const precisionValue = Number(data.tick.pip_size);
          forwardTick(String(data.tick.symbol ?? symbols[0]), {
            quote,
            epoch: Number.isFinite(epochValue) ? epochValue : Math.floor(Date.now() / 1000),
            precision: Number.isFinite(precisionValue)
              ? Math.min(6, Math.max(0, precisionValue))
              : 2,
          });
        }
      } catch {
        handlers.onError("The feed sent a response that could not be read. Reconnecting…");
      }
    };

    current.onerror = () => {
      if (!closed) handlers.onError("The public feed connection was interrupted. Reconnecting…");
    };

    current.onclose = () => {
      if (closed) return;
      if (!receivedTick) endpointIndex = (endpointIndex + 1) % FEED_ENDPOINTS.length;
      scheduleRetry();
    };
  };

  connect();
  return {
    close() {
      closed = true;
      clearTimers();
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
    },
  };
}

/**
 * One-shot request for historical candles (no live subscription). Used to
 * build support/resistance zones from a higher timeframe (e.g. H4) while the
 * chart itself shows a lower one (e.g. M15). Tries each public endpoint in turn.
 */
export function fetchDerivCandles(symbol: string, granularity: number, count = 500, signal?: AbortSignal): Promise<HistoryCandle[]> {
  return new Promise((resolve, reject) => {
    const sockets: WebSocket[] = [];
    let finished = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (error: Error | null, candles: HistoryCandle[] = []) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      for (const socket of sockets) {
        socket.onclose = null;
        socket.onerror = null;
        socket.onmessage = null;
        try { socket.close(); } catch { /* already closed */ }
      }
      if (error) reject(error);
      else resolve(candles);
    };
    const onAbort = () => finish(new Error("aborted"));
    const fail = () => {
      if (++failures >= FEED_ENDPOINTS.length) finish(new Error("Could not load higher-timeframe candles."));
    };

    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => finish(new Error("Candle history timed out.")), 12000);

    for (const endpoint of FEED_ENDPOINTS) {
      let socket: WebSocket;
      try {
        socket = new WebSocket(endpoint);
        sockets.push(socket);
      } catch { fail(); continue; }
      let failed = false;
      const markFailed = () => {
        if (failed || finished) return;
        failed = true;
        fail();
        try { socket.close(); } catch { /* already closed */ }
      };
      socket.onopen = () => {
        if (finished) return;
        try {
          socket.send(JSON.stringify({
            ticks_history: symbol, adjust_start_time: 1, count,
            end: "latest", style: "candles", granularity, req_id: 900,
          }));
        } catch { markFailed(); }
      };
      socket.onmessage = (event) => {
        if (finished || failed) return;
        try {
          const data = JSON.parse(String(event.data));
          if (data?.error) { markFailed(); return; }
          if (data?.msg_type !== "candles" || !Array.isArray(data.candles)) return;
          const out: HistoryCandle[] = [];
          for (const candle of data.candles) {
            const epoch = Number(candle.epoch);
            const open = Number(candle.open);
            const close = Number(candle.close);
            const high = Number(candle.high);
            const low = Number(candle.low);
            if (!Number.isFinite(epoch) || !Number.isFinite(open) || !Number.isFinite(close)) continue;
            out.push({
              epoch, open, close,
              high: Number.isFinite(high) ? high : Math.max(open, close),
              low: Number.isFinite(low) ? low : Math.min(open, close),
            });
          }
          if (out.length) finish(null, out);
          else markFailed();
        } catch { /* ignore malformed frame */ }
      };
      socket.onerror = markFailed;
      socket.onclose = markFailed;
    }
  });
}
