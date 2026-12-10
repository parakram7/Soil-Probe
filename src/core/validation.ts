export interface ValidationPair {
  known: number;
  predicted: number;
}

export interface ValidationMetrics {
  n: number;
  bias: number;
  mae: number;
  rmse: number;
  /** Mean absolute percentage error over pairs with known ≠ 0; null if none. */
  mape: number | null;
  nPercent: number;
  nZeroExcluded: number;
}

/**
 * Predicted-vs-known metrics. Percentage errors exclude zero references
 * because a relative error against 0 is undefined. Validation never refits.
 */
export function validationMetrics(pairs: ValidationPair[]): ValidationMetrics | null {
  const ok = pairs.filter((p) => Number.isFinite(p.known) && Number.isFinite(p.predicted));
  if (ok.length === 0) return null;
  const errs = ok.map((p) => p.predicted - p.known);
  const n = ok.length;
  const bias = errs.reduce((s, e) => s + e, 0) / n;
  const mae = errs.reduce((s, e) => s + Math.abs(e), 0) / n;
  const rmse = Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / n);
  const nonZero = ok.filter((p) => p.known !== 0);
  const mape = nonZero.length
    ? (nonZero.reduce((s, p) => s + Math.abs((p.predicted - p.known) / p.known), 0) / nonZero.length) * 100
    : null;
  return { n, bias, mae, rmse, mape, nPercent: nonZero.length, nZeroExcluded: n - nonZero.length };
}
