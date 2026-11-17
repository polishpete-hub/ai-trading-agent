import test from 'node:test';
import assert from 'node:assert/strict';
import {newAccount,processBar,validateBar} from '../src/engine.mjs';
import {evaluate,clockParts} from '../src/strategies.mjs';
import {loadConfig,startState,runBars} from '../src/runtime.mjs';
import {makeDemo} from '../src/demo.mjs';
const {agents,risk:defaults}=loadConfig();
const risk={...defaults,slippageBps:0,commissionBps:0};
const agent={id:'test',status:'conditional',kind:'context',market:'intraday',timeframeMinutes:1,parameters:{direction:1,start:570,end:960},requiredFeatures:['confirmed']};
function bar(i=0,overrides={},features={confirmed:true,stop:98,target:104}) {
  const time=new Date(Date.UTC(2026,10,2,14,30+i)).toISOString();
  return {symbol:'TEST',time,timeframeMinutes:1,assetClass:'stock',open:100,high:100.5,low:99.5,close:100,volume:100,
    pointValue:1,quantityStep:1,tickSize:.01,shortable:true,
    observations:{test:{asOf:new Date(Date.parse(time)+60000).toISOString(),features}},...overrides};
}
function entered(overrides={},r=risk){
  const a=newAccount('test',r);processBar(agent,a,bar(0),r);processBar(agent,a,bar(1),r);
  const logs=processBar(agent,a,bar(2,overrides),r);return {a,logs};
}
test('53 unique agents preserve evidence and block incomplete sources',()=>{
  assert.equal(agents.length,53);assert.equal(new Set(agents.map(a=>a.id)).size,53);
  assert.equal(agents.filter(a=>a.status==='blocked').length,23);
  for(const a of agents){assert.ok(a.source.entry);assert.ok(a.evidence.length);if(a.status==='blocked')assert.ok(a.blockedReason);}
});
test('one independently keyed account and journal for every agent',()=>{
  const s=startState(agents,risk);s.accounts[agents[0].id].balance=1;
  assert.equal(s.accounts[agents[1].id].balance,10000);
});
test('signals never fill on their signal bar',()=>{
  const a=newAccount('test',risk);processBar(agent,a,bar(0),risk);
  const logs=processBar(agent,a,bar(1),risk);assert.equal(logs.filter(e=>e.type==='entry').length,0);
  assert.ok(a.pending.TEST);assert.equal(Object.keys(a.positions).length,0);
  const next=processBar(agent,a,bar(2,{open:101,close:101,high:101.5,low:100.5}),risk);
  assert.equal(next.find(e=>e.type==='entry').price,101);
});
test('stop wins when both stop and target are touched',()=>{
  const {a,logs}=entered({high:105,low:97});assert.equal(logs.find(e=>e.type==='exit').price,98);
  assert.equal(a.positions.TEST,undefined);assert.match(a.lastDecision.reason,/No re-entry/);
});
test('gap through an existing stop fills at the worse open',()=>{
  const {a}=entered();const logs=processBar(agent,a,bar(3,{open:95,low:94,high:96,close:95}),risk);
  assert.equal(logs.find(e=>e.type==='exit').price,95);
});
test('gap beyond the target rejects a new entry',()=>{
  const {a,logs}=entered({open:105,high:106,low:104.5,close:105});
  assert.equal(a.positions.TEST,undefined);assert.match(logs.find(e=>e.type==='rejected').reason,/gap/);
});
test('planned position risk stays under its budget',()=>{
  const {a}=entered();const p=a.positions.TEST;assert.ok((p.entry-p.stop)*p.quantity<=10000*risk.riskPerTrade);
});
test('missing observations never trigger a discretionary trade',()=>{
  const a=newAccount('test',risk);const b=bar(1,{observations:{}});
  assert.equal(evaluate(agent,b,[bar(0)],a).action,'wait');
});
test('future-dated setup observations are rejected',()=>{
  const b=bar(1);b.observations.test.asOf='2099-01-01T00:00:00Z';
  assert.match(evaluate(agent,b,[bar(0)],newAccount('test',risk)).reason,/timestamped/);
});
test('invalid OHLC, timezone and contract metadata are rejected',()=>{
  assert.throws(()=>validateBar(bar(0,{low:101})),/OHLC/);
  assert.throws(()=>validateBar(bar(0,{time:'2026-11-02T09:30:00'})),/timezone/);
  assert.throws(()=>validateBar(bar(0,{assetClass:'future'})),/margin/);
});
test('exact replay is idempotent; changed duplicates and old bars fail',()=>{
  const {a}=entered();const before=JSON.stringify(a);
  assert.deepEqual(processBar(agent,a,bar(2),risk),[]);assert.equal(JSON.stringify(a),before);
  assert.throws(()=>processBar(agent,a,bar(2,{volume:999}),risk),/duplicate/);
  assert.throws(()=>processBar(agent,a,bar(0),risk),/Out-of-order/);
});
test('daily loss halts new entries after a gap loss',()=>{
  const {a}=entered();processBar(agent,a,bar(3,{open:85,high:86,low:84,close:85}),risk);
  assert.equal(a.halted,true);assert.equal(a.lastDecision.reason,'Daily loss halt');assert.equal(a.pending.TEST,undefined);
});
test('daily circuit resets next session, without hiding prior gap losses',()=>{
  const {a}=entered();processBar(agent,a,bar(3,{open:85,high:86,low:84,close:85}),risk);
  const b=bar(4,{time:'2026-11-03T14:30:00Z',observations:{}});processBar(agent,a,b,risk);
  assert.equal(a.halted,false);assert.equal(a.day,'2026-11-03');assert.ok(a.balance<10000);
});
test('intraday session close flattens and clears entries',()=>{
  const {a}=entered();processBar(agent,a,bar(389),risk);
  assert.equal(a.positions.TEST,undefined);assert.equal(a.pending.TEST,undefined);
});
test('missing close bar flattens overnight exposure at next open',()=>{
  const {a}=entered();const logs=processBar(agent,a,bar(0,{time:'2026-11-03T14:30:00Z',open:90,high:91,low:89,close:90,observations:{}}),risk);
  assert.match(logs.find(e=>e.type==='exit').reason,/Missing session/);assert.equal(logs.find(e=>e.type==='exit').price,90);
});
test('stale pending entries expire',()=>{
  const a=newAccount('test',risk);processBar(agent,a,bar(0),risk);processBar(agent,a,bar(1),risk);
  const logs=processBar(agent,a,bar(5),risk);assert.ok(logs.some(e=>e.type==='expired'));assert.equal(a.positions.TEST,undefined);
});
test('short positions require explicit shortable metadata',()=>{
  const short={...agent,parameters:{...agent.parameters,direction:-1}};const a=newAccount('test',risk);
  const b=i=>bar(i,{shortable:false},{confirmed:true,stop:102,target:96});
  processBar(short,a,b(0),risk);processBar(short,a,b(1),risk);
  assert.match(processBar(short,a,b(2),risk).find(e=>e.type==='rejected').reason,/shortable/);
});
test('futures can size one contract using point value and margin, not share notional',()=>{
  const a=newAccount('test',risk),b=i=>bar(i,{assetClass:'future',pointValue:2,marginPerUnit:1000});
  processBar(agent,a,b(0),risk);processBar(agent,a,b(1),risk);processBar(agent,a,b(2),risk);
  assert.equal(a.positions.TEST.quantity,1);assert.equal(a.positions.TEST.pointValue,2);
});
test('fees and adverse slippage reduce paper outcomes',()=>{
  const {a}=entered({},defaults);assert.ok(a.fees>0);assert.ok(a.positions.TEST.entry>100);assert.ok(a.equity<10000);
});
test('New York session conversion uses daylight saving time',()=>{
  assert.equal(clockParts('2026-07-01T13:30:00Z').minute,570);
  assert.equal(clockParts('2026-11-02T14:30:00Z').minute,570);
});
test('incomplete opening range does not trade',()=>{
  const a=agents.find(a=>a.id==='opf-opening-range'),b=bar(16);b.observations[a.id]={asOf:b.time,features:{marketAligned:true,stop:98,target:105}};
  assert.match(evaluate(a,b,[bar(14)],newAccount(a.id,risk)).reason,/incomplete/);
});
test('complete 15-minute range triggers only after breakout',()=>{
  const a=agents.find(a=>a.id==='opf-opening-range');const h=Array.from({length:15},(_,i)=>bar(i));
  const b=bar(15,{close:101,high:101.2});b.observations[a.id]={asOf:b.time,features:{marketAligned:true,stop:98,target:105}};
  assert.equal(evaluate(a,b,h,newAccount(a.id,risk)).direction,1);
});
test('footprint DNA needs the immediately following time bar',()=>{
  const a=agents.find(a=>a.id==='of-delta-failure');const prev=bar(0,{close:100.2});
  prev.observations[a.id]={asOf:prev.time,features:{delta:-500}};
  const b=bar(1,{open:100.1,close:99,low:98.9});b.observations[a.id]={asOf:b.time,features:{stop:101,target:97}};
  assert.equal(evaluate(a,b,[prev],newAccount(a.id,risk)).direction,-1);
  b.time=bar(3).time;b.observations[a.id].asOf=b.time;
  assert.match(evaluate(a,b,[prev],newAccount(a.id,risk)).reason,/very next/);
});
test('spatial volume skew works without contradictory skew labels',()=>{
  const a=agents.find(a=>a.id==='of-volume-skew');const prev=bar(0,{close:100.2});
  prev.observations[a.id]={asOf:prev.time,features:{delta:500,priceLevels:8,volumeTopThird:.75}};
  const b=bar(1,{high:101});b.observations[a.id]={asOf:b.time,features:{stop:99,target:103}};
  assert.equal(evaluate(a,b,[prev],newAccount(a.id,risk)).direction,1);
  prev.observations[a.id].features.priceLevels=5;
  assert.equal(evaluate(a,b,[prev],newAccount(a.id,risk)).action,'wait');
  prev.observations[a.id].features.priceLevels=8;prev.observations[a.id].features.volumeTopThird=70;
  assert.match(evaluate(a,b,[prev],newAccount(a.id,risk)).reason,/fractions/);
});
test('Tori closed-bar line crossing uses previous and current line values',()=>{
  const a=agents.find(a=>a.id==='tori-action-safety');const prev=bar(0,{timeframeMinutes:240});
  prev.observations[a.id]={asOf:prev.time,features:{actionLine:101}};
  const b=bar(240,{timeframeMinutes:240,close:102,high:103});
  b.observations[a.id]={asOf:b.time,features:{linesValid:true,direction:1,actionLine:101.5,safetyLine:98}};
  const s=evaluate(a,b,[prev],newAccount(a.id,risk));assert.equal(s.action,'enter');assert.equal(s.target,null);assert.equal(s.stop,98);
});
test('stock selection strategies cannot silently trade futures',()=>{
  const a=agents.find(a=>a.id==='warrior-premarket-high');const b=bar(1,{assetClass:'future',marginPerUnit:1000});
  b.observations[a.id]={asOf:b.time,features:Object.fromEntries(a.requiredFeatures.map(f=>[f,true]))};
  assert.match(evaluate(a,b,[bar(0)],newAccount(a.id,risk)).reason,/stocks/);
});
test('crypto warm-up excludes future bars and requires contiguous days',()=>{
  const a=agents.find(a=>a.id==='rw-crypto-new-high');const days=makeDemo(agents).filter(b=>b.assetClass==='crypto');
  assert.match(evaluate(a,days[10],days.slice(0,10),newAccount(a.id,risk)).reason,/Warm-up/);
  assert.equal(evaluate(a,days[20],days.slice(0,20),newAccount(a.id,risk)).weight,.25);
  const broken=days.slice(0,20);broken[10]={...broken[10],time:'2025-01-01T00:00:00Z'};
  assert.match(evaluate(a,days[20],broken,newAccount(a.id,risk)).reason,/gap/);
});
test('volatility threshold regimes and equality flat cases',()=>{
  const a=agents.find(a=>a.id==='rw-volatility');
  const check=(vix,vix3m)=>{const b=bar(0,{symbol:'SPVIXSTR_SIM',assetClass:'index',timeframeMinutes:1440});
    b.observations[a.id]={asOf:b.time,features:{vix,vix3m}};return evaluate(a,b,[],newAccount(a.id,risk)).weight;};
  assert.equal(check(10,14),-.1);assert.equal(check(12,14),0);assert.equal(check(16,14),.1);
  assert.equal(check(22,20),0);assert.equal(check(19,20),-.1);
});
test('monthly allocation uses only named ETFs and next month',()=>{
  const a=agents.find(a=>a.id==='rw-risk-premia'),b=bar(0,{symbol:'VTI',timeframeMinutes:1440});
  assert.equal(evaluate(a,b,[],newAccount(a.id,risk)).weight,1/3);
  assert.equal(evaluate(a,b,[{...b,time:'2026-11-01T14:30:00Z'}],newAccount(a.id,risk)).action,'wait');
});
test('incomplete and alert-only agents cannot submit signals',()=>{
  for(const a of agents.filter(a=>a.status==='blocked'))assert.equal(evaluate(a,bar(1),[bar(0)],newAccount(a.id,risk)).action,'wait');
});
test('full synthetic replay exercises isolated agents without broker traffic',()=>{
  const s=startState(agents,defaults,'TEST');runBars(s,agents,defaults,makeDemo(agents));
  assert.ok(s.events.some(e=>e.type==='entry'));assert.ok(s.events.some(e=>e.type==='exit'));
  for(const a of agents.filter(a=>a.status==='blocked'))assert.equal(Object.keys(s.accounts[a.id].positions).length,0);
  for(const a of Object.values(s.accounts))assert.ok(Number.isFinite(a.equity));
});
test('mixed-symbol feed rejects decreasing effective closing times',()=>{
  const s=startState([agent],risk);assert.throws(()=>runBars(s,[agent],risk,[bar(2),bar(1)]),/closing time/);
  assert.equal(s.events.length,0);
});
