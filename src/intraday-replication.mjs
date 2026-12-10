// Pre-registered replication of two published day-trading strategies on
// hourly bars. Rules, costs and gates come from config/intraday-replications.json,
// committed before any hourly data was fetched. Research only: nothing here trades.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, atomic } from './runtime.mjs';
import { digest } from './engine.mjs';
import { moments, tStat, deflatedSharpe, bootstrapMeanInterval } from './stats.mjs';
import { compounded } from './daily-research.mjs';

export const INTRADAY_FILE = path.join(ROOT, 'runs/evidence/intraday.json');
export const FULL_DAY = [570, 630, 690, 750, 810, 870, 930];
export function loadReplications() { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config/intraday-replications.json'), 'utf8')); }

export const nyClock = (() => {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return ms => { const p = Object.fromEntries(format.formatToParts(new Date(ms)).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, minute: +p.hour * 60 + +p.minute }; };
})();

// Yahoo chart payload -> [{date, bars: [{minute, open, close}], complete}] in date order.
export function normalizeHourly(payload, symbol) {
  const x = payload?.chart?.result?.[0], q = x?.indicators?.quote?.[0];
  if (payload?.chart?.error || !x || x.meta?.symbol !== symbol || !q) throw Error(`Invalid ${symbol} hourly response`);
  if (!['60m', '1h'].includes(x.meta?.dataGranularity)) throw Error(`${symbol} returned ${x.meta?.dataGranularity} bars, not hourly`);
  const days = new Map();
  for (let i = 0; i < (x.timestamp ?? []).length; i++) {
    const open = q.open[i], close = q.close[i], high = q.high?.[i], low = q.low?.[i];
    if (![open, close].every(v => Number.isFinite(v) && v > 0)) continue;
    const { date, minute } = nyClock(x.timestamp[i] * 1000);
    if (minute < 570 || minute >= 960) continue;
    if (!days.has(date)) days.set(date, new Map());
    const bar = { minute, open, close };
    if (Number.isFinite(high) && Number.isFinite(low)) Object.assign(bar, { high: Math.max(high, open, close), low: Math.min(low, open, close) });
    days.get(date).set(minute, bar);
  }
  return [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([date, bars]) => {
    const list = [...bars.values()].sort((a, b) => a.minute - b.minute);
    return { date, bars: list, complete: list.length === FULL_DAY.length && list.every((b, i) => b.minute === FULL_DAY[i]) };
  });
}

export async function fetchHourly(symbol, range, { fetcher = fetch, attempts = 4, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (symbol !== loadReplications().data.symbol) throw Error('Hourly research is limited to the pre-registered symbol');
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=60m`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetcher(url, { method: 'GET', redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'StrategyLab-Research/1.0' }, signal: AbortSignal.timeout(30000) });
    if (response.status === 429 && attempt < attempts) { await sleep(15000 * attempt); continue; }
    if (!response.ok) throw Error(`${symbol} hourly history HTTP ${response.status}`);
    return response.json();
  }
}

// Gao, Han, Li and Zhou: the morning's direction, traded in the last half hour.
export function lastHalfHourReturns(days, bpsPerSide) {
  const cost = bpsPerSide / 10000, out = [];
  for (let i = 1; i < days.length; i++) {
    const d = days[i];
    if (!d.complete) { out.push({ date: d.date, r: 0, traded: false }); continue; }
    const signal = Math.sign(d.bars[0].close / days[i - 1].bars.at(-1).close - 1), last = d.bars[6];
    out.push({ date: d.date, r: signal ? signal * (last.close / last.open - 1) - 2 * cost : 0, traded: signal !== 0 });
  }
  return out;
}

// Zarattini, Aziz and Barbon: trade breakouts from a band of typical intraday movement.
// One day of the noise-band rule, shared by the replication and the paper record so
// the two cannot drift apart. bars: the day's hourly bars so far (FULL_DAY layout);
// recent: the last `lookback` complete days' |close/open-1| at checks 0..5. A partial
// day (live) evaluates only the checks whose bar has closed.
export function noiseBandDay(bars, previousClose, recent, bpsPerSide) {
  const cost = bpsPerSide / 10000, open = bars[0].open, checks = [];
  let position = 0, r = 0, traded = false;
  for (let k = 0; k < 6; k++) {
    const sigma = recent.reduce((s, moves) => s + moves[k], 0) / recent.length;
    const upper = Math.max(open, previousClose) * (1 + sigma), lower = Math.min(open, previousClose) * (1 - sigma);
    if (!bars[k]) { checks.push({ k, minute: FULL_DAY[k + 1], upper, lower, price: null, target: null }); continue; }
    const price = bars[k].close, target = price > upper ? 1 : price < lower ? -1 : 0;
    checks.push({ k, minute: FULL_DAY[k + 1], upper, lower, price, target });
    r -= cost * Math.abs(target - position); position = target;
    if (position) traded = true;
    if (position && bars[k + 1]) r += position * (bars[k + 1].close / bars[k + 1].open - 1);
  }
  const complete = bars.length === FULL_DAY.length;
  if (complete) r -= cost * Math.abs(position);
  return { r, traded, position, complete, checks };
}

export const noiseBandMoves = bars => bars.slice(0, 6).map(b => Math.abs(b.close / bars[0].open - 1));

export function noiseBandReturns(days, bpsPerSide, lookback = 14) {
  const out = [], history = [];
  for (let i = 1; i < days.length; i++) {
    const d = days[i];
    if (d.complete && history.length >= lookback) {
      const { r, traded } = noiseBandDay(d.bars, days[i - 1].bars.at(-1).close, history.slice(-lookback), bpsPerSide);
      out.push({ date: d.date, r, traded });
    } else if (history.length >= lookback) out.push({ date: d.date, r: 0, traded: false });
    if (d.complete) history.push(noiseBandMoves(d.bars));
  }
  return out;
}

const runners = { 'i-last-half-hour': lastHalfHourReturns, 'i-noise-band': noiseBandReturns };

export function runReplication({ days, plan, account = { equity: 10000, contractNotional: null } }) {
  const perYear = plan.tradingDaysPerYear, gate = plan.replicationGate, discovery = plan.discoveryGate, mean = xs => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
  const complete = days.filter(d => d.complete).length;
  if (complete < 0.9 * days.length) throw Error(`Only ${complete} of ${days.length} days match the pre-registered bar layout; the study stops rather than adapt`);
  const results = plan.strategies.map((s, index) => {
    const series = Object.fromEntries(plan.execution.costScenarios.map(c => [c.id, runners[s.id](days, c.bpsPerSide)]));
    const base = series[plan.execution.costScenarios[0].id], xs = base.map(x => x.r), m = moments(xs), half = Math.floor(xs.length / 2);
    const stress = series[gate.positiveAtStress].map(x => x.r), t = tStat(xs);
    const interval = bootstrapMeanInterval(xs, { ...plan.bootstrap, seed: plan.bootstrap.seed + index });
    const dsr = deflatedSharpe(xs, discovery.trialsAfterThisStudy);
    const halves = [mean(xs.slice(0, half)) * perYear, mean(xs.slice(half)) * perYear];
    const gates = [
      { id: 't-stat', label: 't-statistic of mean daily return', required: `≥ ${gate.minTStat}`, observed: t, pass: t >= gate.minTStat },
      { id: 'stress', label: `Annual return at ${gate.positiveAtStress} costs`, required: '> 0', observed: mean(stress) * perYear, pass: mean(stress) > 0 },
      { id: 'halves', label: 'Annual return in each half', required: '> 0 and > 0', observed: halves, pass: halves[0] > 0 && halves[1] > 0 }
    ];
    // Days after the cutoff did not exist when the rules were fixed: the only fully forward evidence.
    const track = plan.forwardTracking, forward = track ? base.filter(x => x.date > track.cutoff) : [], fx = forward.map(x => x.r), fm = moments(fx);
    const forwardStress = track ? series[track.review.positiveAtStress].filter(x => x.date > track.cutoff).map(x => x.r) : [];
    const leverage = account.contractNotional ? account.contractNotional / account.equity : null, levered = leverage ? compounded(base, leverage) : null;
    return { ...s, verdict: gates.every(g => g.pass) ? 'replicated' : 'not-replicated', gates,
      sample: { from: base[0]?.date ?? null, to: base.at(-1)?.date ?? null, days: xs.length, tradedDays: base.filter(x => x.traded).length },
      annualReturn: m.mean * perYear, annualVol: m.sd * Math.sqrt(perYear), sharpeAnnualized: m.sd > 0 ? m.mean / m.sd * Math.sqrt(perYear) : null, tStat: t,
      annualizedInterval: interval ? { lower: interval.lower * perYear, upper: interval.upper * perYear } : null,
      maxDrawdown: compounded(base).maxDrawdown, worstDay: Math.min(...xs), winRate: base.filter(x => x.traded && x.r > 0).length / (base.filter(x => x.traded).length || 1),
      discovery: { tStatRequired: discovery.minTStat, deflatedSharpeProbability: dsr.probability, pass: t >= discovery.minTStat && dsr.probability >= discovery.minDeflatedSharpeProbability },
      forward: track ? { from: track.cutoff, days: fx.length, tradedDays: forward.filter(x => x.traded).length, sumReturn: fx.reduce((a, x) => a + x, 0),
        annualReturn: fx.length ? fm.mean * perYear : null, tStat: tStat(fx), daysRequired: track.review.minForwardDays,
        status: fx.length < track.review.minForwardDays ? 'collecting' : tStat(fx) >= track.review.minTStat && mean(forwardStress) > 0 ? 'confirmed' : 'not-confirmed' } : null,
      costSensitivity: plan.execution.costScenarios.map(c => ({ id: c.id, label: c.label, annualReturn: mean(series[c.id].map(x => x.r)) * perYear })),
      oneContract: leverage ? { leverage, annualReturnOnAccount: m.mean * perYear * leverage, annualVolOnAccount: m.sd * Math.sqrt(perYear) * leverage,
        worstDayOnAccount: Math.min(...xs) * leverage, maxDrawdownOnAccount: levered.maxDrawdown } : null };
  });
  // Current band half-widths per check time, from the latest 14 complete days. Apply to an instrument's own open and prior close.
  const recent = days.filter(d => d.complete).slice(-14), labels = ['10:30', '11:30', '12:30', '13:30', '14:30', '15:30'];
  const bandWidths = recent.length === 14 ? labels.map((time, k) => ({ time, sigma: recent.reduce((s, d) => s + Math.abs(d.bars[k].close / d.bars[0].open - 1), 0) / 14 })) : null;
  return { version: 1, planHash: digest(plan), bandWidths, sample: { from: days[0].date, to: days.at(-1).date, days: days.length, completeDays: complete }, account, results };
}

export function intradayDashboard(file = INTRADAY_FILE) {
  if (!fs.existsSync(file)) return { status: 'missing' };
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { status: 'ok', ...report, current: report.planHash === digest(loadReplications()) };
}

const pct = x => (x === null || !Number.isFinite(x) ? '—' : (x * 100).toFixed(1) + '%');
const num = x => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(2));
async function main() {
  const plan = loadReplications(), file = path.join(ROOT, 'runs/daily-research', `${plan.data.symbol}-60m.json`);
  if (process.argv.includes('--refresh') || !fs.existsSync(file)) atomic(file, JSON.stringify(await fetchHourly(plan.data.symbol, plan.data.range)));
  const days = normalizeHourly(JSON.parse(fs.readFileSync(file, 'utf8')), plan.data.symbol);
  // One MNQ contract's notional, from the daily study when it has been run.
  const daily = path.join(ROOT, 'runs/evidence/daily.json'), contractNotional = fs.existsSync(daily) ? JSON.parse(fs.readFileSync(daily, 'utf8')).account.contractNotional : null;
  const report = { generatedAt: new Date().toISOString(), ...runReplication({ days, plan, account: { equity: 10000, contractNotional } }) };
  atomic(INTRADAY_FILE, JSON.stringify(report));
  console.log(`Sample ${report.sample.from} to ${report.sample.to}: ${report.sample.days} days, ${report.sample.completeDays} with the full bar layout.`);
  console.table(report.results.map(r => ({ strategy: r.id, verdict: r.verdict, days: r.sample.days, traded: r.sample.tradedDays, 'return/yr': pct(r.annualReturn), vol: pct(r.annualVol),
    Sharpe: num(r.sharpeAnnualized), t: num(r.tStat), 'at 2x cost/yr': pct(r.costSensitivity.at(-1).annualReturn), halves: r.gates[2].observed.map(pct).join(' / '),
    'max DD': pct(r.maxDrawdown), 'discovery gate': r.discovery.pass ? 'pass' : 'fail' })));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exitCode = 1; });
