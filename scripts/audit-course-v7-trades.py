"""Reconcile frozen runner exports and diagnose non-monotonic cost sensitivity."""
import csv
import hashlib
import json
from pathlib import Path

folder = Path(__file__).resolve().parents[1] / 'runs/tradingview-backtests'


def read(name):
    p = folder / name
    with p.open(encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    grouped = {}
    for r in rows:
        grouped.setdefault(r['Trade number'], {})[
            'exit' if r['Type'].startswith('Exit') else 'entry'] = r
    assert all(set(t) == {'entry', 'exit'} for t in grouped.values())
    return list(grouped.values()), hashlib.sha256(p.read_bytes()).hexdigest()


def pnl(t):
    return float(t['exit']['Net PnL USD'])


def entry_key(t):
    return tuple(t['entry'][k] for k in ['Date and time', 'Type', 'Size (qty)'])


base, base_hash = read('continuation-flag-runner-MNQ-trades.csv')
stress, stress_hash = read('continuation-flag-runner-MNQ-cost4-trades.csv')
v6, _ = read('continuation-flag-outside-or-MNQ-trades.csv')
assert len(base) == len(stress) == 35
assert sum(map(pnl, base)) == 2362.5
assert sum(map(pnl, stress)) == 2399.5
daily = json.loads((folder / 'continuation-flag-runner-MNQ-daily.json').read_text())
b, s = {entry_key(t): t for t in base}, {entry_key(t): t for t in stress}
assert len(b) == len(base) and len(s) == len(stress)
paired = sorted(set(b) & set(s))
changed_exits = []
for key in paired:
    bt, st = b[key], s[key]
    # Costs per matched entry: +$1/side commissions and 3 more ticks per side.
    # MNQ tick value is $0.50. This assumes the unchanged exit trigger/path.
    qty = float(bt['entry']['Size (qty)'])
    same_path_expected = pnl(bt) - qty * 5
    if bt['exit']['Date and time'] != st['exit']['Date and time'] or abs(pnl(st) - same_path_expected) > 0.001:
        changed_exits.append({
            'entry': key, 'baseExit': bt['exit']['Date and time'],
            'stressExit': st['exit']['Date and time'], 'baseNet': pnl(bt),
            'stressNet': pnl(st), 'samePathCostAdjustedNet': same_path_expected,
            'pathResidual': pnl(st) - same_path_expected,
            'baseEntryPrice': float(bt['entry']['Price USD']),
            'stressEntryPrice': float(st['entry']['Price USD']),
            'baseExitPrice': float(bt['exit']['Price USD']),
            'stressExitPrice': float(st['exit']['Price USD'])})
streak = max_streak = 0
for t in sorted(base, key=lambda t: t['exit']['Date and time']):
    streak = streak + 1 if pnl(t) < 0 else 0
    max_streak = max(max_streak, streak)
report = {
    'strategy': 'flag-runner', 'symbol': 'MNQ1!', 'reconciled': True,
    'base': {'trades': len(base), 'net': sum(map(pnl, base)), 'sha256': base_hash},
    'stress4': {'trades': len(stress), 'net': sum(map(pnl, stress)), 'sha256': stress_hash},
    'sameEntryTimeDirectionAndQuantityAcrossCosts': len(paired),
    'baseOnlyEntries': len(set(b) - set(s)), 'stressOnlyEntries': len(set(s) - set(b)),
    'overlappingEntryTimeDirectionQuantityWithV6': len(set(b) & {entry_key(t) for t in v6}),
    'bestTrade': max(map(pnl, base)), 'worstTrade': min(map(pnl, base)),
    'tradesLosingMoreThanPlanned200': sum(pnl(t) < -200 for t in base),
    'maxConsecutiveLosingTrades': max_streak,
    'bestDayShareOfNet': daily['bestDay'] / 2362.5,
    'bestTradeShareOfNet': max(map(pnl, base)) / 2362.5,
    'daysBelowDailyHalt300': sum(d['pnl'] < -300 for d in daily['daily']),
    'daysAtLeast200': daily['daysAtLeast200'],
    'bySide': {side: {'trades': sum(side in t['exit']['Type'].lower() for t in base),
                     'net': sum(pnl(t) for t in base if side in t['exit']['Type'].lower())}
               for side in ['long', 'short']},
    'changedExitDetails': changed_exits,
    'interpretation': 'The frozen runner defines R and breakeven from the actual filled entry. Changing slippage can change stop activation, stop levels and exit timing; stress P/L need not decrease monotonically. Export differences are evidence of path dependence, not evidence that worse execution is beneficial. No rule was tuned after these results.',
    'limitations': 'Observed native drawdown includes intratrade behavior and is not reconstructed from closed P/L. Fixed costs and simulated fills are approximations. All comparisons use the inspected month and highly overlapping entries.',
    'methodSource': 'https://www.tradingview.com/pine-script-docs/concepts/strategies/'
}
(folder / 'course-v7-trade-audit.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report, indent=2))
