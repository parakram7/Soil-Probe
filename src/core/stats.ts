export function mean(v: number[]): number {
  if (v.length === 0) return NaN;
  let s = 0;
  for (const x of v) s += x;
  return s / v.length;
}

/** Sample standard deviation (n − 1). NaN for fewer than 2 values. */
export function sampleSd(v: number[]): number {
  if (v.length < 2) return NaN;
  const m = mean(v);
  let s = 0;
  for (const x of v) s += (x - m) * (x - m);
  return Math.sqrt(s / (v.length - 1));
}

export interface LinearFit {
  slope: number;
  intercept: number;
  r2: number;
  /** sqrt(SSE / (n − 2)); null when n ≤ 2. */
  residualSd: number | null;
  n: number;
  residuals: number[];
  fitted: number[];
  /** Standard error of the slope; null when n ≤ 2. */
  slopeSe: number | null;
}

/** Two-sided 95% Student t critical value for df degrees of freedom. */
export function tCrit95(df: number): number {
  const table = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
  if (df < 1) return NaN;
  if (df <= 30) return table[df - 1];
  if (df <= 40) return 2.042 - (df - 30) * (2.042 - 2.021) / 10;
  if (df <= 60) return 2.021 - (df - 40) * (2.021 - 2.0) / 20;
  if (df <= 120) return 2.0 - (df - 60) * (2.0 - 1.98) / 60;
  return 1.96;
}

/**
 * Ordinary least-squares y = m·x + b. Not forced through zero; slope sign is
 * not constrained. Throws if x has no spread.
 */
export function linearRegression(x: number[], y: number[]): LinearFit {
  if (x.length !== y.length) throw new Error('x and y must have equal length');
  const n = x.length;
  if (n < 2) throw new Error('At least two points are needed for a line');
  const mx = mean(x);
  const my = mean(y);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2;
    sxy += (x[i] - mx) * (y[i] - my);
    syy += (y[i] - my) ** 2;
  }
  if (sxx === 0) throw new Error('All concentrations are identical; a slope cannot be estimated');
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const fitted = x.map((xi) => slope * xi + intercept);
  const residuals = y.map((yi, i) => yi - fitted[i]);
  const sse = residuals.reduce((s, r) => s + r * r, 0);
  const r2 = syy === 0 ? NaN : 1 - sse / syy;
  const residualSd = n > 2 ? Math.sqrt(sse / (n - 2)) : null;
  const slopeSe = residualSd === null ? null : residualSd / Math.sqrt(sxx);
  return { slope, intercept, r2, residualSd, n, residuals, fitted, slopeSe };
}
