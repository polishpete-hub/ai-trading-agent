import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseTreasury,treasuryRequests,treasuryContext} from '../src/desk-treasury.mjs';
import {SOURCES,fetchSource} from '../src/desk-sources.mjs';
import {initialDesk,applySource,sourceFailed,buildBrief,sourceCondition,generateAlerts} from '../src/desk-core.mjs';
import {deskCycle} from '../src/desk-worker.mjs';

const source=SOURCES.find(s=>s.id==='treasury'),now='2026-11-04T09:30:00Z',at=Date.parse(now);
const settings=JSON.parse(fs.readFileSync(new URL('../config/morning-desk.json',import.meta.url),'utf8'));
const envelope=entries=>`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices" xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata"><title type="text">DailyTreasuryYieldCurveRateData</title>${entries}</feed>`;
const entry=(day,two='4.61',ten='4.95',thirty='5.32')=>`<entry><updated>2026-11-04T01:01:39Z</updated><content type="application/xml"><m:properties><d:NEW_DATE m:type="Edm.DateTime">${day}T00:00:00</d:NEW_DATE><d:BC_2YEAR m:type="Edm.Double">${two}</d:BC_2YEAR><d:BC_10YEAR m:type="Edm.Double">${ten}</d:BC_10YEAR><d:BC_30YEAR m:type="Edm.Double">${thirty}</d:BC_30YEAR></m:properties></content></entry>`;
const rows=()=>parseTreasury(envelope(entry('2026-11-03')+entry('2026-11-02','4.59','4.91','5.28')),source,now,'202611');

test('Treasury uses date-only observations, numeric zero and null without inventing publication time',()=>{
  const body=envelope(entry('2026-11-03','0','not-a-number','').replace('<d:BC_30YEAR m:type="Edm.Double"></d:BC_30YEAR>','<d:BC_30YEAR m:null="true">9.99</d:BC_30YEAR>'));
  const [row]=parseTreasury(body,source,now,'202611');
  assert.deepEqual(row.yields,{twoYear:0,tenYear:null,thirtyYear:null});
  assert.equal(row.observationDate,'2026-11-03');assert.equal(row.collectedAt,now);
  assert.equal(row.publishedAt,undefined);assert.equal(row.sourceUpdatedAt,undefined);
  assert.match(row.url,/home\.treasury\.gov/);
});

test('Treasury rejects unsafe XML, schema/date conflicts and wrong months; excludes future observations',()=>{
  for(const body of [envelope(entry('2026-02-30')),envelope(entry('2026-11-03')).replace('http://www.w3.org/2005/Atom','https://wrong.example'),envelope(entry('2026-11-03')+entry('2026-11-03','4.00')),`<!DOCTYPE feed [<!ENTITY x SYSTEM "file:///secret">]>${envelope('')}`])assert.throws(()=>parseTreasury(body,source,now));
  assert.throws(()=>parseTreasury(envelope(entry('2026-10-30')),source,now,'202611'),/requested month/);
  assert.equal(parseTreasury(envelope(entry('2026-11-05')+entry('2026-11-03')),source,now).length,1);
  assert.equal(parseTreasury(envelope(entry('2026-11-03')+entry('2026-11-03')),source,now).length,1);
  assert.deepEqual(parseTreasury(envelope(''),source,now),[]);
});

test('Month requests follow New York date and roll January into the previous year',()=>{
  assert.deepEqual(treasuryRequests('2027-01-01T04:59:00Z').map(r=>r.month),['202612','202611']);
  assert.deepEqual(treasuryRequests('2027-01-01T05:00:00Z').map(r=>r.month),['202701','202612']);
  for(const r of treasuryRequests(now)){const url=new URL(r.url);assert.equal(url.origin,'https://home.treasury.gov');assert.equal(url.searchParams.get('data'),'daily_treasury_yield_curve');}
});

