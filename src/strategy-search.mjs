// 100-strategy day-trading search on hourly bars, with selection on a
// development sample and one test of the selected strategies on a holdout.
// The grid and gates are fixed in config/strategy-search.json. Research only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, atomic } from './runtime.mjs';
import { digest } from './engine.mjs';
import { moments, tStat, deflatedSharpe, seededRandom, backtestOverfitting } from './stats.mjs';
import { normalizeHourly } from './intraday-replication.mjs';

export const SEARCH_FILE = path.join(ROOT, 'runs/evidence/search.json');
export function loadSearchPlan() { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config/strategy-search.json'), 'utf8')); }

// Bar k covers FULL_DAY[k] to the next bar; its close is at 10:30, 11:30, ... 16:00.
const EXIT = { '1030': 0, '1230': 2, '1430': 4, '1600': 6 };
const sign = x => (x > 0 ? 1 : x < 0 ? -1 : 0);
const avg = xs => xs.reduce((s, x) => s + x, 0) / xs.length;

// Per-day context built only from that day's bars and earlier complete days.
export function contexts(days, warmup) {
  const out = [], complete = [];
  for (let i = 0; i < days.length; i++) {
    const d = days[i], prior = complete.slice(-60);
    if (d.complete && prior.length >= warmup) {
      const prev = prior.at(-1), prevPrev = prior.at(-2), last20 = prior.slice(-20);
      out.push({ date: d.date, bars: d.bars, weekday: new Date(d.date + 'T12:00:00Z').getUTCDay(),
        prevClose: prev.close, prevPrevClose: prevPrev.close, prevHigh: prev.high, prevLow: prev.low, prevRanges: prior.map(p => p.high - p.low),
        closes: prior.map(p => p.close),
        meanAbsFirstHour: avg(last20.map(p => Math.abs(p.firstHour))), meanFirstHourRange: avg(last20.map(p => p.firstHourRange)),
        meanAbsMove: k => avg(last20.map(p => Math.abs(p.moves[k]))) });
    } else out.push({ date: d.date, skip: true });
    if (d.complete) {
      const b = d.bars, has = b.every(x => Number.isFinite(x.high));
      complete.push({ close: b[6].close, high: has ? Math.max(...b.map(x => x.high)) : NaN, low: has ? Math.min(...b.map(x => x.low)) : NaN,
        firstHour: b[0].close / b[0].open - 1, firstHourRange: has ? b[0].high - b[0].low : NaN, moves: b.map(x => x.close / b[0].open - 1) });
    }
  }
  return out;
}

// A trade is {direction, entry bar (filled at its open), exit bar (closed at its close)}, or null.
const trade = (direction, entry, exit) => (direction ? { direction, entry, exit } : null);
// First bar from `from` to `to` whose close is beyond [low, high]; enter at the next open.
function firstBreak(c, high, low, from, to, fade) {
  for (let k = from; k <= to; k++) {
    const p = c.bars[k].close, d = p > high ? 1 : p < low ? -1 : 0;
    if (d) return trade(fade ? -d : d, k + 1, 6);
  }
  return null;
}
const narrowest = (c, n) => c.prevRanges.length >= n && c.prevRanges.at(-1) <= Math.min(...c.prevRanges.slice(-n));

export function expandGrid() {
  const list = [], add = (family, id, rule) => list.push({ family, id, rule });
  for (const dir of ['cont', 'fade']) for (const k of [0, 0.5, 1]) for (const x of ['1230', '1430', '1600'])
    add('a', `a-${dir}-k${k}-x${x}`, c => { const r = c.bars[0].close / c.bars[0].open - 1; return Math.abs(r) > k * c.meanAbsFirstHour ? trade(dir === 'cont' ? sign(r) : -sign(r), 1, EXIT[x]) : null; });
  for (const dir of ['cont', 'fade']) for (const g of [0, 0.0025, 0.005, 0.01]) for (const x of ['1030', '1230', '1600'])
    add('b', `b-${dir}-g${g * 100}-x${x}`, c => { const gap = c.bars[0].open / c.prevClose - 1; return gap && Math.abs(gap) >= g ? trade(dir === 'cont' ? sign(gap) : -sign(gap), 0, EXIT[x]) : null; });
  for (const dir of ['mom', 'rev']) for (const t of [0, 0.005, 0.01, 0.02])
    add('c', `c-${dir}-t${t * 100}`, c => { const q = c.prevClose / c.prevPrevClose - 1; return q && Math.abs(q) >= t ? trade(dir === 'mom' ? sign(q) : -sign(q), 0, 6) : null; });
  for (const [w, name] of [[1, 'mon'], [2, 'tue'], [3, 'wed'], [4, 'thu'], [5, 'fri']]) for (const side of ['long', 'short'])
    add('d', `d-${name}-${side}`, c => (c.weekday === w ? trade(side === 'long' ? 1 : -1, 0, 6) : null));
  for (const at of [1, 3]) for (const k of [1, 1.5, 2]) for (const dir of ['fade', 'follow'])
    add('e', `e-${dir}-at${at === 1 ? '1130' : '1330'}-k${k}`, c => { const m = c.bars[at].close / c.bars[0].open - 1; return Math.abs(m) > k * c.meanAbsMove(at) ? trade(dir === 'follow' ? sign(m) : -sign(m), at + 1, 6) : null; });
  for (const n of [5, 10, 20, 50]) for (const mode of ['ls', 'lf'])
    add('f', `f-sma${n}-${mode}`, c => { const above = c.prevClose > avg(c.closes.slice(-n)); return trade(above ? 1 : mode === 'ls' ? -1 : 0, 0, 6); });
  for (const filter of ['none', 'nr4', 'nr7']) for (const dir of ['break', 'fade'])
    add('g', `g-${dir}-${filter}`, c => (filter !== 'none' && !narrowest(c, +filter.slice(2)) ? null : firstBreak(c, c.prevHigh, c.prevLow, 0, 5, dir === 'fade')));
  for (const filter of ['none', 'wide', 'narrow']) for (const dir of ['break', 'fade'])
    add('j', `j-${dir}-${filter}`, c => {
      const b = c.bars[0], range = b.high - b.low;
      if ((filter === 'wide' && !(range > c.meanFirstHourRange)) || (filter === 'narrow' && !(range < c.meanFirstHourRange))) return null;
      return firstBreak(c, b.high, b.low, 1, 5, dir === 'fade');
    });
  for (const k of [0, 0.5]) for (const dir of ['follow', 'fade'])
    add('k', `k-${dir}-k${k}`, c => { const m = c.bars[2].close / c.bars[0].open - 1; return m && Math.abs(m) >= k * c.meanAbsMove(2) ? trade(dir === 'follow' ? sign(m) : -sign(m), 3, 6) : null; });
  add('l', 'l-long-open-close', () => trade(1, 0, 6));
  add('l', 'l-short-open-close', () => trade(-1, 0, 6));
  add('l', 'l-long-1030-close', () => trade(1, 1, 6));
  add('l', 'l-long-open-1230', () => trade(1, 0, 2));
  return list;
}

// Net daily return of one strategy on one day.
export function dayReturn(rule, c, bpsPerSide) {
  if (c.skip) return 0;
  const t = rule(c);
  if (!t || t.entry > 6 || t.entry > t.exit) return 0;
  return t.direction * (c.bars[t.exit].close / c.bars[t.entry].open - 1) - 2 * bpsPerSide / 10000;
}

// White's reality check: how often the best of all strategies, after removing
// every strategy's mean, still reaches the observed best t-statistic.
export function realityCheck(matrix, { resamples, blockLength, seed }) {
  const n = matrix[0].length, observed = Math.max(...matrix.map(tStat)), random = seededRandom(seed);
  const centered = matrix.map(xs => { const m = avg(xs); return xs.map(x => x - m); });
  let hits = 0;
  for (let r = 0; r < resamples; r++) {
    const index = [];
    let at = Math.floor(random() * n);
    for (let i = 0; i < n; i++) { index.push(at); at = random() < 1 / blockLength ? Math.floor(random() * n) : (at + 1) % n; }
    let best = -Infinity;
    for (const xs of centered) { const t = tStat(index.map(i => xs[i])); if (t > best) best = t; }
    if (best >= observed) hits++;
  }
  return { observedMaxT: observed, pValue: (hits + 1) / (resamples + 1), resamples };
}

function spearman(a, b) {
  const rank = xs => { const order = xs.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), r = []; order.forEach(([, i], k) => { r[i] = k; }); return r; };
  const ra = rank(a), rb = rank(b), ma = avg(ra), mb = avg(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < ra.length; i++) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) ** 2; db += (rb[i] - mb) ** 2; }
  return num / Math.sqrt(da * db);
}

