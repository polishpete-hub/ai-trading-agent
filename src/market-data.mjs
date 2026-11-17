import {validateBar} from './engine.mjs';
const DAY=86400000;
const allowedHosts=new Set(['api.exchange.coinbase.com','query1.finance.yahoo.com']);
let requestQueue=Promise.resolve(),lastRequest=0;
export async function publicJson(url,fetcher=fetch) {
  const target=new URL(url);
  if(target.protocol!=='https:'||!allowedHosts.has(target.hostname)||target.username||target.password)throw Error('Unapproved public-data endpoint');
  if(target.hostname==='api.exchange.coinbase.com'&&!/^\/products\/[A-Z0-9-]+(?:\/candles|\/ticker)?$/.test(target.pathname))throw Error('Only public product data is supported');
  if(target.hostname==='query1.finance.yahoo.com'&&!/^\/v8\/finance\/chart\/[A-Z0-9]+$/.test(target.pathname))throw Error('Only public ETF charts are supported');
  // Space requests; no tokens, cookies, POSTs, accounts or order endpoints.
  const slot=requestQueue.then(async()=>{const ms=180-(Date.now()-lastRequest);if(ms>0)await new Promise(r=>setTimeout(r,ms));lastRequest=Date.now();});
  requestQueue=slot.catch(()=>{});await slot;
  const response=await fetcher(target.href,{method:'GET',redirect:'error',headers:{'User-Agent':'StrategyLab-LocalPaper/1.0','Accept':'application/json'},signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error(`Public data HTTP ${response.status} (${target.hostname})`);
  return response.json();
}
export function cryptoSpec(product) {
  if(!product?.id||product.status!=='online'||product.trading_disabled)throw Error('Crypto product is unavailable');
  const spec={symbol:product.id,assetClass:'crypto',pointValue:1,quantityStep:Number(product.base_increment),tickSize:Number(product.quote_increment),shortable:true};
  if(!(spec.quantityStep>0&&spec.tickSize>0))throw Error('Invalid exchange increments');
  return spec;
}
export function normalizeCryptoCandles(rows,spec,now=Date.now()) {
  if(!Array.isArray(rows))throw Error('Invalid candle response');
  const byTime=new Map();
  for(const row of rows) {
    if(!Array.isArray(row)||row.length<6)throw Error('Invalid Coinbase candle');
    const start=Number(row[0])*1000;
    if(!Number.isFinite(start)||start%DAY!==0)throw Error('Daily candle not aligned to UTC');
    if(start+DAY>now)continue;
    const b=validateBar({...spec,time:new Date(start).toISOString(),closedAt:new Date(start+DAY).toISOString(),timeframeMinutes:1440,
      low:Number(row[1]),high:Number(row[2]),open:Number(row[3]),close:Number(row[4]),volume:Number(row[5]),source:'Coinbase Exchange public candles'});
    if(byTime.has(start)&&JSON.stringify(byTime.get(start))!==JSON.stringify(b))throw Error('Conflicting provider candle');
    byTime.set(start,b);
  }
  return [...byTime.values()].sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)).slice(-65);
}
export function normalizeCryptoQuote(ticker,spec,receivedAt=new Date().toISOString()) {
  return {...spec,price:Number(ticker.price),bid:Number(ticker.bid),ask:Number(ticker.ask),
    quoteTime:ticker.time,receivedAt,marketOpen:true,source:'Coinbase Exchange',priceType:'bid/ask',indicative:false};
}
export function normalizeEtfChart(payload,symbol,now=Date.now()) {
  const result=payload?.chart?.result?.[0],m=result?.meta;
  if(!result||payload.chart.error||m.symbol!==symbol||m.currency!=='USD'||m.instrumentType!=='ETF')throw Error(`Invalid ETF response for ${symbol}`);
  const spec={symbol,assetClass:'stock',pointValue:1,quantityStep:0.001,tickSize:0.01,shortable:false};
  const q=result.indicators?.quote?.[0],period=m.currentTradingPeriod?.regular;
  if(!q||!period?.start||!period?.end)throw Error(`Missing ETF session metadata for ${symbol}`);
  const periods=(result.tradingPeriods??[]).flat?.(2)??[];
  const sessionEnd=new Map(Array.isArray(periods)?periods.filter(x=>x?.start&&x?.end).map(x=>[x.start,x.end]):[]);
  sessionEnd.set(period.start,period.end);
  const bars=[];
  for(let i=0;i<(result.timestamp??[]).length;i++) {
    const start=result.timestamp[i]*1000;
    const end=(sessionEnd.get(result.timestamp[i])??(result.timestamp[i]+6.5*3600))*1000;
    if(end>now)continue;
    if([q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]].some(v=>v===null||v===undefined))continue;
    bars.push(validateBar({...spec,time:new Date(start).toISOString(),closedAt:new Date(end).toISOString(),timeframeMinutes:1440,
      open:q.open[i],high:q.high[i],low:q.low[i],close:q.close[i],volume:q.volume[i],source:'Yahoo Finance public chart'}));
  }
  const quote={...spec,price:Number(m.regularMarketPrice),bid:Number(m.regularMarketPrice),ask:Number(m.regularMarketPrice),
    quoteTime:new Date(m.regularMarketTime*1000).toISOString(),receivedAt:new Date(now).toISOString(),
    marketOpen:now>=period.start*1000&&now<period.end*1000,
    sessionStart:new Date(period.start*1000).toISOString(),sessionEnd:new Date(period.end*1000).toISOString(),
    source:'Yahoo Finance',priceType:'last-trade estimate',indicative:true};
  return {bars:bars.sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)),quote};
}
export function checkQuote(q,now,config) {
  if(!q||![q.price,q.bid,q.ask].every(v=>Number.isFinite(v)&&v>0)||q.bid>q.ask)return {ok:false,reason:'Invalid quote prices'};
  const t=Date.parse(q.quoteTime),received=Date.parse(q.receivedAt);
  if(!Number.isFinite(t)||!Number.isFinite(received)||t>now+5000||received>now+5000)return {ok:false,reason:'Invalid or future quote timestamp'};
  if(now-received>config.maxQuoteAgeSeconds*1000)return {ok:false,reason:'Collector quote is stale'};
  if(!q.marketOpen)return {ok:false,reason:'Market closed'};
  if(now-t>config.maxQuoteAgeSeconds*1000)return {ok:false,reason:'Exchange quote is stale'};
  if((q.ask-q.bid)/q.price>config.maxSpreadFraction)return {ok:false,reason:'Quoted spread exceeds paper limit'};
  return {ok:true,reason:q.indicative?'Fresh indicative last-trade estimate':'Fresh bid/ask'};
}
export class PublicMarketData {
  constructor(config){this.config=config;this.specs=new Map();this.histories=new Map();}
  async crypto(symbol,now) {
    if(!this.specs.has(symbol))this.specs.set(symbol,cryptoSpec(await publicJson(`https://api.exchange.coinbase.com/products/${symbol}`)));
    const spec=this.specs.get(symbol);let history=this.histories.get(symbol);
    const utcDay=Math.floor(now/DAY);
    if(!history||now-history.fetchedAt>this.config.historyRefreshSeconds*1000||utcDay!==history.utcDay) {
      const start=new Date((utcDay-65)*DAY).toISOString(),end=new Date(utcDay*DAY).toISOString();
      const rows=await publicJson(`https://api.exchange.coinbase.com/products/${symbol}/candles?granularity=86400&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
      history={bars:normalizeCryptoCandles(rows,spec,now),fetchedAt:now,utcDay};this.histories.set(symbol,history);
    }
    const ticker=await publicJson(`https://api.exchange.coinbase.com/products/${symbol}/ticker`);
    return {symbol,bars:history.bars,quote:normalizeCryptoQuote(ticker,spec),ok:true};
  }
  async etf(symbol) {
    const data=await publicJson(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=3mo&interval=1d&includeTradingPeriods=true`);
    return {symbol,...normalizeEtfChart(data,symbol),ok:true};
  }
  async collect() {
    const jobs=[...this.config.cryptoSymbols.map(symbol=>({symbol,fn:()=>this.crypto(symbol,Date.now())})),...this.config.etfSymbols.map(symbol=>({symbol,fn:()=>this.etf(symbol)}))];
    const results=await Promise.allSettled(jobs.map(j=>j.fn()));
    return results.map((r,i)=>r.status==='fulfilled'?r.value:{symbol:jobs[i].symbol,ok:false,error:r.reason?.message??'Public feed request failed'});
  }
}
