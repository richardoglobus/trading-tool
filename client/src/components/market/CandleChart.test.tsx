import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CandleChart } from "./CandleChart";

/** Zigzag candles (M15 or H4 style) around 3,650 so zones and swings exist. */
function zigzag(count: number, step: number, base: number, amp: number) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i / 6) * amp + Math.sin(i / 17) * amp * 0.6;
    const close = base + wave;
    out.push({ epoch: 1_700_000_000 + i * step, open: close - 0.5, high: close + 1.5, low: close - 1.5, close });
  }
  return out;
}

describe("CandleChart analysis overlay", () => {
  const history = zigzag(200, 900, 3650, 25);
  const zones = zigzag(300, 14400, 3650, 45);
  const render = (showAnalysis: boolean) =>
    renderToStaticMarkup(
      <CandleChart ticks={[]} precision={2} bucketSeconds={900} showSma={false} history={history} zoneHistory={zones} showAnalysis={showAnalysis} />,
    );

  it("draws the banner, zones, swing labels and key level when analysis is on", () => {
    const html = render(true);
    expect(html).toContain("analysis-banner");
    expect(html).toMatch(/RESISTANCE|resistance/);
    expect(html).toMatch(/SUPPORT|support/);
    expect(html).toMatch(/>(HH|HL|LH|LL)</);
    expect(html).toContain("plot-clip");
  });

  it("draws none of it when analysis is off", () => {
    const html = render(false);
    expect(html).not.toContain("analysis-banner");
    expect(html).not.toMatch(/RESISTANCE|SUPPORT/);
    expect(html).not.toMatch(/>(HH|HL|LH|LL)</);
    expect(html).not.toContain("polyline");
  });
});
