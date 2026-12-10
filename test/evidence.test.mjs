import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT,loadConfig} from '../src/runtime.mjs';
import {buildEvidence,score,loadGates,evidenceDashboard} from '../src/evidence.mjs';
const cfg=JSON.parse(fs.readFileSync(path.join(ROOT,'config/futures-lab-morning-v1.json'))),agents=loadConfig().agents.filter(a=>cfg.enabledAgents.includes(a.id)),gates=loadGates();
// A flat opening range, a confirmed breakout, a fill on the next open and a run to the 2R target.
function session(){
  const bs=Array.from({length:45},(_,i)=>{const t=Date.parse('2026-11-03T14:00:00Z')+i*60000;return {symbol:'MNQ',time:new Date(t).toISOString(),closedAt:new Date(t+60000).toISOString(),marketDay:'2026-11-03',marketMinute:540+i,timeframeMinutes:1,assetClass:'future',pointValue:2,tickSize:.25,quantityStep:1,shortable:true,marginPerUnit:2000,open:20000,high:20002,low:19999,close:20000.25,volume:100};});
  const next=(o,h,l,c)=>{const p=bs.at(-1),t=Date.parse(p.time)+60000;bs.push({...p,time:new Date(t).toISOString(),closedAt:new Date(t+60000).toISOString(),marketMinute:p.marketMinute+1,open:o,high:h,low:l,close:c});};
  next(20000,20006,19999,20005);next(20005,20006.5,20004,20006);next(20006,20018,20005,20017);next(20017,20018,20016,20017);
  return bs;
}
const build=(bars=session())=>buildEvidence({agents,config:cfg,gates,barsByRoot:{MNQ:bars,NQ:[]},now:Date.parse('2026-11-04T00:00:00Z')});
test('an empty archive produces a no-data report rather than a verdict',()=>{
  const r=build([]);assert.equal(r.status,'no-data');assert.deepEqual(r.strategies,[]);
});
test('evidence replay reproduces the engine fill and shows costs eroding the same trade',()=>{
  const r=build(),s=r.strategies.find(s=>s.id==='opf-opening-range');
  assert.equal(r.status,'ok');assert.deepEqual(r.days,['2026-11-03']);assert.equal(s.dailyPnl.length,r.days.length);
  const pnl=Object.fromEntries(s.costSensitivity.map(c=>[c.id,c.netPnl]));
  assert.deepEqual(pnl,{frictionless:25,base:22,'stress-2x':19,'stress-3x':16});
  assert.equal(s.signalStudy.closedTrades,1);assert.equal(s.account.entries,1);assert.equal(s.account.netPnl,22);
  assert.ok(Math.abs(s.signalStudy.averageR-22/13)<1e-9);
});
test('one winning trade is insufficient evidence, never a candidate',()=>{
  const s=build().strategies.find(s=>s.id==='opf-opening-range'),status=Object.fromEntries(s.gates.map(g=>[g.id,g.status]));
  assert.equal(s.verdict,'insufficient-evidence');assert.equal(status.days,'fail');assert.equal(status.trades,'fail');
  assert.equal(status['t-stat'],'unknown');assert.equal(status.stress,'pass');assert.equal(status.affordable,'pass');
});
test('reports are deterministic for the same bars, settings and clock',()=>{assert.deepEqual(build(),build());});
test('verdict rules: all gates on a full sample, decisive losses rejected early, small samples withheld',()=>{
  const good={days:80,closedTrades:400,tStat:3.6,netPnl:5000,firstHalfPnl:2400,secondHalfPnl:2600},stress={netPnl:1800,closedTrades:400};
  const account={signals:400,entries:300,maxDrawdown:200},dsr={probability:.97},interval={lower:12,upper:110},pbo={probability:.1};
  const verdict=(...changes)=>score(...Object.assign([good,stress,account,dsr,interval,pbo,gates,10000],...changes)).verdict;
  assert.equal(verdict(),'candidate');
  assert.equal(verdict({3:{probability:.8}}),'reject');
  assert.equal(verdict({1:{netPnl:-1,closedTrades:400}}),'reject');
  assert.equal(verdict({2:{signals:400,entries:10,maxDrawdown:200}}),'reject');
  assert.equal(verdict({5:null}),'reject','an unmeasurable gate is not a pass');
  assert.equal(verdict({0:{...good,days:20}}),'insufficient-evidence');
  assert.equal(verdict({0:{...good,days:20},4:{lower:-90,upper:-5}}),'reject');
});
test('dashboard reports a missing evidence file without throwing',()=>{
  assert.equal(evidenceDashboard(fs.mkdtempSync(path.join(os.tmpdir(),'evidence-'))).status,'missing');
});
