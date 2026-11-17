"""Describe saved closed-exit equity; never substitute it for native intrabar DD."""
from pathlib import Path
from datetime import datetime, timezone
from collections import defaultdict
import csv
import hashlib
import json

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / 'runs/tradingview-backtests'
plan_path = ROOT / 'tradingview/monthly-drawdown-recovery-audit-plan.json'
plan = json.loads(plan_path.read_text(encoding='utf-8'))
prior = json.loads((DIR / 'monthly-turnover-exposure-audit.json').read_text(encoding='utf-8'))
summaries = {}
for item in plan['inputs']:
    path = DIR / item['file']
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    assert digest == prior['summaries'][item['id']]['source']['sha256']
    pairs = defaultdict(list)
    for row in csv.DictReader(path.open(encoding='utf-8-sig', newline='')):
        pairs[int(row['Trade number'])].append(row)
    points = [dict(trade=0, time='2026-10-03 00:00', net=0, equity=50000)]
    for number, pair in sorted(pairs.items()):
        assert len(pair) == 2 and number == len(points)
        entry = next(r for r in pair if r['Type'].startswith('Entry'))
        exit_row = next(r for r in pair if r['Type'].startswith('Exit'))
        qty = float(entry['Size (qty)'])
        assert qty == float(exit_row['Size (qty)']) and qty.is_integer()
        side = 1 if entry['Type'].endswith('long') else -1
        net = float(exit_row['Net PnL USD'])
        fee = float(exit_row['Commission USD'])
        assert fee == 2 * qty
        assert net == (float(exit_row['Price USD']) - float(entry['Price USD'])) * side * 2 * qty - fee
        equity = points[-1]['equity'] + net
        assert equity - 50000 == float(exit_row['Cumulative PnL USD'])
        points.append(dict(trade=number, time=exit_row['Date and time'], net=net, equity=equity))
    assert len(points) - 1 == item['trades'] and points[-1]['equity'] - 50000 == item['net']
    peak = points[0]
    max_dd = 0
    worst_peak = worst_trough = points[0]
    episode = None
    episodes = []
    losing = []
    losing_runs = []
    for point in points[1:]:
        if point['equity'] >= peak['equity']:
            if episode is not None:
                episode.update(recovery=point, observedEnd=point, recovered=True,
                               exitsToObservedEnd=point['trade'] - episode['peak']['trade'])
                episodes.append(episode)
                episode = None
            peak = point
        else:
            if episode is None:
                episode = dict(peak=peak, firstUnderwater=point, trough=point)
            elif point['equity'] < episode['trough']['equity']:
                episode['trough'] = point
            dd = peak['equity'] - point['equity']
            if dd > max_dd:
                max_dd, worst_peak, worst_trough = dd, peak, point
        if point['net'] < 0:
            losing.append(point)
        elif losing:
            losing_runs.append(losing)
            losing = []
    if episode is not None:
        episode.update(recovery=None, observedEnd=points[-1], recovered=False,
                       exitsToObservedEnd=points[-1]['trade'] - episode['peak']['trade'])
        episodes.append(episode)
    if losing:
        losing_runs.append(losing)
    # Separate direct O(n^2) check of the reported maximum, not a native recomputation.
    assert max_dd == max(a['equity'] - b['equity'] for i, a in enumerate(points) for b in points[i:])
    recovery = next((p for p in points[worst_trough['trade']+1:] if p['equity'] >= worst_peak['equity']), None)
    longest = max(episodes, key=lambda x: x['exitsToObservedEnd'])
    for ep in episodes:
        ep['closedExitDrawdown'] = ep['peak']['equity'] - ep['trough']['equity']
        ep['elapsedCalendarDaysToObservedEnd'] = (datetime.fromisoformat(ep['observedEnd']['time']) - datetime.fromisoformat(ep['peak']['time'])).total_seconds()/86400
    longest_loss = max(losing_runs, key=len)
    summaries[item['id']] = dict(
        source=dict(path=str(path), sha256=digest), trades=item['trades'], net=item['net'],
        nativeIntrabarDrawdown=plan['nativeMaximumEquityDrawdown'][item['id']],
        maximumClosedExitDrawdown=max_dd, maximumClosedExitPeak=worst_peak,
        maximumClosedExitTrough=worst_trough, firstRecoveryOfMaximumClosedExitDrawdown=recovery,
        finalClosedExitDrawdown=max(p['equity'] for p in points) - points[-1]['equity'],
        longestObservedUnderwaterEpisodeByExits=longest,
        maximumConsecutiveLosingTrades=len(longest_loss),
        firstLongestLosingRun=dict(trades=[p['trade'] for p in longest_loss],net=sum(p['net'] for p in longest_loss)),
        closedEquityPoints=points, underwaterEpisodes=episodes,
        fillFeeCumulativeAndPriorHashReconciled=True
    )
result = dict(createdAt=datetime.now(timezone.utc).isoformat(),
              plan=dict(path=str(plan_path),sha256=hashlib.sha256(plan_path.read_bytes()).hexdigest()),
              classification=plan['classification'],newNativeCases=0,dependentTradeRecords=144,
              summaries=summaries,limitations=plan['limitations'],rankingChanged=False,rulesChanged=False)
result['metricReference'] = dict(
    url='https://www.tradingview.com/support/solutions/43000681690-max-drawdown-intrabar/',
    support='TradingView uses the largest equity of already closed trades before entry, then evaluates adverse intrabar movement. Closed-exit equity alone omits that movement.',
    boundary='This native metric does not verify a separate rule that trails every unrealized equity high. No full intrabar mark-to-market equity path was reconstructed.')
(DIR/'monthly-drawdown-recovery-audit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps({key:{k:v for k,v in value.items() if k not in ['closedEquityPoints','underwaterEpisodes']} for key,value in summaries.items()},indent=2))
