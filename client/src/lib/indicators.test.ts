import { describe, expect, it } from "vitest";
import {
  crossoverDirection,
  digitCounts,
  evenOdd,
  lastDigit,
  sma,
  smaFromTicks,
  type Tick,
} from "./indicators";

function makeTicks(quotes: number[], precision = 2): Tick[] {
  return quotes.map((quote, index) => ({
    seq: index + 1,
    quote,
    epoch: 1700000000 + index,
    precision,
  }));
}

describe("sma", () => {
  it("returns null until enough values exist", () => {
    expect(sma([1, 2], 5)).toBeNull();
  });

  it("computes the mean of the last period values", () => {
    expect(sma([1, 2, 3, 4], 2)).toBe(3.5);
    expect(sma([10, 20, 30], 3)).toBe(20);
  });

  it("rejects invalid periods", () => {
    expect(sma([1, 2, 3], 0)).toBeNull();
  });
});

describe("smaFromTicks", () => {
  it("ignores malformed quotes", () => {
    const ticks = [
      ...makeTicks([1, 2, 3]),
      { seq: 4, quote: Number.NaN, epoch: 1, precision: 2 },
      ...makeTicks([4, 5]).map((tick, i) => ({ ...tick, seq: 5 + i })),
    ];
    expect(smaFromTicks(ticks, 5)).toBe(3);
  });
});

describe("crossoverDirection", () => {
  it("is flat without enough data", () => {
    expect(crossoverDirection(makeTicks([1, 2, 3]), 5, 20)).toBe("flat");
  });

  it("signals rise when fast is above slow", () => {
    const quotes = Array.from({ length: 25 }, (_, i) => 100 + i);
    quotes[24] = 200; // fast SMA jumps above slow
    expect(crossoverDirection(makeTicks(quotes))).toBe("rise");
  });

  it("signals fall when fast is below slow", () => {
    const quotes = Array.from({ length: 25 }, (_, i) => 200 - i);
    quotes[24] = 10;
    expect(crossoverDirection(makeTicks(quotes))).toBe("fall");
  });

  it("is flat when averages are equal", () => {
    const quotes = Array.from({ length: 20 }, () => 100);
    expect(crossoverDirection(makeTicks(quotes))).toBe("flat");
  });
});

describe("lastDigit", () => {
  it("extracts the last decimal digit with precision", () => {
    expect(lastDigit({ quote: 4532.17, precision: 2 })).toBe(7);
    expect(lastDigit({ quote: 100.5, precision: 1 })).toBe(5);
    expect(lastDigit({ quote: -12.34, precision: 2 })).toBe(4);
  });
});

describe("digitCounts / evenOdd", () => {
  it("counts digits and parity", () => {
    const ticks = makeTicks([0.10, 0.11, 0.12, 0.13, 0.14]);
    expect(digitCounts(ticks)).toEqual([1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
    const { even, odd } = evenOdd(ticks);
    expect(even).toBe(3);
    expect(odd).toBe(2);
  });
});
