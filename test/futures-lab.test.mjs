import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {ROOT,loadConfig} from '../src/runtime.mjs';
import path from 'node:path';
import {normalizeFutures,fetchFutures} from '../src/futures-data.mjs';
import {newFuturesState,seedForward,ingestFutures} from '../src/futures-lab-core.mjs';
import {deriveObservations} from '../src/futures-observations.mjs';
import {newAccount,fillPaperOrder,closePaperPosition,processBar} from '../src/engine.mjs';
const cfg=JSON.parse(fs.readFileSync(path.join(ROOT,'config/futures-lab-morning-v1.json'))),agents=loadConfig().agents.filter(a=>cfg.enabledAgents.includes(a.id));
function bars(count=46){return Array.from({length:count},(_,i)=>{const t=Date.parse('2026-11-03T14:00:00Z')+i*60000;return {symbol:'MNQ',time:new Date(t).toISOString(),closedAt:new Date(t+60000).toISOString(),marketDay:'2026-11-03',marketMinute:540+i,timeframeMinutes:1,assetClass:'future',pointValue:2,tickSize:.25,quantityStep:1,shortable:true,marginPerUnit:2000,open:20000,high:20002,low:19999,close:20000.25,volume:100};});}
function feed(bs){return [{ok:true,root:'MNQ',bars:bs,meta:{healthy:true,root:'MNQ',marketTime:bs.at(-1).closedAt}}];}
test('futures normalizer validates instrument identity and excludes unfinished/non-minute samples',()=>{
  const bs=bars(),time=Date.parse(bs.at(-1).closedAt),x={meta:{symbol:'MNQ=F',currency:'USD',instrumentType:'FUTURE',exchangeName:'CME',regularMarketTime:time/1000,regularMarketPrice:20000},timestamp:[...bs.map(b=>Date.parse(b.time)/1000),time/1000,time/1000+10],indicators:{quote:[{open:Array(48).fill(20000),high:Array(48).fill(20001),low:Array(48).fill(19999),close:Array(48).fill(20000),volume:Array(48).fill(100)}]}};
  const p={chart:{result:[x]}};assert.equal(normalizeFutures(p,'MNQ',cfg,time+10*60000).bars.length,46);
  assert.equal(normalizeFutures(p,'MNQ',cfg,time+26*60000).meta.healthy,false);
  x.meta.instrumentType='ETF';assert.throws(()=>normalizeFutures(p,'MNQ',cfg,time),/Invalid/);
});
test('public futures fetch rejects out-of-scope symbols before any network request',async()=>{
  let calls=0;await assert.rejects(fetchFutures('ES',cfg,()=>{calls++;}),/restricted/);assert.equal(calls,0);
});
test('quantified opening range uses only preceding observations and requires a full range',()=>{
  const bs=bars(),signal={...bs.at(-1),high:20006,close:20005};
  const d=deriveObservations(bs.slice(0,-1),signal,cfg)['opf-opening-range'];assert.equal(d.features.direction,1);
  assert.equal(d.features.target-signal.close,(signal.close-d.features.stop)*2);
  const gap=bs.slice(0,-1).filter(b=>b.marketMinute!==575);assert.deepEqual(deriveObservations(gap,signal,cfg)['opf-opening-range'].features,{});
  assert.throws(()=>deriveObservations([...bs,signal],signal,cfg),/precede/);
});
test('forward startup seeds indicators without retroactive trades and resumes without duplicate bars',()=>{
  let s=newFuturesState(agents,cfg,'forward'),bs=bars();seedForward(s,agents,feed(bs),cfg);assert.equal(s.events.length,0);
  const next=bars(47);ingestFutures(s,agents,cfg,feed(next));assert.equal(s.evaluations[agents[0].id].bars,1);
  s=JSON.parse(JSON.stringify(s));ingestFutures(s,agents,cfg,feed(next));assert.equal(s.evaluations[agents[0].id].bars,1);
});
test('an excessively old futures feed cannot create new entries or advance the cursor',()=>{
  const s=newFuturesState(agents,cfg,'forward');seedForward(s,agents,feed(bars()),cfg);const before=s.cursors.MNQ;
  const f=feed(bars(47));f[0].meta.healthy=false;ingestFutures(s,agents,cfg,f);assert.equal(s.cursors.MNQ,before);assert.equal(s.events.length,0);
});
test('pausing entries cancels pending orders while continuing evaluation',()=>{
  const s=newFuturesState(agents,cfg,'forward');seedForward(s,agents,feed(bars()),cfg);s.paused=true;
  for(const a of Object.values(s.accounts))a.pending.MNQ={action:'enter',direction:1,stop:19995,target:20020,signalTime:bars().at(-1).time};
  ingestFutures(s,agents,cfg,feed(bars(47)));assert.ok(Object.values(s.accounts).every(a=>!a.positions.MNQ&&!a.pending.MNQ));
});
test('futures paper fees are per contract and tick slippage stays within planned sizing budget',()=>{
  const a=newAccount('test',cfg.risk),b=bars()[0],logs=[];a.dayStartEquity=10000;a.marks.MNQ=b.open;
  fillPaperOrder(a,b,{action:'enter',direction:1,stop:19995,target:20020,reason:'test'},cfg.risk,logs);
  assert.equal(a.positions.MNQ.quantity,1);assert.equal(a.positions.MNQ.entry,20000.25);assert.equal(a.fees,1);
  closePaperPosition(a,b,19995,cfg.risk,logs,'stop test');assert.equal(a.fees,2);assert.equal(a.realized,-13);
  const nq={...b,symbol:'NQ',pointValue:20,marginPerUnit:20000},other=newAccount('nq',cfg.risk);other.marks.NQ=b.open;
  fillPaperOrder(other,nq,{action:'enter',direction:1,stop:19999.75,target:20010},cfg.risk,[]);assert.equal(Object.keys(other.positions).length,0);
});

