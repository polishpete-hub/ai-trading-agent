// Forward paper record for the pre-registered noise-band strategy (i-noise-band in
// config/intraday-replications.json). Paper only: nothing here places an order.
//
// Two ledgers, both append-only in records/noise-band-forward.json (tracked in git,
// because runs/ is not and this record has to outlive any one machine):
//   qqq: the canonical record, computed exactly as the replication computes it, on
//        hourly QQQ bars. The pre-registered review (forwardTracking) reads only this.
//   mnq: the same rule on MNQ one-minute bars from the market archive, aggregated to
//        the hourly layout, in dollars for one contract. For watching, not for the verdict.
//        Only days with every cash-session minute archived are logged.
// A logged day is never rewritten. If the provider later revises it, the difference is
// kept in `revisions` and the logged value stands.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, atomic } from './runtime.mjs';
import { digest } from './engine.mjs';
import { specs } from './futures-data.mjs';
import { moments, tStat } from './stats.mjs';
import { ARCHIVE_DIR } from './market-archive.mjs';
import { FULL_DAY, nyClock, loadReplications, fetchHourly, normalizeHourly, noiseBandDay, noiseBandMoves, noiseBandReturns } from './intraday-replication.mjs';

export const RECORD_FILE = path.join(ROOT, 'records/noise-band-forward.json');
export const STRATEGY_ID = 'i-noise-band';
export const LOOKBACK = 14;
// One MNQ contract: one tick of slippage ($0.50) plus $1.00 commission and fees, per side.
export const MNQ_COST_PER_SIDE = specs.MNQ.tickSize * specs.MNQ.pointValue + 1;

// Everything that defines the rule and its review. A change makes the record refuse to append.
export function rulesHash(plan = loadReplications()) {
  const strategy = plan.strategies.find(s => s.id === STRATEGY_ID);
  if (!strategy || !plan.forwardTracking) throw Error('The noise-band strategy or its forward review is missing from the pre-registration');
  return digest({ strategy, execution: plan.execution, data: plan.data, layout: FULL_DAY, lookback: LOOKBACK, forwardTracking: plan.forwardTracking });
}

export function emptyRecord(plan = loadReplications()) {
  const track = plan.forwardTracking;
  return { version: 1, strategy: STRATEGY_ID, rulesHash: rulesHash(plan), cutoff: track.cutoff, review: track.review,
    note: 'Append-only forward paper record. Days after the cutoff did not exist when the rule was fixed. Paper only.',
    qqq: [], mnq: [], revisions: [] };
}

export function loadRecord(file = RECORD_FILE, plan = loadReplications()) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : emptyRecord(plan);
}

// Append days after the cutoff and before `today` (a session still in progress is never
// logged). Already-logged days are compared, never replaced.
export function appendDays(record, series, key, fields, { today, seenAt = new Date().toISOString() }) {
  const logged = new Map(record[key].map(x => [x.date, x]));
  let added = 0;
  for (const day of series) {
    if (day.date <= record.cutoff || day.date >= today) continue;
    const old = logged.get(day.date);
    if (!old) {
      if (record[key].length && day.date < record[key].at(-1).date) {
        // Arrived after a later day was logged: kept aside, never inserted into the past.
        if (!record.revisions.some(r => r.series === key && r.date === day.date && r.field === 'late')) record.revisions.push({ series: key, date: day.date, field: 'late', was: null, now: null, seenAt });
        continue;
      }
      const row = { date: day.date, ...Object.fromEntries(fields.map(f => [f, day[f]])), loggedAt: seenAt };
      record[key].push(row); logged.set(day.date, row); added++;
      continue;
    }
    for (const f of fields) {
      const was = old[f], now = day[f], same = typeof was === 'number' ? Math.abs(was - now) < 1e-9 : was === now;
      if (!same && !record.revisions.some(r => r.series === key && r.date === day.date && r.field === f && r.now === now))
        record.revisions.push({ series: key, date: day.date, field: f, was, now, seenAt });
    }
  }
  return added;
}

