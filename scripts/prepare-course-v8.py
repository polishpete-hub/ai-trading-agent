import hashlib,json
from pathlib import Path
from datetime import datetime,timezone

root=Path(__file__).resolve().parents[1]
review=root/'runs/tradingview-backtests/course-review-20261104-0507/source-review.json'
sources=json.loads(review.read_text(encoding='utf-8'))['sources']
plan={
 'version':8,'frozenAt':datetime.now(timezone.utc).isoformat(),'status':'Frozen before native results',
 'name':'Donchian Channel',
 'coursePrinciple':'AlgoTrading101 Chapter17 links the author repository. Desiree uses a 20-bar entry channel, a 10-bar opposite exit channel, ATR20 and a 2-ATR protective stop, without a fixed take-profit. The channel indicator excludes its current candle. The source also adds positions; this adaptation does not.',
 'rules':'On completed one-minute candles, long when close crosses above the preceding20-bar high; short when close crosses below the preceding20-bar low. Crossover compares each close with its own prior-bar band. Require20 consecutive preceding one-minute intervals. Place a next-tick market entry with fixed initial stop2x Wilder ATR20 from the signal close, rounded outward to the tick. No fixed profit limit. While open, a completed close below the preceding10-bar low exits a long; above the preceding10-bar high exits a short, by next-tick market order. Initial protective stop stays active. Single position, no add-ons, no VWAP/EMA direction or opening-range filter. Reuse v7 risk, sizing, session, cooldown, entry count, daily halt and drawdown controls unchanged.',
 'adaptation':'One-minute MNQ with fixed study dates and intraday flattening is a Nasdaq lab adaptation, not the original multi-day Turtle system. Signal-close stop anchoring, rounded stops, interval continuity, bar-close crossover, one position, omission of pyramiding and unchanged fixed cash risk differ from the course EA. No after-result parameter variants.',
 'constraints':{'symbol':'MNQ1!','intervalMinutes':1,'dateFrom':'2026-10-03','dateThrough':'2026-11-03','capital':50000,'riskDollars':200,'drawdownCeiling':2000,'maxMNQ':30,'maxNQ':3,'dailyHalt':300,'maxEntries':8,'baseCommissionPerSide':1,'baseSlippageTicks':1},
 'selection':'First reproduce unchanged v6 Flag Outside OR in v8 full-month control:2728.50 net,1068.50 drawdown,33trades,PF2.126. Do not add parity to the independent case ledger. Then screen Donchian Channel on MNQ Development. Reject nonpositive P/L or drawdown above2000 without tuning. Fewer than10 trades is sparse. Only a positive, drawdown-compliant screen with at least10 trades triggers separately frozen later-half, full-month, cost2/cost4 and high-fill-detail checks. Every result remains exploratory in an already inspected month.',
 'sourceReviewPath':str(review),'sourceReviewSha256':hashlib.sha256(review.read_bytes()).hexdigest(),
 'localSourceEvidence':[{k:r[k] for k in ['id','sourcePath','sha256','pages']} for r in sources],
 'externalSourceEvidence':[
  {'url':'https://github.com/Lucas170/Chapter-17-All-Files/blob/master/Desiree_Complete.mq4','locatedBy':'Local PDF556,page1','observedSymbols':{'DonchianPeriodsEntry':20,'DonchianPeriodsExit':10,'ATRperiod':20,'VolBasedSLMultipler':2,'IsVolatilityTakeProfitOn':False,'MaxPositionsAllowed':4},'locator':'Setup trading-rule/stop variables and start() entry/exit blocks','hashStatus':'Public rendered source inspected through web; no raw-file SHA256 claimed.'},
  {'url':'https://github.com/Lucas170/Chapter-17-All-Files/blob/master/Turtle%20Donchian%20Channels_Complete.mq4','locator':'start(),iHighest/iLowest with shift+1','interpretation':'Channel extremes exclude the candle at the evaluated shift.','hashStatus':'Public rendered source inspected through web; no raw-file SHA256 claimed.'}
 ],
 'accessNote':'The linked turtlerules PDF and raw GitHub download were unavailable to the web tool. Used accessible course-author rendered source only; no access-control bypass. No course EA was executed.',
 'reviewBoundary':'Four local PDFs, five rendered pages, and relevant blocks in the two linked public source files. Not the entire667-document corpus.'
}
p=root/'tradingview/course-v8-hypotheses.json'
if p.exists():raise SystemExit('Refusing to overwrite frozen v8 plan')
p.write_text(json.dumps(plan,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
q=root/'tradingview/continuation-research-plan.json';queue=json.loads(q.read_text(encoding='utf-8'))
queue['batch'].append(dict(id='donchian-mnq-200-development',strategy='Donchian Channel',symbol='MNQ1!',phase='Development',risk=200,batch=10,version=8))
q.write_text(json.dumps(queue,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Frozen v8 course channel mechanism and one development screen.')
