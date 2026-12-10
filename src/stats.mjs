// Evidence statistics for strategy evaluation. Pure functions, deterministic
// given a seed. References are listed in docs/research-standards.md.
const EULER_GAMMA = 0.5772156649015329;

export function normCdf(x) {
  // Abramowitz & Stegun 7.1.26 on erf; absolute error below 1.5e-7.
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

export function normInv(p) {
  // Acklam's rational approximation; relative error below 1.2e-9.
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - low) return -normInv(1 - p);
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export function moments(xs) {
  const n = xs.length;
  if (!n) return { n: 0, mean: null, sd: null, skew: null, kurtosis: null };
  const mean = xs.reduce((s, x) => s + x, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const x of xs) { const d = x - mean; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
  const sd = n > 1 ? Math.sqrt(m2 / (n - 1)) : null, pop = m2 / n;
  // Skewness and raw (non-excess) kurtosis use population moments, as in Bailey & López de Prado.
  return { n, mean, sd, skew: pop > 0 ? (m3 / n) / pop ** 1.5 : 0, kurtosis: pop > 0 ? (m4 / n) / (pop * pop) : 3 };
}

// Per-period Sharpe ratio (not annualized). Null when it cannot be estimated.
export function sharpe(xs) {
  const m = moments(xs);
  return m.sd > 0 ? m.mean / m.sd : null;
}

export function tStat(xs) {
  const m = moments(xs);
  return m.sd > 0 ? m.mean / (m.sd / Math.sqrt(m.n)) : null;
}

// Probabilistic Sharpe Ratio: P(true Sharpe > benchmark) given sample length,
// skewness and kurtosis. All Sharpe inputs are per-period.
export function probabilisticSharpe(sr, n, skew, kurtosis, benchmark = 0) {
  if (!Number.isFinite(sr) || n < 3) return null;
  const variance = 1 - skew * sr + (kurtosis - 1) / 4 * sr * sr;
  if (!(variance > 0)) return null;
  return normCdf((sr - benchmark) * Math.sqrt(n - 1) / Math.sqrt(variance));
}

// Expected maximum Sharpe among `trials` unskilled strategies whose Sharpe
// estimates have variance `variance` (False Strategy Theorem).
export function expectedMaxSharpe(variance, trials) {
  if (!(trials > 1) || !(variance > 0)) return 0;
  return Math.sqrt(variance) * ((1 - EULER_GAMMA) * normInv(1 - 1 / trials) + EULER_GAMMA * normInv(1 - 1 / (trials * Math.E)));
}

// Deflated Sharpe Ratio: PSR measured against the best result luck alone
// would be expected to produce across all the trials that were run.
export function deflatedSharpe(xs, trials, trialVariance) {
  const m = moments(xs), sr = m.sd > 0 ? m.mean / m.sd : null;
  if (sr === null || m.n < 3) return { sharpe: sr, benchmark: null, probability: null };
  // Under the null every trial has zero true Sharpe, so the estimates still
  // scatter with variance about 1/(n-1). Never use less than that.
  const variance = Math.max(trialVariance ?? 0, 1 / (m.n - 1));
  const benchmark = expectedMaxSharpe(variance, trials);
  return { sharpe: sr, benchmark, probability: probabilisticSharpe(sr, m.n, m.skew, m.kurtosis, benchmark) };
}

// Observations needed before the Sharpe estimate exceeds `benchmark` with the given confidence.
export function minTrackRecord(sr, skew, kurtosis, benchmark = 0, confidence = 0.95) {
  if (!Number.isFinite(sr) || sr <= benchmark) return null;
  const z = normInv(confidence);
  return 1 + (1 - skew * sr + (kurtosis - 1) / 4 * sr * sr) * (z / (sr - benchmark)) ** 2;
}

export function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Stationary block bootstrap (Politis & Romano) confidence interval for the
// mean. Blocks preserve short-range dependence between consecutive days.
export function bootstrapMeanInterval(xs, { resamples = 5000, confidence = 0.95, seed = 1, blockLength } = {}) {
  const n = xs.length;
  if (n < 2) return null;
  const length = blockLength ?? Math.max(1, Math.round(Math.cbrt(n))), jump = 1 / length, random = seededRandom(seed);
  const means = new Float64Array(resamples);
  for (let r = 0; r < resamples; r++) {
    let index = Math.floor(random() * n), total = 0;
    for (let i = 0; i < n; i++) {
      total += xs[index];
      index = random() < jump ? Math.floor(random() * n) : (index + 1) % n;
    }
    means[r] = total / n;
  }
  means.sort();
  const tail = (1 - confidence) / 2, at = q => means[Math.min(resamples - 1, Math.max(0, Math.floor(q * resamples)))];
  return { lower: at(tail), upper: at(1 - tail), confidence, resamples, blockLength: length };
}

export function maxDrawdown(pnl) {
  let equity = 0, peak = 0, worst = 0;
  for (const x of pnl) { equity += x; peak = Math.max(peak, equity); worst = Math.max(worst, peak - equity); }
  return worst;
}

function combinations(n, k) {
  const out = [], pick = [];
  (function walk(start) {
    if (pick.length === k) { out.push([...pick]); return; }
    for (let i = start; i <= n - (k - pick.length); i++) { pick.push(i); walk(i + 1); pick.pop(); }
  })(0);
  return out;
}

// Probability of Backtest Overfitting by combinatorially symmetric
// cross-validation (Bailey, Borwein, López de Prado & Zhu). `series` is one
// equally long array of per-period results per strategy. Returns the share of
// in-sample/out-of-sample splits where the in-sample winner finishes at or
// below the out-of-sample median.
export function backtestOverfitting(series, maxBlocks = 8, minBlockSize = 5) {
  const count = series.length, periods = series[0]?.length ?? 0;
  if (count < 2 || series.some(s => s.length !== periods)) return null;
  let blocks = Math.min(maxBlocks, Math.floor(periods / minBlockSize));
  blocks -= blocks % 2;
  if (blocks < 4) return null;
  // Use every period: block sizes differ by at most one.
  const bounds = Array.from({ length: blocks + 1 }, (_, b) => Math.round(b * periods / blocks));
  const score = (s, chosen) => sharpe(chosen.flatMap(b => s.slice(bounds[b], bounds[b + 1])));
  const all = [...Array(blocks).keys()], logits = [];
  for (const inSample of combinations(blocks, blocks / 2)) {
    const outSample = all.filter(b => !inSample.includes(b));
    // A strategy without a measurable Sharpe in a half (it never traded, say) is left out of that ranking.
    const inScores = series.map(s => score(s, inSample)), outScores = series.map(s => score(s, outSample));
    const ranked = inScores.map((x, i) => i).filter(i => inScores[i] !== null);
    if (!ranked.length) continue;
    const best = ranked.reduce((a, i) => (inScores[i] > inScores[a] ? i : a));
    if (outScores[best] === null) continue;
    const others = outScores.filter(x => x !== null);
    if (others.length < 2) continue;
    // Mid-rank handles ties.
    const below = others.filter(x => x < outScores[best]).length, equal = others.filter(x => x === outScores[best]).length;
    const omega = (below + (equal + 1) / 2) / (others.length + 1);
    logits.push(Math.log(omega / (1 - omega)));
  }
  if (!logits.length) return null;
  return { probability: logits.filter(l => l <= 0).length / logits.length, splits: logits.length, blocks, periodsUsed: periods };
}
