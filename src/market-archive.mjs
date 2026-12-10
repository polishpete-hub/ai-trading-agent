// Append-only archive of completed one-minute NQ/MNQ bars. The public feed
// only serves a few recent days, so evidence beyond that has to be collected
// by the lab itself. One file per root per UTC day:
//   runs/market-archive/<ROOT>/<YYYY-MM-DD>.json  ->  [[timeMs, open, high, low, close, volume], ...]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, atomic } from './runtime.mjs';
import { validateBar } from './engine.mjs';
import { clockParts } from './strategies.mjs';
import { specs, normalizeFutures } from './futures-data.mjs';
import { assertTradingScope } from './trading-scope.mjs';

export const ARCHIVE_DIR = path.join(ROOT, 'runs/market-archive');
const MINUTE = 60000, DAY = 86400000;
const dayOf = time => new Date(time).toISOString().slice(0, 10);
const row = bar => [Date.parse(bar.time), bar.open, bar.high, bar.low, bar.close, bar.volume];

function readDay(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}

// Merge bars into the archive. A bar already stored with different values is
// a provider revision: the newest value is kept and the revision is counted.
export function archiveBars(root, bars, dir = ARCHIVE_DIR) {
  assertTradingScope(root, 'future');
  const byDay = new Map();
  for (const bar of bars) {
    const key = dayOf(Date.parse(bar.time));
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(row(bar));
  }
  let added = 0, revised = 0;
  for (const [day, rows] of byDay) {
    const file = path.join(dir, root, `${day}.json`), stored = new Map(readDay(file).map(r => [r[0], r]));
    let changed = false;
    for (const r of rows) {
      const old = stored.get(r[0]);
      if (!old) added++;
      else if (old.some((v, i) => v !== r[i])) revised++;
      else continue;
      stored.set(r[0], r); changed = true;
    }
    if (changed) atomic(file, JSON.stringify([...stored.values()].sort((a, b) => a[0] - b[0])));
  }
  return { added, revised };
}

// Rebuild engine bars exactly as futures-data.mjs produces them.
// A damaged file or row is skipped and reported, so one bad write cannot block every report.
export function loadArchive(root, config, dir = ARCHIVE_DIR, onSkip = skip => console.error(`Skipped archive data: ${JSON.stringify(skip)}`)) {
  assertTradingScope(root, 'future');
  const folder = path.join(dir, root);
  if (!fs.existsSync(folder)) return [];
  const bars = [];
  for (const name of fs.readdirSync(folder).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort()) {
    let rows;
    try { rows = readDay(path.join(folder, name)); } catch (error) { onSkip({ file: name, error: error.message }); continue; }
    for (const [time, open, high, low, close, volume] of rows) {
      const iso = new Date(time).toISOString(), clock = clockParts(iso);
      try { bars.push(validateBar({ symbol: root, assetClass: 'future', time: iso, closedAt: new Date(time + MINUTE).toISOString(),
        timeframeMinutes: 1, open, high, low, close, volume, ...specs[root],
        quantityStep: 1, shortable: true, marginPerUnit: open * specs[root].pointValue / config.simulationLeverage,
        marketDay: clock.day, marketMinute: clock.minute, source: 'Yahoo Finance delayed futures', series: 'continuous front contract' })); }
      catch (error) { onSkip({ file: name, time: iso, error: error.message }); }
    }
  }
  return bars;
}

// Completeness of the cash session (09:30–16:00 New York) per trading day.
export function coverage(bars) {
  const days = new Map();
  for (const b of bars) if (b.marketMinute >= 570 && b.marketMinute < 960) days.set(b.marketDay, (days.get(b.marketDay) ?? 0) + 1);
  const list = [...days].map(([day, cashBars]) => ({ day, cashBars, complete: cashBars === 390 })).sort((a, b) => a.day.localeCompare(b.day));
  return { bars: bars.length, first: bars[0]?.time ?? null, last: bars.at(-1)?.closedAt ?? null,
    cashDays: list.length, completeCashDays: list.filter(d => d.complete).length, days: list };
}

// One-off backfill of the provider's retained one-minute history (about 30
// days, at most 8 days per request). Paced and retried so it coexists with
// the running worker, which shares the provider's rate limit.
export async function backfillArchive(config, { days = 29, windowDays = 7, fetcher = fetch, pauseMs = 4000, retryMs = 20000, attempts = 4,
  sleep = ms => new Promise(r => setTimeout(r, ms)), dir = ARCHIVE_DIR, now = Date.now(), log = () => {} } = {}) {
  const results = [];
  for (const root of config.roots) {
    assertTradingScope(root, 'future');
    for (let end = now; end > now - days * DAY; end -= windowDays * DAY) {
      const start = Math.max(now - days * DAY, end - windowDays * DAY);
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${root}%3DF?period1=${Math.floor(start / 1000)}&period2=${Math.floor(end / 1000)}&interval=1m`;
      const window = { root, from: new Date(start).toISOString(), to: new Date(end).toISOString() };
      for (let attempt = 1; ; attempt++) {
        try {
          const response = await fetcher(url, { method: 'GET', redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'StrategyLab-DelayedFutures/1.0' }, signal: AbortSignal.timeout(20000) });
          if (response.status === 429 && attempt < attempts) { log({ ...window, retryIn: retryMs * attempt }); await sleep(retryMs * attempt); continue; }
          if (!response.ok) throw Error(`HTTP ${response.status}`);
          const { bars } = normalizeFutures(await response.json(), root, config, now);
          results.push({ ...window, ok: true, bars: bars.length, ...archiveBars(root, bars, dir) });
        } catch (error) {
          results.push({ ...window, ok: false, error: error.message });
        }
        break;
      }
      log(results.at(-1));
      await sleep(pauseMs);
    }
  }
  return results;
}
