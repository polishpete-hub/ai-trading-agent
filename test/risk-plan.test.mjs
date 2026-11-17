import test from 'node:test';
import assert from 'node:assert/strict';
import {planRisk} from '../web/risk-plan.js';
const input={symbol:'MNQ',direction:'long',entry:20000,stop:19990,target:20020,riskBudget:200,equity:50000,peakEquity:50000,drawdownLimit:2000,commissionPerSide:1,slippageTicks:1};

test('MNQ worksheet hand calculation includes fees and two-sided slippage',()=>{
  const r=planRisk(input);assert.equal(r.contracts,8);assert.equal(r.modeledCosts,3);
  assert.equal(r.perContractRisk,23);assert.equal(r.plannedLoss,184);assert.equal(r.netAtTarget,296);
  assert.equal(r.grossRewardRisk,2);assert.equal(r.netRewardRisk,37/23);
});
test('NQ minimum contract can exceed the same budget instead of rounding up',()=>{
  const r=planRisk({...input,symbol:'NQ'});assert.equal(r.contracts,0);assert.equal(r.perContractRisk,212);assert.equal(r.status,'blocked');
});
test('trailing equity room constrains size and a reached floor blocks sizing',()=>{
  const r=planRisk({...input,peakEquity:51000,equity:49100});assert.equal(r.floor,49000);assert.equal(r.availableRisk,100);assert.equal(r.contracts,4);
  for(const equity of [49000,48000]){const blocked=planRisk({...input,peakEquity:51000,equity});assert.equal(blocked.contracts,0);assert.equal(blocked.drawdownRoom,0);}
});
test('user contract ceilings apply even to tiny-stop hypothetical scenarios',()=>{
  for(const [symbol,cap]of [['MNQ',30],['NQ',3]])assert.equal(planRisk({...input,symbol,stop:19999.75,commissionPerSide:0,slippageTicks:0,riskBudget:100000}).contracts,cap);
});
test('short direction reverses structural stop and target validation',()=>{
  assert.equal(planRisk({...input,direction:'short'}).status,'invalid');
  const r=planRisk({...input,direction:'short',stop:20010,target:19980});assert.equal(r.contracts,8);assert.equal(r.netAtTarget,296);
});
test('missing, non-finite, off-tick and impossible account inputs never size',()=>{
  for(const change of [{entry:NaN},{stop:Infinity},{entry:''},{stop:19990.1},{stop:20000},{target:19999},{equity:51000},{commissionPerSide:-1},{slippageTicks:.5},{symbol:'ES'},{riskBudget:0}])assert.equal(planRisk({...input,...change}).status,'invalid');
  assert.equal(planRisk().status,'invalid');
});
test('higher costs cannot increase capacity or hide a negative net target scenario',()=>{
  const low=planRisk(input),high=planRisk({...input,commissionPerSide:5,slippageTicks:4});assert.ok(high.contracts<=low.contracts);assert.ok(high.netRewardRisk<low.netRewardRisk);
  const tiny=planRisk({...input,target:20000.25});assert.ok(tiny.netAtTarget<0);assert.ok(tiny.netRewardRisk<0);
});