test('Context compares prior available observation in basis points without carrying forward missing rates',()=>{
  const before=rows(),saved=structuredClone(before),condition={status:'fresh',lastSuccessAt:now};
  let context=treasuryContext(before,condition,at);
  assert.deepEqual(context.changesBps,{twoYear:2,tenYear:4,thirtyYear:4});assert.equal(context.tenTwoSpreadBps,34);
  assert.equal(context.observationAgeDays,1);assert.equal(context.previousObservationDate,'2026-11-02');assert.equal(context.live,false);
  assert.deepEqual(before,saved);
  const gaps=parseTreasury(envelope(entry('2026-11-03','','4.95','5.32')+entry('2026-10-30')),source,now);
  context=treasuryContext(gaps,condition,at);assert.equal(context.previousObservationDate,'2026-10-30');
  assert.equal(context.yields.twoYear,null);assert.equal(context.changesBps.twoYear,null);assert.equal(context.tenTwoSpreadBps,null);
  assert.equal(treasuryContext([],condition,at).observationDate,null);
  assert.equal(treasuryContext([before[1]],condition,at).changesBps.tenYear,null);
});

test('Dated context survives source failure and archive values stay independent of subsequent updates',()=>{
  const state=initialDesk();delete state.context; // Migration from an existing desk snapshot.
  const incoming=rows();applySource(state,source,{items:incoming,bodyHash:'test'},at);
  const brief=buildBrief(state,{},settings,at,{day:'2026-11-04',key:'2026-11-04@08:00',scheduledAt:'2026-11-04T13:00:00Z'});
  const archived=JSON.stringify(brief);incoming[1].yields.tenYear=99;assert.equal(state.context.treasury[1].yields.tenYear,4.95);
  sourceFailed(state,source,'HTTP 503',at+1000);
  const retained=buildBrief(state,{},settings,at+1000).dailyContext;
  assert.equal(retained.sourceCondition.status,'error');assert.equal(retained.yields.tenYear,4.95);assert.equal(retained.collectedAt,now);
  const revision=rows();revision[1].yields.tenYear=4.97;applySource(state,source,{items:revision},at+2000);
  assert.equal(JSON.stringify(brief),archived);assert.notEqual(buildBrief(state,{},settings,at+2000).signature,brief.signature);
  assert.equal(state.news.length,0);assert.equal(state.calendar.length,0);generateAlerts(state,settings,{},at+2000);assert.equal(state.alerts.length,0);
});

test('Daily context fetch cadence is hourly and fetch health does not imply a recent observation',async()=>{
  const state=initialDesk();for(const s of SOURCES)state.sources[s.id]={state:'ok',lastAttemptAt:now,lastSuccessAt:now};
  state.context.treasury=rows();const calls=[];
  await deskCycle(state,settings,{now:at+30*60000,fetcher:async s=>{calls.push(s.id);return {items:[]};}});
  assert.ok(calls.includes('apple'));assert.ok(!calls.includes('treasury'));
  assert.equal(sourceCondition(state.sources.treasury,'daily-context',settings,at+90*60000).status,'fresh');
  assert.equal(sourceCondition(state.sources.treasury,'daily-context',settings,at+121*60000).status,'stale');
  calls.length=0;await deskCycle(state,settings,{now:at+60*60000,fetcher:async s=>{calls.push(s.id);return {items:s.id==='treasury'?rows():[]};}});
  assert.ok(calls.includes('treasury'));
  const old=rows();old[1].observationDate='2026-11-03';const context=treasuryContext(old,{status:'fresh'},Date.parse('2026-11-20T09:00:00Z'));
  assert.equal(context.sourceCondition.status,'fresh');assert.equal(context.observationAgeDays,17);assert.equal(context.live,false);
});

test('A valid empty current month uses previous observations; neither failed request silently freshens context',async t=>{
  const requested=[];t.mock.method(globalThis,'fetch',async(url,options)=>{requested.push({url,options});return new Response(envelope(String(url).includes('202611')?'':entry('2026-10-30')));});
  const result=await fetchSource(source,now);assert.equal(result.items.length,1);assert.equal(result.items[0].observationDate,'2026-10-30');assert.equal(result.requestUrls.length,2);
  assert.ok(requested.every(r=>r.options.redirect==='error'));
  t.mock.method(globalThis,'fetch',async url=>String(url).includes('202611')?new Response('Unavailable',{status:503}):new Response(envelope(entry('2026-10-30'))));
  await assert.rejects(fetchSource(source,now),/HTTP 503/);
  await assert.rejects(fetchSource({...source,url:'https://wrong.example'},now),/allowlisted/);
});

test('Two empty months or oversized responses fail instead of replacing retained context',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(envelope('')));
  await assert.rejects(fetchSource(source,now),/no eligible observations/);
  t.mock.method(globalThis,'fetch',async()=>new Response(' '.repeat(2000001)));
  await assert.rejects(fetchSource(source,now),/size limit/);
});
