from pathlib import Path
import csv, hashlib, json, re
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / 'runs/tradingview-backtests'

def read_trades(name, fee):
    file = DIR / name
    rows = list(csv.DictReader(file.open(encoding='utf-8-sig', newline='')))
    paired = defaultdict(list)
    for row in rows:
        paired[int(row['Trade number'])].append(row)
    trades = []
    cumulative = 0
    for number, pair in sorted(paired.items()):
        assert len(pair) == 2
        entry = next(r for r in pair if r['Type'].startswith('Entry'))
        exit_row = next(r for r in pair if r['Type'].startswith('Exit'))
        side = entry['Type'].split()[-1]
        qty = int(entry['Size (qty)'])
        net = float(exit_row['Net PnL USD'])
        entry_price, exit_price = float(entry['Price USD']), float(exit_row['Price USD'])
        implied = (exit_price-entry_price)*(1 if side == 'long' else -1)*2*qty-2*fee*qty
        assert implied == net
        assert float(exit_row['Commission USD']) == 2*fee*qty
        assert entry['Size (qty)'] == exit_row['Size (qty)']
        assert entry['Net PnL USD'] == exit_row['Net PnL USD']
        cumulative += net
        assert float(exit_row['Cumulative PnL USD']) == cumulative
        trades.append(dict(trade=number, side=side, entry=entry['Date and time'], exit=exit_row['Date and time'], entryPrice=entry_price, exitPrice=exit_price, qty=qty, net=net, exitSignal=exit_row['Signal']))
    assert [r['trade'] for r in trades] == list(range(1,len(trades)+1))
    return trades, dict(path=str(file), sha256=hashlib.sha256(file.read_bytes()).hexdigest(), csvRows=len(rows))

trades, provenance = read_trades('continuation-sma-volatility-MNQ-development-trades.csv', 1)
assert len(trades) == 25 and sum(r['net'] for r in trades) == -2110.5
dom_rows = {}
dom_inputs = []
pattern = r'row "(\d+)(Short|Long) Exit Entry ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ([\d,.]+) USD ([\d,.]+) USD (\d+) [\d,.]+ [KM]?USD ([+−\-\d,.]+) USD'
for file in sorted(DIR.glob('course-v10-trades-dom-*.txt')):
    text = file.read_text(encoding='utf-8')
    dom_inputs.append(dict(path=str(file),sha256=hashlib.sha256(file.read_bytes()).hexdigest()))
    for m in re.finditer(pattern,text):
        dt = lambda s: datetime.strptime(s,'%b %d, %Y, %H:%M').strftime('%Y-%m-%d %H:%M')
        num = lambda s: float(s.replace(',','').replace('−','-'))
        row = dict(trade=int(m[1]),side=m[2].lower(),entry=dt(m[4]),exit=dt(m[3]),entryPrice=num(m[6]),exitPrice=num(m[5]),qty=int(m[7]),net=num(m[8]))
        if row['trade'] in dom_rows:
            assert dom_rows[row['trade']] == row
        dom_rows[row['trade']] = row
assert len(dom_rows) == 25
for row in trades:
    assert {k:row[k] for k in dom_rows[row['trade']]} == dom_rows[row['trade']]

daily = []
date = datetime(2026,10,3)
while date < datetime(2026,10,19):
    if date.weekday() < 5:
        key = date.strftime('%Y-%m-%d')
        matched = [r for r in trades if r['exit'].startswith(key)]
        daily.append(dict(date=key,trades=len(matched),pnl=sum(r['net'] for r in matched)))
    date += timedelta(days=1)
assert len(daily) == 10
report = dict(createdAt=datetime.now(timezone.utc).isoformat(),classification='Rejected exploratory development screen, not full-month performance.',source=provenance,domInputs=dom_inputs,trades=25,net=-2110.5,observedNativeDrawdown=2110.5,profitFactor=.214,perAll10DevelopmentWeekdays=-211.05,actualContractRange=[min(r['qty'] for r in trades),max(r['qty'] for r in trades)],wins=sum(r['net']>0 for r in trades),losses=sum(r['net']<0 for r in trades),breakevens=sum(r['net']==0 for r in trades),exitSignals=dict(Counter(r['exitSignal'] for r in trades)),firstEntry=trades[0]['entry'],lastExit=trades[-1]['exit'],sameMinuteRoundTrips=[r['trade'] for r in trades if r['entry']==r['exit']],worstTrade=min(r['net'] for r in trades),worstDay=min(r['pnl'] for r in daily),daysBelowDailyHalt=[r for r in daily if r['pnl'] < -300],nativeMarginCalls=0,nativeLiquidatedVolume=0,pricesQuantitiesFeesAndCumulativeReconciled=True,allRenderedRowsMatchCsv=True,daily=daily,tradeRows=trades,limitations='Default fill detail; failed screen rejected without higher-detail/stress/later/full tests. Actual drawdown and daily losses exceeded nominal thresholds through fills. CSV export event timed out but file arrived later; original native file preserved and reconciled. No live execution or future-risk guarantee.')
(DIR/'course-v10-trade-audit.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')

# Classify the recovered v9 file by actual data, not its download timing.
temporary = DIR/'continuation-flag-macd-MNQ-cost4-recovered-trades.csv'
base = DIR/'continuation-flag-macd-MNQ-base-recovered-trades.csv'
if temporary.exists():
    assert temporary.resolve().is_relative_to(DIR.resolve()) and base.resolve().is_relative_to(DIR.resolve())
    assert not base.exists()
    temporary.rename(base)
base_trades, base_provenance = read_trades(base.name,1)
assert len(base_trades) == 27 and sum(r['net'] for r in base_trades) == 2688
prior = json.loads((DIR/'course-v9-trade-audit.json').read_text())['tradeRows']
for actual, expected in zip(base_trades,prior):
    assert {k:actual[k] for k in expected} == expected
rsi, rsi_provenance = read_trades('continuation-rsi-adx-MNQ-development-recovered-trades.csv',1)
assert len(rsi) == 2 and sum(r['net'] for r in rsi) == 58.5
recovery = dict(createdAt=datetime.now(timezone.utc).isoformat(),classification='Recovered existing exports; no new backtests or ranking change.',macdBase=dict(source=base_provenance,trades=27,net=2688,everyRowMatchesPriorRenderedAudit=True,exitSignals=dict(Counter(r['exitSignal'] for r in base_trades))),rsiDevelopment=dict(source=rsi_provenance,trades=2,net=58.5),cost4CsvRecovered=False,note='Two v9 CSV files were found in Downloads despite earlier download-event timeouts. The 27-trade file matches BASE prices/fees/net exactly, not four-tick stress. Only base MACD and development RSI CSV recovery is claimed; stress remains rendered-table evidence.')
(DIR/'course-v9-recovered-csv-audit.json').write_text(json.dumps(recovery,indent=2)+'\n',encoding='utf-8')
print(json.dumps({k:v for k,v in report.items() if k not in ['daily','tradeRows','domInputs']},indent=2))
print(json.dumps(recovery,indent=2))