// The canonical QQQ series, identical to the replication's.
export function qqqSeries(days, plan = loadReplications()) {
  const cost = id => plan.execution.costScenarios.find(s => s.id === id).bpsPerSide;
  const base = noiseBandReturns(days, cost('base'), LOOKBACK), stress = noiseBandReturns(days, cost(plan.forwardTracking.review.positiveAtStress), LOOKBACK);
  const complete = new Map(days.map(d => [d.date, d.complete]));
  return base.map((x, i) => ({ date: x.date, r: x.r, rStress: stress[i].r, traded: x.traded, complete: complete.get(x.date) }));
}

// One-minute rows [ms, open, high, low, close, volume] -> hourly days in the FULL_DAY layout.
// An hourly bar exists only when every one of its minutes is present.
export function hourlyFromMinutes(rows) {
  const byDay = new Map();
  for (const [ms, open, , , close] of rows) {
    if (![open, close].every(v => Number.isFinite(v) && v > 0)) continue;
    const { date, minute } = nyClock(ms);
    if (minute < 570 || minute >= 960) continue;
    const slot = FULL_DAY.findLastIndex(m => m <= minute);
    if (!byDay.has(date)) byDay.set(date, FULL_DAY.map(() => new Map()));
    byDay.get(date)[slot].set(minute, { open, close });
  }
  return [...byDay].sort((a, b) => a[0].localeCompare(b[0])).map(([date, slots]) => {
    const bars = [];
    for (let s = 0; s < FULL_DAY.length; s++) {
      const end = FULL_DAY[s + 1] ?? 960, minutes = slots[s];
      if (minutes.size !== end - FULL_DAY[s]) break;
      bars.push({ minute: FULL_DAY[s], open: minutes.get(FULL_DAY[s]).open, close: minutes.get(end - 1).close });
    }
    return { date, bars, complete: bars.length === FULL_DAY.length };
  });
}

