import {validateBar} from './engine.mjs';
import {clockParts} from './strategies.mjs';
import {assertTradingScope} from './trading-scope.mjs';
export const specs={NQ:{pointValue:20,tickSize:.25},MNQ:{pointValue:2,tickSize:.25}};
export function normalizeFutures(payload,root,config,now=Date.now()) {
  assertTradingScope(root,'future');
  const x=payload?.chart?.result?.[0],m=x?.meta,q=x?.indicators?.quote?.[0];
  if(payload?.chart?.error||!m||m.symbol!==`${root}=F`||m.currency!=='USD'||m.instrumentType!=='FUTURE'||m.exchangeName!=='CME'||!q)throw Error(`Invalid ${root} futures response`);
  const marketTime=m.regularMarketTime*1000;
  if(!Number.isFinite(marketTime)||marketTime>now+5000)throw Error('Invalid/future provider timestamp');
  const end=Math.min(now,marketTime),seen=new Map();
  let skipped=0;
  for(let i=0;i<(x.timestamp??[]).length;i++) {
    const time=x.timestamp[i]*1000;
    if(!Number.isFinite(time)||time%60000||time+60000>end){skipped++;continue;}
    const nums=[q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]];
    if(nums.some(v=>!Number.isFinite(v))){skipped++;continue;}
    const iso=new Date(time).toISOString(),c=clockParts(iso);
    const bar=validateBar({symbol:root,assetClass:'future',time:iso,closedAt:new Date(time+60000).toISOString(),
      timeframeMinutes:1,open:nums[0],high:nums[1],low:nums[2],close:nums[3],volume:nums[4],...specs[root],
      quantityStep:1,shortable:true,marginPerUnit:nums[0]*specs[root].pointValue/config.simulationLeverage,
      marketDay:c.day,marketMinute:c.minute,source:'Yahoo Finance delayed futures',series:'continuous front contract'});
    if(seen.has(time)&&JSON.stringify(seen.get(time))!==JSON.stringify(bar))throw Error('Conflicting provider candle');
    seen.set(time,bar);
  }
  const bars=[...seen.values()].sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
  if(bars.length<30)throw Error('Insufficient completed one-minute bars');
  const ageMinutes=(now-marketTime)/60000;
  return {root,bars,meta:{root,providerSymbol:m.symbol,description:m.shortName,source:'Yahoo Finance',series:'Continuous front contract',
    receivedAt:new Date(now).toISOString(),marketTime:new Date(marketTime).toISOString(),lastCompletedBar:bars.at(-1).closedAt,
    price:m.regularMarketPrice,changePercent:m.regularMarketChangePercent,ageMinutes,skipped,
    healthy:ageMinutes<=config.maxFeedAgeMinutes,status:ageMinutes<=config.maxFeedAgeMinutes?'delayed-data-ready':'feed-too-old'}};
}
export async function fetchFutures(root,config,fetcher=fetch) {
  assertTradingScope(root,'future');
  const url=`https://query1.finance.yahoo.com/v8/finance/chart/${root}%3DF?range=${config.historicalRange}&interval=1m`;
  const r=await fetcher(url,{method:'GET',redirect:'error',headers:{'Accept':'application/json','User-Agent':'StrategyLab-DelayedFutures/1.0'},signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error(`${root} public feed HTTP ${r.status}`);
  const payload=await r.json();return {...normalizeFutures(payload,root,config),raw:payload};
}
export async function collectFutures(config) {
  const results=await Promise.allSettled(config.roots.map(root=>fetchFutures(root,config)));
  return results.map((r,i)=>r.status==='fulfilled'?{ok:true,...r.value}:{ok:false,root:config.roots[i],error:r.reason.message});
}
