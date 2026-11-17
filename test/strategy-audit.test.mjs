import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gapAuditCases,runGapAudit,buildGapAudit} from '../scripts/audit-gap-reference.mjs';
import {auditView} from '../src/strategy-audits.mjs';

const config=JSON.parse(fs.readFileSync(new URL('../config/futures-lab.json',import.meta.url),'utf8'));
const current=report=>({implementationHash:report.implementationHash,sourceHashes:structuredClone(report.sourceHashes)});

test('Synthetic gap cases isolate valid controls, stale/incomplete references and prior touches',()=>{
  const cases=gapAuditCases(),baseline=cases[0],time=Date.parse(baseline.signal.time);
  for(const c of cases){
    assert.ok(c.history.every(b=>Date.parse(b.time)<Date.parse(c.signal.time)));
    assert.ok([...c.history,c.signal].every(b=>b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&b.volume>0));
  }
  assert.equal(baseline.history.filter(b=>b.marketDay==='2026-11-03').length,390);
  assert.equal(baseline.history.find(b=>b.marketDay==='2026-11-04'&&b.marketMinute===570).open,20000);
  assert.ok(baseline.history.filter(b=>b.marketDay==='2026-11-04'&&b.marketMinute>=570).every(b=>b.low>19900));
  const touch=cases.find(c=>c.id==='target-touched-earlier'),changed=touch.history.filter((b,i)=>JSON.stringify(b)!==JSON.stringify(baseline.history[i]));
  assert.equal(changed.length,1);assert.equal(changed[0].low,19900);assert.equal(changed[0].marketMinute,571);assert.ok(time-Date.parse(changed[0].time)>14*60000);
  assert.equal(cases.find(c=>c.id==='incomplete-reference-session').history.filter(b=>b.marketDay<'2026-11-04').length,1);
});

test('Audit characterizes four reproduced limitations without reporting them as passing criteria',()=>{
  const before=JSON.stringify(config),cases=runGapAudit(config),failed=cases.filter(c=>!c.meetsCriterion);
  assert.equal(cases.length,9);assert.equal(cases.filter(c=>c.meetsCriterion).length,5);
  assert.deepEqual(failed.map(c=>c.id),['obsolete-reference','incomplete-reference-session','target-touched-earlier','target-crossed-earlier']);
  assert.ok(failed.every(c=>c.expectedSignal===false&&c.observedSignal===true));
  assert.ok(failed.every(c=>c.diagnostic.checks.find(x=>x.label==='Gap still unfilled').pass));
  assert.equal(JSON.stringify(config),before);
});

test('Audit display binds results to code/config and makes changed or unknown versions historical',()=>{
  const report=buildGapAudit(config),saved=JSON.stringify(report),matching=current(report);
  const view=auditView(report,matching);assert.equal(view.scopeStatus,'current');assert.equal(view.failed,4);assert.equal(view.total,9);assert.match(view.scope,/Artificial MNQ/);
  for(const altered of [{...matching,implementationHash:'0'.repeat(64)},{...matching,sourceHashes:{...matching.sourceHashes,'config/futures-lab.json':'1'.repeat(64)}},null])assert.equal(auditView(report,altered).scopeStatus,'historical');
  view.cases[0].label='changed in presentation';assert.equal(JSON.stringify(report),saved);
  assert.throws(()=>buildGapAudit({...config,version:999}),/configuration differs/);
});

test('Missing, inconsistent and unsupported audit reports cannot claim validated cases',()=>{
  const report=buildGapAudit(config),state=current(report);
  for(const altered of [null,{...report,passed:9},{...report,kind:'market-backtest'},{...report,sourceHashes:{}},{...report,cases:[null]},{...report,cases:[...report.cases,report.cases[0]]},{...report,cases:report.cases.map((c,i)=>i===0?{...c,meetsCriterion:false}:c)}])assert.equal(auditView(altered,state).status,'unavailable');
});