export function runSearch({ days, plan }) {
  const perYear = plan.tradingDaysPerYear, grid = expandGrid();
  if (grid.length !== 100) throw Error(`Grid has ${grid.length} strategies, not the registered 100`);
  for (const f of plan.families) if (grid.filter(s => s.family === f.id).length !== f.count) throw Error(`Family ${f.id} does not match its registered count`);
  const all = contexts(days, plan.data.warmupDays), first = all.findIndex(c => !c.skip), ctx = all.slice(first);
  const cut = Math.floor(ctx.length * plan.split.developmentFraction), [base, stress] = plan.execution.costScenarios;
  const series = grid.map(s => ({ ...s, base: ctx.map(c => dayReturn(s.rule, c, base.bpsPerSide)), stress: ctx.map(c => dayReturn(s.rule, c, stress.bpsPerSide)) }));
  const stats = xs => { const m = moments(xs); return { annualReturn: m.mean * perYear, sharpeAnnualized: m.sd > 0 ? m.mean / m.sd * Math.sqrt(perYear) : null, tStat: tStat(xs), tradedDays: xs.filter(x => x !== 0).length }; };
  const rows = series.map(s => ({ id: s.id, family: s.family, development: stats(s.base.slice(0, cut)), holdoutT: tStat(s.base.slice(cut)) }));
  const ranked = rows.filter(r => r.development.tStat > 0).sort((a, b) => b.development.tStat - a.development.tStat || a.id.localeCompare(b.id));
  const gate = plan.holdoutGate, trials = plan.priorTrials + grid.length;
  const selected = ranked.slice(0, plan.selection.count).map(r => {
    const s = series.find(x => x.id === r.id), hold = stats(s.base.slice(cut)), holdStress = stats(s.stress.slice(cut));
    const dsr = deflatedSharpe(s.base, trials);
    const pass = hold.tStat >= gate.minTStat && holdStress.annualReturn > 0;
    return { id: r.id, family: r.family, development: r.development, holdout: hold, holdoutAtStress: holdStress, full: stats(s.base),
      deflatedSharpeProbability: dsr.probability, verdict: pass ? 'passes-holdout' : 'fails-holdout' };
  });
  const devT = rows.map(r => r.development.tStat ?? 0), holdT = rows.map(r => r.holdoutT ?? 0);
  return { version: 1, planHash: digest(plan), sample: { from: ctx[0].date, to: ctx.at(-1).date, days: ctx.length, developmentTo: ctx[cut - 1].date, holdoutFrom: ctx[cut].date, developmentDays: cut, holdoutDays: ctx.length - cut },
    trials: { prior: plan.priorTrials, here: grid.length, total: trials },
    diagnostics: {
      significantInDevelopment: rows.filter(r => r.development.tStat >= 1.645).length, expectedByChance: grid.length * 0.05,
      realityCheck: realityCheck(series.map(s => s.base.slice(0, cut)), plan.bootstrap),
      developmentHoldoutRankCorrelation: spearman(devT, holdT),
      overfitting: backtestOverfitting(series.map(s => s.base))
    },
    selected, development: rows.map(({ holdoutT, ...r }) => r).sort((a, b) => (b.development.tStat ?? -99) - (a.development.tStat ?? -99)) };
}

