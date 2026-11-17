import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {SOURCES,parseRSS,mergeNews} from '../src/desk-sources.mjs';
import {initialDesk,applySource,buildBrief,generateAlerts} from '../src/desk-core.mjs';
const source=SOURCES.find(s=>s.id==='fed');
const settings=JSON.parse(fs.readFileSync(new URL('../config/morning-desk.json',import.meta.url)));
const rss=(published,title='Interest rate statement',summary='Policy statement')=>'<rss><channel><item><title>'+title+'</title><link>https://www.federalreserve.gov/newsevents/pressreleases/test-only.htm</link><description>'+summary+'</description>'+(published?'<pubDate>'+published+'</pubDate>':'')+'</item></channel></rss>';
const parsed=(published,now,title,summary)=>parseRSS(rss(published,title,summary),source,now);
const originalTime='2026-11-04T12:00:00.000Z',revisedTime='2026-11-04T12:30:00.000Z';
test('publisher-time-only revision keeps identity and discovery time, then deduplicates repeated polls',()=>{
  const first=mergeNews([],parsed(originalTime,'2026-11-04T13:00:00Z'),'2026-11-04T13:00:00Z');
  const next=mergeNews(first.items,parsed(revisedTime,'2026-11-04T13:01:00Z'),'2026-11-04T13:01:00Z');
  assert.equal(next.items.length,1);const n=next.items[0];assert.equal(n.id,first.items[0].id);assert.equal(n.publishedAt,revisedTime);assert.equal(n.previousPublishedAt,originalTime);
  assert.equal(n.firstSeenAt,first.items[0].firstSeenAt);assert.equal(n.version,2);assert.deepEqual(n.changedFields,['publishedAt']);assert.match(next.changes[0].text,/publication time changed/);
  const same=mergeNews(next.items,parsed(revisedTime,'2026-11-04T13:02:00Z'),'2026-11-04T13:02:00Z');assert.equal(same.items[0].version,2);assert.equal(same.changes.length,0);assert.equal(same.items[0].lastSeenAt,'2026-11-04T13:02:00Z');
});
test('missing, supplied and removed publication dates remain honest and produce distinct revisions',()=>{
  const first=mergeNews([],parsed(null,'2026-11-04T13:00:00Z'),'2026-11-04T13:00:00Z');assert.equal(first.items[0].publishedAt,null);
  const known=mergeNews(first.items,parsed(revisedTime,'2026-11-04T13:01:00Z'),'2026-11-04T13:01:00Z');assert.equal(known.items[0].publishedAt,revisedTime);assert.equal(known.items[0].previousPublishedAt,null);
  const removed=mergeNews(known.items,parsed(null,'2026-11-04T13:02:00Z'),'2026-11-04T13:02:00Z');assert.equal(removed.items[0].publishedAt,null);assert.equal(removed.items[0].previousPublishedAt,revisedTime);assert.equal(removed.items[0].version,3);
  assert.notEqual(known.changes[0].id,removed.changes[0].id);assert.equal(removed.items[0].firstSeenAt,first.items[0].firstSeenAt);
  const equivalent=mergeNews(known.items,[{...known.items[0],publishedAt:'2026-11-04T12:30:00Z'}],'2026-11-04T13:03:00Z');assert.equal(equivalent.changes.length,0);
});
test('content and date revisions are identified together without mutating the previous item',()=>{
  const first=mergeNews([],parsed(originalTime,'2026-11-04T13:00:00Z'),'2026-11-04T13:00:00Z');const frozen=structuredClone(first.items);
  const next=mergeNews(first.items,parsed(revisedTime,'2026-11-04T13:01:00Z','Updated interest rate statement','Corrected policy description'),'2026-11-04T13:01:00Z');
  assert.deepEqual(first.items,frozen);assert.deepEqual(next.items[0].changedFields,['title','summary','publishedAt']);assert.equal(next.items[0].previousTitle,first.items[0].title);assert.equal(next.items[0].previousPublishedAt,originalTime);assert.match(next.changes[0].text,/content and publication time changed/);
});
test('corrected times flow into the next brief and one versioned alert while an archive stays unchanged',()=>{
  const s=initialDesk();s.createdAt='2026-11-04T13:00:00Z';
  applySource(s,source,{items:parsed(originalTime,'2026-11-04T13:05:00Z')},Date.parse('2026-11-04T13:05:00Z'));
  const now=Date.parse('2026-11-04T13:20:00Z'),archive=buildBrief(s,{},settings,now);s.briefs.push(archive);generateAlerts(s,settings,{},now);assert.equal(s.alerts.length,0);
  const corrected='2026-11-04T13:15:00.000Z';applySource(s,source,{items:parsed(corrected,new Date(now).toISOString())},now);
  const next=buildBrief(s,{},settings,now);assert.equal(next.facts[0].time,corrected);assert.equal(archive.facts[0].time,originalTime);
  generateAlerts(s,settings,{},now);generateAlerts(s,settings,{},now+1000);assert.equal(s.alerts.length,1);assert.match(s.alerts[0].id,/-2$/);assert.equal(s.changes.filter(c=>c.kind==='source-update').length,1);
});
