from pathlib import Path
import csv, hashlib, json, re
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / 'runs/tradingview-backtests'
SESSION = DIR / 'course-v13-completion-20261116'

def provenance(file):
    return dict(path=str(file), sha256=hashlib.sha256(file.read_bytes()).hexdigest())

def read_trades(file):
    rows = list(csv.DictReader(file.open(encoding='utf-8-sig', newline='')))
    pairs = defaultdict(list)
    for row in rows:
        pairs[int(row['Trade number'])].append(row)
    trades, cumulative = [], 0
    for number, pair in sorted(pairs.items()):
        assert len(pair) == 2
        entry = next(r for r in pair if r['Type'].startswith('Entry'))
        ex = next(r for r in pair if r['Type'].startswith('Exit'))
        side, qty = entry['Type'].split()[-1], int(entry['Size (qty)'])
        ep, xp, net = float(entry['Price USD']), float(ex['Price USD']), float(ex['Net PnL USD'])
        assert (xp-ep)*(1 if side == 'long' else -1)*2*qty-2*qty == net
        assert float(ex['Commission USD']) == 2*qty
        assert entry['Size (qty)'] == ex['Size (qty)']
        assert entry['Net PnL USD'] == ex['Net PnL USD']
        cumulative += net
        assert float(ex['Cumulative PnL USD']) == cumulative
        trades.append(dict(trade=number,side=side,entry=entry['Date and time'],exit=ex['Date and time'],entryPrice=ep,exitPrice=xp,qty=qty,net=net,exitSignal=ex['Signal']))
    assert [r['trade'] for r in trades] == list(range(1,len(trades)+1))
    return trades, rows

pattern = r'row "(\d+)(Short|Long) Exit Entry ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ([\d,.]+) USD ([\d,.]+) USD (\d+) [\d,.]+ [KM]?USD ([+−\-\d,.]+) USD'
summaries, paths = {}, {}
expected = {'development':(17,2162.5,407,10,'2026-10-03','2026-10-18'),'validation':(16,566,1068.5,12,'2026-10-19','2026-11-03'),'full':(33,2728.5,1068.5,22,'2026-10-03','2026-11-03')}
for phase,(count,net,dd,weekdays,start,end) in expected.items():
    file = SESSION / f'{phase}-trades.csv'
    trades, rows = read_trades(file)
    assert len(trades) == count and sum(r['net'] for r in trades) == net
    rendered, inputs = {}, []
    for dom in sorted(SESSION.glob(f'{phase}-trades-dom*.txt')):
        inputs.append(provenance(dom))
        for m in re.finditer(pattern,dom.read_text(encoding='utf-8')):
            dt = lambda s: datetime.strptime(s,'%b %d, %Y, %H:%M').strftime('%Y-%m-%d %H:%M')
            num = lambda s: float(s.replace(',','').replace('−','-'))
            row = dict(trade=int(m[1]),side=m[2].lower(),entry=dt(m[4]),exit=dt(m[3]),entryPrice=num(m[6]),exitPrice=num(m[5]),qty=int(m[7]),net=num(m[8]))
            if row['trade'] in rendered:
                assert rendered[row['trade']] == row
            rendered[row['trade']] = row
    assert len(rendered) == count
    for row in trades:
        assert {k:row[k] for k in rendered[row['trade']]} == rendered[row['trade']]
        assert start <= row['entry'][:10] <= row['exit'][:10] <= end
    daily, date = [], datetime.fromisoformat(start)
    while date.strftime('%Y-%m-%d') <= end:
        if date.weekday() < 5:
            key = date.strftime('%Y-%m-%d')
            matched = [r for r in trades if r['exit'].startswith(key)]
            daily.append(dict(date=key,trades=len(matched),net=sum(r['net'] for r in matched)))
        date += timedelta(days=1)
    assert len(daily) == weekdays
    summaries[phase] = dict(source=provenance(file),domInputs=inputs,trades=count,net=net,nativeIntrabarDrawdown=dd,perAllWeekdays=net/weekdays,weekdays=weekdays,actualContractRange=[min(r['qty'] for r in trades),max(r['qty'] for r in trades)],exitSignals=dict(Counter(r['exitSignal'] for r in trades)),daysAtLeast200=sum(d['net']>=200 for d in daily),tradedDays=sum(d['trades']>0 for d in daily),inactiveDays=sum(d['trades']==0 for d in daily),worstTrade=min(r['net'] for r in trades),worstDay=min(d['net'] for d in daily),maxEntriesPerDay=max(d['trades'] for d in daily),includedCommissions=sum(2*r['qty'] for r in trades),nativeMarginCalls=0,nativeLiquidatedVolume=0,allRenderedRowsMatchCsv=True,fillFeeCumulativeReconciled=True,daily=daily,tradeRows=trades)
    paths[phase] = trades

without_number = lambda r: {k:v for k,v in r.items() if k != 'trade'}
assert [without_number(r) for r in paths['full']] == [without_number(r) for r in paths['development']+paths['validation']]
base_file = DIR / 'monthly-v6-restored-base-1030-trades.csv'
base, base_rows = read_trades(base_file)
assert base == paths['full']
_, full_rows = read_trades(SESSION/'full-trades.csv')
current_base_file = SESSION/'v6-current-full-trades.csv'
current_base, current_rows = read_trades(current_base_file)
assert current_base == paths['full']
assert current_rows == full_rows
common_fields = sorted(set(base_rows[0]) & set(full_rows[0]))
diff = []
for old,new in zip(base_rows,full_rows):
    changes = {k:dict(v6=old[k],v13=new[k]) for k in common_fields if old[k] != new[k]}
    if changes:
        diff.append(dict(trade=new['Trade number'],type=new['Type'],changes=changes))
report = dict(createdAt=datetime.now(timezone.utc).isoformat(),clientDate='2026-11-16',classification='Dependent native management comparison on already-inspected month; not independent validation.',summaries=summaries,totalDependentTradeRecords=66,fullExactlyConcatenatesHalves=True,v6Comparison=dict(source=provenance(base_file),currentBaseSource=provenance(current_base_file),currentBaseAllCsvFieldsMatch=True,all33ExecutionRecordsIdentical=True,netDifference=0,drawdownDifference=0,perWeekdayDifference=0,keltnerExitExecutions=sum(r['exitSignal']=='Keltner closed-bar cross' for r in paths['full']),allOldBaseCommonCsvFieldsMatch=not diff,commonFields=common_fields,changedRows=diff,excursionCaveat='Trade33 favorable excursion is80.50/0.14% in both current v6 and v13 exports versus65/0.12% in the November4 restored-base export. One paired-trade statistic; cause unverified. All execution fields and native headline results match.'),limitations=['Native intrabar drawdown remains authoritative; closed-exit arithmetic is not substituted.','No raw signal-bar or every-tick reconstruction. Zero Keltner-labeled exits establishes no executed additional exit, not proof no channel condition ever arose. Resting brackets remain active.','Full-month tie fails the strict improvement gate; no new cost, high-detail, NQ or parameter tests. Prior v6 stresses are not claimed as v13 results.','Planned risk and bar-close daily halt can be exceeded by fills. No future drawdown or daily-income guarantee.'])
(DIR/'course-v13-trade-audit.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
print(json.dumps({k:v for k,v in report.items() if k != 'summaries'},indent=2))
print(json.dumps({phase:{k:v for k,v in s.items() if k not in ['daily','tradeRows','domInputs']} for phase,s in summaries.items()},indent=2))
