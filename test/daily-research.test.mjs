import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDaily, alignSeries, openQualityStart, closeToClosePositions, strategyReturns, compounded, runDailyStudy, loadHypotheses, fetchDaily } from '../src/daily-research.mjs';

// Weekday calendar from a start date, with a deterministic wiggle in prices.
function calendar(start, count, { flatOpens = false } = {}) {
  const days = [];
  for (let t = Date.parse(start + 'T12:00:00Z'); days.length < count; t += 86400000) {
    const d = new Date(t), w = d.getUTCDay();
    if (w === 0 || w === 6) continue;
    const i = days.length, close = 100 * (1 + 0.0004 * i) * (1 + 0.01 * Math.sin(i / 3));
    const prev = days.at(-1)?.close ?? close;
    days.push({ date: d.toISOString().slice(0, 10), open: flatOpens ? prev : (prev + close) / 2, high: close * 1.01, low: close * 0.99, close });
  }
  return days;
}
const rates = days => days.map(d => ({ date: d.date, open: 5, high: 5, low: 5, close: 5.04 }));

test('daily normalizer rejects coarse bars that the provider returns for long ranges', () => {
  const payload = granularity => ({ chart: { result: [{ meta: { symbol: '^NDX', dataGranularity: granularity }, timestamp: [1700000000], indicators: { quote: [{ open: [1], high: [1], low: [1], close: [1] }] } }] } });
  assert.equal(normalizeDaily(payload('1d'), '^NDX').length, 1);
  assert.throws(() => normalizeDaily(payload('3mo'), '^NDX'), /not daily/);
  assert.throws(() => normalizeDaily(payload('1d'), '^IRX'), /Invalid/);
});

test('research fetch is limited to the two research series and never touches the network otherwise', async () => {
  let calls = 0;
  await assert.rejects(fetchDaily('QQQ', { fetcher: () => { calls++; } }), /limited/);
  assert.equal(calls, 0);
});

test('a study on gapped data refuses to run', () => {
  const days = calendar('2020-01-01', 300), gapped = [...days.slice(0, 100), ...days.slice(120)];
  assert.throws(() => runDailyStudy({ ndx: gapped, irx: rates(days), hypotheses: loadHypotheses(), priorTrials: 36 }), /gap/);
});

test('risk-free rate is carried forward and stale opens are flagged', () => {
  const days = calendar('2020-01-01', 30, { flatOpens: true }), aligned = alignSeries(days, [{ date: '2019-12-31', close: 2.52 }]);
  assert.equal(aligned.length, 30); assert.ok(Math.abs(aligned[10].rf - 0.0252 / 252) < 1e-12);
  assert.ok(aligned.slice(1).every(d => !d.openUsable));
  assert.equal(openQualityStart(alignSeries([...calendar('2019-01-01', 260, { flatOpens: true }), ...calendar('2020-01-02', 260).map(d => ({ ...d, close: d.close + 1 }))], rates(calendar('2019-01-01', 600)))), '2020-01-01');
});

test('monthly signals use only closes at least two days old', () => {
  const days = alignSeries(calendar('2015-01-01', 900), rates(calendar('2015-01-01', 900))), cut = 700;
  for (const id of ['d-tsmom-ls', 'd-tsmom-lf', 'd-sma10m']) {
    const before = closeToClosePositions(id, days);
    // Rewrite everything from day `cut` on; positions up to cut+1 must not change.
    const changed = days.map((d, i) => (i >= cut ? { ...d, close: d.close * (i % 2 ? 0.5 : 2) } : d));
    const after = closeToClosePositions(id, changed);
    assert.deepEqual(after.slice(0, cut + 2), before.slice(0, cut + 2), id);
    assert.ok(before.some(p => p !== null), id);
  }
});

test('turn of the month holds the last trading day and the first three of the next month', () => {
  const days = alignSeries(calendar('2021-01-01', 100), rates(calendar('2021-01-01', 100))), pos = closeToClosePositions('d-turn-of-month', days);
  const feb = days.map((d, i) => [d.date, pos[i]]).filter(([date]) => date.startsWith('2021-02'));
  assert.deepEqual(feb.filter(([, p]) => p === 1).map(([date]) => date), ['2021-02-01', '2021-02-02', '2021-02-03', '2021-02-26']);
  assert.ok(days.every((d, i) => !d.date.startsWith('2021-01') || pos[i] === null), 'first, possibly partial, month is excluded');
});

test('returns charge financing and costs: buy and hold once, overnight every day', () => {
  const days = alignSeries(calendar('2020-01-01', 50), rates(calendar('2020-01-01', 50)));
  const hold0 = strategyReturns('d-buy-hold', days, 0, '2020-01-01'), hold1 = strategyReturns('d-buy-hold', days, 1, '2020-01-01');
  assert.ok(Math.abs(hold0[0].r - hold1[0].r - 1e-4) < 1e-12); assert.equal(hold0[5].r, hold1[5].r);
  assert.ok(Math.abs(hold0[3].r - (days[4].close / days[3].close - 1 - days[4].rf)) < 1e-12);
  const night0 = strategyReturns('d-overnight', days, 0, '2020-01-01'), night2 = strategyReturns('d-overnight', days, 2, '2020-01-01');
  assert.ok(night0.every((x, i) => Math.abs(x.r - night2[i].r - 4e-4) < 1e-12));
  assert.ok(Math.abs(night0[0].r - (days[1].open / days[0].close - 1 - days[1].rf)) < 1e-12);
  assert.equal(strategyReturns('d-overnight', days, 0, '2030-01-01').length, 0, 'nothing before the open-quality start');
});

test('compounded equity reports drawdown and ruin under leverage', () => {
  const r = [0.1, -0.2, 0.05].map((x, i) => ({ date: `d${i}`, r: x }));
  const one = compounded(r);
  assert.ok(Math.abs(one.finalMultiple - 1.1 * 0.8 * 1.05) < 1e-12); assert.ok(Math.abs(one.maxDrawdown - 0.2) < 1e-12);
  assert.equal(compounded(r, 6).ruined, 'd1');
});

test('full study is deterministic and every hypothesis gets all pre-registered gates', () => {
  const days = calendar('1995-01-02', 6000), input = { ndx: days, irx: rates(days), hypotheses: loadHypotheses(), priorTrials: 36 };
  const a = runDailyStudy(input), b = runDailyStudy(input);
  assert.deepEqual(a, b); assert.equal(a.trials.total, 42);
  assert.deepEqual(a.results.map(r => r.id), loadHypotheses().hypotheses.map(h => h.id));
  for (const r of a.results) {
    assert.deepEqual(r.gates.map(g => g.id), ['t-stat', 'dsr', 'interval', 'stress', 'halves', 'post-publication']);
    assert.equal(r.verdict, r.gates.every(g => g.pass) ? 'passes' : 'fails');
  }
});
