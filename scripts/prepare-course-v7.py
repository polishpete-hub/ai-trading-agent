import json,hashlib
from datetime import datetime,timezone
from pathlib import Path
root=Path(__file__).resolve().parents[1]
rows=json.loads((root.parent/'folder-analysis/strategy-corpus.json').read_text(encoding='utf-8'))
def evidence(i,start,length):
 p=Path(rows[i]['path']);raw=p.read_bytes()
 text=raw.decode('utf-16') if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else raw.decode('utf-8-sig')
 return dict(sourceId=i,path=str(p),sha256=hashlib.sha256(raw).hexdigest(),locator=f'Characters {start}-{start+length}',excerpt=text[start:start+length])
plan={
 'version':7,'frozenAt':datetime.now(timezone.utc).isoformat(),'status':'Frozen before native tests',
 'name':'Flag Structural Runner',
 'coursePrinciple':'OnlyPropFirms Managing Trades and Live Breakdown 2 show keeping a runner while tightening its stop after favorable movement. Their examples also scale out and reference discretionary chart targets.',
 'adaptation':'An isolated full-position structural-trailing hypothesis, not a faithful recreation of discretionary scale-outs. No partial/fractional futures contracts, scaling into positions, or risk increase. Full-position trailing deliberately isolates one mechanism. Activation at 1R and a three-bar extreme are lab assumptions, not exact source prescriptions.',
 'rules':'Keep all v6 Flag Outside OR entry, sizing, risk and session rules. Initially place only its original structural protective stop; omit the fixed 2R take profit. Define R as absolute actual filled entry minus original stop. Only after a completed bar closes at least 1R in favor, arm a trailing stop. At each later bar close use the tighter of the previous stop, the actual entry price and the last three completed bars low minus one tick (long), or high plus one tick (short). Never loosen. New stop applies prospectively on subsequent price movement; never retroactively to the bar that set it. A price break-even stop does not cover commissions or slippage. Keep the ordinary date/session and daily loss exits. No future pivots or intrabar recalculation.',
 'scope':'Same MNQ/NQ 1-minute standard candles, Oct3-Nov3,50K capital,$200 planned risk,$2000 observed DD,30MNQ/3NQ caps,$300 daily halt,8daily entries,$1/side+1tick base.',
 'selection':'First run v7 unchanged Flag Outside OR control on MNQ full month and require exact v6 parity:2728.50 net,1068.50 DD,33 trades,PF2.126. Store as parity evidence, not independent strategy evidence. Then MNQ Development runner screen. If nonpositive or above2000DD reject without tuning. If positive with usable sample, freeze later-half, full-month, cost2/cost4 and high-fill-detail follow-ups before reading them. Already-inspected-month research remains exploratory.',
 'evidence':[evidence(311,2300,1550),evidence(279,5000,1800)],
 'otherReview':'Live Breakdown1(source278) and3(source280) emphasize momentum/context and missed/early entries. No reliable deterministic additional rule was extracted from the reviewed excerpts. NQ v6 portability earned288 over just one trade and is too sparse to promote.'
}
p=root/'tradingview/course-v7-hypotheses.json'
if p.exists():raise SystemExit('Refusing to overwrite frozen v7 plan')
p.write_text(json.dumps(plan,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
queuepath=root/'tradingview/continuation-research-plan.json';queue=json.loads(queuepath.read_text(encoding='utf-8'))
queue['batch'].append(dict(id='flag-runner-mnq-200-development',strategy='Flag Structural Runner',symbol='MNQ1!',phase='Development',risk=200,batch=8,version=7))
queuepath.write_text(json.dumps(queue,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Frozen v7 runner hypothesis and development screen.')
