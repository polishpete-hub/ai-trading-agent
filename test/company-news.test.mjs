import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {SOURCES,parseSource,mergeNews,newsTimestamp} from '../src/desk-sources.mjs';
import {initialDesk,applySource,buildBrief,generateAlerts} from '../src/desk-core.mjs';
const source=SOURCES.find(s=>s.id==='apple');
const settings=JSON.parse(fs.readFileSync(new URL('../config/morning-desk.json',import.meta.url)));
const now='2026-11-04T13:20:00.000Z',updated='2026-11-04T13:15:00.000Z';
const entry=(extra='',link='<link href="https://www.apple.com/newsroom/test-only/"/>')=>`<entry><title><![CDATA[Quarterly results]]></title><content><![CDATA[<b>Publisher revenue statement</b><script>unsafe()</script>]]></content>${link}${extra}</entry>`;
const atom=entries=>`<feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;
const parse=(entries)=>parseSource(atom(entries),source,now).items;
test('company Atom parsing separates update, publication and collection times and ignores enclosures',()=>{
  const n=parse(entry(`<updated><![CDATA[${updated}]]></updated>`,'<link rel="enclosure" type="image/jpeg" href="https://www.apple.com/image.jpg"/><link rel="alternate" type="text/html" href="https://www.apple.com/newsroom/test-only/"/>'))[0];
  assert.equal(n.publishedAt,null);assert.equal(n.sourceUpdatedAt,updated);assert.equal(n.ingestedAt,now);
  assert.equal(n.url,'https://www.apple.com/newsroom/test-only/');assert.equal(n.kind,'company-statement');assert.equal(n.summary,'Publisher revenue statement');
  assert.equal(n.category,'technology');assert.equal(n.severity,'medium');assert.match(n.relevance,/No index impact/);
  assert.deepEqual(newsTimestamp(n),{time:updated,timeBasis:'Publisher updated'});
  const general=parse(entry().replace('Quarterly results','Community event').replace('Publisher revenue statement','An event for visitors'))[0];
  assert.equal(general.severity,'low');assert.equal(general.category,'general');
});
test('company Atom parsing fails closed on unsupported links, invalid XML, declarations and namespace',()=>{
  for(const link of ['<link rel="enclosure" href="https://www.apple.com/photo.jpg"/>','<link href="https://attacker.example/news"/>','<link href="javascript:alert(1)"/>','<link href="https://user:pass@www.apple.com/news"/>'])assert.throws(()=>parse(entry('',link)),/no supported articles/);
  assert.throws(()=>parseSource('<feed><entry></feed>',source,now),/invalid XML/);
  assert.throws(()=>parseSource('<!DOCTYPE feed>'+atom(entry()),source,now),/invalid XML/);
  assert.throws(()=>parseSource(atom(entry()).replace('http://www.w3.org/2005/Atom','urn:other'),source,now),/Unsupported Atom/);
});
test('news activity uses the latest valid publisher time and never falls back to collection time',()=>{
  assert.deepEqual(newsTimestamp({publishedAt:updated,sourceUpdatedAt:'2026-11-03T12:00:00Z'}),{time:updated,timeBasis:'Published'});
  assert.deepEqual(newsTimestamp({publishedAt:updated,sourceUpdatedAt:now}),{time:now,timeBasis:'Publisher updated'});
  assert.deepEqual(newsTimestamp({publishedAt:'invalid',sourceUpdatedAt:null,ingestedAt:now,firstSeenAt:now}),{time:null,timeBasis:'Time unavailable'});
  const n=parse(entry(`<published>${updated}</published><updated>${now}</updated>`))[0];assert.equal(n.publishedAt,updated);assert.equal(n.sourceUpdatedAt,now);
});
test('publisher-update-only revisions preserve first discovery and deduplicate equivalent timestamps',()=>{
  const first=mergeNews([],parse(entry(`<updated>${updated}</updated>`)),now),frozen=structuredClone(first);
  const next=mergeNews(first.items,parse(entry(`<updated>${now}</updated>`)),'2026-11-04T13:21:00Z');
  assert.deepEqual(first,frozen);assert.equal(next.items[0].firstSeenAt,now);assert.equal(next.items[0].publishedAt,null);assert.equal(next.items[0].version,2);
  assert.deepEqual(next.items[0].changedFields,['sourceUpdatedAt']);assert.equal(next.items[0].previousSourceUpdatedAt,updated);assert.match(next.changes[0].text,/update time changed/);
  const same=mergeNews(next.items,[{...next.items[0],sourceUpdatedAt:'2026-11-04T08:20:00-05:00'}],'2026-11-04T13:22:00Z');assert.equal(same.changes.length,0);assert.equal(same.items[0].version,2);
  const removed=mergeNews(next.items,parse(entry()),'2026-11-04T13:23:00Z');assert.equal(removed.items[0].sourceUpdatedAt,null);assert.equal(removed.items[0].previousSourceUpdatedAt,now);assert.notEqual(removed.changes[0].id,next.changes[0].id);
});
test('briefs and alerts label recent publisher updates while unknown, old and future dates stay excluded',()=>{
  const s=initialDesk();s.createdAt='2026-11-04T13:00:00Z';
  const items=[entry(`<updated>${updated}</updated>`),entry('', '<link href="https://www.apple.com/newsroom/unknown/"/>'),entry('<updated>2026-11-01T12:00:00Z</updated>','<link href="https://www.apple.com/newsroom/old/"/>'),entry('<updated>2026-11-05T12:00:00Z</updated>','<link href="https://www.apple.com/newsroom/future/"/>')];
  applySource(s,source,{items:parse(items.join(''))},Date.parse(now));
  const archive=buildBrief(s,{},settings,Date.parse(now));s.briefs.push(archive);assert.equal(archive.facts.length,1);assert.equal(archive.facts[0].timeBasis,'Publisher updated');assert.equal(archive.facts[0].time,updated);
  generateAlerts(s,settings,{},Date.parse(now));generateAlerts(s,settings,{},Date.parse(now)+1000);assert.equal(s.alerts.length,1);assert.match(s.alerts[0].title,/^Publisher update:/);assert.equal(s.alerts[0].time,updated);
  applySource(s,source,{items:parse(entry(`<updated>${now}</updated>`))},Date.parse(now)+2000);
  generateAlerts(s,settings,{},Date.parse(now)+3000);assert.equal(s.alerts.length,2);assert.equal(archive.facts[0].time,updated);assert.equal(buildBrief(s,{},settings,Date.parse(now)+3000).facts[0].time,now);
});
