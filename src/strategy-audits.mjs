import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ROOT} from './runtime.mjs';

const SOURCE_FILES=['src/futures-observations.mjs','config/futures-lab.json'];
const IMPLEMENTATION_FILES=['engine.mjs','strategies.mjs','futures-data.mjs','futures-observations.mjs','futures-lab-core.mjs'];
const hash=x=>createHash('sha256').update(x).digest('hex');
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=x=>typeof x==='string'&&x.length>0&&x.length<4000;
const unavailable=reason=>({status:'unavailable',agentId:'opf-gap-fill',reason});
export function auditView(report,current){
  if(!report)return unavailable('No saved gap audit is available.');
  if(report.version!==1||report.kind!=='synthetic-boundary-audit'||report.agentId!=='opf-gap-fill'||
    ![report.title,report.criteria,report.scope,report.conclusion,report.next].every(text)||!Number.isFinite(Date.parse(report.generatedAt))||
    !sha(report.implementationHash)||!sha(report.fixtureSha256)||!sha(report.auditScriptSha256)||
    !SOURCE_FILES.every(f=>sha(report.sourceHashes?.[f]))||!Array.isArray(report.cases)||!report.cases.length||report.cases.length>100)return unavailable('Saved audit is incomplete or unsupported.');
  const cases=report.cases;
  if(cases.some(c=>!c||typeof c!=='object'||!text(c.id)||!text(c.label)||typeof c.expectedSignal!=='boolean'||typeof c.observedSignal!=='boolean'||c.meetsCriterion!==(c.expectedSignal===c.observedSignal))||new Set(cases.map(c=>c.id)).size!==cases.length)return unavailable('Saved audit cases are inconsistent.');
  const passed=cases.filter(c=>c.meetsCriterion).length,failed=cases.length-passed;
  if(report.passed!==passed||report.failed!==failed)return unavailable('Saved audit totals do not reconcile.');
  const matches=report.implementationHash===current?.implementationHash&&SOURCE_FILES.every(f=>report.sourceHashes[f]===current?.sourceHashes?.[f]);
  return {status:'available',agentId:report.agentId,title:report.title,generatedAt:report.generatedAt,kind:report.kind,scopeStatus:matches?'current':'historical',
    scopeNote:matches?'Audited code and configuration match this installation.':'Code/configuration differ or cannot be checked; these findings describe an earlier saved version.',
    implementationHash:report.implementationHash,fixtureSha256:report.fixtureSha256,passed,failed,total:cases.length,
    criteria:report.criteria,scope:report.scope,conclusion:report.conclusion,next:report.next,
    cases:cases.map(({id,label,expectedSignal,observedSignal,meetsCriterion})=>({id,label,expectedSignal,observedSignal,meetsCriterion}))};
}
export function strategyAudit(root=ROOT){
  let report;try{report=JSON.parse(fs.readFileSync(path.join(root,'runs/gap-reference-audit-20261104/report.json'),'utf8'));}catch{return unavailable('Saved gap audit could not be read.');}
  let current=null;try{
    current={implementationHash:hash(JSON.stringify(IMPLEMENTATION_FILES.map(f=>[f,fs.readFileSync(path.join(root,'src',f),'utf8')]))),
      sourceHashes:Object.fromEntries(SOURCE_FILES.map(f=>[f,hash(fs.readFileSync(path.join(root,f)))]))};
  }catch{/* Preserve the dated evidence but do not claim a matching implementation. */}
  return auditView(report,current);
}
