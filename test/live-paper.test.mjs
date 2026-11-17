import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {loadConfig,ROOT,startState} from '../src/runtime.mjs';
import {paperCycle,ingestHistory} from '../src/live-paper-core.mjs';
import {normalizeCryptoCandles,normalizeCryptoQuote,normalizeEtfChart,checkQuote,publicJson} from '../src/market-data.mjs';
const config=JSON.parse(fs.readFileSync(path.join(ROOT,'config/live-paper.json'),'utf8'));
const {agents:all,risk}=loadConfig(),agents=all.filter(a=>config.enabledAgents.includes(a.id));
const now=Date.parse('2026-11-03T20:00:00Z'),DAY=86400000;
function series(symbol,assetClass='crypto') {
  return Array.from({length:40},(_,i)=>{
    const t=Date.parse('2026-09-24T00:00:00Z')+i*DAY,p=100+i;
    return {symbol,assetClass,pointValue:1,quantityStep:.001,tickSize:.01,shortable:assetClass==='crypto',
      time:new Date(t).toISOString(),closedAt:new Date(t+DAY).toISOString(),timeframeMinutes:1440,
      open:p,high:p+1,low:p-1,close:p+.5,volume:100};
  });
}
function snapshots(time=now) {
  return [...config.cryptoSymbols.map(s=>[s,'crypto']),...config.etfSymbols.map(s=>[s,'stock'])].map(([symbol,assetClass])=>({symbol,ok:true,bars:series(symbol,assetClass),
    quote:{symbol,assetClass,pointValue:1,quantityStep:.001,tickSize:.01,shortable:assetClass==='crypto',price:150,bid:149.9,ask:150.1,
      quoteTime:new Date(time-1000).toISOString(),receivedAt:new Date(time).toISOString(),marketOpen:true,source:'TEST PUBLIC DATA',priceType:'bid/ask'}}));
}
test('crypto candle normalizer sorts buckets and excludes incomplete days',()=>{
  const spec={symbol:'BTC-USD',assetClass:'crypto',pointValue:1,quantityStep:.001,tickSize:.01,shortable:true};
  const start=Math.floor(now/DAY)*DAY;
  const rows=[[start/1000,98,102,99,101,100],[(start-DAY)/1000,97,101,98,100,100]];
  const b=normalizeCryptoCandles(rows,spec,now);assert.equal(b.length,1);assert.equal(b[0].close,100);assert.equal(Date.parse(b[0].closedAt),start);
});
test('quote normalization retains real provider timestamps',()=>{
  const q=normalizeCryptoQuote({price:'150',bid:'149.9',ask:'150.1',time:new Date(now-500).toISOString()},{symbol:'BTC-USD'},new Date(now).toISOString());
  assert.equal(q.bid,149.9);assert.equal(checkQuote(q,now,config).ok,true);
});
test('stale, future, crossed and wide quotes cannot fill',()=>{
  const q=snapshots()[0].quote;
  assert.equal(checkQuote({...q,quoteTime:new Date(now-121000).toISOString()},now,config).ok,false);
  assert.equal(checkQuote({...q,quoteTime:new Date(now+10000).toISOString()},now,config).ok,false);
  assert.equal(checkQuote({...q,bid:151},now,config).ok,false);
  assert.equal(checkQuote({...q,ask:155},now,config).ok,false);
});
test('history warms up without historical fills; current-state agents initialize at live prices',()=>{
  const s=startState(agents,risk);paperCycle(s,agents,risk,config,snapshots(),now);
  const entries=s.events.filter(e=>e.type==='entry');assert.equal(entries.length,7);
  assert.ok(entries.every(e=>e.time===new Date(now).toISOString()&&e.price>=150.1));
  assert.equal(Object.keys(s.accounts['rw-crypto-new-high'].positions).length,0);
  assert.equal(Object.keys(s.accounts['rw-crypto-new-high-low'].positions).length,0);
  assert.equal(Object.keys(s.accounts['rw-crypto-age-high'].positions).length,4);
});
test('repeated polls and restored state never duplicate fills',()=>{
  let s=startState(agents,risk);paperCycle(s,agents,risk,config,snapshots(),now);
  const count=s.events.filter(e=>e.type==='entry').length;s=JSON.parse(JSON.stringify(s));
  paperCycle(s,agents,risk,config,snapshots(now+15000),now+15000);
  assert.equal(s.events.filter(e=>e.type==='entry').length,count);
});

