import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeHourly,lastHalfHourReturns,noiseBandReturns,runReplication,loadReplications,fetchHourly,FULL_DAY} from '../src/intraday-replication.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,`${a} != ${b}`);
// A day from seven [open, close] pairs.
const day=(date,pairs)=>({date,bars:pairs.map(([open,close],i)=>({minute:FULL_DAY[i],open,close})),complete:pairs.length===7});
const flat=(date,p=100)=>day(date,Array(7).fill([p,p]));
// Quiet history: every bar closes 0.1% from the open, so sigma is 0.1% at each check.
const quiet=n=>Array.from({length:n},(_,i)=>day(`2025-01-${String(i+1).padStart(2,'0')}`,[[100,100.1],[100.1,100.1],[100.1,100.1],[100.1,100.1],[100.1,100.1],[100.1,100.1],[100.1,100]]));
test('hourly normalizer keeps regular-session bars by New York date and rejects other granularities',()=>{
  const start=Date.parse('2025-03-03T14:30:00Z')/1000,ts=[start-3600,...FULL_DAY.map((_,i)=>start+i*3600),start+86400];
  const payload=g=>({chart:{result:[{meta:{symbol:'QQQ',dataGranularity:g},timestamp:ts,indicators:{quote:[{open:ts.map(()=>500),close:ts.map(()=>501)}]}}]}});
  const days=normalizeHourly(payload('60m'),'QQQ');
  assert.deepEqual(days.map(d=>[d.date,d.bars.length,d.complete]),[['2025-03-03',7,true],['2025-03-04',1,false]]);
  assert.deepEqual(days[0].bars.map(b=>b.minute),FULL_DAY);
  assert.throws(()=>normalizeHourly(payload('1d'),'QQQ'),/not hourly/);assert.throws(()=>normalizeHourly(payload('60m'),'SPY'),/Invalid/);
});
test('hourly fetch is limited to the pre-registered symbol',async()=>{
  let calls=0;await assert.rejects(fetchHourly('SPY','730d',{fetcher:()=>{calls++;}}),/pre-registered/);assert.equal(calls,0);
});
test('last half hour trades the sign of the morning move, pays two sides, and skips incomplete days',()=>{
  const up=day('2025-01-02',[[101,102],[102,102],[102,102],[102,102],[102,102],[102,102],[102,103.02]]);
  const down=day('2025-01-03',[[103,102],[102,102],[102,102],[102,102],[102,102],[102,102],[100,101]]);
  const half={date:'2025-01-06',bars:[{minute:570,open:101,close:105}],complete:false};
  const r=lastHalfHourReturns([flat('2025-01-01'),up,down,half],1);
  near(r[0].r,103.02/102-1-2e-4);near(r[1].r,-(101/100-1)-2e-4,'morning below the prior close of 103.02 means short');
  assert.deepEqual(r[2],{date:'2025-01-06',r:0,traded:false});
  assert.equal(lastHalfHourReturns([flat('2025-01-01'),flat('2025-01-02')],1)[0].traded,false,'zero signal, no trade');
});
test('noise band stays flat inside the band and follows a breakout from the next open to the close',()=>{
  const history=quiet(15);
  const inside=day('2025-01-16',[[100,100.05],[100.05,100.05],[100.05,100.05],[100.05,100.05],[100.05,100.05],[100.05,100.05],[100.05,100.2]]);
  assert.deepEqual(noiseBandReturns([...history,inside],1).at(-1),{date:'2025-01-16',r:0,traded:false});
  // Breaks above 100 x 1.001 at the first check; long from the 10:30 open (100.5) to the close (102).
  const breakout=day('2025-01-16',[[100,100.5],[100.5,101],[101,101],[101,101],[101,101],[101,101.5],[101.5,102]]);
  const r=noiseBandReturns([...history,breakout],1).at(-1);
  near(r.r,(101/100.5-1)+(101.5/101-1)+(102/101.5-1)-2e-4);assert.equal(r.traded,true);
  // A reversal through the lower band flips the position and pays for both sides of the flip.
  const whipsaw=day('2025-01-16',[[100,100.5],[100.5,99],[99,98],[98,98],[98,98],[98,98],[98,98]]);
  near(noiseBandReturns([...history,whipsaw],1).at(-1).r,(99/100.5-1)-(98/99-1)-1e-4-2e-4-1e-4);
  assert.equal(noiseBandReturns(quiet(14),1).length,0,'no result until 14 complete days of history exist');
});
test('neither strategy uses information from later days',()=>{
  const days=[...quiet(20),day('2025-01-21',[[100,100.5],[100.5,101],[101,101],[101,101],[101,101],[101,101.5],[101.5,102]])];
  const changed=[...days.slice(0,20),flat('2025-01-21',300)];
  for(const run of [lastHalfHourReturns,noiseBandReturns])assert.deepEqual(run(changed,1).slice(0,-1),run(days,1).slice(0,-1));
});
test('study refuses data that does not match the pre-registered layout and reports every declared gate',()=>{
  const plan=loadReplications(),broken=quiet(20).map((d,i)=>i%2?{...d,complete:false}:d);
  assert.throws(()=>runReplication({days:broken,plan}),/stops rather than adapt/);
  const report=runReplication({days:quiet(28),plan,account:{equity:10000,contractNotional:50000}});
  assert.deepEqual(report.results.map(r=>r.id),['i-last-half-hour','i-noise-band']);
  for(const r of report.results){assert.deepEqual(r.gates.map(g=>g.id),['t-stat','stress','halves']);assert.equal(r.verdict,r.gates.every(g=>g.pass)?'replicated':'not-replicated');assert.equal(r.oneContract.leverage,5);}
  assert.deepEqual(runReplication({days:quiet(28),plan}),runReplication({days:quiet(28),plan}));
});
