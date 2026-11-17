from pathlib import Path
import csv, hashlib, json
from collections import defaultdict
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / 'runs/tradingview-backtests'
PLAN = ROOT / 'tradingview/monthly-staged-contribution-audit-plan.json'
plan = json.loads(PLAN.read_text(encoding='utf8'))

def read_trades(filename):
    file = DIR / filename
    raw = file.read_bytes()
    expected = next(r['sha256'] for r in plan['resolvedCsvInputs'] if r['file']==filename)
    assert hashlib.sha256(raw).hexdigest()==expected
    pairs = defaultdict(list)
    for row in csv.DictReader(file.open(encoding='utf-8-sig',newline='')):
        pairs[int(row['Trade number'])].append(row)
    trades=[]
    for n, pair in sorted(pairs.items()):
        assert len(pair)==2
        en=next(r for r in pair if r['Type'].startswith('Entry'))
        ex=next(r for r in pair if r['Type'].startswith('Exit'))
        q=int(en['Size (qty)']); ep=float(en['Price USD']); xp=float(ex['Price USD'])
        side=en['Type'].split()[-1]; fee=float(ex['Commission USD']); net=float(ex['Net PnL USD'])
        assert (xp-ep)*q*2*(1 if side=='long' else -1)-fee==net
        assert fee==q*2 and en['Size (qty)']==ex['Size (qty)']
        trades.append(dict(trade=n,entry=en['Date and time'],exit=ex['Date and time'],side=side,qty=q,entryPrice=ep,exitPrice=xp,fee=fee,net=net,entrySignal=en['Signal'],exitSignal=ex['Signal']))
    return trades

v6=read_trades('continuation-flag-outside-or-MNQ-trades.csv')
v12=read_trades('course-v12-full-trades.csv')
assert len(v6)==33 and sum(t['net'] for t in v6)==2728.5
assert len(v12)==45 and sum(t['net'] for t in v12)==1677
initial=[t for t in v12 if t['entrySignal']=='Entry']
adds=[t for t in v12 if t['entrySignal'].startswith('Add planned $')]
assert len(initial)+len(adds)==len(v12)
key=lambda t:(t['entry'],t['side'])
v6index={key(t):t for t in v6}; initialindex={key(t):t for t in initial}
assert len(v6index)==len(v6) and len(initialindex)==len(initial)
matches=[]
for k in sorted(v6index.keys() & initialindex.keys()):
    a,b=v6index[k],initialindex[k]
    matches.append(dict(v6Trade=a['trade'],v12InitialLeg=b['trade'],entry=b['entry'],side=b['side'],entryPriceMatches=a['entryPrice']==b['entryPrice'],exitTimeMatches=a['exit']==b['exit'],exitPriceMatches=a['exitPrice']==b['exitPrice'],v6Quantity=a['qty'],v12InitialQuantity=b['qty'],v6Net=a['net'],v12InitialNet=b['net'],initialNetDifference=b['net']-a['net']))
periods={}
for phase in ['development','later','full']:
    inside=lambda t: phase=='full' or (t['entry']<'2026-10-19')==(phase=='development')
    a=[t for t in v6 if inside(t)];b=[t for t in initial if inside(t)];c=[t for t in adds if inside(t)]
    summarize=lambda ts:dict(legs=len(ts),net=sum(t['net'] for t in ts),roundTripContracts=sum(t['qty'] for t in ts),commissions=sum(t['fee'] for t in ts),wins=sum(t['net']>0 for t in ts),losses=sum(t['net']<0 for t in ts))
    sa,sb,sc=map(summarize,[a,b,c])
    periods[phase]=dict(v6=sa,v12Initial=sb,v12Adds=sc,v12TotalNet=sb['net']+sc['net'],initialNetDifference=sb['net']-sa['net'],totalNetDifference=sb['net']+sc['net']-sa['net'])
assert periods['full']['v12TotalNet']==periods['development']['v12TotalNet']+periods['later']['v12TotalNet']
result=dict(createdAt=datetime.now(timezone.utc).isoformat(),classification=plan['classification'],planSha256=hashlib.sha256(PLAN.read_bytes()).hexdigest(),sources=plan['resolvedCsvInputs'],recordCount=len(v6)+len(v12),pricesSizesFeesNetReconciled=True,matchedInitialPositions=len(matches),unmatchedV6=[t for t in v6 if key(t) not in initialindex],unmatchedV12Initial=[t for t in initial if key(t) not in v6index],allMatchedEntryPricesEqual=all(r['entryPriceMatches'] for r in matches),allMatchedExitTimesEqual=all(r['exitTimeMatches'] for r in matches),allMatchedExitPricesEqual=all(r['exitPriceMatches'] for r in matches),oneContractInitialsUnsplit=sum(r['v6Quantity']==r['v12InitialQuantity']==1 for r in matches),initialQuantityFitsFrozenHalfRule=all(r['v12InitialQuantity']==max(1,r['v6Quantity']//2) for r in matches),periods=periods,matchedPositions=matches,addedLegs=adds,nativeFullDrawdown=dict(v6=1068.5,v12=724.5),limitations='Arithmetic decomposition of two dependent saved base paths. The initial/add subtotals are recorded-leg contributions, not separately tradable strategies or simulations of removing adds. Exit and quantity matching cannot prove causal signal generation or intrabar risk controls. Native intrabar drawdowns are unchanged; no synthesized drawdown, risk scaling, profit forecast or retuning.')
(DIR/'monthly-staged-contribution-audit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf8')
print(json.dumps({k:v for k,v in result.items() if k not in ['matchedPositions','addedLegs']},indent=2))
