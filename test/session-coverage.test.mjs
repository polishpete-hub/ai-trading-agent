import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionLevels} from '../src/desk-levels.mjs';
import {zonedInstant} from '../src/desk-time.mjs';
import {coverageMarkup} from '../web/session-coverage.js';
const start=Date.parse('2026-11-03T23:00:00Z');
const iso=t=>new Date(t).toISOString();
const rows=(a,n)=>Array.from({length:n},(_,i)=>({time:iso(a+i*60000),open:100,high:102,low:98,close:101}));
function levels(bars,cutoff,now=cutoff+600000,day='2026-11-04'){
  return sessionLevels(bars,{marketTime:iso(cutoff),receivedAt:iso(now)},now,day);
}
test('Coverage groups only completed missing minute slots through the delayed cutoff',()=>{
  const input=rows(start,20).filter((_,i)=>![2,3,7].includes(i)),copy=structuredClone(input);
  const l=levels(input,start+10*60000+35000),w=l.overnight;
  assert.equal(w.expectedBars,10);assert.equal(w.bars,7);assert.equal(w.missingBars,3);
  assert.equal(w.expectedThrough,iso(start+10*60000));assert.equal(w.observedThrough,w.expectedThrough);
  assert.deepEqual(w.missingIntervals,[{start:iso(start+2*60000),end:iso(start+4*60000),bars:2},{start:iso(start+7*60000),end:iso(start+8*60000),bars:1}]);
  assert.equal(w.missingIntervalCount,2);assert.equal(w.omittedIntervals,0);
  assert.deepEqual(input,copy);assert.equal(l.fresh,true);assert.equal(w.complete,false);
});
test('Duplicate, invalid, off-minute and future rows cannot conceal missing slots',()=>{
  const input=rows(start,5),bad={...input[2],high:99};
  const l=levels([input[0],input[0],input[1],bad,{...input[2],time:iso(start+2*60000+1000)},input[4],...rows(start+30*60000,2)],start+5*60000);
  assert.equal(l.overnight.bars,3);assert.equal(l.overnight.missingBars,2);
  assert.deepEqual(l.overnight.missingIntervals,[{start:iso(start+2*60000),end:iso(start+4*60000),bars:2}]);
  const future=levels(rows(start,10),start+20*60000,start+5*60000);
  assert.equal(future.overnight.expectedBars,5);assert.equal(future.overnight.missingBars,0);assert.equal(future.fresh,false);
});
test('Unavailable and not-started windows do not become complete coverage',()=>{
  const empty=levels([],start+10*60000);
  assert.equal(empty.prior,null);assert.equal(empty.overnight.missingBars,10);
  assert.equal(empty.overnight.observedThrough,null);assert.equal(empty.premarket.expectedBars,0);
  assert.equal(empty.premarket.expectedThrough,null);assert.equal(empty.premarket.complete,false);
  const unavailable=sessionLevels([],{},start+10*60000,'2026-11-04');
  assert.equal(unavailable.overnight.expectedBars,0);assert.equal(unavailable.overnight.complete,false);assert.equal(unavailable.fresh,false);
  const markup=coverageMarkup({NQ:empty,MNQ:unavailable});
  assert.match(markup,/No observed cash reference/);assert.match(markup,/No completed minutes expected yet/);
  assert.match(markup,/STALE \/ UNAVAILABLE/);assert.match(markup,/Unknown \/ invalid/);
});
test('Many disjoint gaps are bounded while total missing count stays accurate',()=>{
  const w=levels(rows(start,40).filter((_,i)=>i%2),start+40*60000).overnight;
  assert.equal(w.bars+w.missingBars,w.expectedBars);assert.equal(w.missingBars,20);
  assert.equal(w.missingIntervals.length,8);assert.equal(w.missingIntervalCount,20);assert.equal(w.omittedIntervals,12);
  assert.equal(w.missingIntervals.reduce((sum,g)=>sum+g.bars,0),8);
  assert.match(coverageMarkup({NQ:{overnight:w}}),/First 8 of 20 ranges shown; 12 more ranges omitted/);
});
test('Coverage counts real elapsed minutes across New York DST changes',()=>{
  for(const [day,prior,count] of [['2026-11-01','2026-10-31',990],['2026-03-08','2026-03-07',870]]){
    const a=Date.parse(zonedInstant(prior,'18:00')),end=Date.parse(zonedInstant(day,'09:30'));
    const l=levels(rows(a,count),end,end+600000,day);
    assert.equal(l.overnight.expectedBars,count);assert.equal(l.overnight.complete,true);assert.equal(l.overnight.missingBars,0);
    const markup=coverageMarkup({NQ:l});assert.match(markup,/EST/);assert.match(markup,/EDT/);
  }
});
test('Coverage disclosure exposes older weekday references without enabling scenarios',()=>{
  const stale=levels(rows(Date.parse(zonedInstant('2026-11-02','09:30')),390),start+60*60000);
  assert.equal(stale.expectedPriorDay,'2026-11-03');assert.equal(stale.priorDay,'2026-11-02');
  assert.equal(stale.prior.complete,true);assert.equal(stale.scenarios.length,0);
  const markup=coverageMarkup({NQ:stale});assert.match(markup,/Older reference; holiday or missing session unverified/);
  assert.match(markup,/end exclusive/);assert.match(markup,/do not establish an outage/);
  assert.match(markup,/Complete coverage does not mean a live quote/);
  assert.equal(levels([],Date.parse('2026-11-09T12:00Z'),Date.parse('2026-11-09T12:10Z'),'2026-11-09').expectedPriorDay,'2026-11-06');
});
