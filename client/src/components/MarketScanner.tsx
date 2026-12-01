import { Radar, Star } from "lucide-react";
import type { FeedStatus } from "@/lib/derivFeed";
import type { Direction, Tick } from "@/lib/indicators";
import { crossoverDirection, evenOdd, formatPrice, smaFromTicks } from "@/lib/indicators";
import { SignalPill } from "./market/SignalPill";

export type Market = { symbol: string; label: string; short: string; category: string };

type ScannerRow = {
  market: Market;
  ticks: Tick[];
  price: number | null;
  precision: number;
  fast: number | null;
  slow: number | null;
  direction: Direction;
  evenShare: number | null;
};

function analyze(market: Market, ticks: Tick[]): ScannerRow {
  const latest = ticks[ticks.length - 1];
  const { even } = evenOdd(ticks.slice(-100));
  return {
    market,
    ticks,
    price: latest?.quote ?? null,
    precision: latest?.precision ?? 2,
    fast: smaFromTicks(ticks, 5),
    slow: smaFromTicks(ticks, 20),
    direction: crossoverDirection(ticks, 5, 20),
    evenShare: ticks.length ? (even / Math.min(100, ticks.length)) * 100 : null,
  };
}

/**
 * MARKET SCANNER: watches every supported index at once and shows a live
 * analysis table — price, SMA trend, and even/odd digit bias per market.
 */
export function MarketScanner({
  markets,
  ticksBySymbol,
  status,
  activeSymbol,
  onSelect,
  favorites = [],
  onToggleFavorite,
}: {
  markets: Market[];
  ticksBySymbol: Record<string, Tick[]>;
  status: FeedStatus;
  activeSymbol: string;
  onSelect: (symbol: string) => void;
  favorites?: string[];
  onToggleFavorite?: (symbol: string) => void;
}) {
  const favoriteRows = markets
    .filter((market) => favorites.includes(market.symbol))
    .map((market) => analyze(market, ticksBySymbol[market.symbol] ?? []));
  const categories = [...new Set(markets.map((market) => market.category))];

  const renderTable = (rows: ScannerRow[], keyPrefix: string) => (
    <div className="scanner-table-wrap">
      <table className="scanner-table">
        <thead>
          <tr>
            <th>MARKET</th><th>PRICE</th><th>SMA 5</th><th>SMA 20</th><th>TREND</th><th>EVEN%</th><th>TICKS</th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={keyPrefix + row.market.symbol} className={row.market.symbol === activeSymbol ? "scanner-row-active" : ""}>
              <td data-label="Market"><strong>{row.market.label}</strong><small>{row.market.symbol}</small></td>
              <td data-label="Price">{formatPrice(row.price, row.precision)}</td>
              <td data-label="SMA 5">{formatPrice(row.fast, row.precision)}</td>
              <td data-label="SMA 20">{formatPrice(row.slow, row.precision)}</td>
              <td data-label="Trend"><SignalPill direction={row.direction} /></td>
              <td data-label="Even%">{row.evenShare === null ? "—" : `${row.evenShare.toFixed(1)}%`}</td>
              <td data-label="Ticks">{row.ticks.length}</td>
              <td data-label="Actions">
                <div className="scanner-actions">
                  <button
                    type="button"
                    className={`scanner-star ${favorites.includes(row.market.symbol) ? "starred" : ""}`}
                    title={favorites.includes(row.market.symbol) ? "Remove from favorites" : "Add to favorites"}
                    aria-label={favorites.includes(row.market.symbol) ? `Remove ${row.market.label} from favorites` : `Add ${row.market.label} to favorites`}
                    onClick={() => onToggleFavorite?.(row.market.symbol)}
                  ><Star size={13} /></button>
                  <button
                    type="button"
                    className="button-quiet scanner-open"
                    disabled={row.market.symbol === activeSymbol}
                    onClick={() => onSelect(row.market.symbol)}
                  >
                    {row.market.symbol === activeSymbol ? "Monitoring" : "Open"}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <section className="panel scanner-panel">
      <div className="panel-heading">
        <div><span className="panel-kicker">MARKET SCANNER</span><h2>All-markets analysis</h2></div>
        <span className="icon-tile"><Radar size={17} className={status === "live" ? "spin-slow" : ""} /></span>
      </div>
      <p className="scanner-intro">Tap the ★ to pin a market — favorites stay at the top. Signals describe recent movement only; they never predict the next tick.</p>
      {favoriteRows.length > 0 && (
        <div className="scanner-group">
          <div className="scanner-group-head favorites"><span><Star size={11} /> Favorites</span><small>{favoriteRows.length} pinned</small></div>
          {renderTable(favoriteRows, "fav-")}
        </div>
      )}
      {categories.map((category) => {
        const rows = markets
          .filter((market) => market.category === category)
          .map((market) => analyze(market, ticksBySymbol[market.symbol] ?? []));
        const warm = rows.filter((row) => row.ticks.length > 0).length;
        return (
          <div className="scanner-group" key={category}>
            <div className="scanner-group-head"><span>{category}</span><small>{warm}/{rows.length} streaming</small></div>
            {renderTable(rows, category)}
          </div>
        );
      })}
      <p className="scanner-footnote">EVEN% is the share of even last digits over the most recent 100 ticks per market — descriptive statistics only. Forex, metals and crypto rows stream on Deriv's OTC feeds; some stream slower than the 1s indices.</p>
    </section>
  );
}
