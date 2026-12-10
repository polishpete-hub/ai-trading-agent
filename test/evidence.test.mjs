import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT,loadConfig} from '../src/runtime.mjs';
import {buildEvidence,score,loadGates,evidenceDashboard,completeSessions,trackRecordDays} from '../src/evidence.mjs';
const cfg=JSON.parse(fs.readFileSync(path.join(ROOT,'config/futures-lab-morning-v1.json'))),agents=loadConfig().agents.filter(a=>cfg.enabledAgents.includes(a.id)),gates=loadGates();
// A flat opening range, a confirmed breakout, a fill on the next open and a run to the 2R target.
function session(){
  const bs=Array.from({length:45},(_,i)=>{const t=Date.parse('2026-11-03T14:00:00Z')+i*60000;return {symbol:'MNQ',time:new Date(t).toISOString(),closedAt:new Date(t+60000).toISOString(),marketDay:'2026-11-03',marketMinute:540+i,timeframeMinutes:1,assetClass:'future',pointValue:2,tickSize:.25,quantityStep:1,shortable:true,marginPerUnit:2000,open:20000,high:20002,low:19999,close:20000.25,volume:100};});
  const next=(o,h,l,c)=>{const p=bs.at(-1),t=Date.parse(p.time)+60000;bs.push({...p,time:new Date(t).toISOString(),closedAt:new Date(t+60000).toISOString(),marketMinute:p.marketMinute+1,open:o,high:h,low:l,close:c});};
  next(20000,20006,19999,20005);next(20005,20006.5,20004,20006);next(20006,20018,20005,20017);next(20017,20018,20016,20017);
  // Run flat to the strategy's 11:00 cutoff so the session is complete.
  while(bs.at(-1).marketMinute<659)next(20017,20017.5,20016.5,20017);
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
  const account={entries:300,studyRootEntries:300,maxDrawdown:200},dsr={probability:.97},interval={lower:12,upper:110},pbo={probability:.1};
  const verdict=(...changes)=>score(...Object.assign([good,stress,account,dsr,interval,pbo,gates,10000],...changes)).verdict;
  assert.equal(verdict(),'candidate');
  assert.equal(verdict({3:{probability:.8}}),'reject');
  assert.equal(verdict({1:{netPnl:-1,closedTrades:400}}),'reject');
  assert.equal(verdict({2:{entries:10,studyRootEntries:10,maxDrawdown:200}}),'reject','account can afford too few setups');
  assert.equal(verdict({2:{entries:0,studyRootEntries:0,maxDrawdown:0}}),'reject','an account that never traded has no measurable drawdown');
  assert.equal(verdict({5:null}),'reject','an unmeasurable gate is not a pass');
  assert.equal(verdict({0:{...good,days:20}}),'insufficient-evidence');
  // Early rejection needs a real sample and a t-statistic as extreme as the promotion bar.
  assert.equal(verdict({0:{...good,days:2,closedTrades:2,tStat:-9},4:{lower:-20,upper:-10}}),'insufficient-evidence','two losing days are not decisive');
  assert.equal(verdict({0:{...good,days:22,closedTrades:101,tStat:-2.3}}),'insufficient-evidence');
  assert.equal(verdict({0:{...good,days:22,closedTrades:101,tStat:-3.2}}),'reject');
});
test('dashboard reports a missing evidence file without throwing',()=>{
  assert.equal(evidenceDashboard(fs.mkdtempSync(path.join(os.tmpdir(),'evidence-'))).status,'missing');
});

test('sessions count only when complete: in-progress, holiday and weekend sessions are excluded',()=>{
  const day=(date,from,to)=>Array.from({length:to-from},(_,i)=>{const m=from+i,t=Date.parse(date+'T05:00:00Z')+m*60000;return {time:new Date(t).toISOString(),marketDay:date,marketMinute:m};});
  const cash=agents.find(a=>a.id==='opf-opening-range'),extended={...cash,parameters:{...cash.parameters,sessionMode:'extended-ny-18-16'}};
  const bars=[...day('2026-11-02',570,961),...day('2026-11-03',570,640),...day('2026-11-07',1080,1100),...day('2026-11-04',1080,1200)];
  assert.deepEqual(completeSessions(cash,bars,660),['2026-11-02'],'11-03 stopped before 11:00; the weekend and evening-only dates never traded');
  assert.deepEqual(completeSessions(extended,bars,660),['2026-11-02'],'extended sessions need the 15:59 bar; 11-05 has only begun');
});
test('track record estimate falls as the Sharpe ratio rises and is absent for losing strategies',()=>{
  const trials={total:42,sharpeVariance:.001};
  const weak=trackRecordDays({sharpeDaily:.09,skew:0,kurtosis:3},trials,.95),strong=trackRecordDays({sharpeDaily:.15,skew:0,kurtosis:3},trials,.95);
  assert.ok(strong<weak);
  assert.equal(trackRecordDays({sharpeDaily:.05,skew:0,kurtosis:3},trials,.95),null,'below the luck benchmark for 42 trials, more data never clears it');assert.equal(trackRecordDays({sharpeDaily:-.1,skew:0,kurtosis:3},trials,.95),null);
});
