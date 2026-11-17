"""Descriptive day concentration; does not resimulate strategy decisions or equity."""
import hashlib,json,math
from datetime import date,timedelta,datetime,timezone
from pathlib import Path

folder=Path(__file__).resolve().parents[1]/'runs/tradingview-backtests'
files={
 'original-flag':'continuation-original-flag-MNQ-daily.json',
 'flag-outside-or':'continuation-flag-outside-or-MNQ-daily.json',
 'flag-runner':'continuation-flag-runner-MNQ-daily.json'}
expected={'original-flag':1966.5,'flag-outside-or':2728.5,'flag-runner':2362.5}
series={};summaries={}
for key,name in files.items():
 p=folder/name;r=json.loads(p.read_text(encoding='utf-8-sig'));days=r['daily']
 assert len(days)==22 and len({d['date'] for d in days})==22
 assert sum(d['pnl'] for d in days)==expected[key]
 series[key]=[d['pnl'] for d in days]
 weeks={}
 for d in days:
  dt=date.fromisoformat(d['date']);week=(dt-timedelta(days=dt.weekday())).isoformat()
  w=weeks.setdefault(week,{'weekStart':week,'weekdays':0,'net':0})
  w['weekdays']+=1;w['net']+=d['pnl']
 ranked=sorted(days,key=lambda d:d['pnl'],reverse=True)
 best=ranked[0]
 summaries[key]={
  'source':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),
  'net':r['pnl'],'perAllWeekdays':r['pnl']/22,'bestDay':best,
  'netExcludingBestDay':r['pnl']-best['pnl'],
  'perRemaining21Weekdays':(r['pnl']-best['pnl'])/21,
  'topThreeDayShareOfNet':sum(d['pnl'] for d in ranked[:3])/r['pnl'],
  'calendarWeeks':list(weeks.values()),
  'leaveOneCalendarWeekOut':[
   {'excludedWeek':w['weekStart'],'remainingWeekdays':22-w['weekdays'],
    'remainingNet':r['pnl']-w['net'],
    'perRemainingWeekday':(r['pnl']-w['net'])/(22-w['weekdays'])}
   for w in weeks.values()]}

def corr(a,b):
 ma=sum(a)/len(a);mb=sum(b)/len(b)
 cov=sum((x-ma)*(y-mb) for x,y in zip(a,b))
 scale=math.sqrt(sum((x-ma)**2 for x in a)*sum((y-mb)**2 for y in b))
 return cov/scale if scale else None

keys=list(series)
report={'createdAt':datetime.now(timezone.utc).isoformat(),'classification':'Descriptive sensitivity of the same22 observed weekdays, not new backtests or out-of-sample evidence.',
 'strategies':summaries,'dailyPnlCorrelation':[
 {'a':a,'b':b,'correlation':corr(series[a],series[b])}
 for i,a in enumerate(keys) for b in keys[i+1:]],
 'limitations':'Removing dates is arithmetic only. It does not rerun position sizing, daily stops, intratrade drawdown or entry paths. Native max drawdown remains the authoritative observed metric. No future drawdown probability, confidence interval, or independent-trial count is inferred. The final calendar week has only2 weekdays.'}
(folder/'monthly-dependence-audit.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps({'summaries':{k:{f:v[f] for f in ['net','perRemaining21Weekdays','topThreeDayShareOfNet','calendarWeeks']} for k,v in summaries.items()},'correlations':report['dailyPnlCorrelation']},indent=2))
