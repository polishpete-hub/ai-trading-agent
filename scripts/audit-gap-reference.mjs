// Synthetic boundary cases only. No market feed, account, worker or order mutation.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {deriveObservations} from '../src/futures-observations.mjs';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sha=x=>createHash('sha256').update(x).digest('hex');
function bar(day,minute,price){
  const t=Date.parse(day+'T05:00:00Z')+minute*60000;
  return {symbol:'MNQ',time:new Date(t).toISOString(),closedAt:new Date(t+60000).toISOString(),marketDay:day,marketMinute:minute,timeframeMinutes:1,assetClass:'future',pointValue:2,tickSize:.25,quantityStep:1,shortable:true,marginPerUnit:2000,open:price,high:price+1.25,low:price-1.25,close:price,volume:100};
}
export function gapAuditCases(){
  // All prices and volumes are artificial. November dates avoid a DST transition.
  const prior=Array.from({length:390},(_,i)=>bar('2026-11-03',570+i,19900));
  const today=Array.from({length:60},(_,i)=>bar('2026-11-04',540+i,20030-i));
  const signal={...bar('2026-11-04',600,19970),low:19967.75,close:19968};
  const baseline=[...prior,...today];
  const cases=[
    {id:'valid-unfilled-short',label:'Complete prior session; no earlier target touch',expectedSignal:true,history:baseline,signal},
    {id:'no-reference',label:'No prior cash close',expectedSignal:false,history:today,signal},
    {id:'no-cash-open',label:'09:30 opening bar missing',expectedSignal:false,history:baseline.filter(b=>b.marketDay!=='2026-11-04'||b.marketMinute!==570),signal},
    {id:'at-target',label:'Signal already reaches the prior close',expectedSignal:false,history:baseline,signal:{...signal,low:19899,close:19900}},
    {id:'obsolete-reference',label:'Prior close is two weekdays old',expectedSignal:false,history:[...prior.map(b=>({...b,time:b.time.replace('2026-11-03','2026-11-02'),closedAt:b.closedAt.replace('2026-11-03','2026-11-02'),marketDay:'2026-11-02'})),...today],signal},
    {id:'incomplete-reference-session',label:'Only the prior 15:59 bar exists',expectedSignal:false,history:[prior.at(-1),...today],signal},
    {id:'target-touched-earlier',label:'09:31 low touched target; price returned above it',expectedSignal:false,history:baseline.map(b=>b.marketDay==='2026-11-04'&&b.marketMinute===571?{...b,low:19900}:b),signal},
    {id:'target-crossed-earlier',label:'09:31 close crossed target; gap later reopened',expectedSignal:false,history:baseline.map(b=>b.marketDay==='2026-11-04'&&b.marketMinute===571?{...b,low:19898,close:19899}:b),signal},
    {id:'missing-recent-minute',label:'Minute immediately before signal is missing',expectedSignal:false,history:baseline.slice(0,-1),signal}
  ];
  return cases;
}
export function runGapAudit(config){
  return gapAuditCases().map(c=>{
    const before=JSON.stringify([c.history,c.signal,config]);
    const observed=deriveObservations(c.history,c.signal,config)['opf-gap-fill'];
    const signal=observed.features.direction!==undefined;
    if(JSON.stringify([c.history,c.signal,config])!==before)throw Error('Audit inputs were mutated');
    return {id:c.id,label:c.label,expectedSignal:c.expectedSignal,observedSignal:signal,meetsCriterion:signal===c.expectedSignal,
      signalTime:c.signal.closedAt,priorReferenceDate:c.history.findLast(b=>b.marketDay<c.signal.marketDay&&b.marketMinute===959)?.marketDay??null,
      priorReferenceBars:c.history.filter(b=>b.marketDay<c.signal.marketDay&&b.marketMinute>=570&&b.marketMinute<960).length,
      features:observed.features,diagnostic:observed.diagnostic};
  });
}
export function buildGapAudit(config){
  if(JSON.stringify(config)!==JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT,'config/futures-lab.json'),'utf8'))))throw Error('Audit configuration differs from the fingerprinted file');
  const cases=runGapAudit(config),files=['src/futures-observations.mjs','config/futures-lab.json'];
  const sourceHashes=Object.fromEntries(files.map(f=>[f,sha(fs.readFileSync(path.join(ROOT,f)))]));
  const implementationFiles=['engine.mjs','strategies.mjs','futures-data.mjs','futures-observations.mjs','futures-lab-core.mjs'];
  return {version:1,id:'gap-reference-20261104',agentId:'opf-gap-fill',title:'Gap reference and previous-touch audit',generatedAt:new Date().toISOString(),
    kind:'synthetic-boundary-audit',sourceHashes,fixtureSha256:sha(JSON.stringify(gapAuditCases())),auditScriptSha256:sha(fs.readFileSync(fileURLToPath(import.meta.url))),
    implementationHash:sha(JSON.stringify(implementationFiles.map(f=>[f,fs.readFileSync(path.join(ROOT,'src',f),'utf8')]))),auditConfig:structuredClone(config),
    criteria:'Proposed strict first-fill criteria: require the previous weekday cash reference with complete coverage and no earlier target touch since the cash open. These criteria are research assumptions, not recovered numerical course rules or current guarantees. Holidays are not modeled by these fixtures.',
    scope:'Artificial MNQ one-minute short-side observation cases; no actual market history, fills, account P&L or TradingView results. No production guard or strategy was changed.',
    passed:cases.filter(c=>c.meetsCriterion).length,failed:cases.filter(c=>!c.meetsCriterion).length,cases,
    conclusion:'Treat the gap agent as an exploratory reference-target variant. Its signal checks do not establish a fresh, complete prior cash session or track earlier target touches. Existing risk/order checks remain separate; a synthetic signal is not evidence of an actual entry.',
    next:'Define reference freshness and first-fill versus repeated-target semantics, then create a separate version/run with gap-history tests before comparing performance.'};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const config=JSON.parse(fs.readFileSync(path.join(ROOT,'config/futures-lab.json'),'utf8'));
  const report=buildGapAudit(config),dir=path.join(ROOT,'runs/gap-reference-audit-20261104');
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:report.passed,failed:report.failed,cases:report.cases.map(c=>({id:c.id,expected:c.expectedSignal,observed:c.observedSignal,meetsCriterion:c.meetsCriterion}))},null,2));
}
