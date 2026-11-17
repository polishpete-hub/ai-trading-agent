import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {zonedInstant,tradeDate,dueBriefSlots,inQuietPeriod} from '../src/desk-time.mjs';
import {sessionLevels,mergeMarketBars} from '../src/desk-levels.mjs';
import {SOURCES,parseRSS,parseICS,parseBEA,parseWhiteHouse,mergeNews,safeLink} from '../src/desk-sources.mjs';
import {initialDesk,validateSettings,applySource,sourceFailed,generateAlerts,buildBrief,sourceCondition} from '../src/desk-core.mjs';
import {recoverBriefs} from '../src/desk-worker.mjs';
const base=JSON.parse(fs.readFileSync(new URL('../config/morning-desk.json',import.meta.url)));
const at=Date.parse('2026-11-04T13:20:00Z');
test('New York DST and session roll use local wall clock',()=>{
  assert.equal(zonedInstant('2026-07-01','08:00'),'2026-07-01T12:00:00.000Z');
  assert.equal(zonedInstant('2026-11-04','08:00'),'2026-11-04T13:00:00.000Z');
  assert.throws(()=>zonedInstant('2026-03-08','02:30'),/Nonexistent/);
  assert.equal(tradeDate(Date.parse('2026-11-03T23:00:00Z')),'2026-11-04');
  assert.equal(tradeDate(Date.parse('2026-11-07T12:00:00Z')),'2026-11-09');
});
test('Brief slots catch up once, expire and skip weekends',()=>{
  const slots=dueBriefSlots(at,base,{});assert.equal(slots.length,1);assert.equal(slots[0].key,'2026-11-04@08:00');
  assert.deepEqual(dueBriefSlots(at,base,{[slots[0].key]:'done'}),[]);
  assert.deepEqual(dueBriefSlots(Date.parse('2026-11-04T18:00:00Z'),base),[]);
  assert.deepEqual(dueBriefSlots(Date.parse('2026-11-07T13:00:00Z'),base),[]);
  assert.ok(inQuietPeriod(Date.parse('2026-11-04T04:00:00Z'),'18:00','07:00'));
  assert.ok(!inQuietPeriod(at,'18:00','07:00'));
});
function bars(day,start,count){const t=Date.parse(zonedInstant(day,start));return Array.from({length:count},(_,i)=>({time:new Date(t+i*60000).toISOString(),open:100,high:102,low:98,close:101}));}
test('Session references reject partial windows, deduplicate and never invent cash opening gap',()=>{
  const now=Date.parse('2026-11-04T13:00:00Z'),meta={marketTime:new Date(now-10*60000).toISOString(),receivedAt:new Date(now).toISOString()},rth=bars('2026-11-03','09:30',390),on=bars('2026-11-03','18:00',830);
  let l=sessionLevels([...rth,...on,on[0]],meta,now);assert.ok(l.prior.complete);assert.ok(l.overnight.complete);assert.equal(l.openingGap,null);assert.equal(l.displacement,0);assert.equal(l.scenarios.length,3);
  l=sessionLevels([...rth.slice(1),...on],meta,now);assert.equal(l.prior.complete,false);assert.equal(l.scenarios.length,0);
  l=sessionLevels([...rth,...on],meta,now+4*60000);assert.equal(l.fresh,false);assert.equal(l.scenarios.length,0);
});
test('Market merge ignores expired history and future rows',()=>{
  const row=bars('2026-11-04','08:00',1)[0];const merged=mergeMarketBars([row],[{...row,close:102},...bars('2026-11-05','08:00',1)],at);assert.equal(merged.length,1);assert.equal(merged[0].close,102);
});
test('Future timestamps, failed feed and obsolete reference sessions block scenarios',()=>{
  const rows=[...bars('2026-11-02','09:30',390),...bars('2026-11-03','18:00',800)],now=Date.parse('2026-11-04T13:00:00Z');
  const good={marketTime:new Date(now-10*60000).toISOString(),receivedAt:new Date(now).toISOString()};
  assert.equal(sessionLevels(rows,{...good,marketTime:new Date(now+60000).toISOString()},now).fresh,false);
  assert.equal(sessionLevels(rows,{...good,healthy:false},now).fresh,false);
  assert.equal(sessionLevels(rows,{...good,receivedAt:new Date(now+60000).toISOString()},now).fresh,false);
  assert.equal(sessionLevels(rows,good,now).scenarios.length,0);
});
test('Official RSS strips markup, preserves publisher time and rejects entity declarations',()=>{
  const source=SOURCES[0],xml='<rss><channel><item><title><![CDATA[<b>Rate</b> decision]]></title><link>https://www.federalreserve.gov/news/a</link><pubDate>Wed, 04 Nov 2026 12:00:00 GMT</pubDate></item></channel></rss>';
  const n=parseRSS(xml,source,new Date(at).toISOString())[0];assert.equal(n.title,'Rate decision');assert.equal(n.publishedAt,'2026-11-04T12:00:00.000Z');assert.notEqual(n.ingestedAt,n.publishedAt);
  assert.throws(()=>parseRSS('<!DOCTYPE x>'+xml,source,'x'));
  assert.equal(safeLink('javascript:alert(1)'),null);assert.equal(safeLink('https://user:pass@example.com'),null);
});
test('ICS resolves Eastern time and folded lines, skips cancellations, rejects unknown zones',()=>{
  const src=SOURCES.find(s=>s.id==='bls'),body='BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:one\nDTSTART;TZID=US-Eastern:20261106T083000\nSUMMARY:Employment\n Situation\nEND:VEVENT\nEND:VCALENDAR';
  const e=parseICS(body,src,'now')[0];assert.equal(e.scheduledAt,'2026-11-06T13:30:00.000Z');assert.equal(e.title,'EmploymentSituation');assert.throws(()=>parseICS(body.replace('US-Eastern','Mystery'),src,'now'),/timezone/);
});
test('Publisher page parsers fail closed when selectors change',()=>{
  assert.throws(()=>parseBEA('<html>maintenance</html>',SOURCES.at(-1),'now'),/missing/);
  assert.throws(()=>parseWhiteHouse('<html>maintenance</html>',SOURCES[2],'now'),/structure/);
});
test('Same URL deduplicates, content changes increment version without falsifying publication time',()=>{
  const x={id:'a',title:'old',contentHash:'one',publishedAt:'2026-11-03T13:00:00Z',url:'https://example.com'};
  const first=mergeNews([], [x], '2026-11-04T13:00:00Z');const same=mergeNews(first.items,[x],'2026-11-04T13:01:00Z');assert.equal(same.items[0].version,1);assert.equal(same.changes.length,0);
  const next=mergeNews(same.items,[{...x,title:'updated',contentHash:'two'}],'2026-11-04T13:02:00Z');assert.equal(next.items[0].version,2);assert.equal(next.items[0].publishedAt,x.publishedAt);assert.equal(next.changes.length,1);
});
test('Source failure retains last calendar and reschedule replaces the old reminder time',()=>{
  const s=initialDesk(),source=SOURCES[3],event={id:'e',sourceId:source.id,title:'Employment',scheduledAt:'2026-11-04T13:30:00Z',category:'economy',severity:'medium'};
  applySource(s,source,{items:[event]},at);sourceFailed(s,source,'timeout',at+1);assert.equal(s.calendar.length,1);assert.equal(s.sources.bls.lastSuccessAt,new Date(at).toISOString());
  applySource(s,source,{items:[{...event,scheduledAt:'2026-11-04T14:30:00Z'}]},at+2);assert.equal(s.calendar.length,1);assert.equal(s.calendar[0].scheduledAt,'2026-11-04T14:30:00Z');assert.ok(s.changes.some(c=>c.kind==='calendar-change'));
});
test('Alerts persist deduplication and mute in quiet hours; source failures block reminders',()=>{
  const s=initialDesk();s.calendar=[{id:'e',sourceId:'bls',scheduledAt:'2026-11-04T13:30:00Z',title:'Payrolls',category:'economy',severity:'medium'}];s.sources.bls={state:'ok',lastSuccessAt:new Date(at).toISOString()};
  const cfg=validateSettings({alerts:{quietStart:'00:00',quietEnd:'12:00'}},base);generateAlerts(s,cfg,{},at);generateAlerts(s,cfg,{},at+1000);assert.equal(s.alerts.length,1);assert.equal(s.alerts[0].muted,true);
  s.sources.bls.state='error';generateAlerts(s,cfg,{},at+6*60000);assert.equal(s.alerts.length,1);
});
test('Preferences reject secret/provider injection and invalid times',()=>{
  assert.throws(()=>validateSettings({apiKey:'secret'},base));assert.throws(()=>validateSettings({briefTimes:['02:30','08:00']},base));assert.throws(()=>validateSettings({alerts:{url:'http://localhost'}},base));assert.equal(base.alerts.enabled,true);
});
test('Brief separates calculated overnight move from attributed material headlines',()=>{
  const state=initialDesk();state.news=[{title:'Unrelated announcement',severity:'low',publishedAt:new Date(at-1000).toISOString()},{title:'Tariff policy statement',severity:'medium',kind:'official-statement',source:'Publisher',url:'https://example.com',publishedAt:new Date(at-1000).toISOString()}];
  const levels={NQ:{lastClose:101,lastBarTime:new Date(at-600000).toISOString(),overnight:{open:100,high:102,low:99,complete:true},source:'Delayed',sourceUrl:'https://example.com'}};
  const brief=buildBrief(state,levels,base,at);assert.equal(brief.facts.length,1);assert.equal(brief.facts[0].kind,'official-statement');assert.match(brief.observations[0].text,/1\.00 points/);assert.equal(state.briefs.length,0);
});
test('Archive recovers a completed slot after snapshot loss without duplicate brief',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desk-test-'));try{fs.mkdirSync(path.join(dir,'briefs'));fs.writeFileSync(path.join(dir,'briefs','2026-11-04_0800.json'),JSON.stringify({id:'2026-11-04@08:00',generatedAt:new Date(at).toISOString()}));const s=initialDesk();recoverBriefs(s,dir);recoverBriefs(s,dir);assert.equal(s.briefs.length,1);assert.equal(dueBriefSlots(at,base,s.completed).length,0);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('Invalid or future source fetch times are never fresh and cannot schedule reminders',()=>{
  for(const lastSuccessAt of ['invalid',new Date(at+60000).toISOString(),undefined]){
    const health={state:'ok',lastSuccessAt};assert.notEqual(sourceCondition(health,'calendar',base,at).status,'fresh');
    const s=initialDesk();s.sources.bls=health;s.calendar=[{id:'bad-clock',sourceId:'bls',scheduledAt:'2026-11-04T13:30:00Z',title:'Release',category:'economy',severity:'medium'}];generateAlerts(s,base,{},at);assert.equal(s.alerts.length,0);
  }
});
test('Brief records source and price degradation without erasing retained facts or rewriting history',()=>{
  const s=initialDesk(),source=SOURCES.find(x=>x.id==='bls');
  applySource(s,source,{items:[{id:'e',sourceId:'bls',title:'Release',source:source.name,url:source.url,scheduledAt:'2026-11-04T13:30:00Z',category:'economy',severity:'medium'}]},at-1000);
  sourceFailed(s,source,'timeout',at);
  const levels={NQ:{lastClose:101,fresh:false,lastBarTime:new Date(at-3600000).toISOString(),overnight:{open:100,high:102,low:99,complete:true},source:'Delayed',sourceUrl:'https://example.com'}};
  const archived=buildBrief(s,levels,base,at,{key:'2026-11-04@08:00',day:'2026-11-04',scheduledAt:'2026-11-04T13:00:00Z'});
  assert.equal(archived.facts.length,1);assert.equal(archived.facts[0].sourceCondition.status,'error');assert.match(archived.observations[0].text,/historical observation/);assert.ok(archived.limitations.some(x=>x.includes('confirm retained items')));
  applySource(s,source,{items:s.calendar},at+1000);
  const recovered=buildBrief(s,levels,base,at+1000);assert.equal(recovered.facts[0].sourceCondition.status,'fresh');assert.equal(archived.facts[0].sourceCondition.status,'error');assert.equal(archived.sourceCoverage.find(x=>x.id==='bls').status,'error');
});
