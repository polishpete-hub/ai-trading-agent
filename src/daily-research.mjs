// Pre-registered tests of published Nasdaq-100 effects on daily history.
// Rules, costs and gates come from config/daily-hypotheses.json, which was
// committed before any data was fetched. Research only: nothing here trades.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, atomic } from './runtime.mjs';
import { digest } from './engine.mjs';
import { moments, tStat, deflatedSharpe, bootstrapMeanInterval } from './stats.mjs';

export const DAILY_DIR = path.join(ROOT, 'runs/daily-research');
export const RESEARCH_SYMBOLS = ['^NDX', '^IRX'];
export function loadHypotheses() { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config/daily-hypotheses.json'), 'utf8')); }

const nyDate = (() => {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
  return ms => format.format(new Date(ms));
})();

// Yahoo chart payload -> [{date, open, high, low, close}], one row per New York date.
export function normalizeDaily(payload, symbol) {
  const x = payload?.chart?.result?.[0], q = x?.indicators?.quote?.[0];
  if (payload?.chart?.error || !x || x.meta?.symbol !== symbol || !q) throw Error(`Invalid ${symbol} daily response`);
  if (x.meta?.dataGranularity && x.meta.dataGranularity !== '1d') throw Error(`${symbol} returned ${x.meta.dataGranularity} bars, not daily`);
  const rows = new Map();
  for (let i = 0; i < (x.timestamp ?? []).length; i++) {
    const [open, high, low, close] = [q.open[i], q.high[i], q.low[i], q.close[i]];
    if (![open, high, low, close].every(v => Number.isFinite(v) && v > 0)) continue;
    rows.set(nyDate(x.timestamp[i] * 1000), { date: nyDate(x.timestamp[i] * 1000), open, high, low, close });
  }
  return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchDaily(symbol, { fetcher = fetch, attempts = 4, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!RESEARCH_SYMBOLS.includes(symbol)) throw Error(`Daily research is limited to ${RESEARCH_SYMBOLS.join(', ')}`);
  // range=max silently downsamples to coarse bars; explicit periods return true daily bars.
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=1d`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetcher(url, { method: 'GET', redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'StrategyLab-Research/1.0' }, signal: AbortSignal.timeout(30000) });
    if (response.status === 429 && attempt < attempts) { await sleep(15000 * attempt); continue; }
    if (!response.ok) throw Error(`${symbol} daily history HTTP ${response.status}`);
    return response.json();
  }
}

// Align the index with the risk-free rate. A missing rate carries the last known value forward.
export function alignSeries(ndx, irx) {
  const rates = new Map(irx.map(r => [r.date, r.close])), sorted = irx.map(r => r.date);
  let last = null, j = 0;
  return ndx.map((d, i) => {
    while (j < sorted.length && sorted[j] <= d.date) last = rates.get(sorted[j++]);
    const prev = ndx[i - 1];
    return { ...d, rf: last === null ? null : last / 100 / 252,
      openUsable: !!prev && d.open !== prev.close && !(d.open === d.high && d.high === d.low && d.low === d.close) };
  }).filter(d => d.rf !== null);
}

// First calendar year from which every year has under 5% unusable opens.
export function openQualityStart(days) {
  const years = new Map();
  for (const d of days.slice(1)) { const y = d.date.slice(0, 4), s = years.get(y) ?? { n: 0, bad: 0 }; s.n++; if (!d.openUsable) s.bad++; years.set(y, s); }
  const list = [...years].sort((a, b) => a[0].localeCompare(b[0]));
  for (let i = 0; i < list.length; i++) if (list.slice(i).every(([, s]) => s.bad / s.n < 0.05)) return `${list[i][0]}-01-01`;
  return null;
}

const monthOf = d => d.date.slice(0, 7);
// Index of the last trading day of each month, in date order.
function monthEnds(days) { return days.flatMap((d, i) => i === days.length - 1 || monthOf(days[i + 1]) !== monthOf(d) ? [i] : []); }

// Target position for each day i, applied to the close(i-1) -> close(i) return.
// Monthly signals use the month-end close and take effect after a one-day lag.
export function closeToClosePositions(id, days, lag = 1) {
  const n = days.length, pos = new Array(n).fill(null), ends = monthEnds(days);
  if (id === 'd-buy-hold') return pos.map((_, i) => (i === 0 ? null : 1));
  if (id === 'd-turn-of-month') {
    const rank = [], fromEnd = [];
    for (let i = 0, k = 0; i < n; i++) { k = i && monthOf(days[i]) === monthOf(days[i - 1]) ? k + 1 : 1; rank[i] = k; }
    for (let i = n - 1, k = 0; i >= 0; i--) { k = i < n - 1 && monthOf(days[i]) === monthOf(days[i + 1]) ? k + 1 : 1; fromEnd[i] = k; }
    // The first and last months may be partial, so their ranks are unreliable.
    const first = monthOf(days[0]), last = monthOf(days[n - 1]);
    return pos.map((_, i) => {
      if (i === 0 || monthOf(days[i]) === first || monthOf(days[i]) === last) return null;
      return fromEnd[i] === 1 || rank[i] <= 3 ? 1 : 0;
    });
  }
  const excess = days.map((d, i) => (i ? d.close / days[i - 1].close - 1 - d.rf : 0));
  for (const [k, e] of ends.entries()) {
    let signal = null;
    if (id === 'd-tsmom-ls' || id === 'd-tsmom-lf') {
      if (k < 12) continue;
      let growth = 1;
      for (let i = ends[k - 12] + 1; i <= e; i++) growth *= 1 + excess[i];
      signal = growth > 1 ? 1 : id === 'd-tsmom-ls' ? -1 : 0;
    } else if (id === 'd-sma10m') {
      if (k < 9) continue;
      const average = ends.slice(k - 9, k + 1).reduce((s, j) => s + days[j].close, 0) / 10;
      signal = days[e].close > average ? 1 : 0;
    } else throw Error(`Unknown hypothesis ${id}`);
    const until = k + 1 < ends.length ? ends[k + 1] + lag : n - 1;
    for (let i = e + lag + 1; i <= Math.min(until, n - 1); i++) pos[i] = signal;
  }
  return pos;
}

// Net daily excess returns, dated, for one strategy and one cost level.
export function strategyReturns(id, days, bpsPerSide, qualityStart) {
  const cost = bpsPerSide / 10000, out = [];
  if (id === 'd-overnight') {
    for (let i = 1; i < days.length; i++) {
      const d = days[i];
      if (d.date < qualityStart || !d.openUsable) continue;
      // Enter at the prior close, exit at the open: a round trip every day. The full day's financing is charged.
      out.push({ date: d.date, r: d.open / days[i - 1].close - 1 - d.rf - 2 * cost });
    }
    return out;
  }
  const pos = closeToClosePositions(id, days);
  let previous = 0;
  for (let i = 1; i < days.length; i++) {
    if (pos[i] === null) continue;
    const d = days[i], r = d.close / days[i - 1].close - 1 - d.rf;
    out.push({ date: d.date, r: pos[i] * r - cost * Math.abs(pos[i] - previous) });
    previous = pos[i];
  }
  return out;
}

// Compounded equity of a series of returns at a given leverage. Equity below zero is ruin.
export function compounded(returns, leverage = 1) {
  let equity = 1, peak = 1, worst = 0, ruined = null;
  for (const { date, r } of returns) {
    equity *= 1 + leverage * r;
    if (equity <= 0) { ruined = date; worst = 1; break; }
    peak = Math.max(peak, equity); worst = Math.max(worst, 1 - equity / peak);
  }
  return { finalMultiple: ruined ? 0 : equity, maxDrawdown: worst, ruined };
}

function summarize(returns, perYear) {
  const xs = returns.map(x => x.r), m = moments(xs), years = xs.length / perYear;
  const growth = compounded(returns);
  return { days: xs.length, from: returns[0]?.date ?? null, to: returns.at(-1)?.date ?? null,
    annualReturn: m.mean * perYear, annualVol: m.sd * Math.sqrt(perYear), sharpeAnnualized: m.sd > 0 ? m.mean / m.sd * Math.sqrt(perYear) : null,
    tStat: tStat(xs), cagr: growth.finalMultiple > 0 ? growth.finalMultiple ** (1 / years) - 1 : -1, maxDrawdown: growth.maxDrawdown };
}

export function runDailyStudy({ ndx, irx, hypotheses, priorTrials, account = { equity: 10000, contractMultiplier: 2 } }) {
  const days = alignSeries(ndx, irx);
  // A daily sample has gaps of a few days at most; anything coarser is a data error.
  const widest = Math.max(...days.slice(1).map((d, i) => (Date.parse(d.date) - Date.parse(days[i].date)) / 86400000));
  if (widest > 10) throw Error(`Index history has a ${widest}-day gap; it is not daily data`);
  const qualityStart = openQualityStart(days), perYear = hypotheses.tradingDaysPerYear;
  const base = hypotheses.execution.costScenarios[0].id, stress = hypotheses.gates.positiveAtStress;
  const series = Object.fromEntries(hypotheses.hypotheses.map(h => [h.id,
    Object.fromEntries(hypotheses.execution.costScenarios.map(s => [s.id, strategyReturns(h.id, days, s.bpsPerSide, qualityStart)]))]));
  const sharpes = hypotheses.hypotheses.map(h => moments(series[h.id][base].map(x => x.r))).map(m => (m.sd > 0 ? m.mean / m.sd : 0));
  const trialVariance = moments(sharpes).sd ** 2, trials = priorTrials + hypotheses.hypotheses.length;
  const lastClose = days.at(-1).close, notional = lastClose * account.contractMultiplier;
  const results = hypotheses.hypotheses.map((h, index) => {
    const r = series[h.id][base], xs = r.map(x => x.r), half = Math.floor(xs.length / 2), g = hypotheses.gates;
    const post = r.filter(x => x.date > `${h.publishedYear}-12-31`), postYears = post.length / perYear;
    const full = summarize(r, perYear), postSummary = summarize(post, perYear);
    const dsr = deflatedSharpe(xs, trials, trialVariance);
    const interval = bootstrapMeanInterval(xs, { ...hypotheses.bootstrap, seed: hypotheses.bootstrap.seed + index });
    const mean = list => list.reduce((s, x) => s + x, 0) / (list.length || 1);
    const gates = [
      { id: 't-stat', label: 't-statistic of mean daily excess return', required: `≥ ${g.minTStat}`, observed: full.tStat, pass: full.tStat >= g.minTStat },
      { id: 'dsr', label: `Deflated Sharpe probability (${trials} trials)`, required: `≥ ${g.minDeflatedSharpeProbability}`, observed: dsr.probability, pass: dsr.probability >= g.minDeflatedSharpeProbability },
      { id: 'interval', label: '95% bootstrap lower bound, annualized', required: '> 0', observed: interval.lower * perYear, pass: interval.lower > 0 },
      { id: 'stress', label: `Annual return at ${stress} costs`, required: '> 0', observed: summarize(series[h.id][stress], perYear).annualReturn, pass: mean(series[h.id][stress].map(x => x.r)) > 0 },
      { id: 'halves', label: 'Annual return in each half', required: '> 0 and > 0', observed: [mean(xs.slice(0, half)) * perYear, mean(xs.slice(half)) * perYear], pass: mean(xs.slice(0, half)) > 0 && mean(xs.slice(half)) > 0 },
      { id: 'post-publication', label: `Annual return after publication (${h.publishedYear})`, required: `> 0 over ≥ ${g.minPostPublicationYears} years`, observed: postSummary.annualReturn, pass: postYears >= g.minPostPublicationYears && postSummary.annualReturn > 0 }
    ];
    // What one micro contract does to this account, and the equity that would keep account volatility near 20%.
    const oneContract = compounded(r, notional / account.equity);
    return { ...h, verdict: gates.every(x => x.pass) ? 'passes' : 'fails', gates, full, postPublication: { ...postSummary, years: postYears },
      deflatedSharpe: dsr, annualizedInterval: { lower: interval.lower * perYear, upper: interval.upper * perYear },
      costSensitivity: hypotheses.execution.costScenarios.map(s => ({ id: s.id, label: s.label, ...summarize(series[h.id][s.id], perYear) })),
      sizing: { leverageOfOneContract: notional / account.equity, accountVolWithOneContract: full.annualVol * notional / account.equity,
        maxDrawdownWithOneContract: oneContract.maxDrawdown, ruinedOn: oneContract.ruined,
        equityForTwentyPercentVol: full.annualVol > 0 ? notional * full.annualVol / 0.2 : null } };
  });
  return { version: 1, hypothesesHash: digest(hypotheses), sample: { from: days[0].date, to: days.at(-1).date, days: days.length, openQualityStart: qualityStart },
    trials: { prior: priorTrials, here: hypotheses.hypotheses.length, total: trials, sharpeVariance: trialVariance },
    account: { ...account, lastClose, contractNotional: notional }, results, untestable: hypotheses.untestable };
}

export function dailyDashboard(file = path.join(ROOT, 'runs/evidence/daily.json')) {
  if (!fs.existsSync(file)) return { status: 'missing' };
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { status: 'ok', ...report, current: report.hypothesesHash === digest(loadHypotheses()) };
}

const pct = x => (x === null || !Number.isFinite(x) ? '—' : (x * 100).toFixed(1) + '%');
const num = x => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(2));
async function main() {
  const refresh = process.argv.includes('--refresh'), raw = {};
  for (const symbol of RESEARCH_SYMBOLS) {
    const file = path.join(DAILY_DIR, `${symbol.replace('^', '')}.json`);
    if (refresh || !fs.existsSync(file)) { atomic(file, JSON.stringify(await fetchDaily(symbol))); await new Promise(r => setTimeout(r, 3000)); }
    raw[symbol] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  const hypotheses = loadHypotheses(), gates = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/promotion-gates.json'), 'utf8'));
  const priorTrials = gates.priorSearchTrials + JSON.parse(fs.readFileSync(path.join(ROOT, 'config/futures-lab.json'), 'utf8')).enabledAgents.length;
  const report = { generatedAt: new Date().toISOString(),
    ...runDailyStudy({ ndx: normalizeDaily(raw['^NDX'], '^NDX'), irx: normalizeDaily(raw['^IRX'], '^IRX'), hypotheses, priorTrials }) };
  atomic(path.join(ROOT, 'runs/evidence/daily.json'), JSON.stringify(report));
  console.log(`Sample ${report.sample.from} to ${report.sample.to} (${report.sample.days} days). Opens usable from ${report.sample.openQualityStart}. ${report.trials.total} trials counted.`);
  console.table(report.results.map(r => ({ hypothesis: r.id, verdict: r.verdict, from: r.full.from, 'excess/yr': pct(r.full.annualReturn), vol: pct(r.full.annualVol),
    Sharpe: num(r.full.sharpeAnnualized), t: num(r.full.tStat), DSR: num(r.deflatedSharpe.probability), 'max DD': pct(r.full.maxDrawdown),
    'post-pub/yr': pct(r.postPublication.annualReturn), 'at 2x cost/yr': pct(r.costSensitivity.find(c => c.id === 'stress-2x').annualReturn),
    'gates passed': `${r.gates.filter(g => g.pass).length}/${r.gates.length}` })));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exitCode = 1; });
