from pathlib import Path
from collections import defaultdict
from datetime import datetime, timezone
import csv, hashlib, json
R=Path(__file__).resolve().parents[1]
D=R/'runs/tradingview-backtests'
cases=[(6,'continuation-flag-outside-or-MNQ-trades.csv',33,2728.5,1068.5),(9,'continuation-flag-macd-MNQ-base-recovered-trades.csv',27,2688,722)]
summary=[]
for version,base_name,expected_count,expected_net,native_dd in cases:
    base=D/base_name
    test=D/f'monthly-v{version}-limit1-trades.csv'
    def read(p):
        return list(csv.DictReader(p.open(encoding='utf-8-sig',newline='')))
    b,t=read(base),read(test)
    assert len(b)==len(t)==2*expected_count
    fields=set(b[0])&set(t[0])
    deltas=[]
    for before,after in zip(b,t):
        delta={k:{'base':before[k],'limit1':after[k]} for k in fields if before[k]!=after[k]}
        if delta: deltas.append({'trade':after['Trade number'],'type':after['Type'],'delta':delta})
    pairs=defaultdict(list)
    for row in t: pairs[int(row['Trade number'])].append(row)
    running=0
    trades=[]
    for n,pair in sorted(pairs.items()):
        assert len(pair)==2
        en=next(x for x in pair if x['Type'].startswith('Entry'))
        ex=next(x for x in pair if x['Type'].startswith('Exit'))
        qty=float(en['Size (qty)']); fee=float(ex['Commission USD']); net=float(ex['Net PnL USD'])
        sign=1 if en['Type'].endswith('long') else -1
        assert qty.is_integer() and 1<=qty<=30 and qty==float(ex['Size (qty)'])
        assert fee==2*qty
        assert (float(ex['Price USD'])-float(en['Price USD']))*sign*2*qty-fee==net
        running+=net
        assert running==float(ex['Cumulative PnL USD'])
        trades.append({'number':n,'entry':en['Date and time'],'exit':ex['Date and time'],'qty':int(qty),'net':net})
    assert running==expected_net and len(trades)==expected_count
    core={'Trade number','Type','Date and time','Signal','Price USD','Size (qty)','Net PnL USD','Commission USD','Cumulative PnL USD','Duration (bars)'}
    core_deltas=[x for x in deltas if core & set(x['delta'])]
    assert not core_deltas, core_deltas
    summary.append({'version':version,'base':{'path':str(base),'sha256':hashlib.sha256(base.read_bytes()).hexdigest()},'limit1':{'path':str(test),'sha256':hashlib.sha256(test.read_bytes()).hexdigest()},'trades':len(trades),'csvRows':len(t),'net':running,'nativeDrawdown':native_dd,'perAll22Weekdays':running/22,'allCommonCsvFieldsMatch':not deltas,'executionFieldsMatch':True,'comparedFields':sorted(fields),'changedRows':deltas,'fillFeeCumulativeReconciled':True,'sizeRange':[min(x['qty'] for x in trades),max(x['qty'] for x in trades)],'nativeMarginCalls':0,'nativeLiquidatedVolume':0,'evidencePrefix':f'course-review-20261104-1030/v{version}-limit1'})
restored_path=D/'monthly-v6-restored-base-1030-trades.csv'
old_rows=read(D/cases[0][1]); test_rows=read(D/'monthly-v6-limit1-trades.csv'); restored_rows=read(restored_path)
assert len(restored_rows)==len(old_rows)==len(test_rows)
restored_deltas=[]
for old,test,restored in zip(old_rows,test_rows,restored_rows):
    delta={k:{'oldBase':old[k],'limit1':test[k],'restoredBase':restored[k]} for k in set(old)&set(test)&set(restored) if len({old[k],test[k],restored[k]})>1}
    if delta: restored_deltas.append({'trade':restored['Trade number'],'type':restored['Type'],'delta':delta})
restoration={'path':str(restored_path),'sha256':hashlib.sha256(restored_path.read_bytes()).hexdigest(),'allFieldsMatchOriginalBase':restored_rows==old_rows,'allFieldsMatchLimit1':restored_rows==test_rows,'changedRows':restored_deltas}
result={'createdAt':datetime.now(timezone.utc).isoformat(),'plan':'tradingview/monthly-limit-fill-checks.json','classification':'Two dependent native execution sensitivity checks of already-selected variants, not new independent strategies.','summaries':summary,'restoredBaseV6':restoration,'totalDependentTradeRecords':sum(x['trades'] for x in summary),'result':'No effect on exported entry/exit times, prices, sides, quantities, fees, realized or cumulative P/L and native headline metrics. Any excursion differences are preserved below. Ranking unchanged.','limitations':['One-tick price verification does not reproduce queue position, order-book depth, partial fills or latency.','Same inspected month and largely shared v6/v9 trades. No untouched validation or live-profitability claim.','Core execution fields match; excursion differences, if any, are retained and require interpretation. Prior base CSVs had been reconciled to rendered tables. Fresh visible samples and current metrics were captured.','Risk sizing retains base cost assumptions; observed native drawdown remains the comparison metric.'],'excursionCaveat':'V6 trade 23 favorable excursion is $2 in both the limit1 and freshly restored base export, versus $8 in the older saved base. This is one paired-trade statistic, not two independent changes. The unchanged value after restoring Requested price does not establish that the fill setting caused it; underlying cause remains unverified. Core execution fields and native headline metrics match throughout.','newNativeCases':2,'rulesChanged':False,'rankingChanged':False}
(D/'monthly-limit-fill-audit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'cases':len(summary),'trades':result['totalDependentTradeRecords'],'executionFieldsMatch':True,'restoration':restoration,'excursionDifferences':[{'version':x['version'],'deltas':x['changedRows']} for x in summary],'summaries':[{k:x[k] for k in ['version','trades','net','nativeDrawdown']} for x in summary]},indent=2))
