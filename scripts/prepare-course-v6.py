"""Freeze source-linked hypotheses before viewing any v6 result."""
import hashlib,json
from datetime import datetime,timezone
from pathlib import Path
from pypdf import PdfReader
root=Path(__file__).resolve().parents[1]
rows=json.loads((root.parent/'folder-analysis/strategy-corpus.json').read_text(encoding='utf-8'))
def evidence(i,offset,length=800,page=None):
    p=Path(rows[i]['path']);raw=p.read_bytes()
    if page: text=PdfReader(p).pages[page-1].extract_text() or ''
    elif raw.startswith((b'\xff\xfe',b'\xfe\xff')): text=raw.decode('utf-16')
    else:
        try:text=raw.decode('utf-8-sig')
        except UnicodeDecodeError:text=raw.decode('cp1252')
    return dict(sourceId=i,path=str(p),sha256=hashlib.sha256(raw).hexdigest(),locator=f'PDF page {page}' if page else f'Characters {offset}-{min(len(text),offset+length)}',excerpt=text[offset:offset+length])
out={
 'frozenAt':datetime.now(timezone.utc).isoformat(),'version':6,'status':'Frozen before native results',
 'reviewScope':'Revisited actual source files: OnlyPropFirms Pattern Recognition, Timing Entries, Planning Exits and Identifying Consolidation; SML breakout/breakdown, traps and setup examples; Tori drawing and action/safety lines; Warrior Class 6 pages 57-59 including rendered pages 57 and 59. The broader 667-document inventory is discovery metadata, not a claim of rereading every document.',
 'constraints':'Unchanged NQ/MNQ standard 1m; Oct 3-Nov 3; $50,000; planned risk <=$200; observed drawdown <=$2,000; $300 daily loss halt; 30 MNQ/3 NQ caps; eight daily entries; next-open entries; base $1/contract/side plus 1 tick. No portfolio or broker changes.',
 'candidates':[
  {'id':'prior-day-retest','name':'Prior Day Retest','course':'StockMarketLab breakout confirmation and retest concept','coursePrinciple':'Distinguish the initial break, the pullback and subsequent continuation; wait for confirmation.','labRules':'Track completed 09:30-16:00 ET cash-session high/low only when all 390 consecutive bars exist. Use the most recent complete session less than four days old; skip if missing. Between 09:35 and 14:29, after a confirmed close crossing a prior-session boundary, allow up to five subsequent bars for a retest within 0.15 current ATR and require close outside the boundary, beyond the preceding bar high/low, aligned body and v4 VWAP/EMA alignment. Invalidate a close more than 0.25 ATR back inside. Stop beyond the extreme from break through retest by one tick; target 2R from signal close. At most one submitted order per direction per day.','adaptation':'The prior-session level, session completeness rule, all numerical thresholds, VWAP/EMA filter, futures execution and fixed 2R are lab assumptions. This does not reproduce discretionary tape reading.','evidence':[evidence(105,2450,1250),evidence(106,27700,1100)]},
  {'id':'double-turn','name':'Double Turn Break','course':'OnlyPropFirms Pattern Recognition','coursePrinciple':'Repeated tests of a high/low followed by a break of the intervening swing level. Tops and bottoms need not be perfectly equal.','labRules':'Use confirmed 2-left/2-right pivots, known only two completed bars after their extrema. Two successive same-type cash pivots must be 6-40 bars apart, within 0.35 current ATR, and have an intervening opposite excursion at least 1 ATR. Freeze neckline and extremes at second-pivot confirmation. On a later bar within 20 bars, 09:45-14:29, require close crossing the neckline, aligned candle body and appropriate side of cash VWAP. Cancel if a candle breaches the outer extreme by more than one tick. One attempt per detected pattern. Stop one tick beyond the outer extreme; 2R target.','adaptation':'Pivot widths, tolerance, separation, expiration, VWAP filter and fixed 2R are lab choices. No signal is backdated to the pivot bar.','evidence':[evidence(308,1000,1800),evidence(308,5800,1500)]},
  {'id':'flag-outside-or','name':'Flag Outside OR','course':'OnlyPropFirms Identifying Consolidation','coursePrinciple':'Avoid trading in the middle of the completed 15-minute opening range; wait for a break out of the consolidation.','labRules':'Keep v4 Flag Breakout entry, stop, target, sizing and time limits exactly unchanged. Add only: completed consecutive 09:30-09:44 opening range required; long signal close must exceed its high, short signal close must be below its low. No parameter grid.','adaptation':'This is a source-motivated filter of an already inspected benchmark, not an independent strategy or untouched experiment.','evidence':[evidence(314,900,1500),evidence(313,0,1500)]}
 ],
 'notPromoted':[
  {'course':'Warrior one-minute ORB','reason':'The original lesson requires stock-specific gap/float/relative-volume/catalyst context and presents cent-sized exits. A Nasdaq translation would remove substantial defining conditions. Not represented as a faithful futures strategy.','evidence':[evidence(182,0,1800,page=57),evidence(182,0,900,page=59)]},
  {'course':'Tori action/safety lines','reason':'Source examples start from higher timeframes and require discretionary valid anchors without earlier intersections. A one-minute causal-anchor algorithm remains unspecified; no hindsight trendline fitting.','evidence':[evidence(163,1500,1200),evidence(165,1700,1700)]},
  {'course':'SML opening bounce/drive','reason':'Original triggers require tape and demand-zone judgments; chart OHLC alone does not establish these.','evidence':[evidence(52,1100,1400)]}
 ],
 'selection':'Screen the three frozen candidates on MNQ Development first. Reject nonpositive or drawdown-breaching screens. Only positive candidates with usable samples get predeclared later-half, full-month and cost/fill checks. This entire month was inspected already; all work is exploratory. No tuning failures to desired income.'
}
destination=root/'tradingview/course-v6-hypotheses.json'
if destination.exists(): raise SystemExit('Refusing to overwrite the frozen course plan.')
destination.write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
planpath=root/'tradingview/continuation-research-plan.json'
plan=json.loads(planpath.read_text(encoding='utf-8'))
for c in out['candidates']:
    plan['batch'].append(dict(id=c['id']+'-mnq-200-development',strategy=c['name'],symbol='MNQ1!',phase='Development',risk=200,batch=5,version=6))
planpath.write_text(json.dumps(plan,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Saved source evidence and three predeclared MNQ screens.')