test('forward bars create a real strategy signal, fill on the next bar, and preserve exits while paused',()=>{
  const agent=agents.find(a=>a.id==='opf-opening-range'),s=newFuturesState(agents,cfg,'forward'),bs=bars(45);
  seedForward(s,agents,feed(bs),cfg);
  const signal={...bars(46).at(-1),high:20006,close:20005};
  bs.push(signal);ingestFutures(s,agents,cfg,feed(bs));
  assert.equal(s.evaluations[agent.id].signals,1);assert.equal(s.events.filter(e=>e.agent===agent.id&&e.type==='entry').length,0);
  bs.push({...bars(47).at(-1),open:20005,high:20006.5,low:20004,close:20006});
  ingestFutures(s,agents,cfg,feed(bs));
  assert.equal(s.accounts[agent.id].positions.MNQ.entry,20005.25);
  assert.equal(s.accounts[agent.id].positions.MNQ.quantity,1);
  s.paused=true;
  bs.push({...bars(48).at(-1),open:20006,high:20018,low:20005,close:20017.5});
  ingestFutures(s,agents,cfg,feed(bs));
  const exits=s.events.filter(e=>e.agent===agent.id&&e.type==='exit');
  assert.equal(exits.length,1);assert.equal(exits[0].reason,'Profit target');assert.equal(exits[0].netPnl,22);
  assert.equal(s.accounts[agent.id].positions.MNQ,undefined);assert.equal(s.accounts[agent.id].equity,10022);
  ingestFutures(s,agents,cfg,feed(bs));assert.equal(s.events.filter(e=>e.agent===agent.id&&e.type==='exit').length,1);
});

test('a missing cutoff bar cannot fill a queued intraday entry after the session ends',()=>{
  const agent=agents.find(a=>a.id==='opf-opening-range'),a=newAccount(agent.id,cfg.risk);
  a.pending.MNQ={action:'enter',direction:1,stop:19995,target:20020,signalTime:'2026-11-03T15:58:00Z'};
  const b={...bars()[0],time:'2026-11-03T16:00:00Z',closedAt:'2026-11-03T16:01:00Z',marketMinute:660};
  const logs=processBar(agent,a,b,cfg.risk);
  assert.equal(logs.filter(e=>e.type==='entry').length,0);assert.equal(logs.filter(e=>e.type==='expired').length,1);
  assert.equal(a.positions.MNQ,undefined);
});

test('a position missing its cutoff bar flattens at the next available open',()=>{
  const agent=agents.find(a=>a.id==='opf-opening-range'),a=newAccount(agent.id,cfg.risk),first=bars()[0];
  a.marks.MNQ=first.open;
  fillPaperOrder(a,first,{action:'enter',direction:1,stop:19995,target:20020},cfg.risk,[]);
  const b={...first,time:'2026-11-03T16:02:00Z',closedAt:'2026-11-03T16:03:00Z',marketMinute:662,open:20001,high:20003,low:20000,close:20002};
  const logs=processBar(agent,a,b,cfg.risk),exit=logs.find(e=>e.type==='exit');
  assert.equal(exit.price,20000.75);assert.match(exit.reason,/cutoff passed/);assert.equal(a.positions.MNQ,undefined);
});
