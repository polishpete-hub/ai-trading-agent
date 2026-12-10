import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {FULL_DAY,noiseBandReturns,noiseBandDay,loadReplications} from '../src/intraday-replication.mjs';
import {hourlyFromMinutes,walk,contractDay,appendDays,reviewStatus,emptyRecord,qqqSeries,mnqSeries,recordForward,paperDashboard,MNQ_COST_PER_SIDE} from '../src/noise-band-paper.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
const day=(date,pairs)=>({date,bars:pairs.map(([open,close],i)=>({minute:FULL_DAY[i],open,close})),complete:pairs.length===7});
const quiet=n=>Array.from({length:n},(_,i)=>day(`2025-01-${String(i+1).padStart(2,'0')}`,[[100,100.1],[100.1,100.1],[100.1,100.1],[100.1,100.1],[100.1,100.1],[100.1,100.1],[100.1,100]]));
const breakout=day('2025-01-16',[[100,100.5],[100.5,101],[101,101],[101,101],[101,101],[101,101.5],[101.5,102]]);

test('the shared day function gives the replication result and handles a partial day',()=>{
  const days=[...quiet(15),breakout],full=noiseBandReturns(days,1).at(-1),w=walk(days).at(-1);
  near(w.r,full.r);assert.equal(w.traded,true);assert.equal(w.position,1);
  const recent=Array(14).fill(Array(6).fill(0.001)),partial=noiseBandDay(breakout.bars.slice(0,2),100,recent,1);
  assert.equal(partial.complete,false);assert.equal(partial.checks.filter(c=>c.target!==null).length,2);
  assert.equal(partial.checks[0].upper,100*1.001);assert.equal(partial.checks[0].lower,100*0.999);
  assert.equal(partial.position,1,'long after the first check');
});

test('MNQ minutes aggregate to the hourly layout only where every minute is present',()=>{
  const start=Date.parse('2025-03-03T14:30:00Z'),rows=[];
  for(let m=0;m<390;m++)rows.push([start+m*60000,100+m,0,0,100+m+0.5,1]);
  rows.push([start-60000,1,1,1,1,1]);// pre-market minute ignored
  const [d]=hourlyFromMinutes(rows);
  assert.equal(d.date,'2025-03-03');assert.equal(d.complete,true);assert.deepEqual(d.bars.map(b=>b.minute),FULL_DAY);
  assert.deepEqual([d.bars[0].open,d.bars[0].close],[100,159.5]);assert.deepEqual([d.bars[6].open,d.bars[6].close],[460,489.5]);
  const gap=hourlyFromMinutes(rows.filter(r=>r[0]!==start+125*60000))[0];// a missing minute in the third hour
  assert.equal(gap.complete,false);assert.equal(gap.bars.length,2,'bars stop at the first incomplete hour');
});

test('one contract earns points times $2 less $1.50 per side',()=>{
  const recent=Array(14).fill(Array(6).fill(0.001)),d=noiseBandDay(breakout.bars,100,recent,1);
  const c=contractDay(breakout.bars,d.checks);
  near(c.points,(101-100.5)+(101.5-101)+(102-101.5));assert.equal(c.sides,2);
  near(c.dollars,c.points*2-2*MNQ_COST_PER_SIDE);assert.equal(MNQ_COST_PER_SIDE,1.5);
});

test('the record appends after the cutoff and before today, never rewrites, and notes revisions and late days',()=>{
  const record={...emptyRecord(),cutoff:'2025-01-02'},opts={today:'2025-01-06',seenAt:'t1'};
  const series=[{date:'2025-01-02',r:9},{date:'2025-01-03',r:0.01},{date:'2025-01-05',r:-0.02},{date:'2025-01-06',r:0.5}];
  assert.equal(appendDays(record,series,'qqq',['r'],opts),2);
  assert.deepEqual(record.qqq.map(x=>x.date),['2025-01-03','2025-01-05'],'cutoff and today are excluded');
  const revised=[{date:'2025-01-03',r:0.011},{date:'2025-01-04',r:0.03},{date:'2025-01-05',r:-0.02}];
  assert.equal(appendDays(record,revised,'qqq',['r'],{today:'2025-01-07',seenAt:'t2'}),0);
  assert.equal(record.qqq[0].r,0.01,'logged value stands');
  assert.deepEqual(record.revisions.map(r=>[r.date,r.field]),[['2025-01-03','r'],['2025-01-04','late']]);
  appendDays(record,revised,'qqq',['r'],{today:'2025-01-07',seenAt:'t3'});assert.equal(record.revisions.length,2,'not noted twice');
});

test('the review waits for 250 days and judges only the first 250',()=>{
  const record=emptyRecord();assert.equal(reviewStatus(record).status,'collecting');
  const row=(i,r)=>({date:`d${i}`,r,rStress:r-1e-4,traded:true});
  record.qqq=Array.from({length:250},(_,i)=>row(i,i%2?0.012:-0.008));
  const good=reviewStatus(record);assert.equal(good.status,'confirmed');assert.ok(good.tStat>1.65);
  record.qqq.push(...Array.from({length:100},(_,i)=>row(300+i,-0.05)));
  assert.equal(reviewStatus(record).status,'confirmed','later days cannot change the verdict');
  record.qqq=Array.from({length:250},(_,i)=>row(i,i%2?0.0101:-0.01));assert.equal(reviewStatus(record).status,'not-confirmed');
});

test('recording uses the replication series and refuses a record made under different rules',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nb-')),file=path.join(dir,'r.json'),plan=loadReplications();
  // Yahoo payload: 16 sessions of hourly bars, the last after the cutoff.
  const dates=Array.from({length:16},(_,i)=>new Date(Date.parse(plan.forwardTracking.cutoff+'T00:00:00Z')+(i-14)*86400000).toISOString().slice(0,10));
  const ts=[],open=[],close=[];
  for(const [n,date] of dates.entries())for(let k=0;k<7;k++){ts.push(Date.parse(date+'T14:30:00Z')/1000+k*3600);open.push(100+n);close.push(100+n+(k===0&&n===15?2:0.1));}
  const payload={chart:{result:[{meta:{symbol:plan.data.symbol,dataGranularity:'60m'},timestamp:ts,indicators:{quote:[{open,close}]}}]}};
  const fetcher=async()=>({ok:true,status:200,json:async()=>payload}),now=Date.parse(dates.at(-1)+'T12:00:00Z')+2*86400000;
  const result=await recordForward({file,now,fetcher,rows:[]});
  assert.equal(result.qqqAdded,1);const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(saved.qqq[0].date,dates.at(-1));assert.equal(saved.qqq[0].traded,true);
  saved.rulesHash='changed';fs.writeFileSync(file,JSON.stringify(saved));
  await assert.rejects(recordForward({file,now,fetcher,rows:[]}),/rules or review changed/);
  assert.equal(paperDashboard({file,now,rows:[]}).current,false);
  fs.rmSync(dir,{recursive:true});
});

test('the MNQ ledger and the QQQ series agree with the replication on the same bars',()=>{
  const days=[...quiet(15),breakout],plan=loadReplications();
  const q=qqqSeries(days,plan).at(-1);near(q.r,noiseBandReturns(days,1).at(-1).r);near(q.rStress,noiseBandReturns(days,2).at(-1).r);
  assert.deepEqual(mnqSeries([]),[]);
});
