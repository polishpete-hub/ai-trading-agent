import test from 'node:test';
import assert from 'node:assert/strict';
import { expandGrid, contexts, dayReturn, realityCheck, runSearch, loadSearchPlan } from '../src/strategy-search.mjs';
import { FULL_DAY } from '../src/intraday-replication.mjs';
import { seededRandom } from '../src/stats.mjs';

// Random-walk hourly days with high/low; no edge by construction.
function walk(n, seed = 1) {
  const random = seededRandom(seed), days = [];
  let price = 400;
  for (let t = Date.parse('2024-01-02T12:00:00Z'); days.length < n; t += 86400000) {
    const w = new Date(t).getUTCDay();
    if (w === 0 || w === 6) continue;
    price *= 1 + (random() - 0.5) * 0.01;
    const bars = FULL_DAY.map(minute => { const open = price; price *= 1 + (random() - 0.5) * 0.006; return { minute, open, close: price, high: Math.max(open, price) * 1.001, low: Math.min(open, price) * 0.999 }; });
    days.push({ date: new Date(t).toISOString().slice(0, 10), bars, complete: true });
  }
  return days;
}

test('the grid has exactly the registered 100 strategies with unique ids and family counts', () => {
  const grid = expandGrid(), plan = loadSearchPlan();
  assert.equal(grid.length, 100); assert.equal(new Set(grid.map(s => s.id)).size, 100);
  for (const f of plan.families) assert.equal(grid.filter(s => s.family === f.id).length, f.count, f.id);
  assert.equal(plan.families.reduce((n, f) => n + f.count, 0), 100);
});

test('contexts use only earlier complete days', () => {
  const days = walk(80), ctx = contexts(days, 50);
  assert.ok(ctx.slice(0, 50).every(c => c.skip)); assert.ok(!ctx[50].skip);
  const changed = days.map((d, i) => (i > 60 ? { ...d, bars: d.bars.map(b => ({ ...b, close: b.close * 3, open: b.open * 3, high: b.high * 3, low: b.low * 3 })) } : d));
  const a = contexts(days, 50)[60], b = contexts(changed, 50)[60];
  for (const key of ['prevClose', 'prevPrevClose', 'prevHigh', 'prevLow', 'meanAbsFirstHour', 'meanFirstHourRange']) assert.equal(a[key], b[key], key);
  assert.deepEqual(a.closes, b.closes);
});

test('no strategy reads bars after its entry: changing later bars leaves the decision unchanged', () => {
  const days = walk(120, 3), ctx = contexts(days, 50).filter(c => !c.skip);
  for (const s of expandGrid()) for (const c of ctx.slice(0, 40)) {
    const t = s.rule(c);
    if (!t) continue;
    // Decisions are made at the close of bar entry-1, or at the open of bar 0.
    const known = t.entry - 1, scrambled = { ...c, bars: c.bars.map((b, k) => (k > known ? { ...b, close: b.close * 1.5, high: b.high * 1.5, low: b.low * 0.5 } : k === known + 1 ? b : b)) };
    if (t.entry === 0) scrambled.bars[0] = { ...c.bars[0], close: c.bars[0].close * 1.5, high: c.bars[0].high * 1.5, low: c.bars[0].low * 0.5 };
    assert.deepEqual(s.rule(scrambled), t, `${s.id} on ${c.date}`);
  }
});

test('day return charges two sides and returns zero when there is no trade', () => {
  const c = { bars: FULL_DAY.map((minute, k) => ({ minute, open: 100 + k, close: 101 + k })) };
  assert.ok(Math.abs(dayReturn(() => ({ direction: 1, entry: 1, exit: 6 }), c, 1) - (107 / 101 - 1 - 2e-4)) < 1e-12);
  assert.ok(Math.abs(dayReturn(() => ({ direction: -1, entry: 0, exit: 2 }), c, 2) - (-(103 / 100 - 1) - 4e-4)) < 1e-12);
  assert.equal(dayReturn(() => null, c, 1), 0); assert.equal(dayReturn(() => ({ direction: 1, entry: 0, exit: 6 }), { skip: true }, 1), 0);
});

test('reality check finds no edge in pure noise and finds a real one', () => {
  const random = seededRandom(5), noise = () => Array.from({ length: 300 }, () => random() - 0.5);
  const null100 = Array.from({ length: 30 }, noise);
  assert.ok(realityCheck(null100, { resamples: 300, blockLength: 5, seed: 1 }).pValue > 0.05);
  const edge = [...null100.slice(1), noise().map(x => x + 0.12)];
  assert.ok(realityCheck(edge, { resamples: 300, blockLength: 5, seed: 1 }).pValue < 0.05);
});

test('on a random walk the search selects five but the holdout rejects them', () => {
  const plan = { ...loadSearchPlan(), bootstrap: { resamples: 200, blockLength: 5, seed: 1 } }, report = runSearch({ days: walk(500, 11), plan });
  assert.equal(report.selected.length, 5); assert.equal(report.trials.total, 113);
  assert.equal(report.selected.filter(s => s.verdict === 'passes-holdout').length, 0);
  assert.ok(report.diagnostics.realityCheck.pValue > 0.05);
  assert.equal(report.development.length, 100);
});
