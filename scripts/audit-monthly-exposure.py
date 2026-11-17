"""Describe saved trade exposure; never resimulates or changes strategy rules."""
import csv
import hashlib
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from statistics import median

folder = Path(__file__).resolve().parents[1] / 'runs/tradingview-backtests'
plan_path = folder / 'monthly-exposure-audit-plan.json'
plan = json.loads(plan_path.read_text(encoding='utf-8'))
cases = {
    'original-flag': ('v4-flag-MNQ-trades.csv', 49, 1966.5),
    'flag-outside-or': ('continuation-flag-outside-or-MNQ-trades.csv', 33, 2728.5),
    'flag-runner': ('continuation-flag-runner-MNQ-trades.csv', 35, 2362.5),
}
frozen_hashes = {Path(r['path']).name: r['sha256'] for r in plan['inputs']}


def stats(trades):
    pnl = [r['net'] for r in trades]
    gross_wins = sum(x for x in pnl if x > 0)
    gross_losses = -sum(x for x in pnl if x < 0)
    return {
        'trades': len(trades), 'net': sum(pnl),
        'grossWins': gross_wins, 'grossLosses': gross_losses,
        'profitFactor': gross_wins / gross_losses if gross_losses else None,
        'wins': sum(x > 0 for x in pnl),
        'netPerTrade': sum(pnl) / len(pnl) if pnl else None,
        'medianHoldingBars': median(r['bars'] for r in trades) if trades else None,
        'sizeDistribution': dict(sorted(Counter(r['qty'] for r in trades).items())),
    }


all_trades = {}
summaries = {}
for key, (name, expected_count, expected_net) in cases.items():
    path = folder / name
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    assert digest == frozen_hashes[name], name
    with path.open(encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    grouped = {}
    for row in rows:
        grouped.setdefault(int(row['Trade number']), []).append(row)
    trades = []
    for number, pair in sorted(grouped.items()):
        assert len(pair) == 2, (name, number)
        entries = [r for r in pair if r['Type'].startswith('Entry ')]
        exits = [r for r in pair if r['Type'].startswith('Exit ')]
        assert len(entries) == len(exits) == 1
        en, ex = entries[0], exits[0]
        side = en['Type'].split()[-1]
        assert side == ex['Type'].split()[-1] and side in ('long', 'short')
        for field in ['Size (qty)', 'Net PnL USD', 'Duration (bars)']:
            assert en[field] == ex[field], (name, number, field)
        assert en['Date and time'][:10] == ex['Date and time'][:10], (name, number)
        assert '2026-10-03' <= en['Date and time'][:10] <= '2026-11-03'
        qty = int(float(en['Size (qty)']))
        assert 1 <= qty <= 30
        price_diff = float(ex['Price USD']) - float(en['Price USD'])
        fill_net = price_diff * (1 if side == 'long' else -1) * 2 * qty - float(ex['Commission USD'])
        assert abs(fill_net - float(ex['Net PnL USD'])) < 1e-8, (name, number)
        trades.append({'trade': number, 'entry': en['Date and time'],
                       'exit': ex['Date and time'], 'side': side, 'qty': qty,
                       'entryPrice': float(en['Price USD']), 'exitPrice': float(ex['Price USD']),
                       'net': float(ex['Net PnL USD']), 'bars': int(ex['Duration (bars)'])})
    assert len(trades) == expected_count and sum(r['net'] for r in trades) == expected_net
    periods = {
        'full': trades,
        'development': [r for r in trades if r['entry'][:10] <= '2026-10-18'],
        'later': [r for r in trades if r['entry'][:10] >= '2026-10-19'],
    }
    summaries[key] = {'source': str(path), 'sha256': digest,
        'periods': {p: {'all': stats(rs), **{s: stats([r for r in rs if r['side'] == s])
                    for s in ['long', 'short']}} for p, rs in periods.items()}}
    all_trades[key] = trades


def exact_key(r):
    return tuple(r[k] for k in ['entry', 'exit', 'side', 'qty', 'entryPrice', 'exitPrice', 'net'])


original = {exact_key(r): r for r in all_trades['original-flag']}
filtered = {exact_key(r): r for r in all_trades['flag-outside-or']}
assert len(original) == 49 and len(filtered) == 33
shared = original.keys() & filtered.keys()
only_original = original.keys() - filtered.keys()
only_filtered = filtered.keys() - original.keys()
decomposition = {
    'sharedExactTrades': stats([original[k] for k in shared]),
    'originalOnly': stats([original[k] for k in only_original]),
    'v6Only': stats([filtered[k] for k in only_filtered]),
    'originalOnlyDetails': sorted([original[k] for k in only_original], key=lambda r: r['entry']),
    'v6OnlyDetails': [filtered[k] for k in only_filtered],
    'difference': 2728.5 - 1966.5,
    'interpretation': 'Arithmetic attribution of observed frozen paths, not a simulation of deleting trades. Entry, exit, sizing, daily limits and cooldown interact.'
}
assert decomposition['v6Only']['net'] - decomposition['originalOnly']['net'] == decomposition['difference']
report = {
    'createdAt': datetime.now(timezone.utc).isoformat(),
    'plan': str(plan_path), 'planSha256': hashlib.sha256(plan_path.read_bytes()).hexdigest(),
    'classification': plan['classification'], 'newNativeCases': 0,
    'strategies': summaries, 'originalToV6Decomposition': decomposition,
    'limitations': plan['limitations'],
}
(folder / 'monthly-exposure-audit.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'periods': {k: {p: {s: {'trades': a['trades'], 'net': a['net']}
    for s, a in v.items()} for p, v in r['periods'].items()} for k, r in summaries.items()},
    'decomposition': {k: v for k, v in decomposition.items() if 'Details' not in k}}, indent=2))
