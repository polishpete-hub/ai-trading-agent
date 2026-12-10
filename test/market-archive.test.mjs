import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT} from '../src/runtime.mjs';
import {normalizeFutures} from '../src/futures-data.mjs';
import {archiveBars,loadArchive,coverage,backfillArchive} from '../src/market-archive.mjs';
const cfg=JSON.parse(fs.readFileSync(path.join(ROOT,'config/futures-lab.json')));
// 40 one-minute bars straddling a UTC midnight so two day files are written.
function payload(root='MNQ',start=Date.parse('2026-11-03T23:40:00Z'),count=40){
  const ts=Array.from({length:count},(_,i)=>start/1000+i*60),col=v=>ts.map((_,i)=>v+i);
  return {chart:{result:[{meta:{symbol:`${root}=F`,currency:'USD',instrumentType:'FUTURE',exchangeName:'CME',regularMarketTime:ts.at(-1)+60,regularMarketPrice:20000},timestamp:ts,
    indicators:{quote:[{open:col(20000),high:col(20002),low:col(19999),close:col(20001),volume:col(100)}]}}]}};
}
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'market-archive-'));
test('archived bars reload exactly as the live normalizer produced them',()=>{
  const dir=temp(),p=payload(),now=p.chart.result[0].meta.regularMarketTime*1000,{bars}=normalizeFutures(p,'MNQ',cfg,now);
  assert.deepEqual(archiveBars('MNQ',bars,dir),{added:40,revised:0});
  assert.deepEqual(fs.readdirSync(path.join(dir,'MNQ')).sort(),['2026-11-03.json','2026-11-04.json']);
  assert.deepEqual(loadArchive('MNQ',cfg,dir),bars);
});
test('re-archiving is idempotent, appends only new bars and counts provider revisions',()=>{
  const dir=temp(),p=payload(),now=p.chart.result[0].meta.regularMarketTime*1000,{bars}=normalizeFutures(p,'MNQ',cfg,now);
  archiveBars('MNQ',bars.slice(0,30),dir);
  assert.deepEqual(archiveBars('MNQ',bars,dir),{added:10,revised:0});
  assert.deepEqual(archiveBars('MNQ',bars,dir),{added:0,revised:0});
  const revised={...bars[5],close:bars[5].close+.25};
  assert.deepEqual(archiveBars('MNQ',[revised],dir),{added:0,revised:1});
  assert.equal(loadArchive('MNQ',cfg,dir)[5].close,revised.close);assert.equal(loadArchive('MNQ',cfg,dir).length,40);
});
test('archive refuses out-of-scope symbols and an empty archive loads as no bars',()=>{
  const dir=temp();assert.throws(()=>archiveBars('ES',[],dir),/restricted/);assert.throws(()=>loadArchive('ES',cfg,dir),/restricted/);
  assert.deepEqual(loadArchive('NQ',cfg,dir),[]);
});
test('coverage reports complete and partial cash sessions',()=>{
  const full=payload('MNQ',Date.parse('2026-11-03T14:30:00Z'),390),part=payload('MNQ',Date.parse('2026-11-04T14:30:00Z'),100);
  const bars=[...normalizeFutures(full,'MNQ',cfg,Date.parse('2026-11-05T00:00:00Z')).bars,...normalizeFutures(part,'MNQ',cfg,Date.parse('2026-11-05T00:00:00Z')).bars];
  const c=coverage(bars);assert.equal(c.cashDays,2);assert.equal(c.completeCashDays,1);
  assert.deepEqual(c.days.map(d=>[d.day,d.cashBars,d.complete]),[['2026-11-03',390,true],['2026-11-04',100,false]]);
});
test('backfill requests bounded windows, retries rate limits and records failures without stopping',async()=>{
  const dir=temp(),now=Date.parse('2026-11-04T00:20:00Z'),calls=[],waits=[];let first=true;
  const fetcher=async url=>{calls.push(url);
    if(url.includes('NQ%3DF')&&!url.includes('MNQ'))return {ok:false,status:500};
    if(first){first=false;return {ok:false,status:429};}
    return {ok:true,status:200,json:async()=>payload('MNQ')};};
  const results=await backfillArchive({...cfg,roots:['MNQ','NQ']},{days:10,windowDays:7,fetcher,sleep:async ms=>{waits.push(ms);},dir,now});
  assert.equal(results.length,4);assert.deepEqual(results.map(r=>r.ok),[true,true,false,false]);
  assert.equal(results[0].added,40);assert.equal(results[1].added,0);assert.match(results[2].error,/500/);
  assert.equal(calls.length,5,'one retry after the rate limit');assert.ok(waits.includes(20000));
  for(const url of calls){const q=new URL(url).searchParams;assert.ok(q.get('period2')-q.get('period1')<=7*86400);assert.equal(q.get('interval'),'1m');}
  assert.equal(loadArchive('MNQ',cfg,dir).length,40);
});