export function readArchiveRows(root = 'MNQ', dir = ARCHIVE_DIR) {
  const folder = path.join(dir, root), rows = new Map();
  if (!fs.existsSync(folder)) return [];
  for (const name of fs.readdirSync(folder).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort()) {
    try { for (const row of JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'))) if (Array.isArray(row)) rows.set(row[0], row); } catch { /* a damaged file is skipped */ }
  }
  return [...rows.values()].sort((a, b) => a[0] - b[0]);
}

// Dollars for one contract following the rule's targets on these bars.
export function contractDay(bars, checks, costPerSide = MNQ_COST_PER_SIDE, pointValue = specs.MNQ.pointValue) {
  let position = 0, sides = 0, points = 0;
  for (const c of checks) {
    if (c.target === null) break;
    sides += Math.abs(c.target - position); position = c.target;
    if (position && bars[c.k + 1]) points += position * (bars[c.k + 1].close - bars[c.k + 1].open);
  }
  if (bars.length === FULL_DAY.length) sides += Math.abs(position);
  return { points, sides, dollars: points * pointValue - sides * costPerSide, position };
}

// Per day: the rule on these hourly days, with the 14-day band history and the prior close.
// Days without full history or a prior session are skipped; an incomplete past day is
// untraded, exactly as in the replication. The last day may be partial (live).
export function walk(days, bpsPerSide = 1) {
  const out = [], history = [];
  for (let i = 1; i < days.length; i++) {
    const d = days[i];
    if (history.length >= LOOKBACK && d.bars.length && days[i - 1].bars.length) {
      const day = noiseBandDay(d.bars, days[i - 1].bars.at(-1).close, history.slice(-LOOKBACK), bpsPerSide);
      out.push({ date: d.date, complete: d.complete, bars: d.bars, ...day, ...(d.complete || i === days.length - 1 ? {} : { r: 0, traded: false }) });
    }
    if (d.complete) history.push(noiseBandMoves(d.bars));
  }
  return out;
}

export function mnqSeries(rows) {
  return walk(hourlyFromMinutes(rows)).map(d => {
    const usable = d.complete ? d.checks : [];
    const c = contractDay(d.bars, usable);
    return { date: d.date, complete: d.complete, traded: d.complete && d.traded, points: c.points, sides: c.sides, dollars: c.dollars, live: d };
  });
}

// The pre-registered review reads the first minForwardDays QQQ days only, so later
// days cannot re-run the test until it passes.
export function reviewStatus(record) {
  const review = record.review, sample = record.qqq.slice(0, review.minForwardDays), xs = sample.map(x => x.r);
  const stress = sample.map(x => x.rStress), m = moments(xs), mean = v => v.reduce((a, x) => a + x, 0) / (v.length || 1);
  const t = xs.length > 2 ? tStat(xs) : null, perYear = 252;
  const status = xs.length < review.minForwardDays ? 'collecting' : t >= review.minTStat && mean(stress) > 0 ? 'confirmed' : 'not-confirmed';
  return { status, days: xs.length, daysRequired: review.minForwardDays, tradedDays: sample.filter(x => x.traded).length,
    sumReturn: xs.reduce((a, x) => a + x, 0), annualReturn: xs.length ? m.mean * perYear : null, tStat: t, stressMean: stress.length ? mean(stress) : null,
    needs: `t ≥ ${review.minTStat} and positive at ${review.positiveAtStress}, on the first ${review.minForwardDays} forward days` };
}

// Today's bands and the paper position from whatever MNQ minutes are archived.
export function liveView(series, today) {
  const last = series.at(-1);
  if (!last || last.date !== today) return null;
  const d = last.live;
  return { date: today, barsClosed: d.bars.length, position: d.position, complete: d.complete,
    checks: d.checks.map(c => ({ time: `${String(Math.floor(c.minute / 60)).padStart(2, '0')}:${String(c.minute % 60).padStart(2, '0')}`, upper: c.upper, lower: c.lower, price: c.price, target: c.target })) };
}

export function paperDashboard({ file = RECORD_FILE, now = Date.now(), rows = readArchiveRows() } = {}) {
  const plan = loadReplications(), record = loadRecord(file, plan), today = nyClock(now).date;
  const mnq = mnqSeries(rows), logged = new Set(record.mnq.map(x => x.date));
  const unlogged = mnq.filter(x => x.complete && x.date > record.cutoff && x.date < today && !logged.has(x.date)).map(({ live, ...x }) => x);
  const dollars = record.mnq.reduce((a, x) => a + x.dollars, 0) + unlogged.reduce((a, x) => a + x.dollars, 0);
  return { status: 'ok', current: record.rulesHash === rulesHash(plan), cutoff: record.cutoff, review: reviewStatus(record),
    qqq: record.qqq, mnq: record.mnq, mnqUnlogged: unlogged, mnqTotalDollars: dollars, revisions: record.revisions,
    costPerSide: MNQ_COST_PER_SIDE, live: liveView(mnq, today), recordUpdated: record.qqq.at(-1)?.loggedAt ?? null };
}

// Fetch, append, save. Returns what changed.
export async function recordForward({ file = RECORD_FILE, now = Date.now(), fetcher, rows = readArchiveRows() } = {}) {
  const plan = loadReplications(), record = loadRecord(file, plan), today = nyClock(now).date;
  if (record.rulesHash !== rulesHash(plan)) throw Error('The noise-band rules or review changed since this record began. A changed rule needs a new record, not an append.');
  const days = normalizeHourly(await fetchHourly(plan.data.symbol, plan.data.range, fetcher ? { fetcher } : {}), plan.data.symbol);
  const seenAt = new Date(now).toISOString();
  const qqqAdded = appendDays(record, qqqSeries(days, plan), 'qqq', ['r', 'rStress', 'traded', 'complete'], { today, seenAt });
  const mnqAdded = appendDays(record, mnqSeries(rows).filter(x => x.complete), 'mnq', ['points', 'sides', 'dollars', 'traded', 'complete'], { today, seenAt });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomic(file, JSON.stringify(record, null, 1) + '\n');
  return { qqqAdded, mnqAdded, revisions: record.revisions.length, review: reviewStatus(record), lastQqq: record.qqq.at(-1)?.date ?? null, dataTo: days.at(-1)?.date };
}

async function main() {
  const result = await recordForward();
  console.log(JSON.stringify(result, null, 2));
  const r = result.review;
  console.log(r.status === 'collecting' ? `Collecting: ${r.days} of ${r.daysRequired} forward days.` : `REVIEW: ${r.status} (t ${r.tStat?.toFixed(2)}; ${r.needs}).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1; });
