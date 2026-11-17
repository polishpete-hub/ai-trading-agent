import test from 'node:test';
import assert from 'node:assert/strict';
import {latestRejection,rejectionDetails} from '../web/agent-status.js';

const event=(extra={})=>({agent:'flag',symbol:'MNQ',type:'rejected',reason:'Risk/exposure budget cannot buy one quantity step',time:'2026-11-04T08:47:00Z',receivedAt:'2026-11-04T08:58:16Z',riskPerUnit:26.5,riskBudget:25,marginPerUnit:2839.05,marginBudget:10000,...extra});
test('rejection detail separates agents and NQ/MNQ using the last recorded attempt for each',()=>{
  const rows=[event(),event({symbol:'NQ',riskPerUnit:312,marginPerUnit:28393.75}),event({agent:'other',riskPerUnit:1}),event({type:'entry',riskPerUnit:2})],before=structuredClone(rows);
  const micro=rejectionDetails(rows,'flag','MNQ'),mini=rejectionDetails(rows,'flag','NQ');
  assert.equal(micro.riskPerContract,26.5);assert.equal(micro.riskShortfall,1.5);assert.equal(micro.marginAllowance,10000);assert.equal(micro.marginShortfall,0);
  assert.equal(mini.riskPerContract,312);assert.equal(mini.riskShortfall,287);assert.equal(mini.marginShortfall,18393.75);
  assert.equal(latestRejection(rows,'flag').symbol,'NQ');assert.equal(latestRejection(rows,'flag','MNQ').symbol,'MNQ');
  assert.equal(rejectionDetails(rows,'none','MNQ'),null);assert.equal(rejectionDetails(rows,'flag','ES'),null);assert.deepEqual(rows,before);
});
test('an unpriced rejection cannot inherit budgets from an earlier priced rejection',()=>{
  const rows=[event(),{agent:'flag',symbol:'MNQ',type:'rejected',reason:'Daily loss halt',time:'2026-11-04T08:50:00Z'}];
  const result=rejectionDetails(rows,'flag','MNQ');assert.equal(result.reason,'Daily loss halt');assert.equal(result.time,rows[1].time);
  for(const field of ['riskPerContract','riskBudget','riskShortfall','marginPerContract','marginAllowance','marginShortfall','receivedAt'])assert.equal(result[field],null);
});
test('zero recorded budgets are valid while missing, negative and non-numeric values remain unavailable',()=>{
  const zero=rejectionDetails([event({riskBudget:0,marginBudget:0})],'flag','MNQ');assert.equal(zero.riskBudget,0);assert.equal(zero.riskShortfall,26.5);assert.equal(zero.marginShortfall,2839.05);
  for(const value of [null,undefined,-1,NaN,Infinity,'25']){
    const result=rejectionDetails([event({riskBudget:value,riskPerUnit:value,marginBudget:value,marginPerUnit:value})],'flag','MNQ');
    for(const field of ['riskPerContract','riskBudget','riskShortfall','marginPerContract','marginAllowance','marginShortfall'])assert.equal(result[field],null);
  }
  const noUnit=rejectionDetails([event({riskPerUnit:0,marginPerUnit:0})],'flag','MNQ');assert.equal(noUnit.riskPerContract,null);assert.equal(noUnit.marginPerContract,null);
});
test('recorded timestamps and within-budget amounts do not turn a rejection into an approval',()=>{
  const result=rejectionDetails([event({riskPerUnit:20,marketTime:'2026-11-04T08:46:00Z',reason:'Recorded exposure rejection'})],'flag','MNQ');
  assert.equal(result.time,'2026-11-04T08:46:00Z');assert.equal(result.receivedAt,'2026-11-04T08:58:16Z');assert.equal(result.riskShortfall,0);assert.equal(result.reason,'Recorded exposure rejection');assert.equal(Object.hasOwn(result,'canTrade'),false);
  assert.equal(rejectionDetails(undefined,'flag','MNQ'),null);
});
