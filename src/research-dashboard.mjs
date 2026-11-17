import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from './runtime.mjs';

const LABELS={'opening-range':'Opening Range','flag':'Flag Breakout','vwap':'VWAP Reclaim','gap':'Gap Fill','yellow':'Yellow Line','trend':'Trend Pullback','combined':'VWAP + Trend','range-scalp':'Range Scalp','vwap-snapback':'VWAP Snapback','or-retest':'Opening Range Retest','failed-or':'Failed Opening Range','trend-vwap':'Trend VWAP'};
const finite=Number.isFinite;
const sameMoney=(a,b)=>finite(a)&&finite(b)&&Math.abs(a-b)<0.011;
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x));
function normalize(row,index){
  if(!row||!['MNQ1!','NQ1!'].includes(row.symbol)||typeof row.strategy!=='string'||row.strategy.length>80||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(row.strategy)||typeof row.phase!=='string'||
    !['pnl','drawdown','capital','riskDollars','trailingDrawdown','weekdays','trades'].every(k=>finite(row[k]))||
    row.drawdown<0||row.capital<=0||row.riskDollars<=0||row.trailingDrawdown<=0||row.weekdays<=0||!Number.isInteger(row.trades)||row.trades<0)return null;
  const costs=row.costStress&&typeof row.costStress==='object'?row.costStress:null;
  return {id:typeof row.id==='string'?row.id:`saved-${index}`,strategy:row.strategy,name:LABELS[row.strategy]??row.strategy.split('-').map(s=>s[0].toUpperCase()+s.slice(1)).join(' '),symbol:row.symbol,root:row.symbol.replace('1!',''),
    version:Number.isInteger(row.version)?row.version:null,phase:row.phase,capital:row.capital,riskDollars:row.riskDollars,trailingDrawdown:row.trailingDrawdown,
    pnl:row.pnl,drawdown:row.drawdown,trades:row.trades,weekdays:row.weekdays,profitFactor:finite(row.profitFactor)?row.profitFactor:null,
    averagePerWeekday:row.pnl/row.weekdays,tradesPerWeekday:row.trades/row.weekdays,
    costStress:Boolean(row.costStress),barMagnifier:Boolean(row.barMagnifier),
    testKind:row.costStress?'Cost stress':row.barMagnifier?'High fill detail':'Base',
    costNote:row.costStress?(costs&&finite(costs.commissionPerSide)&&finite(costs.slippageTicks)?`$${costs.commissionPerSide}/side · ${costs.slippageTicks} slippage ticks`:'Stressed costs; see detailed report'):'Base costs; see detailed report',
    evidenceFile:typeof row.evidenceFile==='string'?path.basename(row.evidenceFile):null,
    periodFrom:day(row.periodFrom)?row.periodFrom:null,periodThrough:day(row.periodThrough)?row.periodThrough:null,
    observedAt:typeof row.observedAt==='string'&&finite(Date.parse(row.observedAt))?row.observedAt:null,
    drawdownExceeded:row.drawdown>=row.trailingDrawdown};
}
function reconcileDaily(d,candidate,decision){
  if(!d||!candidate||d.strategy!==candidate.strategy||d.symbol!==candidate.symbol||d.riskDollars!==candidate.riskDollars||
    d.dateFrom!==decision.periodFrom||d.dateThrough!==decision.periodThrough||d.weekdays!==candidate.weekdays||!Array.isArray(d.daily))return null;
  const days=d.daily;
  if(days.length!==candidate.weekdays||new Set(days.map(x=>x.date)).size!==days.length||days.some(x=>!day(x.date)||x.date<d.dateFrom||x.date>d.dateThrough||!finite(x.pnl)||!Number.isInteger(x.trades)||x.trades<0))return null;
  const pnl=days.reduce((s,x)=>s+x.pnl,0),trades=days.reduce((s,x)=>s+x.trades,0);
  if(!sameMoney(pnl,candidate.pnl)||!sameMoney(pnl,d.pnl)||trades!==candidate.trades||trades!==d.trades)return null;
  const dist=d.contractDistribution;
  const validDist=Array.isArray(dist)&&dist.length&&dist.every(x=>Number.isInteger(x.contracts)&&x.contracts>0&&Number.isInteger(x.trades)&&x.trades>0)&&dist.reduce((s,x)=>s+x.trades,0)===trades;
  return {daily:days.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(x=>({date:x.date,pnl:x.pnl,trades:x.trades})),
    weekdays:days.length,daysTraded:days.filter(x=>x.trades>0).length,daysTwoOrMoreTrades:days.filter(x=>x.trades>=2).length,
    daysAtLeast200:days.filter(x=>x.pnl>=200).length,positiveDays:days.filter(x=>x.pnl>0).length,negativeDays:days.filter(x=>x.pnl<0).length,
    bestDay:Math.max(...days.map(x=>x.pnl)),worstDay:Math.min(...days.map(x=>x.pnl)),
    actualContracts:validDist?{min:Math.min(...dist.map(x=>x.contracts)),max:Math.max(...dist.map(x=>x.contracts))}:null};
}
export function buildResearch({results,decision,daily,updatedAt=null,warnings=[]}={}){
  const notes=[...warnings],rows=Array.isArray(results)?results.map(normalize).filter(Boolean):[];
  if(!Array.isArray(results))notes.push('Saved TradingView results are unavailable.');
  else if(rows.length!==results.length)notes.push(`${results.length-rows.length} incomplete or unsupported saved rows were omitted.`);
  const hasDecision=decision&&Number.isInteger(decision.currentVersion)&&['capital','riskDollars','trailingDrawdown'].every(k=>finite(decision[k])&&decision[k]>0)&&day(decision.periodFrom)&&day(decision.periodThrough);
  const fullScope=hasDecision?rows.filter(r=>r.capital===decision.capital&&r.riskDollars===decision.riskDollars&&r.trailingDrawdown===decision.trailingDrawdown&&r.phase==='Full month'&&!r.costStress&&!r.barMagnifier&&(!r.periodFrom||r.periodFrom===decision.periodFrom)&&(!r.periodThrough||r.periodThrough===decision.periodThrough)):[];
  // Preserve every saved test, but only promote an unambiguous exact-scope baseline.
  const named=fullScope.filter(r=>r.strategy===decision.candidate&&r.symbol===decision.candidateSymbol);
  const exactVersion=named.filter(r=>r.version===(decision.candidateVersion??decision.currentVersion));
  // New hypothesis versions can coexist with an older saved selection. A fallback
  // is allowed only when no explicit candidate version exists and one row matches.
  const matches=exactVersion.length||Number.isInteger(decision?.candidateVersion)?exactVersion:named;
  const candidate=matches.length===1?matches[0]:null;
  const current=fullScope.filter(r=>r.version===decision.currentVersion||(candidate&&r.version===candidate.version));
  if(!hasDecision)notes.push('Current research selection is unavailable. Historical comparisons remain readable.');
  else if(!candidate)notes.push('The saved selection does not identify one matching full-month baseline. Candidate metrics are withheld.');
  const reconciled=reconcileDaily(daily,candidate,decision);
  if(candidate&&!reconciled)notes.push('Daily outcomes do not reconcile with the current baseline, or are unavailable. The daily chart is withheld.');
  const currentIds=new Set(current.map(r=>r.id));
  return {status:rows.length?'available':'unavailable',updatedAt,testCount:rows.length,strategyCount:new Set(rows.map(r=>r.strategy)).size,
    period:hasDecision?{from:decision.periodFrom,through:decision.periodThrough}:null,
    settings:hasDecision?{capital:decision.capital,riskDollars:decision.riskDollars,trailingDrawdown:decision.trailingDrawdown,maxMNQ:decision.maxMNQ,maxNQ:decision.maxNQ,version:decision.currentVersion}:null,
    candidate,selectionVersionNote:candidate&&candidate.version!==decision.currentVersion?`Saved candidate uses v${candidate.version??'unspecified'}; newest research uses v${decision.currentVersion}.`:null,daily:reconciled,rows:rows.map(r=>({...r,currentBaseline:currentIds.has(r.id)})),warnings:notes,
    conclusion:hasDecision&&typeof decision.conclusion==='string'?decision.conclusion:null,
    details:hasDecision&&typeof decision.details==='string'?decision.details:null,
    classification:'Exploratory results from an already-inspected month. Overlapping tests are not independent evidence; later-period checks are not untouched validation. No live profitability established.'};
}
export function researchDashboard(dir=path.join(ROOT,'runs/tradingview-backtests')){
  const warnings=[];let updatedAt=null;
  const read=name=>{try{const file=path.join(dir,name),value=JSON.parse(fs.readFileSync(file,'utf8'));if(name==='monthly-results.json')updatedAt=fs.statSync(file).mtime.toISOString();return value;}catch{warnings.push(`${name} could not be read; it may be missing or updating.`);return null;}};
  const results=read('monthly-results.json'),decision=read('monthly-decision.json'),daily=read('monthly-current-daily.json');
  return buildResearch({results,decision,daily,updatedAt,warnings});
}
