import {zonedParts,zonedInstant,shiftDay,tradeDate,weekday} from './desk-time.mjs';
const finite=Number.isFinite;
function cleanBars(input,cutoff){const seen=new Map();for(const b of input??[]){const t=Date.parse(b.time);if(!finite(t)||t%60000||t+60000>cutoff||![b.open,b.high,b.low,b.close].every(finite)||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close))continue;seen.set(t,{...b,closedAt:new Date(t+60000).toISOString()});}return [...seen.values()].sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));}
function windowStats(bars,start,end,asOf){
  const a=Date.parse(start),b=Math.min(Date.parse(end),asOf),expected=Math.max(0,Math.floor((b-a)/60000));
  const rows=bars.filter(x=>Date.parse(x.time)>=a&&Date.parse(x.closedAt)<=b);
  // Coverage describes absent minute slots in the cache, not a diagnosed feed outage.
  // End times are exclusive and only completed slots through the source cutoff count.
  const observed=new Set(rows.map(x=>Date.parse(x.time))),gaps=[];
  for(let i=0;i<expected;i++){
    const t=a+i*60000;if(observed.has(t))continue;
    const last=gaps.at(-1);
    if(last&&last.end===t){last.end+=60000;last.bars++;}
    else gaps.push({start:t,end:t+60000,bars:1});
  }
  return {start,end,observedThrough:rows.at(-1)?.closedAt??null,bars:rows.length,expectedBars:expected,complete:expected>0&&rows.length===expected,coverage:expected?rows.length/expected:0,
    expectedThrough:expected?new Date(a+expected*60000).toISOString():null,observedFrom:rows[0]?.time??null,
    missingBars:expected-rows.length,missingIntervalCount:gaps.length,omittedIntervals:Math.max(0,gaps.length-8),
    missingIntervals:gaps.slice(0,8).map(g=>({...g,start:new Date(g.start).toISOString(),end:new Date(g.end).toISOString()})),
    high:rows.length?Math.max(...rows.map(x=>x.high)):null,low:rows.length?Math.min(...rows.map(x=>x.low)):null,
    open:rows.find(x=>x.time===start)?.open??null,close:rows.find(x=>x.closedAt===end)?.close??null};
}
export function sessionLevels(input,meta={},now=Date.now(),day=tradeDate(now)){
  const marketTime=Date.parse(meta.marketTime),cutoff=Math.min(now,finite(marketTime)?marketTime:0),bars=cleanBars(input,cutoff);
  const previousDays=[...new Set(bars.filter(b=>{const p=zonedParts(b.time);return p.day<day&&p.minute>=570&&p.minute<960;}).map(b=>zonedParts(b.time).day))].sort();
  const previousDay=previousDays.at(-1),prior=previousDay?windowStats(bars,zonedInstant(previousDay,'09:30'),zonedInstant(previousDay,'16:00'),cutoff):null;
  const overnight=windowStats(bars,zonedInstant(shiftDay(day,-1),'18:00'),zonedInstant(day,'09:30'),cutoff);
  const premarket=windowStats(bars,zonedInstant(day,'04:00'),zonedInstant(day,'09:30'),cutoff);
  const cashOpen=bars.find(b=>b.time===zonedInstant(day,'09:30'))?.open??null,last=bars.at(-1);
  const ageMinutes=finite(marketTime)?Math.max(0,(now-marketTime)/60000):null;
  const collectorAgeSeconds=finite(Date.parse(meta.receivedAt))?(now-Date.parse(meta.receivedAt))/1000:null;
  const fresh=meta.healthy!==false&&finite(marketTime)&&marketTime<=now+1000&&ageMinutes!==null&&ageMinutes<=25&&collectorAgeSeconds!==null&&collectorAgeSeconds>=-1&&collectorAgeSeconds<150;
  let expectedPriorDay=shiftDay(day,-1);while([0,6].includes(weekday(expectedPriorDay)))expectedPriorDay=shiftDay(expectedPriorDay,-1);
  const observations=[];
  if(prior)observations.push({kind:'calculation',text:`Prior observed cash window ${previousDay}: ${prior.bars}/${prior.expectedBars} one-minute bars. ${prior.complete?'Complete reference window.':'Incomplete reference window; extrema may be missing.'}`});
  if(overnight.bars)observations.push({kind:'calculation',text:`Overnight window has ${overnight.bars}/${overnight.expectedBars} expected completed bars through the delayed data timestamp.`});
  if(!fresh)observations.push({kind:'data-quality',text:'Price source or local collector is stale/unavailable. These levels are historical observations.'});
  if(previousDay&&previousDay!==expectedPriorDay)observations.push({kind:'data-quality',text:'The latest observed cash reference is older than the preceding weekday. A holiday or missing session has not been verified.'});
  const rangeReady=prior?.complete&&previousDay===expectedPriorDay&&overnight.complete&&fresh;
  const up=rangeReady?Math.max(prior.high,overnight.high):null,down=rangeReady?Math.min(prior.low,overnight.low):null;
  const scenarios=rangeReady?[
    {id:'bull',label:'Bullish continuation',kind:'interpretation',trigger:up,invalidation:up,text:`Watch for a completed one-minute close above ${up.toFixed(2)}. A close back below that reference invalidates this breakout scenario.`,basis:['Prior cash high','Observed overnight high']},
    {id:'bear',label:'Bearish continuation',kind:'interpretation',trigger:down,invalidation:down,text:`Watch for a completed one-minute close below ${down.toFixed(2)}. A close back above that reference invalidates this breakdown scenario.`,basis:['Prior cash low','Observed overnight low']},
    {id:'range',label:'Range remains intact',kind:'interpretation',lower:overnight.low,upper:overnight.high,text:`Inside ${overnight.low.toFixed(2)}–${overnight.high.toFixed(2)}, the observed overnight range remains the reference. A completed close outside it invalidates the range scenario.`,basis:['Observed overnight range']}
  ]:[];
  return {day,source:'Yahoo Finance delayed futures',sourceUrl:`https://finance.yahoo.com/quote/${meta.root??'NQ'}%3DF/`,series:'Continuous front contract; not an official settlement or executable quote',marketTime:meta.marketTime??null,receivedAt:meta.receivedAt??null,ageMinutes,collectorAgeSeconds,fresh,
    priorDay:previousDay??null,expectedPriorDay,prior,overnight,premarket,cashOpen,lastClose:last?.close??null,lastBarTime:last?.closedAt??null,
    openingGap:cashOpen!==null&&prior?.close!==null&&prior?.close!==undefined?cashOpen-prior.close:null,
    displacement:last&&prior?.close!==null&&prior?.close!==undefined?last.close-prior.close:null,
    observations,scenarios,scenarioBlock:rangeReady?null:'Conditional scenarios require complete observed prior cash and overnight windows plus an accepted delayed feed.',
    chart:bars.filter(b=>b.time>=overnight.start).filter((_,i)=>i%5===0).slice(-220).map(b=>({time:b.closedAt,close:b.close}))};
}
export function mergeMarketBars(old=[],incoming=[],now=Date.now()){
  const map=new Map(old.map(b=>[b.time,b]));for(const b of incoming)map.set(b.time,b);
  return [...map.values()].filter(b=>Date.parse(b.time)>=now-8*86400000&&Date.parse(b.closedAt??b.time)<=now).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
}
