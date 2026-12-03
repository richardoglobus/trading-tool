/** Deriv's forex/metal OTC symbols use minute based Rise/Fall contracts;
 * synthetic indices support tick based expiries. */
export function derivDurationUnit(symbol: string): "t" | "m" {
  return /^frx/i.test(symbol) ? "m" : "t";
}