test('equity chart persists observed marks and records feed gaps without backfill',()=>{
  let s=startState(agents,risk);paperCycle(s,agents,risk,config,snapshots(),now);
  assert.equal(s.live.equityHistory.length,1);
  assert.equal(s.live.equityHistory[0].time,new Date(now).toISOString());
  const first=s.live.equityHistory[0].equity['rw-crypto-age-high'];
  s=JSON.parse(JSON.stringify(s));
  const next=snapshots(now+15000);next[0].quote.price=150.5;
  paperCycle(s,agents,risk,config,next,now+15000);
  assert.ok(s.live.equityHistory[1].equity['rw-crypto-age-high']>first);
  next[0]={symbol:'BTC-USD',ok:false,error:'Feed offline'};
  paperCycle(s,agents,risk,config,next,now+30000);
  assert.equal(s.live.equityHistory[2].status['rw-crypto-age-high'],'waiting-for-data');
  assert.equal(s.live.equityHistory[2].status['rw-risk-premia'],'running');
});
test('a missing feed pauses new entries for its agent family',()=>{
  const s=startState(agents,risk),feed=snapshots();feed[0]={symbol:'BTC-USD',ok:false,error:'Network failed'};
  paperCycle(s,agents,risk,config,feed,now);
  assert.equal(Object.keys(s.accounts['rw-crypto-age-high'].positions).length,0);
  assert.equal(s.live.agentStatus['rw-crypto-age-high'].state,'waiting-for-data');
  assert.equal(Object.keys(s.accounts['rw-risk-premia'].positions).length,3);
});
test('daily new-high agents wait until a new completed daily signal after activation',()=>{
  const s=startState(agents,risk);paperCycle(s,agents,risk,config,snapshots(),now);
  const later=Date.parse('2026-11-04T00:01:00Z'),feed=snapshots(later);
  for(const item of feed.filter(s=>s.quote.assetClass==='crypto'))item.bars.push({...item.bars.at(-1),time:'2026-11-03T00:00:00Z',closedAt:'2026-11-04T00:00:00Z',open:140,high:150,low:139,close:149});
  paperCycle(s,agents,risk,config,feed,later);
  assert.equal(Object.keys(s.accounts['rw-crypto-new-high'].positions).length,4);
  assert.equal(Object.keys(s.accounts['rw-crypto-new-high-low'].positions).length,4);
  assert.ok(s.events.filter(e=>e.type==='entry'&&e.agent==='rw-crypto-new-high').every(e=>e.time===new Date(later).toISOString()));
});
test('quote moves update unrealized P/L and daily loss halt flattens at observed prices',()=>{
  const s=startState(agents,risk);paperCycle(s,agents,risk,config,snapshots(),now);
  const feed=snapshots(now+15000);for(const x of feed){x.quote.price=140;x.quote.bid=139.9;x.quote.ask=140.1;}
  paperCycle(s,agents,risk,config,feed,now+15000);
  const a=s.accounts['rw-crypto-age-high'];assert.equal(a.halted,true);assert.equal(Object.keys(a.positions).length,0);assert.ok(a.balance<9900);
  assert.ok(s.events.some(e=>e.type==='exit'&&e.reason.includes('Daily equity')));
});
test('closed ETF sessions preserve queued initial allocation without fills',()=>{
  const s=startState(agents,risk),feed=snapshots();for(const f of feed.filter(f=>f.quote.assetClass==='stock'))f.quote.marketOpen=false;
  paperCycle(s,agents,risk,config,feed,now);
  assert.equal(Object.keys(s.accounts['rw-risk-premia'].positions).length,0);
  assert.equal(s.live.agentStatus['rw-risk-premia'].state,'market-closed');
  paperCycle(s,agents,risk,config,snapshots(now+10000),now+10000);
  assert.equal(Object.keys(s.accounts['rw-risk-premia'].positions).length,3);
});
test('incomplete or gapped warm-up cannot activate crypto agents',()=>{
  const s=startState(agents,risk),feed=snapshots();feed[0].bars.splice(30,1);
  paperCycle(s,agents,risk,config,feed,now);assert.equal(s.live.agentStatus['rw-crypto-age-high'].state,'waiting-for-data');
  assert.equal(Object.keys(s.accounts['rw-crypto-age-high'].positions).length,0);
});
test('ETF adapter uses session end, ignores in-progress bars and labels indicative prices',()=>{
  const start=Date.parse('2026-11-03T14:30:00Z')/1000,end=Date.parse('2026-11-03T21:00:00Z')/1000;
  const data={chart:{result:[{meta:{symbol:'VTI',currency:'USD',instrumentType:'ETF',regularMarketPrice:150,regularMarketTime:now/1000,currentTradingPeriod:{regular:{start,end}}},timestamp:[start-86400,start],indicators:{quote:[{open:[140,149],high:[151,151],low:[139,148],close:[150,150],volume:[100,10]}]}}],error:null}};
  const r=normalizeEtfChart(data,'VTI',now);assert.equal(r.bars.length,1);assert.equal(r.quote.marketOpen,true);assert.equal(r.quote.indicative,true);
});
test('public fetcher cannot call account/order endpoints or arbitrary hosts',async()=>{
  let calls=0;const fake=async()=>{calls++;return {ok:true,json:async()=>({})};};
  await assert.rejects(publicJson('https://api.exchange.coinbase.com/orders',fake),/public product/);
  await assert.rejects(publicJson('https://example.com/quote',fake),/Unapproved/);assert.equal(calls,0);
  await publicJson('https://api.exchange.coinbase.com/products/BTC-USD/ticker',async(url,options)=>{assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,undefined);return fake();});assert.equal(calls,1);
});
