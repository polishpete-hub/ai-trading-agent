import csv,json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
folder=root/'runs/tradingview-backtests'
def read(name):
    with (folder/name).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def exits(rows):return [r for r in rows if r['Type'].startswith('Exit')]
def pnl(r):return float(r['Net PnL USD'])
current=read('continuation-flag-outside-or-MNQ-trades.csv')
benchmark=read('v4-flag-MNQ-trades.csv')
ce,be=exits(current),exits(benchmark)
assert len(ce)==33 and sum(map(pnl,ce))==2728.5
assert len(be)==49 and sum(map(pnl,be))==1966.5
def trades(rows):
    by_id={}
    for r in rows:by_id.setdefault(r['Trade number'],{})['exit' if r['Type'].startswith('Exit') else 'entry']=r
    return list(by_id.values())
def key(t):
    e,x=t['entry'],t['exit']
    return tuple(e[k] for k in ['Date and time','Type','Price USD','Size (qty)'])+tuple(x[k] for k in ['Date and time','Price USD','Net PnL USD'])
ck={key(t) for t in trades(current)};bk={key(t) for t in trades(benchmark)}
daily=json.loads((folder/'continuation-flag-outside-or-MNQ-daily.json').read_text())
ordered=sorted(ce,key=lambda r:r['Date and time'])
streak=max_streak=0
for r in ordered:
    streak=streak+1 if pnl(r)<0 else 0
    max_streak=max(max_streak,streak)
report={
 'strategy':'flag-outside-or','symbol':'MNQ1!','reconciled':True,
 'tradeCount':33,'net':2728.5,'benchmarkNet':1966.5,'improvement':762,
 'overlappingExactTrades':len(ck&bk),'candidateOnlyTrades':len(ck-bk),'benchmarkOnlyTrades':len(bk-ck),
 'overlapNote':'Exact match includes entry/exit time, direction, prices, quantity and P/L. Filtered and benchmark results are dependent evidence.',
 'bestTrade':max(map(pnl,ce)),'worstTrade':min(map(pnl,ce)),
 'tradesLosingMoreThanPlanned200':sum(pnl(r)<-200 for r in ce),
 'maxConsecutiveLosingTrades':max_streak,
 'bestDay':daily['bestDay'],'worstDay':daily['worstDay'],
 'bestDayShareOfNet':daily['bestDay']/2728.5,
 'bestTradeShareOfNet':max(map(pnl,ce))/2728.5,
 'daysBelowDailyHalt300':sum(d['pnl'] < -300 for d in daily['daily']),
 'marginCallExitSignals':sum('margin' in r['Signal'].lower() for r in ce),
 'exitsBySignal':{s:sum(r['Signal']==s for r in ce) for s in sorted({r['Signal'] for r in ce})},
 'bySide':{side:{'trades':sum(side in r['Type'].lower() for r in ce),'net':sum(pnl(r) for r in ce if side in r['Type'].lower())} for side in ['long','short']},
 'limits':'Observed drawdown is taken from the native report, not reconstructed from closed-trade P/L. Planned $200 risk and $300 daily halts can overshoot because of fills and costs. No margin-call exit signal is a CSV check, not proof against every possible execution anomaly.'
}
(folder/'course-v6-trade-audit.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report,indent=2))