export function searchDashboard(file = SEARCH_FILE) {
  if (!fs.existsSync(file)) return { status: 'missing' };
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { status: 'ok', ...report, current: report.planHash === digest(loadSearchPlan()) };
}

const pct = x => (x === null || !Number.isFinite(x) ? '—' : (x * 100).toFixed(1) + '%');
const num = x => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(2));
async function main() {
  const plan = loadSearchPlan(), days = normalizeHourly(JSON.parse(fs.readFileSync(path.join(ROOT, plan.data.source), 'utf8')), plan.data.symbol);
  const report = { generatedAt: new Date().toISOString(), ...runSearch({ days, plan }) };
  atomic(SEARCH_FILE, JSON.stringify(report));
  const s = report.sample, d = report.diagnostics;
  console.log(`Development ${s.from} to ${s.developmentTo} (${s.developmentDays} days); holdout ${s.holdoutFrom} to ${s.to} (${s.holdoutDays} days).`);
  console.log(`Development t >= 1.645: ${d.significantInDevelopment} of 100 (about ${d.expectedByChance} expected by chance). Reality-check p-value of the best: ${num(d.realityCheck.pValue)}.`);
  console.log(`Rank correlation of development and holdout t across all 100: ${num(d.developmentHoldoutRankCorrelation)}. Overfitting probability: ${d.overfitting ? num(d.overfitting.probability) : '—'}.`);
  console.table(report.selected.map(r => ({ strategy: r.id, 'dev t': num(r.development.tStat), 'dev return/yr': pct(r.development.annualReturn),
    'holdout t': num(r.holdout.tStat), 'holdout return/yr': pct(r.holdout.annualReturn), 'holdout at 2x/yr': pct(r.holdoutAtStress.annualReturn),
    'deflated Sharpe (113)': num(r.deflatedSharpeProbability), verdict: r.verdict })));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exitCode = 1; });
