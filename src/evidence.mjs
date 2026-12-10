// Evidence report: replays the archived bars through the same engine the
// forward worker uses, under several cost assumptions, and scores every
// strategy against promotion gates declared in config/promotion-gates.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, atomic } from './runtime.mjs';
import { digest } from './engine.mjs';
import { sessionFor } from './strategies.mjs';
import { newFuturesState, ingestFutures } from './futures-lab-core.mjs';
import { specs } from './futures-data.mjs';
import { loadFuturesConfig, loadFuturesAgents } from './futures-worker.mjs';
import { loadArchive, coverage, backfillArchive, ARCHIVE_DIR } from './market-archive.mjs';
import { moments, tStat, deflatedSharpe, probabilisticSharpe, minTrackRecord, expectedMaxSharpe, bootstrapMeanInterval, maxDrawdown, backtestOverfitting } from './stats.mjs';

export const EVIDENCE_DIR = path.join(ROOT, 'runs/evidence');
export function loadGates() { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config/promotion-gates.json'), 'utf8')); }

const sum = xs => xs.reduce((s, x) => s + x, 0);
const variance = xs => { const m = moments(xs); return m.sd === null ? 0 : m.sd * m.sd; };

// Completed sessions for one strategy, keyed the way the engine keys them. A
// session counts only on a weekday, with at least one bar inside its entry
// window and a bar at its closing minute. Holidays, half days that end before
// the strategy's close and the session still in progress are left out.
export function completeSessions(agent, bars, closeMinute) {
  const traded = new Set(), closed = new Set(), weekday = day => { const d = new Date(day + 'T12:00:00Z').getUTCDay(); return d >= 1 && d <= 5; };
  for (const b of bars) {
    const s = sessionFor(agent, b.time, closeMinute);
    if (s.entryOpen) traded.add(s.key);
    const close = s.extended ? 960 : closeMinute;
    if (b.marketMinute >= close - 1 && b.marketMinute < 1080) closed.add(s.key);
  }
  return [...traded].filter(key => closed.has(key) && weekday(key)).sort();
}

// The session an exit's P&L belongs to. An exit outside every completed
// session (a flatten on a Sunday reopen, say) goes to the entry's session,
// else to the nearest earlier completed session, so no P&L is dropped.
function sessionOf(key, entryKey, days) {
  if (days.includes(key)) return key;
  if (entryKey && days.includes(entryKey)) return entryKey;
  return days.findLast(d => d < key) ?? days[0];
}

// Same result as researchRun, fed one UTC day at a time. A single large
// ingest scans an ever-growing decision log on every bar.
function replay(agents, config, feeds, now) {
  const state = newFuturesState(agents, config, 'historical'), dates = [...new Set(feeds.flatMap(f => f.bars.map(b => b.time.slice(0, 10))))].sort();
  for (const date of dates) ingestFutures(state, agents, config, feeds.map(f => ({ ...f, bars: f.bars.filter(b => b.time.slice(0, 10) === date) })), now);
  return state;
}

function scenarioResult(agent, state, days, config, gates) {
  const events = state.events.filter(e => e.agent === agent.id), exits = events.filter(e => e.type === 'exit');
  const byDay = new Map(days.map(d => [d, 0])), open = {}, entryKey = {}, multiples = [], close = config.risk.sessionCloseMinuteET;
  for (const e of events) {
    if (e.type === 'entry') { open[e.symbol] = Math.abs(e.price - e.stop) * e.quantity * specs[e.symbol].pointValue; entryKey[e.symbol] = sessionFor(agent, e.time, close).key; }
    if (e.type !== 'exit' || !days.length) continue;
    const key = sessionOf(sessionFor(agent, e.time, close).key, entryKey[e.symbol], days);
    byDay.set(key, byDay.get(key) + e.netPnl);
    if (open[e.symbol] > 0) multiples.push(e.netPnl / open[e.symbol]);
  }
  const daily = [...byDay].sort((a, b) => a[0].localeCompare(b[0])).map(([, pnl]) => pnl);
  const wins = exits.filter(e => e.netPnl > 0), losses = exits.filter(e => e.netPnl < 0);
  const grossWin = sum(wins.map(e => e.netPnl)), grossLoss = -sum(losses.map(e => e.netPnl));
  const m = moments(daily), half = Math.floor(daily.length / 2);
  return { daily, days: daily.length, activeDays: daily.filter(x => x !== 0).length, closedTrades: exits.length,
    netPnl: sum(daily), fees: state.accounts[agent.id].fees, meanDailyPnl: m.mean, dailySd: m.sd, skew: m.skew, kurtosis: m.kurtosis,
    tStat: tStat(daily), sharpeDaily: m.sd > 0 ? m.mean / m.sd : null,
    sharpeAnnualized: m.sd > 0 ? m.mean / m.sd * Math.sqrt(gates.tradingDaysPerYear) : null,
    winRate: exits.length ? wins.length / exits.length : null, profitFactor: grossLoss ? grossWin / grossLoss : null,
    averageTrade: exits.length ? sum(exits.map(e => e.netPnl)) / exits.length : null,
    averageR: multiples.length ? sum(multiples) / multiples.length : null,
    maxDrawdown: Math.max(maxDrawdown(daily), state.accounts[agent.id].maxDrawdown),
    firstHalfPnl: sum(daily.slice(0, half)), secondHalfPnl: sum(daily.slice(half)),
    signals: state.evaluations[agent.id].signals, rejections: state.evaluations[agent.id].rejections, byDay };
}

function gate(id, label, required, observed, status) { return { id, label, required, observed, status }; }
const verdictText = {
  'candidate': 'Cleared every declared gate. Eligible for an extended paper trial on real-time data; not approval to trade live.',
  'reject': 'Fails the declared gates on a sample large enough to judge, or is significantly negative already.',
  'insufficient-evidence': 'The sample is too small to tell skill from luck. Keep collecting; do not act on this result.'
};

export function score(base, stress, account, dsr, interval, pbo, gates, equity) {
  const g = gates.gates, list = [], check = (ok, known = true) => !known ? 'unknown' : ok ? 'pass' : 'fail';
  // Setups the account took on the study root, over the setups the signal study took.
  const affordable = base.closedTrades ? Math.min(1, account.studyRootEntries / base.closedTrades) : null;
  list.push(gate('days', 'Trading days observed', `≥ ${g.minTradingDays}`, base.days, check(base.days >= g.minTradingDays)));
  list.push(gate('trades', 'Closed trades in the signal study', `≥ ${g.minClosedTrades}`, base.closedTrades, check(base.closedTrades >= g.minClosedTrades)));
  list.push(gate('t-stat', 'Mean daily P&L t-statistic', `≥ ${g.minTStat}`, base.tStat, check(base.tStat >= g.minTStat, base.tStat !== null)));
  list.push(gate('dsr', 'Deflated Sharpe probability', `≥ ${g.minDeflatedSharpeProbability}`, dsr.probability, check(dsr.probability >= g.minDeflatedSharpeProbability, dsr.probability !== null)));
  list.push(gate('interval', `${gates.bootstrap.confidence * 100}% bootstrap lower bound on mean daily P&L`, '> 0', interval?.lower ?? null, check(interval?.lower > 0, !!interval)));
  list.push(gate('stress', `Net P&L under "${gates.stressScenario}" costs`, '> 0', stress.netPnl, check(stress.netPnl > 0, stress.closedTrades > 0)));
  list.push(gate('halves', 'Both halves of the sample profitable', '> 0 and > 0', [base.firstHalfPnl, base.secondHalfPnl], check(base.firstHalfPnl > 0 && base.secondHalfPnl > 0, base.closedTrades > 0)));
  list.push(gate('pbo', 'Probability of backtest overfitting (whole strategy set)', `≤ ${g.maxBacktestOverfittingProbability}`, pbo?.probability ?? null, check(pbo?.probability <= g.maxBacktestOverfittingProbability, !!pbo)));
  list.push(gate('affordable', 'Share of signals the paper account can afford', `≥ ${g.minAffordableSignalShare}`, affordable, check(affordable >= g.minAffordableSignalShare, affordable !== null)));
  list.push(gate('drawdown', 'Paper-account maximum drawdown', `≤ ${g.maxDrawdownFractionOfEquity * 100}% of equity`, account.maxDrawdown / equity, check(account.maxDrawdown / equity <= g.maxDrawdownFractionOfEquity, account.entries > 0)));
  const sampleOk = list[0].status === 'pass' && list[1].status === 'pass';
  // A sample can be too small to promote yet already decisive on the downside.
  // The bar mirrors the promotion bar: a floor on sample size and |t| of at least minTStat.
  const decisivelyNegative = base.days >= g.earlyRejectMinDays && base.closedTrades >= g.earlyRejectMinTrades && base.tStat !== null && base.tStat <= -g.minTStat;
  const verdict = sampleOk ? (list.every(x => x.status === 'pass') ? 'candidate' : 'reject') : decisivelyNegative ? 'reject' : 'insufficient-evidence';
  return { gates: list, verdict, verdictText: verdictText[verdict] };
}

// Signal study: every signal is taken with one contract on one root, with no
// daily entry cap or loss halt. This measures the setup itself. The paper
// account's own sizing rejects most signals, which starves it of evidence
// and keeps only the tightest-stop setups.
function signalConfig(config, gates, scenario) {
  return { ...config, roots: [gates.signalStudy.root],
    risk: { ...config.risk, initialEquity: 1e6, riskPerTrade: 0.01, maxOpenRisk: 0.01, maxEntriesPerDay: 1e6, dailyLossFraction: 1,
      maxFuturesContracts: 1, maxPositions: 1, futuresSlippageTicks: scenario.slippageTicks, futuresCommissionPerContract: scenario.commissionPerContract } };
}

// strategies.mjs builds a new Intl.DateTimeFormat for every bar, which is about
// 90% of replay time. That file is fingerprinted by saved forward runs, so it
// is left untouched and identical formatters are reused for the replay only.
function withCachedFormatters(run) {
  const Original = Intl.DateTimeFormat, cache = new Map();
  Intl.DateTimeFormat = function (locale, options) {
    const key = JSON.stringify([locale, options]);
    if (!cache.has(key)) cache.set(key, new Original(locale, options));
    return cache.get(key);
  };
  try { return run(); } finally { Intl.DateTimeFormat = Original; }
}

export function buildEvidence(input) { return withCachedFormatters(() => build(input)); }

function build({ agents, config, gates, barsByRoot, now = Date.now(), implementationHash = null }) {
  const roots = config.roots.filter(root => (barsByRoot[root]?.length ?? 0) >= 30), studyRoot = gates.signalStudy.root;
  const sample = Object.fromEntries(config.roots.map(root => [root, coverage(barsByRoot[root] ?? [])]));
  const report = { version: 2, generatedAt: new Date(now).toISOString(), configHash: digest({ agents, config, gates }), implementationHash,
    sample, gatesConfig: gates, strategies: [],
    method: [
      'Archived completed one-minute bars are replayed through the same engine and signal code as the forward paper worker. Signals use closed bars, fill at the next open, and a bar touching both stop and target counts as a stop.',
      `Signal study: every signal is taken with one ${studyRoot} contract, one position at a time, with no daily entry cap or loss halt. It measures the setup, separately from account sizing.`,
      'Paper account: the same bars under the account\'s real limits. Signals whose stop is wider than the risk budget are rejected, so this view sees far fewer trades.',
      'Daily results are net of costs, summed per completed session, and include sessions with no trades as zero. A session counts only once its closing minute is in the archive: holidays, early closes before the strategy\'s cutoff and the session in progress are excluded.',
      'The deflated Sharpe probability compares each result with the best outcome luck alone would be expected to produce across every strategy tried, including earlier TradingView candidates.',
      'Nothing in this report tunes parameters. Rules and limits are fixed before results are read.'
    ] };
  if (!roots.includes(studyRoot)) return { ...report, status: 'no-data', trials: null, overfitting: null, days: [] };
  const studyBars = barsByRoot[studyRoot], sessions = Object.fromEntries(agents.map(a => [a.id, completeSessions(a, studyBars, config.risk.sessionCloseMinuteET)]));
  const days = [...new Set(Object.values(sessions).flat())].sort(), feed = root => ({ ok: true, root, bars: barsByRoot[root], meta: { root, healthy: true, marketTime: barsByRoot[root].at(-1).closedAt } });
  const results = {};
  for (const scenario of gates.costScenarios) {
    const scenarioConfig = signalConfig(config, gates, scenario), state = replay(agents, scenarioConfig, [feed(studyRoot)], now);
    results[scenario.id] = Object.fromEntries(agents.map(a => [a.id, scenarioResult(a, state, sessions[a.id], scenarioConfig, gates)]));
  }
  const accountState = replay(agents, config, roots.map(feed), now);
  const base = results[gates.baseScenario], stress = results[gates.stressScenario];
  const sharpes = agents.map(a => base[a.id].sharpeDaily).filter(x => x !== null);
  const trials = { observed: agents.length, priorSearch: gates.priorSearchTrials, total: agents.length + gates.priorSearchTrials,
    basis: gates.priorSearchTrialsBasis, sharpeVariance: sharpes.length > 1 ? variance(sharpes) : null };
  // Overfitting is ranked on the union of sessions; a strategy with no session on a day earned nothing that day.
  const overfitting = backtestOverfitting(agents.map(a => days.map(d => base[a.id].byDay.get(d) ?? 0)));
  for (const [index, agent] of agents.entries()) {
    const b = base[agent.id], dsr = deflatedSharpe(b.daily, trials.total, trials.sharpeVariance ?? 0);
    const interval = b.closedTrades ? bootstrapMeanInterval(b.daily, { ...gates.bootstrap, seed: gates.bootstrap.seed + index }) : null;
    const { daily, byDay, ...signalStudy } = b;
    const { daily: accountDaily, byDay: accountByDay, ...account } = scenarioResult(agent, accountState, sessions[agent.id], config, gates);
    const accountEntries = accountState.events.filter(e => e.agent === agent.id && e.type === 'entry');
    account.entries = accountEntries.length;account.studyRootEntries = accountEntries.filter(e => e.symbol === studyRoot).length;
    const perDay = b.days ? b.closedTrades / b.days : 0;
    report.strategies.push({ id: agent.id, name: agent.name, course: agent.course,
      ...score(b, stress[agent.id], account, dsr, interval, overfitting, gates, config.risk.initialEquity),
      signalStudy, account, dailyPnl: daily, accountDailyPnl: accountDaily,
      probabilisticSharpe: b.sharpeDaily === null ? null : probabilisticSharpe(b.sharpeDaily, b.days, b.skew, b.kurtosis, 0),
      deflatedSharpe: dsr, meanDailyPnlInterval: interval,
      // Days of data needed for this Sharpe to clear the luck benchmark, if it held.
      minTrackRecordDays: trackRecordDays(b, trials, gates.gates.minDeflatedSharpeProbability),
      projectedDaysToMinTrades: perDay > 0 ? Math.ceil(gates.gates.minClosedTrades / perDay) : null,
      costSensitivity: gates.costScenarios.map(s => ({ id: s.id, label: s.label, netPnl: results[s.id][agent.id].netPnl, closedTrades: results[s.id][agent.id].closedTrades, sharpeAnnualized: results[s.id][agent.id].sharpeAnnualized })) });
  }
  return { ...report, status: 'ok', days, trials, overfitting };
}

// Sessions needed before this Sharpe, if it held, would clear the luck
// benchmark. The benchmark itself shrinks as the sample grows, so solve for n.
export function trackRecordDays(b, trials, confidence) {
  if (b.sharpeDaily === null || b.sharpeDaily <= 0) return null;
  for (let n = 3; n <= 100000; n = Math.ceil(n * 1.02) + 1) {
    const benchmark = expectedMaxSharpe(Math.max(trials.sharpeVariance ?? 0, 1 / (n - 1)), trials.total);
    const needed = minTrackRecord(b.sharpeDaily, b.skew, b.kurtosis, benchmark, confidence);
    if (needed !== null && needed <= n) return n;
  }
  return null;
}

export function implementationFingerprint() {
  return digest(['engine.mjs', 'strategies.mjs', 'futures-data.mjs', 'futures-observations.mjs', 'futures-lab-core.mjs', 'stats.mjs', 'evidence.mjs', 'market-archive.mjs']
    .map(f => [f, fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')]));
}

export function runEvidence({ dir = EVIDENCE_DIR, archiveDir = ARCHIVE_DIR, now = Date.now() } = {}) {
  const config = loadFuturesConfig(), agents = loadFuturesAgents(config), gates = loadGates();
  const barsByRoot = Object.fromEntries(config.roots.map(root => [root, loadArchive(root, config, archiveDir)]));
  const report = buildEvidence({ agents, config, gates, barsByRoot, now, implementationHash: implementationFingerprint() });
  atomic(path.join(dir, 'latest.json'), JSON.stringify(report));
  atomic(path.join(dir, 'reports', report.generatedAt.replace(/[:.]/g, '-') + '.json'), JSON.stringify(report));
  return report;
}

export function evidenceDashboard(dir = EVIDENCE_DIR) {
  const file = path.join(dir, 'latest.json');
  if (!fs.existsSync(file)) return { status: 'missing', hint: 'Run "npm run evidence" to build the first report.' };
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { ...report, current: report.implementationHash === implementationFingerprint() && report.configHash === digest({ agents: loadFuturesAgents(loadFuturesConfig()), config: loadFuturesConfig(), gates: loadGates() }) };
}

const money = x => x === null || x === undefined ? '—' : (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const number = (x, digits = 2) => x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(digits);
async function main() {
  const args = process.argv.slice(2), config = loadFuturesConfig();
  if (args.includes('--backfill')) {
    const index = args.indexOf('--days'), days = index < 0 ? 29 : Number(args[index + 1]);
    if (!(days >= 1 && days <= 29)) throw Error('--days must be between 1 and 29');
    console.log(`Backfilling up to ${days} days of one-minute bars (paced; this takes a few minutes)...`);
    await backfillArchive(config, { days, log: r => console.log(JSON.stringify(r)) });
  }
  const report = runEvidence();
  if (report.status !== 'ok') { console.log('No archived bars yet. Run "npm run evidence:backfill", or let the futures worker collect them.'); return; }
  console.log(`Sample: ${report.days[0]} to ${report.days.at(-1)} · ${report.days.length} trading days · ${report.trials.total} trials counted (${report.trials.observed} here + ${report.trials.priorSearch} earlier)`);
  console.log(`Signal study: one ${report.gatesConfig.signalStudy.root} contract per signal, base costs.`);
  console.table(report.strategies.map(s => ({ strategy: s.id, verdict: s.verdict, trades: s.signalStudy.closedTrades, 'net P&L': money(s.signalStudy.netPnl),
    'avg R': number(s.signalStudy.averageR), 't-stat': number(s.signalStudy.tStat), 'Sharpe (ann.)': number(s.signalStudy.sharpeAnnualized),
    'deflated Sharpe prob.': number(s.deflatedSharpe.probability),
    'P&L at 2x costs': money(s.costSensitivity.find(c => c.id === report.gatesConfig.stressScenario)?.netPnl),
    'account trades': `${s.account.entries} of ${s.account.signals} signals` })));
  console.log(`Probability of backtest overfitting: ${report.overfitting ? number(report.overfitting.probability) : 'not estimable yet'}`);
  console.log(`Report: ${path.join(EVIDENCE_DIR, 'latest.json')} · dashboard: /evidence`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exitCode = 1; });
