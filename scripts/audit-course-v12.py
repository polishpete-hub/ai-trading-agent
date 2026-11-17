from pathlib import Path
import csv, hashlib, json, re, sys
from collections import defaultdict, Counter
from datetime import datetime, timezone, timedelta

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / 'runs/tradingview-backtests'
phase = sys.argv[1] if len(sys.argv)>1 else 'development'
expected = {'development': (1578.5,302,23), 'validation': (98.5,724.5,22), 'full': (1677,724.5,45)}[phase]
csvfile = DIR / f'course-v12-{phase}-trades.csv'
rows = list(csv.DictReader(csvfile.open(encoding='utf-8-sig',newline='')))
pairs = defaultdict(list)
for r in rows: pairs[int(r['Trade number'])].append(r)
trades=[]
for n,pair in sorted(pairs.items()):
    assert len(pair)==2
    en=next(r for r in pair if r['Type'].startswith('Entry'))
    ex=next(r for r in pair if r['Type'].startswith('Exit'))
    qty=int(en['Size (qty)']); side=en['Type'].split()[-1]
    ep=float(en['Price USD']); xp=float(ex['Price USD']); net=float(ex['Net PnL USD'])
    assert (xp-ep)*(1 if side=='long' else -1)*2*qty-2*qty==net
    assert float(ex['Commission USD'])==2*qty
    assert en['Size (qty)']==ex['Size (qty)'] and en['Net PnL USD']==ex['Net PnL USD']
    trades.append(dict(trade=n,side=side,entry=en['Date and time'],exit=ex['Date and time'],entryPrice=ep,exitPrice=xp,qty=qty,net=net,entrySignal=en['Signal'],exitSignal=ex['Signal'],nativeCumulative=float(ex['Cumulative PnL USD'])))
assert len(trades)==expected[2] and sum(r['net'] for r in trades)==expected[0]
cumulative=0
for i,r in enumerate(trades):
    cumulative+=r['net']
    # Native cumulative has charged entry commissions on still-open added legs.
    openfees=sum(t['qty'] for t in trades[i+1:] if t['entry']<=r['exit']<=t['exit'])
    assert r['nativeCumulative']==cumulative-openfees, (r['trade'],cumulative,openfees)
domrows={}; domfiles=[]
pattern=r'row "(\d+)(Short|Long) Exit Entry ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ([\d,.]+) USD ([\d,.]+) USD (\d+) [\d,.]+ [KM]?USD ([+−\-\d,.]+) USD'
for p in sorted(DIR.glob(f'course-v12-{phase}-trades*.txt')):
    domfiles.append(dict(path=str(p),sha256=hashlib.sha256(p.read_bytes()).hexdigest()))
    for m in re.finditer(pattern,p.read_text(encoding='utf8')):
        dt=lambda s: datetime.strptime(s,'%b %d, %Y, %H:%M').strftime('%Y-%m-%d %H:%M')
        num=lambda s:float(s.replace(',','').replace('−','-'))
        r=dict(trade=int(m[1]),side=m[2].lower(),entry=dt(m[4]),exit=dt(m[3]),entryPrice=num(m[6]),exitPrice=num(m[5]),qty=int(m[7]),net=num(m[8]))
        assert r['trade'] not in domrows or domrows[r['trade']]==r
        domrows[r['trade']]=r
assert len(domrows)==len(trades), sorted(domrows)
for r in trades: assert {k:r[k] for k in domrows[r['trade']]}==domrows[r['trade']]
positions=[]
for r in trades:
    if r['entrySignal']=='Entry':
        positions.append(dict(initialTrade=r['trade'],entry=r['entry'],exit=r['exit'],side=r['side'],legs=[r['trade']],qty=r['qty'],net=r['net'],plannedAddRisk=None))
    else:
        assert r['entrySignal'].startswith('Add planned $')
        p=positions[-1]
        assert len(p['legs'])==1 and p['entry']<r['entry']<p['exit'] and p['exit']==r['exit'] and p['side']==r['side']
        initial=trades[p['initialTrade']-1]
        assert (r['entryPrice']-initial['entryPrice'])*(1 if r['side']=='long' else -1)>0
        assert (datetime.fromisoformat(r['entry'])-datetime.fromisoformat(p['entry'])).total_seconds()>=360
        p['plannedAddRisk']=float(r['entrySignal'].split('$')[1]); assert p['plannedAddRisk']<=200
        p['legs'].append(r['trade']);p['qty']+=r['qty'];p['net']+=r['net']
assert all(p['qty']<=30 for p in positions)
assert all(a['exit']<b['entry'] for a,b in zip(positions,positions[1:]))
entry_counts=Counter(r['entry'][:10] for r in trades); assert max(entry_counts.values())<=8
daily=[]
d=datetime(2026,10,19) if phase=='validation' else datetime(2026,10,3)
end=datetime(2026,10,19) if phase=='development' else datetime(2026,11,4)
while d<end:
    if d.weekday()<5:
        key=d.strftime('%Y-%m-%d'); ps=[p for p in positions if p['exit'].startswith(key)]
        daily.append(dict(date=key,positions=len(ps),entryLegs=entry_counts[key],pnl=sum(p['net'] for p in ps)))
    d+=timedelta(days=1)
result=dict(createdAt=datetime.now(timezone.utc).isoformat(),phase=phase,classification='Dependent staged-entry exploratory screen; entry legs are not independent opportunities.',source=dict(path=str(csvfile),sha256=hashlib.sha256(csvfile.read_bytes()).hexdigest()),domInputs=domfiles,nativeEntryLegs=len(trades),initialPositions=len(positions),addLegs=len(trades)-len(positions),net=expected[0],observedNativeDrawdown=expected[1],nativeMarginCalls=0,nativeLiquidatedVolume=0,maxSimultaneousContracts=max(p['qty'] for p in positions),maxEntryLegsPerDay=max(entry_counts.values()),plannedAddRisks=[p['plannedAddRisk'] for p in positions if p['plannedAddRisk'] is not None],worstLeg=min(r['net'] for r in trades),worstPosition=min(p['net'] for p in positions),worstDay=min(d['pnl'] for d in daily),pricesSizesFeesAndRenderedRowsMatch=True,cumulativeReconciledAfterOpenLegEntryFees=True,daily=daily,positions=positions,tradeRows=trades,limitations='Native intrabar drawdown is authoritative. Entry comments record the algorithm planned-add estimate, not independently reconstructed signal-bar OHLC. CSV times are minute labels. Cumulative P/L on the first exit of a two-leg position includes the remaining open leg entry commission; the final leg restores sum-of-net agreement. This does not prove future execution or every intrabar control.')
(DIR/f'course-v12-{phase}-trade-audit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf8')
print(json.dumps({k:v for k,v in result.items() if k not in ['domInputs','daily','positions','tradeRows']},indent=2))
