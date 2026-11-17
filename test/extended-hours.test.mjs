import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sessionFor,clockParts} from '../src/strategies.mjs';
import {newAccount,processBar,fillPaperOrder} from '../src/engine.mjs';
import {loadFuturesAgents} from '../src/futures-worker.mjs';
import {contextFor,deriveObservations} from '../src/futures-observations.mjs';
import {newFuturesState,seedForward,ingestFutures} from '../src/futures-lab-core.mjs';
const config=JSON.parse(fs.readFileSync(new URL('../config/futures-lab-extended-v2.json',import.meta.url))),agents=loadFuturesAgents(config),flag=agents.find(a=>a.id==='opf-flag');
function bar(time,open=20000,close=open,high=Math.max(open,close)+.25,low=Math.min(open,close)-.25){const t=Date.parse(time),c=clockParts(time);return {symbol:'MNQ',time,closedAt:new Date(t+60000).toISOString(),marketDay:c.day,marketMinute:c.minute,timeframeMinutes:1,assetClass:'future',pointValue:2,tickSize:.25,quantityStep:1,shortable:true,marginPerUnit:2000,open,high,low,close,volume:100};}
const feed=bars=>[{ok:true,root:'MNQ',bars,meta:{healthy:true,root:'MNQ',marketTime:bars.at(-1).closedAt}}];
function setup(){
 const bars=[bar('2026-11-03T23:00:00Z')];
 for(let i=0;i<40;i++){
  const time=new Date(Date.parse('2026-11-04T04:19:00Z')+i*60000).toISOString();
  if(i<29)bars.push(bar(time,20000+i*.25,20000+(i+1)*.25));
  else if(i<37)bars.push(bar(time,20007.25+(i-29)*.5,20007.75+(i-29)*.5));
  else {const close=[20011,20010.75,20010.5][i-37];bars.push(bar(time,close+.25,close));}
 }
 return bars;
}
test('extended session survives midnight and excludes weekends and the afternoon gap',()=>{
 for(const t of ['2026-11-04T04:59:00Z','2026-11-04T05:00:00Z']) {const s=sessionFor(flag,t);assert.equal(s.key,'2026-11-04');assert.equal(s.entryOpen,true);}
 for(const t of ['2026-11-04T21:00:00Z','2026-11-04T22:59:00Z','2026-11-07T00:00:00Z','2026-11-08T17:00:00Z'])assert.equal(sessionFor(flag,t).entryOpen,false);
 assert.equal(sessionFor(flag,'2026-11-08T23:00:00Z').entryOpen,true);
 assert.equal(sessionFor(flag,'2026-11-08T23:00:00Z').key,'2026-11-09');
});
test('New York session boundaries follow DST without a fixed UTC offset',()=>{
 assert.equal(sessionFor(flag,'2026-07-01T22:00:00Z').key,'2026-07-02');
 assert.equal(sessionFor(flag,'2026-11-04T23:00:00Z').key,'2026-11-05');
 assert.equal(sessionFor(flag,'2026-03-08T22:00:00Z').entryOpen,true);
 assert.equal(sessionFor(flag,'2026-11-01T22:59:00Z').entryOpen,false);
});
test('cash-open strategies retain their source windows and cannot be opted into the generic extension',()=>{
 for(const id of ['opf-opening-range','opf-gap-fill'])assert.equal(sessionFor(agents.find(a=>a.id===id),'2026-11-04T06:00:00Z').entryOpen,false);
 assert.throws(()=>loadFuturesAgents({...config,extendedHours:{...config.extendedHours,agents:['opf-gap-fill']}}),/Unsupported/);
});
test('observed session VWAP crosses midnight and requires an actual 18:00 anchor',()=>{
 const bs=setup(),next=bar('2026-11-04T04:59:00Z',20010.5,20012,20012.25,20010.5),after=bar('2026-11-04T05:00:00Z',20012.25);
 const c=contextFor([...bs,next],after,config.hypotheses,true);
 assert.equal(c.anchorObserved,true);assert.equal(c.contextBars,bs.length+2);assert.equal(c.expectedContextBars,361);
 assert.ok(c.vwap>20000&&c.vwap<20012.25);
 const absent=deriveObservations(bs.slice(1),next,config)['opf-flag'];assert.deepEqual(absent.features,{});assert.match(absent.diagnostic.reason,/18:00/);
});
test('overnight flag creates a next-bar paper fill across midnight without a new daily budget',()=>{
 const s=newFuturesState(agents,config,'forward'),bs=setup();seedForward(s,agents,feed(bs),config);
 assert.equal(s.events.length,0);
 bs.push(bar('2026-11-04T04:59:00Z',20010.5,20012,20012.25,20010.5));
 ingestFutures(s,agents,config,feed(bs));
 assert.equal(s.evaluations[flag.id].signals,1);assert.equal(s.events.filter(e=>e.type==='entry').length,0);
 s.accounts[flag.id].entriesToday=2;const dayBudget=s.accounts[flag.id].dayStartEquity;
 bs.push(bar('2026-11-04T05:00:00Z',20012.25,20012.5,20012.75,20012));
 ingestFutures(s,agents,config,feed(bs));
 assert.equal(s.accounts[flag.id].positions.MNQ.quantity,1);assert.equal(s.accounts[flag.id].entriesToday,3);assert.equal(s.accounts[flag.id].dayStartEquity,dayBudget);
 assert.equal(s.accounts[flag.id].day,'2026-11-04');
 const count=s.events.length;ingestFutures(s,agents,config,feed(bs));assert.equal(s.events.length,count);
});
test('midnight does not clear a loss halt; the next 18:00 session does',()=>{
 const a=newAccount(flag.id,config.risk);a.day='2026-11-04';a.halted=true;a.entriesToday=4;
 processBar(flag,a,bar('2026-11-04T05:00:00Z'),config.risk);assert.equal(a.halted,true);assert.equal(a.entriesToday,4);
 processBar(flag,a,bar('2026-11-04T23:00:00Z'),config.risk);assert.equal(a.halted,false);assert.equal(a.entriesToday,0);assert.equal(a.day,'2026-11-05');
});
test('extended positions survive midnight and flatten at the chosen 16:00 cutoff',()=>{
 const a=newAccount(flag.id,config.risk),b=bar('2026-11-04T04:58:00Z');a.marks.MNQ=b.open;
 fillPaperOrder(a,b,{action:'enter',direction:1,stop:19995,target:20020},config.risk,[]);
 processBar(flag,a,bar('2026-11-04T05:00:00Z'),config.risk);assert.ok(a.positions.MNQ);
 const logs=processBar(flag,a,bar('2026-11-04T20:59:00Z'),config.risk);assert.equal(a.positions.MNQ,undefined);assert.equal(logs.find(e=>e.type==='exit').reason,'Lab session-close fill');
});
test('missing close flattens at next available open and expired session signals cannot enter',()=>{
 const a=newAccount(flag.id,config.risk),b=bar('2026-11-04T20:58:00Z');a.marks.MNQ=b.open;
 fillPaperOrder(a,b,{action:'enter',direction:1,stop:19995,target:20020},config.risk,[]);
 const logs=processBar(flag,a,bar('2026-11-04T23:00:00Z',20001),config.risk);
 assert.match(logs.find(e=>e.type==='exit').reason,/Missing session-close/);assert.equal(a.positions.MNQ,undefined);
 const pending=newAccount(flag.id,config.risk);pending.pending.MNQ={action:'enter',direction:1,stop:19995,target:20020,signalTime:'2026-11-04T20:59:00Z'};
 assert.equal(processBar(flag,pending,bar('2026-11-04T21:00:00Z'),config.risk).some(e=>e.type==='entry'),false);
});
test('bad overnight feeds do not advance the forward cursor or create entries',()=>{
 const s=newFuturesState(agents,config,'forward'),bs=setup();seedForward(s,agents,feed(bs),config);const before=s.cursors.MNQ;
 bs.push(bar('2026-11-04T04:59:00Z',20010.5,20012));const bad=feed(bs);bad[0].meta.healthy=false;
 ingestFutures(s,agents,config,bad);assert.equal(s.cursors.MNQ,before);assert.equal(s.events.length,0);
});
